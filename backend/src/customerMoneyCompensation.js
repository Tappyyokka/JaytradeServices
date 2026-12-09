"use strict";

const crypto = require("node:crypto");
const fail = require("./fail");
const { postCustomerMoneyEntryInTransaction } = require("./customerMoney");
const { customerMoneyRegistrationEnabled } = require("./customerMoneyRegistration");
const { CONTRACT_VERSION, STATUSES, validateAuthoritativeDecision, validatePayload } = require("./registrationPaymentConfirmationWorker");
const { verifyDecisionEvidenceMac } = require("./customerMoneyConfirmationEvidence");

const MAX_REGISTRATION_PAISE = 10_000_000n;
const MAX_SAFE_PAISE = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_TRANSACTION_ATTEMPTS = 7;
const PAYMENT_REFERENCE = /^CMREG-[A-Za-z0-9_-]{8,74}$/;

function invalidEvidence() {
    return { valid: false, reason: "AUTHORITATIVE_CLOSURE_EVIDENCE_INVALID" };
}

function verifyClosureEvidence({ payment, application, ledger, account, outbox }, env = process.env) {
    try {
        if (!payment || !application || !ledger || !account || !outbox ||
            payment.status !== "RECORDED" || payment.confirmationStatus !== "PENDING" ||
            typeof payment.amountPaise !== "bigint" || payment.amountPaise < 1n || payment.amountPaise > MAX_REGISTRATION_PAISE ||
            account.userId !== payment.userId || account.currency !== "INR" ||
            application.applicationId !== payment.applicationId || application.userId !== payment.userId ||
            ledger.id !== payment.ledgerEntryId || ledger.userId !== payment.userId || ledger.accountId !== account.id ||
            ledger.type !== "REGISTRATION_PAYMENT" || ledger.fundingClassification !== "VERIFIED_CUSTOMER_FUNDS" ||
            ledger.direction !== "DEBIT" || ledger.amountPaise !== payment.amountPaise ||
            ledger.sourceOperation !== "registration_payment" || ledger.sourceRecordId !== payment.id ||
            ledger.reference !== payment.paymentReference || ledger.reversalOfId !== null ||
            outbox.paymentId !== payment.id || outbox.paymentReference !== payment.paymentReference ||
            outbox.status !== STATUSES.CLOSED || outbox.failureClass !== null || outbox.leaseId !== null ||
            outbox.leaseExpiresAt !== null || !(outbox.decisionRecordedAt instanceof Date) ||
            !Number.isFinite(outbox.decisionRecordedAt.getTime()) || outbox.attemptCount < 1 ||
            outbox.contractVersion !== CONTRACT_VERSION || !outbox.payload || !outbox.decisionEvidence ||
            !outbox.decisionEvidenceMac) return invalidEvidence();

        const payload = outbox.payload;
        const expectedTimestamp = payment.createdAt instanceof Date ? payment.createdAt.toISOString() : "";
        if (!validatePayload(payload, outbox.payloadDigest) ||
            payload.paymentReference !== payment.paymentReference ||
            payload.applicationReference !== payment.applicationId ||
            payload.offerId !== payment.offerId || payload.offerVersion !== payment.offerVersion ||
            payload.service !== payment.service || payload.department !== payment.department ||
            payload.staff !== payment.staff || payload.amountPaise !== Number(payment.amountPaise) ||
            payload.currency !== account.currency || payload.paymentTimestamp !== expectedTimestamp ||
            payload.ledgerReference !== payment.ledgerEntryId || payload.environment !== "SYNTHETIC") {
            return invalidEvidence();
        }

        const decision = validateAuthoritativeDecision(outbox.decisionEvidence, payload, outbox.payloadDigest);
        if (decision.kind !== "decision" || decision.status !== STATUSES.CLOSED ||
            outbox.decisionEvidence.decision !== "CLOSED_NOT_ACCEPTED" ||
            !verifyDecisionEvidenceMac({
                outboxId: outbox.id,
                paymentReference: payment.paymentReference,
                payloadDigest: outbox.payloadDigest,
                evidence: outbox.decisionEvidence,
            }, outbox.decisionEvidenceMac, env)) return invalidEvidence();

        return { valid: true, evidence: outbox.decisionEvidence, payload, payloadDigest: outbox.payloadDigest };
    } catch {
        return invalidEvidence();
    }
}

function compensationRecordProblems(record, env = process.env) {
    const problems = [];
    const payment = record?.payment;
    const account = record?.account;
    const application = record?.application;
    const debit = record?.originalDebitLedgerEntry;
    const credit = record?.compensationLedgerEntry;
    const outbox = record?.outbox;
    const proof = verifyClosureEvidence({ payment, application, ledger: debit, account, outbox }, env);

    if (!payment || record.paymentId !== payment.id || record.userId !== payment.userId ||
        record.applicationId !== payment.applicationId || !account || record.accountId !== account.id ||
        account.userId !== record.userId || application?.applicationId !== record.applicationId ||
        application?.userId !== record.userId) problems.push("COMPENSATION_CUSTOMER_APPLICATION_BINDING_MISMATCH");
    if (!debit || record.originalDebitLedgerEntryId !== payment?.ledgerEntryId ||
        debit.type !== "REGISTRATION_PAYMENT" || debit.direction !== "DEBIT" ||
        debit.fundingClassification !== "VERIFIED_CUSTOMER_FUNDS" || debit.userId !== record.userId ||
        debit.accountId !== record.accountId || debit.amountPaise !== record.amountPaise ||
        debit.sourceOperation !== "registration_payment" || debit.sourceRecordId !== record.paymentId ||
        debit.reference !== payment?.paymentReference) problems.push("COMPENSATION_ORIGINAL_DEBIT_MISMATCH");
    if (!proof.valid || record.outboxId !== outbox?.id || record.confirmationId !== proof.evidence?.confirmationId ||
        record.confirmationContractVersion !== CONTRACT_VERSION || record.confirmationContractVersion !== outbox?.contractVersion ||
        record.payloadDigest !== proof.payloadDigest || record.payloadDigest !== outbox?.payloadDigest) {
        problems.push("COMPENSATION_CLOSURE_EVIDENCE_MISSING_OR_INVALID");
    }
    if (!credit || record.compensationLedgerEntryId !== credit.id || credit.type !== "REGISTRATION_PAYMENT_COMPENSATION" ||
        credit.direction !== "CREDIT" || credit.fundingClassification !== "VERIFIED_CUSTOMER_FUNDS" ||
        credit.userId !== record.userId || credit.accountId !== record.accountId ||
        credit.amountPaise !== record.amountPaise || credit.sourceOperation !== "registration_payment_compensation" ||
        credit.sourceRecordId !== record.paymentId || credit.reference !== record.compensationReference ||
        credit.idempotencyKey !== `CMCMP:${record.paymentId}` || credit.actorUserId !== null ||
        credit.reversalOfId !== record.originalDebitLedgerEntryId) problems.push("COMPENSATION_CREDIT_LEDGER_MISMATCH");
    if (payment?.amountPaise !== record.amountPaise || debit?.amountPaise !== record.amountPaise ||
        record.currency !== "INR" || account?.currency !== record.currency ||
        !Number.isSafeInteger(Number(record.amountPaise)) || record.amountPaise < 1n || record.amountPaise > MAX_REGISTRATION_PAISE ||
        record.postCompensationBalancePaise < record.amountPaise || record.postCompensationBalancePaise > MAX_SAFE_PAISE) {
        problems.push("COMPENSATION_AMOUNT_CURRENCY_OR_BALANCE_MISMATCH");
    }
    if (payment?.status !== "RECORDED" || payment?.confirmationStatus !== "PENDING" ||
        outbox?.status !== STATUSES.CLOSED || outbox?.decisionEvidence?.decision !== "CLOSED_NOT_ACCEPTED") {
        problems.push("COMPENSATION_ASSOCIATED_WITH_ACCEPTED_OR_NONCLOSED_PAYMENT");
    }
    const audits = record.auditEvents ?? [];
    const audit = audits.length === 1 ? audits[0] : null;
    if (!audit || audit.action !== "COMPENSATION_RECORDED" || audit.actorType !== "SYSTEM" || audit.actorUserId !== null ||
        audit.details?.compensationId !== record.id || audit.details?.paymentId !== record.paymentId ||
        audit.details?.compensationReference !== record.compensationReference ||
        audit.details?.confirmationId !== record.confirmationId ||
        String(audit.details?.amountPaise) !== String(record.amountPaise) || audit.details?.payloadDigest !== record.payloadDigest) {
        problems.push("COMPENSATION_AUDIT_MISSING_OR_MISMATCHED");
    }
    return [...new Set(problems)];
}

function publicCompensation(record, replayed = false) {
    return {
        compensationReference: record.compensationReference,
        paymentReference: record.payment?.paymentReference ?? null,
        applicationReference: record.applicationId,
        amountPaise: Number(record.amountPaise),
        currency: record.currency,
        compensationLedgerReference: record.compensationLedgerEntry?.reference ?? null,
        postCompensationBalancePaise: Number(record.postCompensationBalancePaise),
        confirmationId: record.confirmationId,
        createdAt: record.createdAt,
        replayed,
    };
}

function retryableTransaction(error) {
    const code = error?.meta?.code ?? error?.meta?.driverAdapterError?.cause?.originalCode;
    return error?.code === "P2034" || (error?.code === "P2010" && ["40001", "40P01"].includes(code));
}

function retryPause(attempt) {
    return new Promise((resolve) => setTimeout(resolve, Math.min(10 * (2 ** attempt), 160)));
}

async function loadPaymentWithBindings(db, paymentId) {
    const payment = await db.customerMoneyRegistrationPayment.findUnique({ where: { id: paymentId } });
    if (!payment) return null;
    const application = await db.application.findUnique({
        where: { applicationId: payment.applicationId },
        select: { applicationId: true, userId: true },
    });
    const ledgerEntry = payment.ledgerEntryId
        ? await db.customerMoneyLedgerEntry.findUnique({ where: { id: payment.ledgerEntryId } })
        : null;
    return { ...payment, application, ledgerEntry };
}

async function lockPayment(tx, paymentReference) {
    const rows = await tx.$queryRaw`
        SELECT id FROM "CustomerMoneyRegistrationPayment"
         WHERE "paymentReference" = ${paymentReference}
         FOR UPDATE
    `;
    if (!rows.length) fail(404, "Recorded registration payment not found.");
    const payment = await tx.customerMoneyRegistrationPayment.findUnique({ where: { paymentReference } });
    if (!payment) return null;
    const application = await tx.application.findUnique({
        where: { applicationId: payment.applicationId },
        select: { applicationId: true, userId: true },
    });
    const ledgerEntry = payment.ledgerEntryId
        ? await tx.customerMoneyLedgerEntry.findUnique({ where: { id: payment.ledgerEntryId } })
        : null;
    return { ...payment, application, ledgerEntry };
}

async function loadCompensationRecord(db, paymentId) {
    const compensation = await db.customerMoneyRegistrationPaymentCompensation.findUnique({ where: { paymentId } });
    if (!compensation) return null;

    // Keep relation reads sequential when `db` is a transaction client. The pg
    // adapter executes one query per transaction connection and nested Prisma
    // relation includes may enqueue sibling queries on that same connection.
    const payment = await loadPaymentWithBindings(db, compensation.paymentId);
    const account = await db.customerMoneyAccount.findUnique({ where: { id: compensation.accountId } });
    const application = await db.application.findUnique({
        where: { applicationId: compensation.applicationId },
        select: { applicationId: true, userId: true },
    });
    const originalDebitLedgerEntry = await db.customerMoneyLedgerEntry.findUnique({
        where: { id: compensation.originalDebitLedgerEntryId },
    });
    const compensationLedgerEntry = await db.customerMoneyLedgerEntry.findUnique({
        where: { id: compensation.compensationLedgerEntryId },
    });
    const outbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({
        where: { id: compensation.outboxId },
    });
    const auditEvents = await db.customerMoneyRegistrationPaymentCompensationAudit.findMany({
        where: { compensationId: compensation.id },
    });
    return {
        ...compensation,
        payment,
        account,
        application,
        originalDebitLedgerEntry,
        compensationLedgerEntry,
        outbox,
        auditEvents,
    };
}

async function compensateRegistrationPayment(db, paymentReference, options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options) ||
        Object.keys(options).some((key) => key !== "env")) {
        fail(422, "Compensation accepts only an existing payment reference; amounts and closure evidence are server-derived.");
    }
    const env = options.env ?? process.env;
    if (typeof paymentReference !== "string" || !PAYMENT_REFERENCE.test(paymentReference)) {
        fail(404, "Recorded registration payment not found.");
    }
    if (!(await customerMoneyRegistrationEnabled(db, env))) {
        throw Object.assign(new Error("Customer Money compensation is available only in guarded synthetic development."),
            { status: 404, code: "COMPENSATION_GATE_UNAVAILABLE" });
    }

    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
        try {
            return await db.$transaction(async (tx) => {
                const payment = await lockPayment(tx, paymentReference);
                if (!payment) fail(404, "Recorded registration payment not found.");
                const accountLock = await tx.$queryRaw`
                    SELECT id FROM "CustomerMoneyAccount"
                     WHERE "userId" = ${payment.userId}
                     FOR UPDATE
                `;
                if (!accountLock.length) fail(409, "The original Customer Money account is unavailable.");
                const outboxLock = await tx.$queryRaw`
                    SELECT id FROM "CustomerMoneyRegistrationConfirmationOutbox"
                     WHERE "paymentId" = ${payment.id}
                     FOR UPDATE
                `;
                if (!outboxLock.length) fail(409, "The payment has no authenticated terminal closure evidence.");

                const account = await tx.customerMoneyAccount.findUnique({ where: { userId: payment.userId } });
                const outbox = await tx.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: payment.id } });
                const eligibility = verifyClosureEvidence({ payment, application: payment.application,
                    ledger: payment.ledgerEntry, account, outbox }, env);
                if (!eligibility.valid) fail(409, "The payment does not have consistent, authenticated CLOSED_NOT_ACCEPTED evidence.");

                const existing = await loadCompensationRecord(tx, payment.id);
                if (existing) {
                    const problems = compensationRecordProblems(existing, env);
                    if (problems.length) fail(409, "The existing compensation record failed financial reconciliation.");
                    return { compensation: publicCompensation(existing, true), replayed: true };
                }

                const accountTotals = await tx.customerMoneyLedgerEntry.groupBy({
                    by: ["direction"],
                    where: { accountId: account.id, userId: payment.userId, fundingClassification: "VERIFIED_CUSTOMER_FUNDS" },
                    _sum: { amountPaise: true },
                });
                const creditTotal = accountTotals.find((row) => row.direction === "CREDIT")?._sum.amountPaise ?? 0n;
                const debitTotal = accountTotals.find((row) => row.direction === "DEBIT")?._sum.amountPaise ?? 0n;
                if (BigInt(creditTotal) - BigInt(debitTotal) !== account.balancePaise) {
                    fail(409, "The Customer Money account does not reconcile to its immutable ledger.");
                }

                const priorReversal = await tx.customerMoneyLedgerEntry.findUnique({ where: { reversalOfId: payment.ledgerEntryId } });
                const orphanCredit = await tx.customerMoneyLedgerEntry.findFirst({ where: {
                    type: "REGISTRATION_PAYMENT_COMPENSATION", sourceRecordId: payment.id,
                } });
                if (priorReversal || orphanCredit) fail(409, "The original payment debit already has a conflicting reversal or compensation credit.");

                const compensationId = crypto.randomUUID();
                const compensationReference = `CMCMP-${crypto.randomUUID()}`;
                const posted = await postCustomerMoneyEntryInTransaction(tx, {
                    userId: payment.userId,
                    type: "REGISTRATION_PAYMENT_COMPENSATION",
                    direction: "CREDIT",
                    amountPaise: payment.amountPaise,
                    sourceOperation: "registration_payment_compensation",
                    sourceRecordId: payment.id,
                    reference: compensationReference,
                    idempotencyKey: `CMCMP:${payment.id}`,
                    reversalOfId: payment.ledgerEntryId,
                });
                if (posted.replayed) fail(409, "An unbound compensation ledger entry already exists for this payment.");
                const updatedAccount = await tx.customerMoneyAccount.findUnique({ where: { userId: payment.userId } });
                if (!updatedAccount || updatedAccount.balancePaise > MAX_SAFE_PAISE) {
                    fail(409, "The resulting Customer Money balance is outside the supported range.");
                }

                const record = await tx.customerMoneyRegistrationPaymentCompensation.create({ data: {
                    id: compensationId,
                    compensationReference,
                    paymentId: payment.id,
                    userId: payment.userId,
                    accountId: account.id,
                    applicationId: payment.applicationId,
                    originalDebitLedgerEntryId: payment.ledgerEntryId,
                    amountPaise: payment.amountPaise,
                    currency: account.currency,
                    outboxId: outbox.id,
                    confirmationId: eligibility.evidence.confirmationId,
                    confirmationContractVersion: CONTRACT_VERSION,
                    payloadDigest: eligibility.payloadDigest,
                    compensationLedgerEntryId: posted.entry.id,
                    postCompensationBalancePaise: updatedAccount.balancePaise,
                } });
                await tx.customerMoneyRegistrationPaymentCompensationAudit.create({ data: {
                    compensationId: record.id,
                    actorType: "SYSTEM",
                    action: "COMPENSATION_RECORDED",
                    details: {
                        compensationId: record.id,
                        compensationReference,
                        paymentId: payment.id,
                        paymentReference: payment.paymentReference,
                        originalDebitLedgerEntryId: payment.ledgerEntryId,
                        compensationLedgerEntryId: posted.entry.id,
                        confirmationId: eligibility.evidence.confirmationId,
                        contractVersion: CONTRACT_VERSION,
                        payloadDigest: eligibility.payloadDigest,
                        amountPaise: Number(payment.amountPaise),
                        currency: account.currency,
                        postCompensationBalancePaise: Number(updatedAccount.balancePaise),
                    },
                } });
                const fullRecord = await loadCompensationRecord(tx, payment.id);
                const problems = compensationRecordProblems(fullRecord, env);
                if (problems.length) fail(409, "The compensation failed its in-transaction financial reconciliation.");
                return { compensation: publicCompensation(fullRecord, false), replayed: false };
            }, { isolationLevel: "Serializable" });
        } catch (error) {
            if (error?.code === "P2002") {
                if (attempt < MAX_TRANSACTION_ATTEMPTS - 1) {
                    await retryPause(attempt);
                    continue;
                }
                const payment = await db.customerMoneyRegistrationPayment.findUnique({
                    where: { paymentReference }, select: { id: true },
                });
                if (!payment) fail(404, "Recorded registration payment not found.");
                const existing = await loadCompensationRecord(db, payment.id);
                if (existing && compensationRecordProblems(existing, env).length === 0) {
                    return { compensation: publicCompensation(existing, true), replayed: true };
                }
                fail(409, "A compensation or ledger identifier conflicts with an existing financial record.");
            }
            if (retryableTransaction(error)) {
                if (attempt < MAX_TRANSACTION_ATTEMPTS - 1) {
                    await retryPause(attempt);
                    continue;
                }
                throw Object.assign(new Error("Customer Money changed concurrently. Retry compensation after reconciliation."),
                    { status: 409, code: "COMPENSATION_TRANSACTION_CONFLICT" });
            }
            throw error;
        }
    }
    fail(409, "Customer Money changed concurrently. Retry compensation after reconciliation.");
}

async function reconcileCustomerMoneyCompensations(db, userId, accountId, env = process.env) {
    const [records, ledgerRows, duplicatePayments, duplicateDebits, duplicateCredits] = await Promise.all([
        db.customerMoneyRegistrationPaymentCompensation.findMany({ where: { userId, accountId }, include: {
            payment: { include: { application: { select: { applicationId: true, userId: true } }, ledgerEntry: true } },
            account: true,
            application: { select: { applicationId: true, userId: true } },
            originalDebitLedgerEntry: true,
            compensationLedgerEntry: true,
            outbox: true,
            auditEvents: true,
        } }),
        db.customerMoneyLedgerEntry.findMany({ where: { userId, accountId, type: "REGISTRATION_PAYMENT_COMPENSATION" }, select: {
            id: true, reversalOfId: true, sourceRecordId: true, amountPaise: true,
        } }),
        db.$queryRaw`SELECT "paymentId" FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ${userId} GROUP BY "paymentId" HAVING count(*) > 1`,
        db.$queryRaw`SELECT "originalDebitLedgerEntryId" FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ${userId} GROUP BY "originalDebitLedgerEntryId" HAVING count(*) > 1`,
        db.$queryRaw`SELECT "compensationLedgerEntryId" FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ${userId} GROUP BY "compensationLedgerEntryId" HAVING count(*) > 1`,
    ]);
    const issues = records.flatMap((record) => compensationRecordProblems(record, env));
    const recordLedgerIds = new Set(records.map((record) => record.compensationLedgerEntryId));
    for (const ledger of ledgerRows) {
        if (!recordLedgerIds.has(ledger.id)) issues.push("ORPHAN_COMPENSATION_LEDGER_ENTRY");
        if (!ledger.reversalOfId || !ledger.sourceRecordId || ledger.amountPaise <= 0n) issues.push("COMPENSATION_LEDGER_FIELDS_INVALID");
    }
    if (duplicatePayments.length) issues.push("DUPLICATE_COMPENSATION_PAYMENT_BINDING");
    if (duplicateDebits.length) issues.push("DUPLICATE_COMPENSATION_DEBIT_BINDING");
    if (duplicateCredits.length) issues.push("DUPLICATE_COMPENSATION_CREDIT_BINDING");
    return { compensationCount: records.length, compensationLedgerCount: ledgerRows.length,
        issues: [...new Set(issues)], matched: issues.length === 0 };
}

module.exports = {
    compensationRecordProblems,
    compensateRegistrationPayment,
    reconcileCustomerMoneyCompensations,
    verifyClosureEvidence,
};
