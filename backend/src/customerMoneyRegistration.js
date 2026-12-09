"use strict";

const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const { postCustomerMoneyEntryInTransaction } = require("./customerMoney");
const { registrationDemoEnabled } = require("./registrationDemoIsolation");

const MAX_FEE_PAISE = 10_000_000;
const OFFER_VERSION = "jaytrade-primary-approval-snapshot-v1";
const OFFER_LIFETIME_SECONDS = 5 * 60;
const IDEMPOTENCY = /^[A-Za-z0-9][A-Za-z0-9:_.-]{7,119}$/;

const fail = require("./fail");

function canonicalJson(value) {
    if (value === null || typeof value === "boolean") return JSON.stringify(value);
    if (typeof value === "string") {
        if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) {
            throw new TypeError("Canonical JSON rejects unpaired Unicode surrogates.");
        }
        return JSON.stringify(value);
    }
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value)) throw new TypeError("Canonical JSON accepts safe integers only.");
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value && Object.getPrototypeOf(value) === Object.prototype) {
        return `{${Object.keys(value).sort().map((key) => `${canonicalJson(key)}:${canonicalJson(value[key])}`).join(",")}}`;
    }
    throw new TypeError("Canonical JSON accepts only plain objects, arrays, strings, safe integers, booleans and null.");
}

function confirmationSnapshot(payment, leadId, currency) {
    if (currency !== "INR") fail(409, "Registration payment currency is not supported for confirmation.");
    const numericLeadId = typeof leadId === "number" ? leadId : Number(leadId);
    if (!Number.isSafeInteger(numericLeadId) || numericLeadId < 1 || String(numericLeadId) !== String(leadId)) {
        fail(409, "The linked Jaytrade Lead identifier is unavailable for confirmation.");
    }
    const payload = {
        contractVersion: "indipay-jaytrade-registration-confirmation-v2",
        paymentReference: payment.paymentReference,
        applicationReference: payment.applicationId,
        leadId: numericLeadId,
        offerId: payment.offerId,
        offerVersion: payment.offerVersion,
        service: payment.service,
        department: payment.department,
        staff: payment.staff,
        amountPaise: Number(payment.amountPaise),
        currency,
        paymentTimestamp: payment.createdAt.toISOString(),
        ledgerReference: payment.ledgerEntryId,
        environment: "SYNTHETIC",
    };
    const digest = crypto.createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
    return { payload, digest };
}

function transactionConflict(error) {
    const code = error.meta?.code ?? error.meta?.driverAdapterError?.cause?.originalCode;
    return error.code === "P2034" || (error.code === "P2010" && ["40001", "40P01"].includes(code));
}

async function customerMoneyRegistrationEnabled(db, env = process.env) {
    if ((env.MANUAL_FINANCIAL_TEST_MODE !== "1" && env.INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE !== "1") ||
        env.NODE_ENV !== "development" || env.RENDER || env.CUSTOMER_MONEY_REGISTRATION_LIVE === "1") return false;
    return registrationDemoEnabled(db, env);
}

function normalizedText(value, field) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 200) {
        fail(409, `The approved registration ${field} is unavailable.`);
    }
    return value.trim();
}

function approvedOffer(application, status) {
    if (!status || status.success !== true || status.application_id !== application.applicationId ||
        (application.leadId && String(status.lead_id ?? "") !== String(application.leadId))) {
        fail(409, "The application link needs reconciliation before payment.");
    }
    const registration = status.registration;
    const rejected = /reject|\blost\b|cancel/i.test(status.status ?? "") || /reject|\blost\b|cancel/i.test(status.customer_status ?? "");
    if (rejected || registration?.demo !== true || registration.stage !== "primary_approval" ||
        registration.eligible !== true || registration.paid === true || registration.payment_reference || registration.registered_at) {
        fail(409, "This application is not ready for a synthetic registration payment.");
    }
    const amountPaise = registration.amount_paise;
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > MAX_FEE_PAISE) {
        fail(409, "The approved registration fee is unavailable or outside the supported range.");
    }
    const offer = {
        applicationId: application.applicationId,
        leadId: String(status.lead_id),
        stage: registration.stage,
        amountPaise,
        service: normalizedText(registration.service, "service"),
        department: normalizedText(registration.department, "department"),
        staff: normalizedText(registration.staff, "staff"),
        sourceVersion: OFFER_VERSION,
    };
    const offerId = crypto.createHash("sha256").update(JSON.stringify(offer)).digest("hex");
    return { ...offer, offerId, offerVersion: OFFER_VERSION };
}

function signedOfferToken(offer, userId, expiresAt, env = process.env) {
    if (typeof env.JWT_SECRET !== "string" || env.JWT_SECRET.length < 32) fail(503, "Registration payment security is unavailable.");
    return jwt.sign({
        purpose: "customer-money-registration-offer",
        userId,
        applicationId: offer.applicationId,
        leadId: offer.leadId,
        offerId: offer.offerId,
        offerVersion: offer.offerVersion,
        amountPaise: offer.amountPaise,
        service: offer.service,
        department: offer.department,
        staff: offer.staff,
        exp: Math.floor(expiresAt.getTime() / 1000),
    }, env.JWT_SECRET, { algorithm: "HS256" });
}

function verifyOfferToken(token, userId, applicationId, env = process.env, now = new Date()) {
    if (typeof token !== "string" || token.length > 4096 || typeof env.JWT_SECRET !== "string" || env.JWT_SECRET.length < 32) {
        fail(409, "The registration offer expired. Refresh the page and review the current amount.");
    }
    let claims;
    try { claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"], clockTimestamp: Math.floor(now.getTime() / 1000) }); }
    catch { fail(409, "The registration offer expired. Refresh the page and review the current amount."); }
    if (claims.purpose !== "customer-money-registration-offer" || claims.userId !== userId ||
        claims.applicationId !== applicationId || claims.offerVersion !== OFFER_VERSION ||
        !/^[0-9a-f]{64}$/.test(claims.offerId ?? "") || !Number.isSafeInteger(claims.amountPaise) ||
        claims.amountPaise < 1 || claims.amountPaise > MAX_FEE_PAISE || typeof claims.leadId !== "string" ||
        ![claims.service, claims.department, claims.staff].every((value) => typeof value === "string" && value.trim() && value.length <= 200)) {
        fail(409, "The registration offer is invalid or belongs to another application. Refresh the page.");
    }
    return claims;
}

async function fetchJaytradeStatus(applicationId, env = process.env, fetchImpl = globalThis.fetch) {
    const base = env.JAYTRADE_STATUS_API_URL?.replace(/\/+$/, "");
    const key = env.INDIPAY_API_KEY;
    if (!base || !key) fail(503, "The approved registration offer is temporarily unavailable.");
    try {
        const response = await fetchImpl(`${base}/${encodeURIComponent(applicationId)}/status`, {
            method: "GET", headers: { "X-API-Key": key }, redirect: "error", signal: AbortSignal.timeout(5000),
        });
        const body = await response.json();
        if (!response.ok) fail(response.status === 404 ? 409 : 502, "The approved registration offer is temporarily unavailable.");
        return body;
    } catch (error) {
        if (error.status) throw error;
        fail(502, "The approved registration offer is temporarily unavailable.");
    }
}

async function registrationCompletionStatus(db, userId, paymentReference, { env = process.env, loadStatus = fetchJaytradeStatus } = {}) {
    const payment = await db.customerMoneyRegistrationPayment.findFirst({
        where: { userId, paymentReference },
        select: { paymentReference: true, applicationId: true, amountPaise: true, service: true },
    });
    if (!payment) fail(404, "Registration payment not found.");
    const application = await db.application.findFirst({
        where: { userId, applicationId: payment.applicationId },
        select: { applicationId: true, leadId: true, leadSyncStatus: true },
    });
    if (!application || application.leadSyncStatus !== "SYNCED" || !application.leadId) {
        return { state: "UNAVAILABLE", applicationReference: payment.applicationId };
    }
    try {
        const body = await loadStatus(payment.applicationId, env);
        const registration = body?.registration;
        const stamp = registration?.registered_at;
        const parsed = typeof stamp === "string" ? new Date(stamp) : null;
        const matching = body?.success === true && body.application_id === payment.applicationId
            && String(body.lead_id) === String(application.leadId) && registration?.stage === "completed"
            && registration?.paid === true && registration?.payment_reference === payment.paymentReference
            && registration?.amount_paise === Number(payment.amountPaise) && registration?.service === payment.service
            && parsed instanceof Date && Number.isFinite(parsed.getTime());
        return matching
            ? { state: "COMPLETED", applicationReference: payment.applicationId, registeredAt: parsed.toISOString() }
            : { state: "NOT_COMPLETED", applicationReference: payment.applicationId };
    } catch {
        return { state: "UNAVAILABLE", applicationReference: payment.applicationId };
    }
}

function publicRegistrationPayment(row) {
    return {
        id: row.id,
        paymentReference: row.paymentReference,
        applicationId: row.applicationId,
        offerId: row.offerId,
        offerVersion: row.offerVersion,
        service: row.service,
        department: row.department,
        staff: row.staff,
        amountPaise: Number(row.amountPaise),
        balanceAfterPaise: Number(row.balanceAfterPaise),
        status: row.status,
        confirmationStatus: row.confirmationStatus,
        registrationConfirmed: false,
        createdAt: row.createdAt,
        ledgerEntryId: row.ledgerEntryId,
    };
}

async function ownedApplication(db, userId, applicationId) {
    const application = await db.application.findFirst({
        where: { userId, applicationId },
        select: { applicationId: true, userId: true, leadId: true, leadSyncStatus: true },
    });
    if (!application) fail(404, "Application not found.");
    if (application.leadSyncStatus !== "SYNCED" || !application.leadId) {
        fail(409, "This application has not received the approved registration record.");
    }
    return application;
}

async function currentBalance(db, userId) {
    const account = await db.customerMoneyAccount.findUnique({ where: { userId }, select: { balancePaise: true } });
    return Number(account?.balancePaise ?? 0n);
}

async function registrationQuote(db, userId, applicationId, { env = process.env, now = new Date(), loadStatus = fetchJaytradeStatus } = {}) {
    if (!(await customerMoneyRegistrationEnabled(db, env))) fail(404, "Customer Money registration payment is available only in guarded synthetic development.");
    const application = await ownedApplication(db, userId, applicationId);
    const { paymentSnapshots, deriveRegistrationPaymentStatus, unpaidPaymentStatus } = require("./registrationPaymentStatus");
    const [[existing], balancePaise] = await Promise.all([
        paymentSnapshots(db, userId, { where: { applicationId }, take: 1 }),
        currentBalance(db, userId),
    ]);
    if (existing) return { payment: publicRegistrationPayment(existing), currentPaymentStatus: deriveRegistrationPaymentStatus(existing, env),
        balancePaise, registrationConfirmed: false };
    if (await db.applicationDemoRegistration.findUnique({ where: { applicationId }, select: { applicationId: true } })) {
        fail(409, "A legacy demonstration registration payment already exists for this application.");
    }
    const status = await loadStatus(applicationId, env);
    const offer = approvedOffer(application, status);
    const expiresAt = new Date(now.getTime() + OFFER_LIFETIME_SECONDS * 1000);
    return {
        applicationId,
        currentPaymentStatus: unpaidPaymentStatus(applicationId, balancePaise >= offer.amountPaise),
        offer: { amountPaise: offer.amountPaise, service: offer.service, department: offer.department, staff: offer.staff },
        offerId: offer.offerId,
        offerVersion: offer.offerVersion,
        expiresAt,
        offerToken: signedOfferToken(offer, userId, expiresAt, env),
        balancePaise,
        confirmationStatus: "NOT_PAID",
        registrationConfirmed: false,
    };
}

async function registrationPaymentHistory(db, userId, applicationIds) {
    const { paymentSnapshots, deriveRegistrationPaymentStatus } = require("./registrationPaymentStatus");
    const rows = await paymentSnapshots(db, userId, {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...(applicationIds ? { where: { applicationId: { in: applicationIds } } } : { take: 100 }),
    });
    return rows.map((row) => ({ ...publicRegistrationPayment(row), currentPaymentStatus: deriveRegistrationPaymentStatus(row) }));
}

async function reconcileRegistrationPaymentOutbox(db) {
    const missing = await db.customerMoneyRegistrationPayment.findMany({
        where: { OR: [
            { confirmationOutbox: { is: null } },
            { confirmationOutbox: { is: { contractVersion: "indipay-jaytrade-registration-confirmation-v1" } } },
        ] },
        select: {
            id: true, paymentReference: true, applicationId: true, offerId: true,
            offerVersion: true, service: true, department: true, staff: true,
            amountPaise: true, createdAt: true, ledgerEntryId: true,
            application: { select: { leadId: true, leadSyncStatus: true } },
            confirmationOutbox: { select: { contractVersion: true } },
        },
        orderBy: { createdAt: "asc" },
    });
    return missing.map((payment) => ({
        paymentId: payment.id,
        paymentReference: payment.paymentReference,
        eligibleForManualReview: payment.confirmationOutbox?.contractVersion !== "indipay-jaytrade-registration-confirmation-v1"
            && Boolean(payment.application?.leadId && payment.application.leadSyncStatus === "SYNCED"
            && payment.offerId && payment.offerVersion && payment.service && payment.department && payment.staff
            && payment.amountPaise > 0n && payment.ledgerEntryId),
        reason: payment.confirmationOutbox?.contractVersion === "indipay-jaytrade-registration-confirmation-v1"
            ? "UNSUPPORTED_VERSION_1_REQUIRES_MANUAL_RECONCILIATION"
            : payment.application?.leadId && payment.application.leadSyncStatus === "SYNCED"
            ? "AUTHORITATIVE_FIELDS_PRESENT_REQUIRES_MANUAL_RECONCILIATION"
            : "MISSING_OR_UNVERIFIED_AUTHORITATIVE_APPLICATION_LINK",
    }));
}

async function registrationPaymentAcknowledgement(db, userId, paymentReference) {
    const payment = await db.customerMoneyRegistrationPayment.findFirst({
        where: { userId, paymentReference },
        select: {
            id: true,
            paymentReference: true,
            applicationId: true,
            service: true,
            amountPaise: true,
            balanceAfterPaise: true,
            status: true,
            confirmationStatus: true,
            application: { select: { fullName: true } },
            ledgerEntry: {
                select: {
                    userId: true,
                    type: true,
                    fundingClassification: true,
                    direction: true,
                    amountPaise: true,
                    sourceOperation: true,
                    sourceRecordId: true,
                    reference: true,
                    createdAt: true,
                },
            },
        },
    });
    if (!payment) fail(404, "Registration payment acknowledgement not found.");

    const ledger = payment.ledgerEntry;
    if (!ledger || ledger.userId !== userId || ledger.type !== "REGISTRATION_PAYMENT" ||
        ledger.fundingClassification !== "VERIFIED_CUSTOMER_FUNDS" || ledger.direction !== "DEBIT" ||
        ledger.amountPaise !== payment.amountPaise || ledger.sourceOperation !== "registration_payment" ||
        ledger.sourceRecordId !== payment.id || ledger.reference !== payment.paymentReference) {
        fail(503, "The registration payment acknowledgement could not be verified.");
    }

    return {
        paymentReference: payment.paymentReference,
        applicationReference: payment.applicationId,
        service: payment.service,
        customerName: payment.application?.fullName || null,
        amountPaise: Number(ledger.amountPaise),
        paymentTimestamp: ledger.createdAt,
        ledgerReference: ledger.reference,
        postPaymentBalancePaise: Number(payment.balanceAfterPaise),
        paymentStatus: payment.status,
        jaytradeConfirmationStatus: payment.confirmationStatus,
        registrationConfirmed: false,
    };
}

async function recordRegistrationPayment(db, userId, applicationId, { confirmed, offerToken, idempotencyKey }, {
    env = process.env, now = new Date(), loadStatus = fetchJaytradeStatus,
    beforePost = async () => {}, afterLedgerPost = async () => {}, beforePaymentCreate = async () => {}, beforeAuditCreate = async () => {}, beforeOutboxCreate = async () => {},
} = {}) {
    if (!(await customerMoneyRegistrationEnabled(db, env))) fail(404, "Customer Money registration payment is available only in guarded synthetic development.");
    if (confirmed !== true) fail(422, "Confirm that you reviewed the synthetic payment details.");
    if (typeof idempotencyKey !== "string" || !IDEMPOTENCY.test(idempotencyKey)) fail(422, "Refresh the payment page and try again.");

    const application = await ownedApplication(db, userId, applicationId);
    const prior = await db.customerMoneyRegistrationPayment.findUnique({ where: { applicationId } });
    if (prior) return { payment: publicRegistrationPayment(prior), replayed: true, balancePaise: Number(prior.balanceAfterPaise) };

    const claims = verifyOfferToken(offerToken, userId, applicationId, env, now);
    const status = await loadStatus(applicationId, env);
    const currentOffer = approvedOffer(application, status);
    if (currentOffer.offerId !== claims.offerId || currentOffer.amountPaise !== claims.amountPaise ||
        currentOffer.service !== claims.service || currentOffer.department !== claims.department || currentOffer.staff !== claims.staff ||
        currentOffer.leadId !== claims.leadId) {
        fail(409, "The approved registration offer changed. Refresh the page and review the current amount.");
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            const payment = await db.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT "applicationId" FROM "Application" WHERE "applicationId" = ${applicationId} FOR UPDATE`;
                const localApplication = await tx.application.findFirst({
                    where: { applicationId, userId },
                    select: { applicationId: true, leadId: true, leadSyncStatus: true },
                });
                if (!localApplication || localApplication.leadSyncStatus !== "SYNCED" || localApplication.leadId !== application.leadId) {
                    fail(409, "The application link changed. Refresh the registration details.");
                }
                const duplicate = await tx.customerMoneyRegistrationPayment.findUnique({ where: { applicationId } });
                if (duplicate) return { row: duplicate, replayed: true };
                if (await tx.applicationDemoRegistration.findUnique({ where: { applicationId }, select: { applicationId: true } })) {
                    fail(409, "A legacy demonstration registration payment already exists for this application.");
                }
                const usedKey = await tx.customerMoneyRegistrationPayment.findUnique({
                    where: { userId_idempotencyKey: { userId, idempotencyKey } },
                });
                if (usedKey) fail(409, "This confirmation key was already used for another registration payment.");

                const paymentId = crypto.randomUUID();
                const paymentReference = `CMREG-${crypto.randomUUID()}`;
                await beforePost(tx);
                const posted = await postCustomerMoneyEntryInTransaction(tx, {
                    userId, type: "REGISTRATION_PAYMENT", direction: "DEBIT", amountPaise: claims.amountPaise,
                    sourceOperation: "registration_payment", sourceRecordId: paymentId,
                    reference: paymentReference, idempotencyKey: `REGPAY:${paymentId}`,
                });
                await afterLedgerPost(tx, posted.entry);
                const accountAfterDebit = await tx.customerMoneyAccount.findUnique({ where: { userId }, select: { balancePaise: true, currency: true } });
                if (!accountAfterDebit || accountAfterDebit.balancePaise < 0n) fail(409, "The Customer Money balance changed concurrently.");
                await beforePaymentCreate(tx);
                const row = await tx.customerMoneyRegistrationPayment.create({ data: {
                    id: paymentId,
                    paymentReference,
                    userId,
                    applicationId,
                    offerId: claims.offerId,
                    offerVersion: claims.offerVersion,
                    offerExpiresAt: new Date(claims.exp * 1000),
                    service: claims.service,
                    department: claims.department,
                    staff: claims.staff,
                    amountPaise: BigInt(claims.amountPaise),
                    balanceAfterPaise: accountAfterDebit.balancePaise,
                    idempotencyKey,
                    status: "RECORDED",
                    confirmationStatus: "PENDING",
                    ledgerEntryId: posted.entry.id,
                } });
                await beforeAuditCreate(tx);
                await tx.customerMoneyRegistrationPaymentAudit.create({ data: {
                    paymentId: row.id,
                    actorUserId: userId,
                    action: "PAYMENT_RECORDED",
                    details: {
                        applicationId, paymentReference, amountPaise: claims.amountPaise,
                        balanceAfterPaise: Number(accountAfterDebit.balancePaise),
                        offerId: claims.offerId, offerVersion: claims.offerVersion,
                        ledgerEntryId: posted.entry.id, confirmationStatus: "PENDING",
                    },
                } });
                const { payload, digest } = confirmationSnapshot(row, localApplication.leadId, accountAfterDebit.currency);
                await beforeOutboxCreate(tx, payload, digest);
                await tx.customerMoneyRegistrationConfirmationOutbox.create({ data: {
                    paymentId: row.id,
                    paymentReference: row.paymentReference,
                    contractVersion: payload.contractVersion,
                    payload,
                    payloadDigest: digest,
                    status: "PENDING",
                } });
                return { row, replayed: false };
            }, { isolationLevel: "Serializable" });
            return { payment: publicRegistrationPayment(payment.row), replayed: payment.replayed,
                balancePaise: payment.row.balanceAfterPaise === undefined ? await currentBalance(db, userId) : Number(payment.row.balanceAfterPaise) };
        } catch (error) {
            if (transactionConflict(error) && attempt < 2) continue;
            if (error.code === "P2002") {
                const duplicate = await db.customerMoneyRegistrationPayment.findUnique({ where: { applicationId } });
                if (duplicate) return { payment: publicRegistrationPayment(duplicate), replayed: true, balancePaise: await currentBalance(db, userId) };
                fail(409, "This payment confirmation has already been used.");
            }
            throw error;
        }
    }
    fail(409, "Customer Money changed concurrently. Refresh and try again.");
}

module.exports = {
    approvedOffer, canonicalJson, customerMoneyRegistrationEnabled, fetchJaytradeStatus, registrationCompletionStatus,
    publicRegistrationPayment, recordRegistrationPayment, registrationPaymentHistory,
    registrationPaymentAcknowledgement, reconcileRegistrationPaymentOutbox,
    registrationQuote, verifyOfferToken,
};
