"use strict";

const crypto = require("node:crypto");
const { canonicalJson } = require("./customerMoneyRegistration");
const { registrationDemoEnabled } = require("./registrationDemoIsolation");
const { configuredSecret, signServiceRequest } = require("./serviceRequestAuth");
const { createDecisionEvidenceMac } = require("./customerMoneyConfirmationEvidence");

const CONTRACT_VERSION = "indipay-jaytrade-registration-confirmation-v2";
const CONFIRMATION_PATH = "/api/integrations/indipay/v2/registration-payment-confirmations";
const MAX_ATTEMPTS = 8;
const CLAIM_LEASE_SECONDS = 45;
const REQUEST_TIMEOUT_MS = 5000;
const WORKER_INTERVAL_MS = 5000;
const MAX_BATCH = 3;
const MAX_BACKOFF_SECONDS = 900;
const STATUSES = Object.freeze({
    PENDING: "PENDING", CLAIMED: "CLAIMED", RETRYABLE: "RETRYABLE",
    DELIVERED: "DELIVERED", CLOSED: "CLOSED", MANUAL_REVIEW: "MANUAL_REVIEW",
});
const verifiedDecisionOutcomes = new WeakSet();

function fail(code) {
    const error = new Error("Registration confirmation worker configuration or delivery is invalid.");
    error.code = code;
    return error;
}

function isLoopback(hostname) {
    const host = hostname.toLowerCase().split("/")[0].replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function trustedDestination(env = process.env) {
    const configured = env.JAYTRADE_CONFIRMATION_API_URL;
    const trustedOrigins = (env.INDIPAY_CONFIRMATION_TRUSTED_ORIGINS || "")
        .split(",").map((value) => value.trim()).filter(Boolean);
    if (!configured || !trustedOrigins.length) throw fail("DESTINATION_NOT_CONFIGURED");
    let target;
    try { target = new URL(configured); } catch { throw fail("DESTINATION_INVALID"); }
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password ||
        target.search || target.hash || !["", "/"].includes(target.pathname)) {
        throw fail("DESTINATION_INVALID");
    }
    const normalizedOrigin = target.origin;
    const allowlist = trustedOrigins.map((value) => {
        try {
            const entry = new URL(value);
            if (!["http:", "https:"].includes(entry.protocol) || entry.username || entry.password ||
                entry.search || entry.hash || !["", "/"].includes(entry.pathname)) return null;
            return entry.origin;
        } catch { return null; }
    });
    if (!allowlist.includes(normalizedOrigin)) throw fail("DESTINATION_NOT_TRUSTED");
    const localSynthetic = env.NODE_ENV === "development" && !env.RENDER &&
        (env.MANUAL_FINANCIAL_TEST_MODE === "1" || env.INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE === "1") &&
        env.CUSTOMER_MONEY_REGISTRATION_LIVE !== "1" && isLoopback(target.hostname);
    if (target.protocol !== "https:" && !localSynthetic) throw fail("TLS_REQUIRED");
    return target;
}

function validatePayload(payload, expectedDigest) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        payload.contractVersion !== CONTRACT_VERSION || payload.environment !== "SYNTHETIC" ||
        payload.currency !== "INR" || !/^CMREG-[A-Za-z0-9_-]{8,74}$/.test(payload.paymentReference || "") ||
        !Number.isSafeInteger(payload.amountPaise) || payload.amountPaise <= 0 ||
        !Number.isSafeInteger(payload.leadId) || payload.leadId <= 0 ||
        !/^[0-9a-f]{64}$/.test(payload.offerId || "") ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(payload.paymentTimestamp || "") ||
        !payload.applicationReference || !payload.offerVersion || !payload.ledgerReference ||
        !payload.service || !payload.department || !payload.staff) return false;
    try {
        return crypto.createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex") === expectedDigest;
    } catch { return false; }
}

function parseTimestamp(value) {
    if (typeof value !== "string" || !value || !Number.isFinite(Date.parse(value))) return null;
    return Date.parse(value);
}

function validateAuthoritativeDecision(data, payload, digest) {
    if (!data || typeof data !== "object" || Array.isArray(data) || data.success !== true ||
        typeof data.confirmationId !== "string" || !data.confirmationId || typeof data.replayed !== "boolean" ||
        !["accepted", "closed"].includes(data.outcome) || !["ACCEPTED", "CLOSED_NOT_ACCEPTED"].includes(data.decision) ||
        (data.outcome === "accepted") !== (data.decision === "ACCEPTED") ||
        data.paymentReference !== payload.paymentReference ||
        data.applicationReference !== payload.applicationReference || data.leadId !== payload.leadId ||
        data.offerId !== payload.offerId || data.offerVersion !== payload.offerVersion ||
        data.amountPaise !== payload.amountPaise || data.currency !== payload.currency ||
        data.ledgerReference !== payload.ledgerReference || data.contractVersion !== CONTRACT_VERSION ||
        data.payloadDigest !== digest || data.environment !== "SYNTHETIC" ||
        parseTimestamp(data.paymentTimestamp) !== parseTimestamp(payload.paymentTimestamp) ||
        parseTimestamp(data.decisionAt) === null) {
        return { kind: "invalid" };
    }
    return { kind: "decision", status: data.decision === "ACCEPTED" ? STATUSES.DELIVERED : STATUSES.CLOSED,
        evidence: data };
}

function validateLookup(data, paymentReference, payload, digest) {
    if (!data || typeof data !== "object" || Array.isArray(data) || data.success !== true ||
        data.paymentReference !== paymentReference) return { kind: "invalid" };
    if (data.outcome === "unknown") return { kind: "unknown" };
    return validateAuthoritativeDecision(data, payload, digest);
}

async function assertWorkerConfiguration(db, env = process.env) {
    if ((env.INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED !== "1" && env.MANUAL_FINANCIAL_TEST_MODE !== "1") ||
        (env.MANUAL_FINANCIAL_TEST_MODE !== "1" && env.INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE !== "1") || env.NODE_ENV !== "development" ||
        env.RENDER || env.CUSTOMER_MONEY_REGISTRATION_LIVE === "1") throw fail("SYNTHETIC_WORKER_DISABLED");
    configuredSecret(env);
    const destination = trustedDestination(env);
    if (!await registrationDemoEnabled(db, env)) throw fail("SYNTHETIC_DATABASE_GUARD_FAILED");
    const databaseUrl = env.DATABASE_URL;
    let configured;
    try { configured = new URL(databaseUrl); } catch { throw fail("DATABASE_CONFIGURATION_INVALID"); }
    const configuredHost = configured.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const manual = env.MANUAL_FINANCIAL_TEST_MODE === "1";
    const expectedDatabase = manual ? "/indipay" : "/indipay_registration_phase2";
    const expectedRole = manual ? "postgres" : "indipay_phase2_app";
    if (!configured.protocol.startsWith("postgres") || configured.pathname !== expectedDatabase ||
        !expectedRole || decodeURIComponent(configured.username) !== expectedRole ||
        !isLoopback(configuredHost) || (configured.port && configured.port !== "5432")) {
        throw fail("DATABASE_NOT_APPROVED_ISOLATED_TARGET");
    }
    const rows = await db.$queryRawUnsafe(`SELECT current_database() AS database_name,
        inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
        current_user AS current_role, session_user AS session_role`);
    const identity = rows[0];
    if (!identity || identity.database_name !== (manual ? "indipay" : "indipay_registration_phase2") ||
        !isLoopback(identity.server_address || "") || identity.server_port !== 5432 ||
        identity.current_role !== expectedRole || identity.session_role !== expectedRole) {
        throw fail("DATABASE_CONNECTED_IDENTITY_MISMATCH");
    }
    return { destination };
}

async function claimNextOutbox(db, { now = new Date(), leaseId = crypto.randomUUID(),
    maxAttempts = MAX_ATTEMPTS, leaseSeconds = CLAIM_LEASE_SECONDS } = {}) {
    return db.$transaction(async (tx) => {
        const claimed = await tx.$queryRawUnsafe(`
            WITH candidate AS (
                SELECT "id", "status", "attemptCount" FROM "CustomerMoneyRegistrationConfirmationOutbox"
                 WHERE "contractVersion" = $1 AND (
                    ("status" IN ('PENDING', 'RETRYABLE') AND "nextAttemptAt" <= $2 AND "attemptCount" < $3)
                    OR ("status" = 'CLAIMED' AND "leaseExpiresAt" <= $2)
                 )
                 ORDER BY "nextAttemptAt", "createdAt", "id"
                 FOR UPDATE SKIP LOCKED LIMIT 1
            )
            UPDATE "CustomerMoneyRegistrationConfirmationOutbox" AS outbox SET
                "status" = 'CLAIMED',
                "attemptCount" = CASE WHEN candidate."attemptCount" < $3 THEN candidate."attemptCount" + 1 ELSE candidate."attemptCount" END,
                "leaseId" = $4,
                "leaseExpiresAt" = $2 + ($5 * interval '1 second'),
                "claimGeneration" = outbox."claimGeneration" + 1,
                "failureClass" = NULL,
                "updatedAt" = $2
            FROM candidate
            WHERE outbox."id" = candidate."id"
            RETURNING outbox."id", outbox."paymentReference", outbox."contractVersion",
                outbox."payload", outbox."payloadDigest", outbox."attemptCount", outbox."leaseId",
                outbox."leaseExpiresAt", outbox."claimGeneration",
                (candidate."status" = 'CLAIMED') AS "recoveredLease"
        `, CONTRACT_VERSION, now, maxAttempts, leaseId, leaseSeconds);
        return claimed[0] || null;
    });
}

function backoffSeconds(attempt, random = crypto.randomInt) {
    const ceiling = Math.min(MAX_BACKOFF_SECONDS, 15 * (2 ** Math.max(0, attempt - 1)));
    return random(Math.max(1, Math.floor(ceiling / 2)), ceiling + 1);
}

async function persistOutcome(db, claim, outcome, { now = new Date(), env = process.env } = {}) {
    const terminal = [STATUSES.DELIVERED, STATUSES.CLOSED].includes(outcome.status);
    if (terminal && (!outcome.evidence || !verifiedDecisionOutcomes.has(outcome))) {
        throw fail("TERMINAL_EVIDENCE_NOT_WORKER_VERIFIED");
    }
    if (!terminal && outcome.evidence) throw fail("NONTERMINAL_OUTCOME_CANNOT_CARRY_DECISION_EVIDENCE");
    const decisionEvidenceMac = outcome.evidence ? createDecisionEvidenceMac({
        outboxId: claim.id,
        paymentReference: claim.paymentReference,
        payloadDigest: claim.payloadDigest,
        evidence: outcome.evidence,
    }, env) : null;
    const result = await db.$executeRawUnsafe(`
        UPDATE "CustomerMoneyRegistrationConfirmationOutbox"
           SET "status" = $1::"CustomerMoneyConfirmationDeliveryStatus",
               "nextAttemptAt" = $2,
               "leaseId" = NULL,
               "leaseExpiresAt" = NULL,
               "failureClass" = $3,
               "decisionEvidence" = $4::jsonb,
               "decisionEvidenceMac" = $5,
               "decisionRecordedAt" = $6,
               "updatedAt" = $7
         WHERE "id" = $8 AND "status" = 'CLAIMED' AND "leaseId" = $9
           AND "claimGeneration" = $10 AND "leaseExpiresAt" > $7
    `, outcome.status, outcome.nextAttemptAt || now, outcome.failureClass,
    outcome.evidence ? JSON.stringify(outcome.evidence) : null, decisionEvidenceMac,
    outcome.evidence ? now : null, now, claim.id, claim.leaseId, claim.claimGeneration);
    return result === 1;
}

function verifiedDecisionOutcome(decision) {
    if (!decision || decision.kind !== "decision" ||
        ![STATUSES.DELIVERED, STATUSES.CLOSED].includes(decision.status)) {
        throw fail("TERMINAL_EVIDENCE_NOT_WORKER_VERIFIED");
    }
    const outcome = { status: decision.status, evidence: decision.evidence, failureClass: null };
    verifiedDecisionOutcomes.add(outcome);
    return outcome;
}

async function jaytradeRequest({ destination, method, endpoint, payload, digest, env = process.env,
    fetchImpl = fetch, signingNow = Date.now }) {
    const headers = signServiceRequest({ method, endpoint, contractVersion: CONTRACT_VERSION,
        payloadDigest: digest, env, now: typeof signingNow === "function" ? signingNow() : signingNow });
    headers.Accept = "application/json";
    if (method === "POST") headers["Content-Type"] = "application/json";
    const url = new URL(endpoint, destination);
    const response = await fetchImpl(url, {
        method, headers, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(method === "POST" ? { body: JSON.stringify(payload) } : {}),
    });
    let data = null;
    if ((response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
        try { data = await response.json(); } catch { data = null; }
    }
    return { status: response.status, ok: response.ok, data };
}

function decisionForLookup(response, claim) {
    if (!response.ok) return { kind: "not_authoritative" };
    return validateLookup(response.data, claim.paymentReference, claim.payload, claim.payloadDigest);
}

async function deliverClaim(db, claim, { destination, env = process.env, fetchImpl = fetch,
    now = () => new Date(), signingNow = Date.now, random = crypto.randomInt } = {}) {
    const attemptTime = now();
    if (claim.contractVersion !== CONTRACT_VERSION || !validatePayload(claim.payload, claim.payloadDigest) ||
        claim.payload.paymentReference !== claim.paymentReference) {
        return persistOutcome(db, claim, { status: STATUSES.MANUAL_REVIEW,
            failureClass: "UNSUPPORTED_OR_INVALID_IMMUTABLE_PAYLOAD" }, { now: attemptTime });
    }
    const lookupDigest = crypto.createHash("sha256").update(canonicalJson({
        contractVersion: CONTRACT_VERSION, paymentReference: claim.paymentReference, environment: "SYNTHETIC",
    }), "utf8").digest("hex");
    let authoritative = null;
    let lookupInvalid = false;
    if (claim.recoveredLease || claim.attemptCount > 1) {
        try {
            const response = await jaytradeRequest({ destination, method: "GET",
                endpoint: `${CONFIRMATION_PATH}/${encodeURIComponent(claim.paymentReference)}`,
                digest: lookupDigest, env, fetchImpl, signingNow });
            const result = decisionForLookup(response, claim);
            if (result.kind === "decision") authoritative = result;
            else if (result.kind === "invalid") lookupInvalid = true;
        } catch { /* Reconciliation transport failure remains retryable. */ }
        if (authoritative) return persistOutcome(db, claim, verifiedDecisionOutcome(authoritative), { now: now(), env });
        if (claim.attemptCount >= MAX_ATTEMPTS) return persistOutcome(db, claim, {
            status: STATUSES.MANUAL_REVIEW,
            failureClass: lookupInvalid ? "RECONCILIATION_EVIDENCE_INVALID" : "RETRY_BUDGET_EXHAUSTED",
        }, { now: now() });
        if (lookupInvalid) return persistOutcome(db, claim, {
            status: STATUSES.MANUAL_REVIEW, failureClass: "RECONCILIATION_EVIDENCE_INVALID",
        }, { now: now() });
    }

    if (claim.attemptCount >= MAX_ATTEMPTS && (claim.recoveredLease || claim.attemptCount > 1)) {
        return persistOutcome(db, claim, { status: STATUSES.MANUAL_REVIEW,
            failureClass: "RETRY_BUDGET_EXHAUSTED" }, { now: now() });
    }

    let postFailure = "UPSTREAM_UNAVAILABLE";
    let responseContractMismatch = false;
    try {
        const response = await jaytradeRequest({ destination, method: "POST", endpoint: CONFIRMATION_PATH,
            payload: claim.payload, digest: claim.payloadDigest, env, fetchImpl, signingNow });
        const result = response.ok ? validateAuthoritativeDecision(response.data, claim.payload, claim.payloadDigest) : { kind: "not_authoritative" };
        if (result.kind === "decision") return persistOutcome(db, claim, verifiedDecisionOutcome(result), { now: now(), env });
        if (response.ok && result.kind === "invalid") {
            postFailure = "RESPONSE_CONTRACT_MISMATCH";
            responseContractMismatch = true;
        }
        else if (response.status === 401 || response.status === 403) postFailure = "AUTHENTICATION_REJECTED";
        else if (response.status === 409) postFailure = "AUTHORITATIVE_CONFLICT_UNRESOLVED";
    } catch { /* Ambiguous transport failure: reconcile before scheduling a retry. */ }

    try {
        const response = await jaytradeRequest({ destination, method: "GET",
            endpoint: `${CONFIRMATION_PATH}/${encodeURIComponent(claim.paymentReference)}`,
            digest: lookupDigest, env, fetchImpl, signingNow });
        const result = decisionForLookup(response, claim);
        if (result.kind === "decision") return persistOutcome(db, claim, verifiedDecisionOutcome(result), { now: now(), env });
        if (result.kind === "invalid" && response.ok) {
            postFailure = "RECONCILIATION_CONTRACT_MISMATCH";
            responseContractMismatch = true;
        }
    } catch { /* Keep the final state retryable or manual-review, never terminally closed. */ }

    const attemptNow = now();
    if (responseContractMismatch) return persistOutcome(db, claim, {
        status: STATUSES.MANUAL_REVIEW, failureClass: postFailure,
    }, { now: attemptNow });
    if (claim.attemptCount >= MAX_ATTEMPTS) return persistOutcome(db, claim, {
        status: STATUSES.MANUAL_REVIEW, failureClass: postFailure === "UPSTREAM_UNAVAILABLE"
            ? "RETRY_BUDGET_EXHAUSTED" : postFailure,
    }, { now: attemptNow });
    return persistOutcome(db, claim, {
        status: STATUSES.RETRYABLE,
        failureClass: postFailure,
        nextAttemptAt: new Date(attemptNow.getTime() + backoffSeconds(claim.attemptCount, random) * 1000),
    }, { now: attemptNow });
}

async function deliverOne(db, { env = process.env, fetchImpl = fetch, now = () => new Date(),
    signingNow = Date.now, random = crypto.randomInt } = {}) {
    if (env.INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED !== "1" && env.MANUAL_FINANCIAL_TEST_MODE !== "1") return false;
    const { destination } = await assertWorkerConfiguration(db, env);
    const claim = await claimNextOutbox(db, { now: now() });
    if (!claim) return false;
    return deliverClaim(db, claim, { destination, env, fetchImpl, now, signingNow, random });
}

async function startRegistrationPaymentConfirmationWorker(db, env = process.env) {
    if (env.INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED !== "1" && env.MANUAL_FINANCIAL_TEST_MODE !== "1") return null;
    await assertWorkerConfiguration(db, env);
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            for (let count = 0; count < MAX_BATCH; count += 1) {
                if (!await deliverOne(db, { env })) break;
            }
        } catch (error) {
            console.error("Customer Money confirmation delivery worker failed:", error.code || error.name);
        } finally { running = false; }
    }, WORKER_INTERVAL_MS);
    timer.unref();
    return timer;
}

module.exports = {
    CLAIM_LEASE_SECONDS, CONFIRMATION_PATH, CONTRACT_VERSION, MAX_ATTEMPTS, MAX_BACKOFF_SECONDS,
    STATUSES, assertWorkerConfiguration, backoffSeconds, claimNextOutbox, deliverClaim, deliverOne,
    isLoopback, parseTimestamp, persistOutcome, startRegistrationPaymentConfirmationWorker,
    trustedDestination, validateAuthoritativeDecision, validateLookup, validatePayload,
};
