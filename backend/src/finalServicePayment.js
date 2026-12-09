"use strict";

const crypto = require("node:crypto");
const { canonicalJson } = require("./customerMoneyRegistration");
const { postCustomerMoneyEntryInTransaction } = require("./customerMoney");
const { registrationDemoIsolationMatches } = require("./registrationDemoIsolation");
const { configuredSecret, signServiceRequest } = require("./serviceRequestAuth");
const { isLoopback } = require("./registrationPaymentConfirmationWorker");
const fail = require("./fail");

const CONTRACT = "indipay-jaytrade-final-service-payment-exercise-v1";
const CONFIRM_PATH = "/api/integrations/indipay/leads";
const MAX_PAISE = BigInt(Number.MAX_SAFE_INTEGER);
const IDEMPOTENCY = /^[A-Za-z0-9][A-Za-z0-9:_.-]{7,119}$/;
const QUOTE_FIELDS = ["contractVersion", "quotationId", "customerAccount", "applicationReference", "registeredServiceId", "serviceName",
    "billId", "billVersion", "termsVersion", "billDigest", "acceptanceReference", "acceptanceDigest", "amountPaise",
    "currency", "paymentCategory", "issuedAt", "expiresAt", "environment"];

function canonicalDigest(value) {
    return crypto.createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

async function enabled(db, env = process.env) {
    if (env.NODE_ENV !== "development" || env.RENDER || env.MANUAL_FINANCIAL_TEST_MODE === "1" ||
        env.INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE !== "1" || env.INDIPAY_REGISTRATION_DEMO !== "1" ||
        env.CUSTOMER_MONEY_REGISTRATION_LIVE === "1" || env.CUSTOMER_MONEY_FINAL_SERVICE_PAYMENT_LIVE === "1") return false;
    const token = env.INDIPAY_REGISTRATION_DEMO_ISOLATION;
    if (!/^[a-f0-9]{64}$/.test(token || "")) return false;
    let target;
    try { target = new URL(env.DATABASE_URL); } catch { return false; }
    if (!target.protocol.startsWith("postgres") || target.pathname !== "/indipay_registration_phase2" ||
        decodeURIComponent(target.username) !== "indipay_phase2_app" || !isLoopback(target.hostname) ||
        (target.port && target.port !== "5432")) return false;
    try {
        const [identity] = await db.$queryRaw`SELECT current_database() AS db, inet_server_addr()::text AS address,
            inet_server_port() AS port, current_user AS role, session_user AS session_role`;
        return identity?.db === "indipay_registration_phase2" && ["::1", "::1/128", "127.0.0.1", "127.0.0.1/32"].includes(identity.address) &&
            identity.port === 5432 && identity.role === "indipay_phase2_app" && identity.session_role === identity.role &&
            await registrationDemoIsolationMatches(db, env);
    } catch { return false; }
}

function validateQuote(quote, { userId, applicationId, now = Date.now(), env = process.env, allowExpired = false }) {
    if (!quote || typeof quote !== "object" || Array.isArray(quote) || Object.keys(quote).sort().join(",") !== [...QUOTE_FIELDS, "signature"].sort().join(",")) {
        fail(409, "The synthetic payment authorization is invalid. Refresh the bill.");
    }
    const { signature, ...claims } = quote;
    if (claims.contractVersion !== CONTRACT || claims.customerAccount !== userId || claims.applicationReference !== applicationId ||
        !/^[0-9a-f-]{36}$/i.test(claims.quotationId || "") || !/^[0-9a-f-]{36}$/i.test(claims.billId || "") ||
        !/^[0-9a-f-]{36}$/i.test(claims.acceptanceReference || "") || !/^[0-9a-f-]{36}$/i.test(claims.termsVersion || "") ||
        !/^[0-9a-f]{64}$/.test(claims.billDigest || "") || !/^[0-9a-f]{64}$/.test(claims.acceptanceDigest || "") ||
        typeof claims.registeredServiceId !== "string" || !/^[1-9][0-9]{0,9}$/.test(claims.registeredServiceId) ||
        typeof claims.serviceName !== "string" || !claims.serviceName.trim() || claims.serviceName.length > 200 ||
        !Number.isSafeInteger(claims.billVersion) || claims.billVersion < 1 ||
        typeof claims.amountPaise !== "string" || !/^[1-9][0-9]{0,15}$/.test(claims.amountPaise) || BigInt(claims.amountPaise) > MAX_PAISE ||
        claims.currency !== "INR" || claims.paymentCategory !== "FINAL_SERVICE_FEE" || claims.environment !== "SYNTHETIC_TEST" ||
        !Number.isFinite(Date.parse(claims.issuedAt)) || !Number.isFinite(Date.parse(claims.expiresAt)) ||
        (!allowExpired && Date.parse(claims.expiresAt) <= now) || Date.parse(claims.issuedAt) > now + 60_000 ||
        Date.parse(claims.expiresAt) - Date.parse(claims.issuedAt) > 5 * 60_000 || !/^[0-9a-f]{64}$/.test(signature || "")) {
        fail(409, "The synthetic payment authorization is invalid or expired. Refresh the bill.");
    }
    let expected;
    try { expected = crypto.createHmac("sha256", configuredSecret(env)).update(`indipay-final-service-payment-quote-v1\n${canonicalDigest(claims)}`).digest("hex"); }
    catch { fail(503, "Synthetic payment security is unavailable."); }
    if (!crypto.timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
        fail(409, "The synthetic payment authorization is invalid. Refresh the bill.");
    }
    return claims;
}

function jaytradeUrl(applicationId, registrationPaymentReference, suffix, env = process.env) {
    const base = env.JAYTRADE_STATUS_API_URL?.replace(/\/+$/, "");
    const key = env.INDIPAY_API_KEY;
    if (!base || !key) fail(503, "Synthetic payment authorization is unavailable.");
    const url = new URL(`${base}/${encodeURIComponent(applicationId)}/payments/${encodeURIComponent(registrationPaymentReference)}/processing/final-service-payment/${suffix}`);
    return { url, key };
}

async function requestAuthorization({ db, userId, applicationId, registrationPaymentReference, bill, env = process.env, fetchImpl = globalThis.fetch }) {
    if (!(await enabled(db, env))) fail(404, "Final service payment exercises are available only in the guarded isolated test environment.");
    const app = await db.application.findFirst({ where: { userId, applicationId, leadSyncStatus: "SYNCED" },
        select: { applicationId: true, leadId: true, service: true } });
    if (!app || !app.leadId || !/^CMREG-[A-Za-z0-9-]{20,74}$/.test(registrationPaymentReference || "")) fail(404, "Accepted bill not found.");
    const registrationPayment = await db.customerMoneyRegistrationPayment.findFirst({
        where: { userId, applicationId, paymentReference: registrationPaymentReference, status: "RECORDED" },
        select: { id: true, service: true, confirmationOutbox: { select: { status: true } }, compensation: { select: { id: true } } },
    });
    if (!registrationPayment || registrationPayment.service.trim().toLocaleLowerCase("en-US") !== app.service.trim().toLocaleLowerCase("en-US") ||
        registrationPayment.confirmationOutbox?.status !== "DELIVERED" || registrationPayment.compensation) {
        fail(409, "Authoritative registration confirmation and uncompensated payment are required.");
    }
    if (!bill || bill.environment !== "SYNTHETIC_TEST" || bill.payable !== false || bill.currency !== "INR" || bill.applicationId !== applicationId ||
        !Number.isSafeInteger(bill.version) || typeof bill.digest !== "string" || typeof bill.totalPaise !== "string") {
        fail(409, "Review and accept the exact current synthetic bill before requesting a payment exercise.");
    }
    const requestBody = JSON.stringify({ billId: bill.billId, version: bill.version, digest: bill.digest,
        currency: bill.currency, totalPaise: bill.totalPaise });
    const { url, key } = jaytradeUrl(applicationId, registrationPaymentReference, "authorization", env);
    const payloadDigest = crypto.createHash("sha256").update(`${userId}\n${app.leadId}\n${requestBody}`).digest("hex");
    const signed = signServiceRequest({ method: "POST", endpoint: url.pathname, contractVersion: CONTRACT, payloadDigest, env });
    let response;
    try { response = await fetchImpl(url, { method: "POST", headers: { ...signed, "X-API-Key": key,
        "X-Indipay-Billing-Account": userId, "X-Indipay-Billing-Lead": String(app.leadId), "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(requestBody, "utf8")) },
        body: requestBody, redirect: "error", signal: AbortSignal.timeout(8000) }); }
    catch { fail(502, "Could not verify the synthetic payment authorization. Refresh the bill and retry."); }
    if (!response.ok) fail(response.status === 409 ? 409 : 503, "The synthetic payment authorization is unavailable.");
    const result = await response.json();
    const claims = validateQuote(result?.quote, { userId, applicationId, env });
    if (result.contract !== CONTRACT || claims.billId !== bill.billId || claims.billVersion !== bill.version ||
        claims.billDigest !== bill.digest || claims.amountPaise !== bill.totalPaise || claims.applicationReference !== app.applicationId ||
        String(bill.serviceId) !== claims.registeredServiceId || claims.serviceName !== bill.service ||
        claims.serviceName.trim().toLocaleLowerCase("en-US") !== app.service.trim().toLocaleLowerCase("en-US")) fail(409, "Jaytrade returned an authorization that does not match the accepted bill.");
    return { quote: result.quote };
}

async function pay({ db, userId, applicationId, registrationPaymentReference, quote: rawQuote, idempotencyKey, confirmed, env = process.env,
    hooks = {}, now = new Date() }) {
    if (!(await enabled(db, env))) fail(404, "Final service payment exercises are available only in the guarded isolated test environment.");
    if (confirmed !== true) fail(422, "Confirm the synthetic payment exercise explicitly.");
    if (!IDEMPOTENCY.test(idempotencyKey || "")) fail(422, "A valid idempotency key is required.");
    const app = await db.application.findFirst({ where: { userId, applicationId, leadSyncStatus: "SYNCED" },
        select: { applicationId: true, leadId: true, service: true } });
    if (!app?.leadId) fail(404, "Accepted bill not found.");
    const claims = validateQuote(rawQuote, { userId, applicationId, now: now.getTime(), env, allowExpired: true });
    const registrationPayment = await db.customerMoneyRegistrationPayment.findFirst({
        where: { userId, applicationId, paymentReference: registrationPaymentReference, status: "RECORDED" },
        select: { id: true, service: true, confirmationOutbox: { select: { status: true } }, compensation: { select: { id: true } } },
    });
    if (!registrationPayment || registrationPayment.service.trim().toLocaleLowerCase("en-US") !== app.service.trim().toLocaleLowerCase("en-US") ||
        registrationPayment.confirmationOutbox?.status !== "DELIVERED" || registrationPayment.compensation) {
        fail(409, "Authoritative registration confirmation and uncompensated payment are required.");
    }
    const paid = await db.customerMoneyFinalServicePaymentExercise.findFirst({ where: { billId: claims.billId, billVersion: claims.billVersion } });
    if (paid) {
        if (paid.userId !== userId || paid.applicationId !== applicationId || paid.billDigest !== claims.billDigest ||
            paid.amountPaise !== BigInt(claims.amountPaise) || paid.quotationId !== claims.quotationId || paid.idempotencyKey !== idempotencyKey) {
            fail(409, "This accepted bill version already has a different recorded payment outcome.");
        }
        return { payment: paid, replayed: true };
    }
    if (Date.parse(claims.expiresAt) <= now.getTime()) fail(409, "The synthetic payment authorization expired. Reopen the accepted bill.");
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            const row = await db.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT set_config('indipay.final_service_payment_test_token', ${env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
                await tx.$queryRaw`SELECT id FROM "CustomerMoneyAccount" WHERE "userId" = ${userId} FOR UPDATE`;
                const existing = await tx.customerMoneyFinalServicePaymentExercise.findFirst({
                    where: { OR: [{ billId: claims.billId, billVersion: claims.billVersion },
                        { quotationId: claims.quotationId }, { userId, idempotencyKey }] },
                });
                if (existing) {
                    if (existing.userId !== userId || existing.applicationId !== applicationId || existing.billDigest !== claims.billDigest ||
                        existing.amountPaise !== BigInt(claims.amountPaise) || existing.quotationId !== claims.quotationId || existing.idempotencyKey !== idempotencyKey) {
                        fail(409, "This bill already has a different payment outcome.");
                    }
                    return { row: existing, replayed: true };
                }
                const paymentId = crypto.randomUUID();
                const paymentReference = `CMFIN-${crypto.randomUUID()}`;
                await hooks.beforeLedger?.(tx);
                const posted = await postCustomerMoneyEntryInTransaction(tx, {
                    userId, type: "SERVICE_BILL_PAYMENT", direction: "DEBIT", amountPaise: BigInt(claims.amountPaise),
                    sourceOperation: "service_bill_payment", sourceRecordId: paymentId,
                    reference: paymentReference, idempotencyKey: `FINALPAY:${paymentId}`,
                });
                if (posted.replayed) fail(409, "A service bill debit already exists without matching payment evidence.");
                await hooks.afterLedger?.(tx, posted);
                const account = await tx.customerMoneyAccount.findUnique({ where: { userId }, select: { id: true, balancePaise: true, currency: true } });
                if (!account || account.currency !== "INR" || account.balancePaise < 0n) fail(409, "Customer Money account is unavailable.");
                await hooks.beforePayment?.(tx);
                const payment = await tx.customerMoneyFinalServicePaymentExercise.create({ data: {
                    id: paymentId, paymentReference, userId, accountId: account.id, applicationId,
                    registeredServiceId: claims.registeredServiceId, billId: claims.billId, billVersion: claims.billVersion,
                    serviceName: claims.serviceName,
                    termsVersion: claims.termsVersion, billDigest: claims.billDigest, acceptanceReference: claims.acceptanceReference,
                    quotationId: claims.quotationId, currency: claims.currency, amountPaise: BigInt(claims.amountPaise),
                    balanceAfterPaise: account.balancePaise, ledgerEntryId: posted.entry.id, idempotencyKey, environment: "SYNTHETIC_TEST",
                } });
                await hooks.afterPayment?.(tx, payment);
                const payload = {
                    contractVersion: CONTRACT, eventId: crypto.randomUUID(), paymentCategory: "FINAL_SERVICE_FEE",
                    paymentReference, customerAccount: userId, applicationReference: applicationId,
                    registeredServiceId: claims.registeredServiceId, serviceName: claims.serviceName,
                    billId: claims.billId, billVersion: claims.billVersion,
                    termsVersion: claims.termsVersion, billDigest: claims.billDigest,
                    acceptanceReference: claims.acceptanceReference, acceptanceDigest: claims.acceptanceDigest,
                    amountPaise: claims.amountPaise, currency: "INR", ledgerReference: posted.entry.reference,
                    ledgerClassification: "SERVICE_BILL_PAYMENT", paymentTimestamp: posted.entry.createdAt.toISOString(),
                    environment: "SYNTHETIC_TEST", quotationId: claims.quotationId,
                };
                const payloadDigest = canonicalDigest(payload);
                await hooks.beforeOutbox?.(tx, payload);
                await tx.customerMoneyFinalServicePaymentOutbox.create({ data: {
                    paymentId, paymentReference, contractVersion: CONTRACT, payload, payloadDigest, status: "PENDING",
                } });
                await hooks.afterOutbox?.(tx, payload);
                await hooks.beforeAudit?.(tx, payment);
                await tx.customerMoneyFinalServicePaymentAudit.create({ data: { paymentId, actorUserId: userId,
                    action: "SYNTHETIC_PAYMENT_RECORDED", details: { environment: "SYNTHETIC_TEST", billId: claims.billId,
                        billVersion: claims.billVersion, billDigest: claims.billDigest, amountPaise: claims.amountPaise,
                        ledgerReference: posted.entry.reference, payloadDigest } } });
                return { row: payment, replayed: false };
            }, { isolationLevel: "Serializable" });
            return { payment: row.row, replayed: row.replayed };
        } catch (error) {
            if (error.code === "P2034" && attempt < 2) continue;
            if (error.code === "P2002") {
                const duplicate = await db.customerMoneyFinalServicePaymentExercise.findFirst({ where: { billId: claims.billId, billVersion: claims.billVersion } });
                if (duplicate && duplicate.userId === userId && duplicate.quotationId === claims.quotationId &&
                    duplicate.idempotencyKey === idempotencyKey && duplicate.billDigest === claims.billDigest) return { payment: duplicate, replayed: true };
                fail(409, "This payment authorization has already been used.");
            }
            throw error;
        }
    }
    fail(409, "Customer Money changed concurrently. Refresh and retry.");
}

async function acknowledgement(db, userId, paymentReference, env = process.env) {
    if (!(await enabled(db, env))) fail(404, "Synthetic payment acknowledgements are unavailable.");
    const payment = await db.customerMoneyFinalServicePaymentExercise.findFirst({ where: { userId, paymentReference }, include: {
        ledgerEntry: { select: { userId: true, type: true, direction: true, amountPaise: true, reference: true,
            sourceOperation: true, sourceRecordId: true, createdAt: true } }, outbox: { select: { status: true, payloadDigest: true,
                decisionEvidence: true, decisionEvidenceMac: true } },
    } });
    if (!payment) fail(404, "Synthetic final payment acknowledgement not found.");
    const entry = payment.ledgerEntry;
    if (!entry || entry.userId !== userId || entry.type !== "SERVICE_BILL_PAYMENT" || entry.direction !== "DEBIT" ||
        entry.sourceOperation !== "service_bill_payment" || entry.sourceRecordId !== payment.id || entry.reference !== payment.paymentReference ||
        entry.amountPaise !== payment.amountPaise || payment.environment !== "SYNTHETIC_TEST" || payment.currency !== "INR") {
        fail(503, "The payment acknowledgement could not be verified.");
    }
    const evidence = payment.outbox?.decisionEvidence;
    let confirmationStatus = payment.outbox?.status === "MANUAL_REVIEW" ? "RECONCILIATION_REQUIRED" : "PENDING";
    if (payment.outbox?.status === "DELIVERED" && evidence && payment.outbox.decisionEvidenceMac) {
        const expected = crypto.createHmac("sha256", configuredSecret(env))
            .update(`jaytrade-final-service-payment-response-v1\n${canonicalDigest(evidence)}`).digest("hex");
        const supplied = Buffer.from(payment.outbox.decisionEvidenceMac, "hex");
        if (supplied.length === 32 && crypto.timingSafeEqual(Buffer.from(expected, "hex"), supplied) &&
            evidence.contract === CONTRACT && evidence.success === true && evidence.outcome === "confirmed_synthetic_exercise" &&
            evidence.paymentReference === payment.paymentReference && evidence.payloadDigest === payment.outbox.payloadDigest) {
            confirmationStatus = "CONFIRMED_SYNTHETIC_EXERCISE";
        }
    }
    return { paymentReference: payment.paymentReference, applicationReference: payment.applicationId,
        registeredServiceId: payment.registeredServiceId, service: payment.serviceName, billId: payment.billId, billVersion: payment.billVersion,
        termsVersion: payment.termsVersion, billDigest: payment.billDigest, acceptanceReference: payment.acceptanceReference,
        amountPaise: Number(payment.amountPaise), currency: payment.currency, paymentTimestamp: entry.createdAt,
        ledgerReference: entry.reference, postPaymentBalancePaise: Number(payment.balanceAfterPaise),
        confirmationStatus,
        environment: payment.environment, commercialPayment: false, registrationCompleted: false };
}

async function paymentForBill(db, userId, applicationId, billId, billVersion, env = process.env) {
    if (!(await enabled(db, env))) fail(404, "Synthetic payment status is unavailable.");
    const application = await db.application.findFirst({ where: { userId, applicationId }, select: { applicationId: true } });
    if (!application || !/^[0-9a-f-]{36}$/i.test(billId || "") || !Number.isSafeInteger(billVersion) || billVersion < 1) fail(404, "Payment not found.");
    const payment = await db.customerMoneyFinalServicePaymentExercise.findFirst({ where: { userId, applicationId, billId, billVersion }, select: { paymentReference: true } });
    if (!payment) fail(404, "Payment not found.");
    return acknowledgement(db, userId, payment.paymentReference, env);
}

module.exports = { CONTRACT, acknowledgement, canonicalDigest, enabled, jaytradeUrl, pay, paymentForBill, requestAuthorization, validateQuote };
