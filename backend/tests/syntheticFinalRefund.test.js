"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { runOnce, validApproval } = require("../src/syntheticFinalRefund");

function approval() {
    const paymentReference = "CMFIN-" + randomUUID();
    return { approvalId: randomUUID(), confirmationReference: randomUUID(), refundReference: "CMREF-" + randomUUID(),
        paymentReference, originalLedgerReference: paymentReference, applicationReference: "P9I6-" + "0".repeat(32),
        customerAccount: "synthetic-owner", paymentDigest: "a".repeat(64), amountPaise: "24905",
        currency: "INR", environment: "SYNTHETIC_TEST" };
}

test("accepts exact isolated refund binding and rejects foreign scope, currency, malformed precision and evidence", () => {
    const value = approval();
    assert.equal(validApproval(value), true);
    for (const invalid of [{ currency: "USD" }, { environment: "LIVE" }, { amountPaise: "249.05" },
        { amountPaise: "9007199254740992" }, { amountPaise: "0" }, { amountPaise: 24905 },
        { originalLedgerReference: "foreign" }, { confirmationReference: "bad" }, { paymentDigest: "bad" },
        { applicationReference: "IND-real" }, { extra: true }]) {
        assert.equal(validApproval({ ...value, ...invalid }), false);
    }
});

test("production-like configuration cannot query a refund queue or write a ledger credit", async () => {
    const rejected = () => assert.fail("refund worker should fail closed before database and network access");
    assert.deepEqual(await runOnce({ $queryRaw: rejected, $transaction: rejected },
        { env: { NODE_ENV: "production", INDIPAY_SYNTHETIC_FINANCE_DECISION: "SYNTHETIC_TEST_ONLY:full-refund-and-held-settlement-v1" },
            fetchImpl: rejected }), { processed: 0, pending: 0, next: "" });
});
