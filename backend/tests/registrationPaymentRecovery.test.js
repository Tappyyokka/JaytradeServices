"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { recoverBatch } = require("../src/registrationPaymentRecovery");
const { CONTRACT_VERSION } = require("../src/registrationPaymentConfirmationWorker");

test("recovery records safe failure reasons, skips contradictory acceptance and continues past blocked rows", async () => {
    const env = {
        NODE_ENV: "development",
        INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "1",
        INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED: "1",
        INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1",
        INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64),
        INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-recovery-test-key-0123456789",
        JAYTRADE_CONFIRMATION_API_URL: "http://127.0.0.1:5000",
        INDIPAY_CONFIRMATION_TRUSTED_ORIGINS: "http://127.0.0.1:5000",
        DATABASE_URL: "postgresql://indipay_phase2_app@localhost/indipay_registration_phase2",
    };
    const now = new Date("2026-12-04T12:00:00Z");
    const candidates = [
        { id: "missing" },
        { id: "invalid", decisionEvidenceMac: "0".repeat(64) },
        { id: "unsupported", decisionEvidenceMac: "0".repeat(64), contractVersion: "v1" },
        { id: "accepted", decisionEvidence: { decision: "ACCEPTED" } },
        { id: "exhausted", attempts: 8 },
        { id: "temporary" },
    ].map((row) => ({
        paymentReference: "CMREG-12345678", contractVersion: CONTRACT_VERSION,
        payloadDigest: "b".repeat(64), decisionEvidence: { decision: "CLOSED_NOT_ACCEPTED" },
        attempts: 1, ...row,
    }));
    const writes = [];
    let current;
    let financialAttempts = 0;
    const db = {
        $queryRaw: async (sql) => {
            if (sql[0].includes("indipay_demo_guard")) return [{ allowed: true }];
            current = candidates.shift();
            return current ? [current] : [];
        },
        $queryRawUnsafe: async () => [{ database_name: "indipay_registration_phase2",
            server_address: "::1", server_port: 5432, current_role: "indipay_phase2_app", session_role: "indipay_phase2_app" }],
        $transaction: async () => {
            financialAttempts += 1;
            if (["exhausted", "temporary"].includes(current.id)) {
                throw Object.assign(new Error("synthetic database outage"), { code: "P1001" });
            }
            throw Object.assign(new Error("synthetic eligibility rejection"), { status: 409 });
        },
        $executeRaw: async (_sql, nextAttemptAt, failureClass, manualReview, outboxId, attempts) => {
            writes.push({ nextAttemptAt, failureClass, manualReview, outboxId, attempts });
        },
    };
    assert.equal(await recoverBatch(db, { env, now: () => now }), 0);
    assert.equal(financialAttempts, 5);
    assert.deepEqual(writes.map(({ failureClass, manualReview }) => [failureClass, manualReview]), [
        ["MISSING_EVIDENCE_MAC", true], ["INVALID_EVIDENCE_MAC", true],
        ["UNSUPPORTED_CONTRACT", true], ["CONTRADICTORY_ACCEPTANCE", true],
        ["RETRY_EXHAUSTED", true], ["TEMPORARY_FAILURE", false],
    ]);
    assert.equal(writes[4].outboxId, "exhausted");
    assert.equal(writes[4].attempts, 8);
    assert.equal(writes[5].nextAttemptAt, new Date(now.getTime() + 15000).toISOString());
});
