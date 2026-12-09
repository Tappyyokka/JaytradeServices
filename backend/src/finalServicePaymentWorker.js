"use strict";

const crypto = require("node:crypto");
const { canonicalJson } = require("./customerMoneyRegistration");
const { configuredSecret, signServiceRequest } = require("./serviceRequestAuth");
const { trustedDestination, backoffSeconds, isLoopback } = require("./registrationPaymentConfirmationWorker");
const { registrationDemoIsolationMatches } = require("./registrationDemoIsolation");
const CONTRACT = require("./finalServicePayment").CONTRACT;
const INTERVAL = 5000;
const LIMIT = 3;
const MAX_ATTEMPTS = 8;
const LEASE_SECONDS = 45;
let active = false;

function digest(value) { return crypto.createHash("sha256").update(canonicalJson(value), "utf8").digest("hex"); }
function safeFailure(error) { return error?.name === "TimeoutError" || error?.name === "AbortError" ? "NETWORK_TIMEOUT" : "DELIVERY_UNAVAILABLE"; }
function finalPaymentPath(applicationId, registrationPaymentReference, suffix) {
    return `/api/integrations/indipay/leads/${encodeURIComponent(applicationId)}/payments/${encodeURIComponent(registrationPaymentReference)}` +
        `/processing/final-service-payment/${suffix}`;
}

async function lookupConfirmation({ destination, payment, registration, item, env, fetchImpl, now }) {
    const url = new URL(`${destination.origin}${finalPaymentPath(payment.applicationId, registration.paymentReference,
        `reconciliation/${encodeURIComponent(item.paymentReference)}`)}`);
    const payloadDigest = crypto.createHash("sha256").update(`${payment.userId}\n${payment.application.leadId}\n`).digest("hex");
    const signed = signServiceRequest({ method: "GET", endpoint: url.pathname, contractVersion: CONTRACT, payloadDigest, now, env });
    const reply = await fetchImpl(url, { headers: { ...signed, "X-API-Key": env.INDIPAY_API_KEY,
        "X-Indipay-Billing-Account": payment.userId, "X-Indipay-Billing-Lead": String(payment.application.leadId) },
        redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!reply.ok) return null;
    const result = await reply.json();
    const { evidenceMac, ...evidence } = result;
    const expectedMac = crypto.createHmac("sha256", configuredSecret(env))
        .update(`jaytrade-final-service-payment-response-v1\n${digest(evidence)}`).digest("hex");
    const suppliedMac = Buffer.from(evidenceMac || "", "hex");
    if (suppliedMac.length !== 32 || !crypto.timingSafeEqual(Buffer.from(expectedMac, "hex"), suppliedMac) ||
        evidence.contract !== CONTRACT || evidence.paymentReference !== item.paymentReference ||
        evidence.outcome !== "confirmed_synthetic_exercise" || evidence.environment !== "SYNTHETIC_TEST" ||
        evidence.payloadDigest !== digest(item.payload)) return null;
    return { evidence, evidenceMac };
}

async function workerEnabled(db, env = process.env) {
    if (env.NODE_ENV !== "development" || env.RENDER || env.INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE !== "1" ||
        env.INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE !== "1" || env.INDIPAY_REGISTRATION_DEMO !== "1" ||
        env.CUSTOMER_MONEY_FINAL_SERVICE_PAYMENT_LIVE === "1" || env.MANUAL_FINANCIAL_TEST_MODE === "1" || !env.INDIPAY_API_KEY) return null;
    try {
        const url = new URL(env.DATABASE_URL);
        if (url.pathname !== "/indipay_registration_phase2" || decodeURIComponent(url.username) !== "indipay_phase2_app" ||
            !["localhost", "127.0.0.1", "::1"].includes(url.hostname.replace(/^\[|\]$/g, "")) || (url.port && url.port !== "5432")) return null;
        configuredSecret(env);
        const destination = trustedDestination(env);
        if (!isLoopback(destination.hostname)) return null;
        if (!await registrationDemoIsolationMatches(db, env)) return null;
        const [row] = await db.$queryRaw`SELECT current_database() AS database_name, inet_server_addr()::text AS address,
            inet_server_port() AS port, current_user AS current_role, session_user AS session_role`;
        const connectedHost = String(row?.address || "").split("/")[0];
        if (row?.database_name !== "indipay_registration_phase2" || !["127.0.0.1", "::1"].includes(connectedHost) ||
            row.port !== 5432 || row.current_role !== "indipay_phase2_app" || row.session_role !== row.current_role) return null;
        return destination;
    } catch { return null; }
}

async function claim(db, now = new Date()) {
    const leaseId = crypto.randomUUID();
    return db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw`
          WITH candidate AS (
            SELECT "id", "attemptCount" FROM "CustomerMoneyFinalServicePaymentOutbox"
            WHERE (("status" IN ('PENDING','RETRYABLE') AND "nextAttemptAt" <= ${now} AND "attemptCount" < ${MAX_ATTEMPTS})
              OR ("status"='CLAIMED' AND "leaseExpiresAt" <= ${now}))
            ORDER BY "nextAttemptAt","createdAt","id" FOR UPDATE SKIP LOCKED LIMIT 1
          )
          UPDATE "CustomerMoneyFinalServicePaymentOutbox" o SET "status"='CLAIMED',
            "attemptCount"=candidate."attemptCount"+1,"leaseId"=${leaseId},
            "leaseExpiresAt"=CAST(${now} AS timestamptz) + (CAST(${LEASE_SECONDS} AS integer) * interval '1 second'),
            "claimGeneration"=o."claimGeneration"+1,"updatedAt"=${now}
          FROM candidate WHERE o."id"=candidate."id"
          RETURNING o."id",o."paymentId",o."paymentReference",o."payload",o."payloadDigest",
            o."attemptCount",o."leaseId",o."claimGeneration"
        `;
        return rows[0] || null;
    });
}

async function deliver(db, item, { env = process.env, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
    const destination = await workerEnabled(db, env);
    if (!destination) return { status: "DISABLED" };
    const payload = item.payload;
    if (!payload || payload.contractVersion !== CONTRACT || payload.environment !== "SYNTHETIC_TEST" || digest(payload) !== item.payloadDigest) {
        return save(db, item, { status: "MANUAL_REVIEW", failureClass: "PAYLOAD_INVALID" }, now);
    }
    const payment = await db.customerMoneyFinalServicePaymentExercise.findUnique({
        where: { id: item.paymentId }, include: { application: { select: { leadId: true } } },
    });
    const registration = await db.customerMoneyRegistrationPayment.findUnique({
        where: { applicationId: payment?.applicationId }, select: { paymentReference: true },
    });
    if (!payment || !payment.application?.leadId || !registration?.paymentReference) {
        return save(db, item, { status: "MANUAL_REVIEW", failureClass: "PAYMENT_BINDING_UNAVAILABLE" }, now);
    }
    const url = new URL(`${destination.origin}${finalPaymentPath(payment.applicationId, registration.paymentReference, "confirmations")}`);
    const body = JSON.stringify(payload);
    const payloadDigest = crypto.createHash("sha256").update(`${payment.userId}\n${payment.application.leadId}\n${body}`).digest("hex");
    let reply;
    try {
        const signed = signServiceRequest({ method: "POST", endpoint: url.pathname, contractVersion: CONTRACT, payloadDigest, now, env });
        reply = await fetchImpl(url, { method: "POST", headers: { ...signed, "X-API-Key": env.INDIPAY_API_KEY,
            "X-Indipay-Billing-Account": payment.userId, "X-Indipay-Billing-Lead": String(payment.application.leadId),
            "Content-Type": "application/json" }, body, redirect: "error", signal: AbortSignal.timeout(8000) });
        if (!reply.ok) throw new Error("remote status");
        const result = await reply.json();
        const { evidenceMac, ...evidence } = result;
        const expectedMac = crypto.createHmac("sha256", configuredSecret(env))
            .update(`jaytrade-final-service-payment-response-v1\n${digest(evidence)}`).digest("hex");
        const suppliedMac = Buffer.from(evidenceMac || "", "hex");
        if (suppliedMac.length !== 32 || !crypto.timingSafeEqual(Buffer.from(expectedMac, "hex"), suppliedMac) ||
            evidence.contract !== CONTRACT || evidence.success !== true || evidence.outcome !== "confirmed_synthetic_exercise" ||
            evidence.paymentReference !== item.paymentReference || !/^[0-9a-f]{64}$/.test(evidence.payloadDigest || "") ||
            evidence.payloadDigest !== digest(payload) || typeof evidence.confirmationReference !== "string") throw new Error("invalid evidence");
        return save(db, item, { status: "DELIVERED", decisionEvidence: evidence,
            decisionEvidenceMac: evidenceMac, decisionRecordedAt: new Date(now) }, now);
    } catch (error) {
        try {
            const found = await lookupConfirmation({ destination, payment, registration, item, env, fetchImpl, now });
            if (found) return save(db, item, { status: "DELIVERED", decisionEvidence: found.evidence,
                decisionEvidenceMac: found.evidenceMac, decisionRecordedAt: new Date(now) }, now);
        } catch { /* retain retry or reconciliation state when lookup is unavailable */ }
        const attempts = Number(item.attemptCount || 1);
        if (attempts >= MAX_ATTEMPTS) return save(db, item, { status: "MANUAL_REVIEW", failureClass: safeFailure(error) }, now);
        const delay = backoffSeconds(attempts);
        return save(db, item, { status: "RETRYABLE", failureClass: safeFailure(error),
            nextAttemptAt: new Date(now + delay * 1000) }, now);
    }
}

async function save(db, item, values, now = Date.now()) {
    const data = { ...values, leaseId: null, leaseExpiresAt: null, updatedAt: new Date(now) };
    const saved = await db.customerMoneyFinalServicePaymentOutbox.updateMany({
        where: { id: item.id, leaseId: item.leaseId, claimGeneration: item.claimGeneration, status: "CLAIMED" }, data,
    });
    return { status: saved.count === 1 ? values.status : "LEASE_LOST" };
}

async function runOnce(db, options = {}) {
    if (!(await workerEnabled(db, options.env || process.env))) return 0;
    if (active) return 0;
    active = true;
    try {
        let count = 0;
        for (let i = 0; i < LIMIT; i += 1) {
            const item = await claim(db, new Date(options.now ?? Date.now()));
            if (!item) break;
            await deliver(db, item, options);
            count += 1;
        }
        return count;
    } finally { active = false; }
}

function startFinalServicePaymentWorker(db) {
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try { await runOnce(db); }
        catch (error) { console.error("Synthetic final service payment worker failed:", error.code || error.name); }
        finally { running = false; }
    }, INTERVAL);
    timer.unref();
    return timer;
}

module.exports = { CONTRACT, claim, deliver, finalPaymentPath, lookupConfirmation, runOnce, startFinalServicePaymentWorker, workerEnabled };
