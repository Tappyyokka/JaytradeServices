const MAX_SAFE_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

const ENTRY_RULES = Object.freeze({
    VERIFIED_CREDIT: { direction: "CREDIT", sourceOperation: "wallet_credit_request", additionalSourceOperations: ["customer_money_funding"] },
    REGISTRATION_PAYMENT: { direction: "DEBIT", sourceOperation: "registration_payment" },
    SERVICE_BILL_PAYMENT: { direction: "DEBIT", sourceOperation: "service_bill_payment" },
    AUTHORIZED_REFUND: { direction: "CREDIT", sourceOperation: "authorized_refund", additionalSourceOperations: ["final_service_payment_refund"] },
    COMPENSATING_ADJUSTMENT: { direction: null, sourceOperation: "compensating_adjustment" },
    REGISTRATION_PAYMENT_COMPENSATION: { direction: "CREDIT", sourceOperation: "registration_payment_compensation" },
});

function failure(status, message) {
    return Object.assign(new Error(message), { status });
}

function amountAsBigInt(value) {
    if (typeof value === "bigint") {
        if (value <= 0n || value > MAX_SAFE_PAISE) throw failure(422, "Amount must be positive integer paise within the supported range.");
        return value;
    }
    if (!Number.isSafeInteger(value) || value <= 0) throw failure(422, "Amount must be positive integer paise within the supported range.");
    return BigInt(value);
}

function paiseAsNumber(value) {
    const amount = typeof value === "bigint" ? value : BigInt(value);
    if (amount < 0n || amount > MAX_SAFE_PAISE) throw new Error("Customer Money paise value exceeds the safe API range.");
    return Number(amount);
}

function validateEntry(input) {
    const rule = ENTRY_RULES[input?.type];
    if (!rule) throw failure(422, "Unsupported Customer Money transaction type.");
    if (rule.direction && rule.direction !== input.direction) throw failure(422, "Transaction direction does not match its type.");
    if (!rule.direction && !["CREDIT", "DEBIT"].includes(input.direction)) throw failure(422, "Choose a valid transaction direction.");
    if (![rule.sourceOperation, ...(rule.additionalSourceOperations ?? [])].includes(input.sourceOperation)) throw failure(422, "Transaction source does not match its type.");
    const amountPaise = amountAsBigInt(input.amountPaise);
    const boundedText = (value, max, pattern) => typeof value === "string" && value.length <= max && pattern.test(value);
    if (typeof input.userId !== "string" || !input.userId ||
        !boundedText(input.sourceRecordId, 150, /^[A-Za-z0-9_-]{1,150}$/) ||
        !boundedText(input.reference, 120, /^[A-Za-z0-9][A-Za-z0-9:_.-]{6,119}$/) ||
        !boundedText(input.idempotencyKey, 120, /^[A-Za-z0-9][A-Za-z0-9:_.-]{7,119}$/)) {
        throw failure(422, "Customer Money transaction identifiers are invalid.");
    }
    if (input.actorUserId != null && (typeof input.actorUserId !== "string" || !input.actorUserId)) {
        throw failure(422, "Transaction actor is invalid.");
    }
    const finalRefund = input.type === "AUTHORIZED_REFUND" && input.sourceOperation === "final_service_payment_refund";
    if (["VERIFIED_CREDIT", "AUTHORIZED_REFUND", "COMPENSATING_ADJUSTMENT"].includes(input.type) && !input.actorUserId && !finalRefund) {
        throw failure(422, "This transaction requires an authorized actor.");
    }
    if (input.reversalOfId != null && (!finalRefund && !["COMPENSATING_ADJUSTMENT", "REGISTRATION_PAYMENT_COMPENSATION"].includes(input.type) ||
        typeof input.reversalOfId !== "string" || !input.reversalOfId)) {
        throw failure(422, "Only a compensating adjustment can reverse a posted transaction.");
    }
    if (input.type === "REGISTRATION_PAYMENT_COMPENSATION" && (input.direction !== "CREDIT" || !input.reversalOfId || input.actorUserId != null)) {
        throw failure(422, "A registration payment compensation must be a system credit linked to its original debit.");
    }
    if (finalRefund && (!input.reversalOfId || input.actorUserId != null)) {
        throw failure(422, "A synthetic final service refund requires a system credit linked to its original debit.");
    }
    return {
        userId: input.userId,
        type: input.type,
        fundingClassification: "VERIFIED_CUSTOMER_FUNDS",
        direction: input.direction,
        amountPaise,
        sourceOperation: input.sourceOperation,
        sourceRecordId: input.sourceRecordId,
        reference: input.reference,
        idempotencyKey: input.idempotencyKey,
        actorUserId: input.actorUserId ?? null,
        reversalOfId: input.reversalOfId ?? null,
    };
}

async function getOrCreateCustomerMoneyAccount(db, userId) {
    return db.customerMoneyAccount.upsert({
        where: { userId },
        create: { userId, currency: "INR", balancePaise: 0n },
        update: {},
    });
}

async function customerMoneySummary(db, userId) {
    const account = await getOrCreateCustomerMoneyAccount(db, userId);
    const rows = await db.customerMoneyLedgerEntry.findMany({
        where: { userId, accountId: account.id, fundingClassification: "VERIFIED_CUSTOMER_FUNDS" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        select: { id: true, type: true, direction: true, amountPaise: true, reference: true, createdAt: true,
            registrationPayment: { select: { applicationId: true, service: true, paymentReference: true } } },
    });
    const hasMore = rows.length > 50;
    const page = hasMore ? rows.slice(0, 50) : rows;
    return {
        accountId: account.id,
        currency: account.currency,
        availablePaise: paiseAsNumber(account.balancePaise),
        status: "available",
        updatedAt: account.updatedAt,
        transactions: await serializeHistory(db, userId, page),
        nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
    };
}

async function customerMoneyTransactions(db, userId, { limit = 50, cursor = "" } = {}) {
    const account = await getOrCreateCustomerMoneyAccount(db, userId);
    const take = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 50;
    let cursorRow;
    if (cursor) {
        cursorRow = await db.customerMoneyLedgerEntry.findFirst({
            where: { id: cursor, userId, accountId: account.id }, select: { id: true },
        });
        if (!cursorRow) throw failure(404, "Transaction cursor is unavailable.");
    }
    const rows = await db.customerMoneyLedgerEntry.findMany({
        where: { userId, accountId: account.id, fundingClassification: "VERIFIED_CUSTOMER_FUNDS" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...(cursorRow ? { cursor: { id: cursorRow.id }, skip: 1 } : {}),
        take: take + 1,
        select: { id: true, type: true, direction: true, amountPaise: true, reference: true, createdAt: true,
            registrationPayment: { select: { applicationId: true, service: true, paymentReference: true } } },
    });
    const hasMore = rows.length > take;
    const page = hasMore ? rows.slice(0, take) : rows;
    return {
        accountId: account.id,
        currency: account.currency,
        transactions: await serializeHistory(db, userId, page),
        nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
    };
}

async function serializeHistory(db, userId, rows) {
    const references = rows.flatMap((row) => row.registrationPayment ? [row.registrationPayment.paymentReference] : []);
    const states = new Map();
    if (references.length && await require("./customerMoneyRegistration").customerMoneyRegistrationEnabled(db)) {
        const { paymentSnapshots, deriveRegistrationPaymentStatus } = require("./registrationPaymentStatus");
        for (const record of await paymentSnapshots(db, userId, { where: { paymentReference: { in: references } } })) {
            states.set(record.paymentReference, deriveRegistrationPaymentStatus(record));
        }
    }
    return rows.map((row) => ({
        ...row, amountPaise: paiseAsNumber(row.amountPaise),
        ...(states.has(row.registrationPayment?.paymentReference)
            ? { currentPaymentStatus: states.get(row.registrationPayment.paymentReference) } : {}),
    }));
}

function sameTransaction(existing, input) {
    return existing.userId === input.userId && existing.type === input.type && existing.direction === input.direction &&
        existing.fundingClassification === input.fundingClassification && BigInt(existing.amountPaise) === input.amountPaise &&
        existing.sourceOperation === input.sourceOperation && existing.sourceRecordId === input.sourceRecordId &&
        existing.reference === input.reference && existing.idempotencyKey === input.idempotencyKey &&
        existing.actorUserId === input.actorUserId && existing.reversalOfId === input.reversalOfId;
}

async function findExisting(db, input) {
    return db.customerMoneyLedgerEntry.findFirst({
        where: { OR: [
            { idempotencyKey: input.idempotencyKey },
            { reference: input.reference },
            { sourceOperation: input.sourceOperation, sourceRecordId: input.sourceRecordId, type: input.type },
        ] },
    });
}

async function postInTransaction(tx, input) {
    const existing = await findExisting(tx, input);
    if (existing) {
        if (sameTransaction(existing, input)) return { entry: existing, replayed: true };
        throw failure(409, "A Customer Money transaction identifier has already been used.");
    }

    const account = await getOrCreateCustomerMoneyAccount(tx, input.userId);
    if (input.reversalOfId) {
        const original = await tx.customerMoneyLedgerEntry.findFirst({
            where: { id: input.reversalOfId, accountId: account.id, userId: input.userId, reversalOfId: null },
        });
        if (!original || original.direction === input.direction || BigInt(original.amountPaise) !== input.amountPaise) {
            throw failure(409, "The transaction cannot be reversed by this entry.");
        }
        if ((original.type === "REGISTRATION_PAYMENT") !== (input.type === "REGISTRATION_PAYMENT_COMPENSATION")) {
            throw failure(409, "Registration payment debits require their dedicated compensation operation.");
        }
        if (input.sourceOperation === "final_service_payment_refund" && original.type !== "SERVICE_BILL_PAYMENT") {
            throw failure(409, "The original debit is not a final service payment.");
        }
    }

    const amountDelta = input.direction === "CREDIT" ? input.amountPaise : -input.amountPaise;
    const updated = await tx.customerMoneyAccount.updateMany({
        where: {
            id: account.id,
            userId: input.userId,
            ...(input.direction === "DEBIT" ? { balancePaise: { gte: input.amountPaise } } : {}),
            ...(input.direction === "CREDIT" ? { balancePaise: { lte: BigInt(Number.MAX_SAFE_INTEGER) - input.amountPaise } } : {}),
        },
        data: { balancePaise: { increment: amountDelta }, updatedAt: new Date() },
    });
    if (updated.count !== 1) {
        if (input.direction === "DEBIT") throw failure(409, "Insufficient eligible Customer Money.");
        throw failure(409, "Customer Money balance changed or exceeds the supported range.");
    }

    const entry = await tx.customerMoneyLedgerEntry.create({
        data: {
            accountId: account.id,
            userId: input.userId,
            type: input.type,
            fundingClassification: input.fundingClassification,
            direction: input.direction,
            amountPaise: input.amountPaise,
            sourceOperation: input.sourceOperation,
            sourceRecordId: input.sourceRecordId,
            reference: input.reference,
            idempotencyKey: input.idempotencyKey,
            actorUserId: input.actorUserId,
            reversalOfId: input.reversalOfId,
        },
    });
    return { entry, replayed: false };
}

async function postCustomerMoneyEntry(db, rawInput) {
    const input = validateEntry(rawInput);
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            return await db.$transaction((tx) => postInTransaction(tx, input), { isolationLevel: "Serializable" });
        } catch (error) {
            if (error.code === "P2034" && attempt < 2) continue;
            if (error.code === "P2002") {
                const existing = await findExisting(db, input);
                if (existing && sameTransaction(existing, input)) return { entry: existing, replayed: true };
                throw failure(409, "A Customer Money transaction identifier has already been used.");
            }
            throw error;
        }
    }
    throw failure(409, "Customer Money changed concurrently. Retry the operation.");
}

async function postCustomerMoneyEntryInTransaction(tx, rawInput) {
    return postInTransaction(tx, validateEntry(rawInput));
}

async function reconcileCustomerMoneyAccount(db, userId) {
    const account = await db.customerMoneyAccount.findUnique({ where: { userId } });
    const accountId = account?.id;
    const [credits, debits] = accountId ? await Promise.all([
        db.customerMoneyLedgerEntry.aggregate({
            where: { accountId, userId, fundingClassification: "VERIFIED_CUSTOMER_FUNDS", direction: "CREDIT" },
            _sum: { amountPaise: true },
        }),
        db.customerMoneyLedgerEntry.aggregate({
            where: { accountId, userId, fundingClassification: "VERIFIED_CUSTOMER_FUNDS", direction: "DEBIT" },
            _sum: { amountPaise: true },
        }),
    ]) : [{ _sum: { amountPaise: 0n } }, { _sum: { amountPaise: 0n } }];
    const ledgerPaise = BigInt(credits._sum.amountPaise ?? 0n) - BigInt(debits._sum.amountPaise ?? 0n);
    const storedPaise = BigInt(account?.balancePaise ?? 0n);
    const compensation = accountId
        ? await require("./customerMoneyCompensation").reconcileCustomerMoneyCompensations(db, userId, accountId)
        : { compensationCount: 0, compensationLedgerCount: 0, issues: [], matched: true };
    return {
        accountId: accountId ?? null,
        storedPaise,
        ledgerPaise,
        differencePaise: storedPaise - ledgerPaise,
        compensationCount: compensation.compensationCount,
        compensationLedgerCount: compensation.compensationLedgerCount,
        compensationIssues: compensation.issues,
        matched: storedPaise === ledgerPaise && compensation.matched,
    };
}

module.exports = {
    ENTRY_RULES,
    customerMoneySummary,
    customerMoneyTransactions,
    getOrCreateCustomerMoneyAccount,
    postCustomerMoneyEntry,
    postCustomerMoneyEntryInTransaction,
    reconcileCustomerMoneyAccount,
    validateEntry,
};
