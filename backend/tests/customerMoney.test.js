const assert = require("node:assert/strict");
const { test } = require("node:test");
const { validateEntry } = require("../src/customerMoney");

const base = Object.freeze({
    userId: "synthetic-user",
    type: "VERIFIED_CREDIT",
    direction: "CREDIT",
    amountPaise: 250,
    sourceOperation: "wallet_credit_request",
    sourceRecordId: "synthetic-request-1",
    reference: "PHASE9B:UNIT:0001",
    idempotencyKey: "PHASE9B:UNIT:IDEMPOTENCY:0001",
    actorUserId: "synthetic-finance-actor",
});

test("Customer Money accepts integer paise and fixes funding classification to verified funds", () => {
    const entry = validateEntry(base);
    assert.equal(entry.amountPaise, 250n);
    assert.equal(entry.fundingClassification, "VERIFIED_CUSTOMER_FUNDS");
    assert.equal(entry.direction, "CREDIT");
});

test("Customer Money rejects floating, zero, negative, unsafe and protected non-cash amounts", () => {
    for (const amountPaise of [1.2, 0, -1, Number.MAX_SAFE_INTEGER + 1, "250"]) {
        assert.throws(() => validateEntry({ ...base, amountPaise }), { status: 422 });
    }
    assert.throws(() => validateEntry({ ...base, type: "PROMOTIONAL_CREDIT" }), { status: 422 });
    assert.throws(() => validateEntry({ ...base, direction: "DEBIT" }), { status: 422 });
    assert.throws(() => validateEntry({ ...base, sourceOperation: "registration_payment" }), { status: 422 });
});

test("registration and service billing are debit-only and adjustments require explicit classification", () => {
    for (const [type, sourceOperation] of [
        ["REGISTRATION_PAYMENT", "registration_payment"],
        ["SERVICE_BILL_PAYMENT", "service_bill_payment"],
    ]) {
        const entry = validateEntry({ ...base, type, direction: "DEBIT", sourceOperation });
        assert.equal(entry.fundingClassification, "VERIFIED_CUSTOMER_FUNDS");
    }
    assert.throws(() => validateEntry({ ...base, type: "REGISTRATION_PAYMENT", direction: "CREDIT", sourceOperation: "registration_payment" }), { status: 422 });
    assert.throws(() => validateEntry({ ...base, type: "COMPENSATING_ADJUSTMENT", direction: "CREDIT", sourceOperation: "compensating_adjustment", actorUserId: null, reversalOfId: "source-row" }), { status: 422 });
});
