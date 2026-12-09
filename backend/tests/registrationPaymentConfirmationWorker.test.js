"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
    CONFIRMATION_PATH, CONTRACT_VERSION, MAX_ATTEMPTS, STATUSES, backoffSeconds,
    deliverClaim, isLoopback, persistOutcome, trustedDestination,
    validateAuthoritativeDecision, validatePayload,
} = require("../src/registrationPaymentConfirmationWorker");
const { canonicalJson } = require("../src/customerMoneyRegistration");
const { verifyDecisionEvidenceMac } = require("../src/customerMoneyConfirmationEvidence");

function fixture() {
    const payload = {
        contractVersion: CONTRACT_VERSION,
        paymentReference: "CMREG-12345678-1234-1234-1234-123456789abc",
        applicationReference: "APP-SYNTHETIC-1001", leadId: 1001,
        offerId: "a".repeat(64), offerVersion: "jaytrade-primary-approval-snapshot-v1",
        service: "Synthetic Registration", department: "Synthetic Department", staff: "Synthetic Staff",
        amountPaise: 12500, currency: "INR", paymentTimestamp: "2026-12-03T08:00:00.000Z",
        ledgerReference: "ledger-synthetic-1001", environment: "SYNTHETIC",
    };
    const digest = crypto.createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
    return { payload, digest };
}

function decision(payload, digest, changes = {}) {
    return {
        success: true, outcome: "accepted", replayed: false, confirmationId: "confirmation-synthetic-1",
        paymentReference: payload.paymentReference, applicationReference: payload.applicationReference,
        leadId: payload.leadId, offerId: payload.offerId, offerVersion: payload.offerVersion,
        amountPaise: payload.amountPaise, currency: payload.currency, ledgerReference: payload.ledgerReference,
        paymentTimestamp: payload.paymentTimestamp, contractVersion: CONTRACT_VERSION,
        payloadDigest: digest, environment: "SYNTHETIC", decision: "ACCEPTED",
        decisionAt: "2026-12-03T08:00:02.000Z", ...changes,
    };
}

function claim(overrides = {}) {
    const { payload, digest } = fixture();
    return { id: "outbox-synthetic-1", paymentReference: payload.paymentReference,
        contractVersion: CONTRACT_VERSION, payload, payloadDigest: digest, attemptCount: 1,
        leaseId: "lease-1", leaseExpiresAt: new Date(Date.now() + 30_000), claimGeneration: 1n,
        recoveredLease: false, ...overrides };
}

function jsonResponse(data, status = 200) {
    return { status, ok: status >= 200 && status < 300,
        headers: { get: () => "application/json; charset=utf-8" }, json: async () => data };
}

function writeRecorder(result = 1) {
    const calls = [];
    return { calls, db: { $executeRawUnsafe: async (...args) => { calls.push(args); return result; } } };
}

test("delivery destination requires an exact allowlisted origin and TLS outside synthetic loopback", () => {
    assert.equal(isLoopback("::1"), true);
    assert.equal(isLoopback("::1/128"), true);
    const base = {
        JAYTRADE_CONFIRMATION_API_URL: "http://127.0.0.1:5000",
        INDIPAY_CONFIRMATION_TRUSTED_ORIGINS: "http://127.0.0.1:5000",
        NODE_ENV: "development", INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1",
    };
    assert.equal(trustedDestination(base).origin, base.JAYTRADE_CONFIRMATION_API_URL);
    assert.throws(() => trustedDestination({ ...base, JAYTRADE_CONFIRMATION_API_URL: "http://127.0.0.1:5001" }),
        { code: "DESTINATION_NOT_TRUSTED" });
    assert.throws(() => trustedDestination({ ...base, JAYTRADE_CONFIRMATION_API_URL: "http://example.invalid" }),
        { code: "DESTINATION_NOT_TRUSTED" });
    assert.throws(() => trustedDestination({ ...base, CUSTOMER_MONEY_REGISTRATION_LIVE: "1" }),
        { code: "TLS_REQUIRED" });
    assert.equal(trustedDestination({ JAYTRADE_CONFIRMATION_API_URL: "https://jaytrade.example",
        INDIPAY_CONFIRMATION_TRUSTED_ORIGINS: "https://jaytrade.example", NODE_ENV: "production" }).protocol, "https:");
});

test("immutable v2 payload digest and authoritative identity are fully checked", () => {
    const { payload, digest } = fixture();
    assert.equal(validatePayload(payload, digest), true);
    assert.equal(validatePayload(payload, "0".repeat(64)), false);
    assert.equal(validateAuthoritativeDecision(decision(payload, digest), payload, digest).status, STATUSES.DELIVERED);
    assert.equal(validateAuthoritativeDecision(decision(payload, digest, {
        decision: "CLOSED_NOT_ACCEPTED", outcome: "closed", replayed: true,
    }), payload, digest).status, STATUSES.CLOSED);
    assert.equal(validateAuthoritativeDecision(decision(payload, digest, { amountPaise: 1 }), payload, digest).kind, "invalid");
    assert.equal(validateAuthoritativeDecision(decision(payload, digest, { payloadDigest: "f".repeat(64) }), payload, digest).kind, "invalid");
    assert.equal(validateAuthoritativeDecision(decision(payload, digest, { ledgerReference: "foreign-ledger" }), payload, digest).kind, "invalid");
});

test("backoff is jittered and capped and stale workers are fenced by lease generation", async () => {
    assert.equal(backoffSeconds(1, (min) => min), 7);
    assert.ok(backoffSeconds(80, (min) => min) <= 900);
    const { calls, db } = writeRecorder(0);
    const current = claim();
    const saved = await persistOutcome(db, current, { status: STATUSES.RETRYABLE,
        failureClass: "SYNTHETIC_TEST_RETRY" });
    assert.equal(saved, false);
    assert.match(calls[0][0], /"claimGeneration" = \$10 AND "leaseExpiresAt" > \$7/);
    assert.equal(calls[0][9], current.leaseId);
    assert.equal(calls[0][10], current.claimGeneration);
});

test("a manually supplied decision object cannot be persisted as terminal worker evidence", async () => {
    const current = claim();
    const { db, calls } = writeRecorder(1);
    await assert.rejects(persistOutcome(db, current, {
        status: STATUSES.CLOSED, evidence: { decision: "CLOSED_NOT_ACCEPTED" }, failureClass: null,
    }, { env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" } }),
    { code: "TERMINAL_EVIDENCE_NOT_WORKER_VERIFIED" });
    assert.equal(calls.length, 0);
});

test("delivery stores only an exact authoritative acceptance response", async () => {
    const current = claim();
    const expected = decision(current.payload, current.payloadDigest);
    const { calls, db } = writeRecorder(1);
    let posts = 0;
    const saved = await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        fetchImpl: async (url, options) => {
            assert.equal(url.pathname, CONFIRMATION_PATH);
            assert.equal(options.method, "POST");
            posts += 1;
            return jsonResponse(expected);
        } });
    assert.equal(saved, true);
    assert.equal(posts, 1);
    assert.equal(calls[0][1], STATUSES.DELIVERED);
    assert.equal(JSON.parse(calls[0][4]).paymentReference, current.paymentReference);
    assert.equal(verifyDecisionEvidenceMac({ outboxId: current.id, paymentReference: current.paymentReference,
        payloadDigest: current.payloadDigest, evidence: JSON.parse(calls[0][4]) }, calls[0][5],
    { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" }), true);
    assert.equal(calls[0][6] instanceof Date, true);
});

test("lost POST response is reconciled before a retry and never sends another payment", async () => {
    const current = claim({ attemptCount: 2, recoveredLease: true });
    const expected = decision(current.payload, current.payloadDigest, { replayed: true });
    const { calls, db } = writeRecorder(1);
    const methods = [];
    await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        fetchImpl: async (_url, options) => {
            methods.push(options.method);
            if (options.method === "GET") return jsonResponse(expected);
            throw new Error("must not POST before reconciliation of an expired lease");
        } });
    assert.deepEqual(methods, ["GET"]);
    assert.equal(calls[0][1], STATUSES.DELIVERED);
});

test("unknown exhausted claims enter manual review, never closure or compensation", async () => {
    const current = claim({ attemptCount: MAX_ATTEMPTS, recoveredLease: true });
    const { calls, db } = writeRecorder(1);
    const methods = [];
    await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        fetchImpl: async (url, options) => {
            methods.push(options.method);
            return jsonResponse({ success: true, outcome: "unknown", paymentReference: current.paymentReference });
        } });
    assert.deepEqual(methods, ["GET"]);
    assert.equal(calls[0][1], STATUSES.MANUAL_REVIEW);
    assert.equal(calls[0][3], "RETRY_BUDGET_EXHAUSTED");
});

test("HTTP error lookup bodies cannot authorize terminal decisions on either lookup path", async () => {
    for (const attemptCount of [1, MAX_ATTEMPTS]) {
        for (const httpStatus of [401, 403, 404, 500]) {
            const current = claim({ attemptCount });
            const { calls, db } = writeRecorder();
            await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
                env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
                fetchImpl: async (_url, { method }) => method === "POST"
                    ? jsonResponse({}, 409)
                    : jsonResponse(decision(current.payload, current.payloadDigest,
                        { outcome: "closed", decision: "CLOSED_NOT_ACCEPTED" }), httpStatus),
            });
            assert.equal(calls.length, 1);
            assert.equal(calls[0][1], attemptCount === 1 ? STATUSES.RETRYABLE : STATUSES.MANUAL_REVIEW);
            assert.equal(calls[0][4], null);
            assert.equal(calls[0][5], null);
        }
    }
});

test("mismatched authoritative identity fails closed into manual review", async () => {
    const current = claim();
    const { calls, db } = writeRecorder(1);
    const validButForeign = decision(current.payload, current.payloadDigest, {
        applicationReference: "APP-FOREIGN",
    });
    await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        fetchImpl: async (_url, options) => options.method === "POST"
            ? jsonResponse(validButForeign)
            : jsonResponse({ success: true, outcome: "unknown", paymentReference: current.paymentReference }) });
    assert.equal(calls[0][1], STATUSES.MANUAL_REVIEW);
    assert.equal(calls[0][3], "RESPONSE_CONTRACT_MISMATCH");
});

test("temporary upstream failure reconciles unknown and schedules a bounded retry with fresh HMAC nonces", async () => {
    const current = claim();
    const { calls, db } = writeRecorder(1);
    const requests = [];
    const saved = await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        random: (min) => min, signingNow: () => 1_800_000_000_000,
        fetchImpl: async (url, options) => {
            requests.push({ path: url.pathname, method: options.method,
                nonce: options.headers["X-Indipay-Request-Nonce"] });
            return options.method === "POST"
                ? jsonResponse({ success: false, error: "temporarily_unavailable" }, 503)
                : jsonResponse({ success: true, outcome: "unknown", paymentReference: current.paymentReference });
        } });
    assert.equal(saved, true);
    assert.deepEqual(requests.map(({ method }) => method), ["POST", "GET"]);
    assert.notEqual(requests[0].nonce, requests[1].nonce);
    assert.equal(calls[0][1], STATUSES.RETRYABLE);
    assert.equal(calls[0][3], "UPSTREAM_UNAVAILABLE");
    assert.ok(calls[0][2] instanceof Date && calls[0][2] > new Date());
});

test("unsupported v1 records are excluded from delivery and retained for manual review", async () => {
    const current = claim({ contractVersion: "indipay-jaytrade-registration-confirmation-v1" });
    const { calls, db } = writeRecorder(1);
    let requests = 0;
    const saved = await deliverClaim(db, current, { destination: new URL("https://jaytrade.example"),
        env: { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-test-secret-0123456789012345" },
        fetchImpl: async () => { requests += 1; throw new Error("unsupported v1 must never be sent"); } });
    assert.equal(saved, true);
    assert.equal(requests, 0);
    assert.equal(calls[0][1], STATUSES.MANUAL_REVIEW);
    assert.equal(calls[0][3], "UNSUPPORTED_OR_INVALID_IMMUTABLE_PAYLOAD");
});
