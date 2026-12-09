"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { canonicalJson } = require("../src/customerMoneyRegistration");
const { CONTRACT, enabled, jaytradeUrl, validateQuote, requestAuthorization, pay } = require("../src/finalServicePayment");
const { finalPaymentPath } = require("../src/finalServicePaymentWorker");

const secret = "synthetic-phase9j5-quote-secret-at-least-32-bytes";
const env = { NODE_ENV: "development", INDIPAY_CONFIRMATION_HMAC_SECRET: secret };
const claims = {
    contractVersion: CONTRACT, quotationId: "9a1f48bb-ae67-4b28-911a-2069ed901402",
    customerAccount: "customer-1", applicationReference: "IND-TEST-0001", registeredServiceId: "12",
    serviceName: "Synthetic Housing Service", billId: "f83a7184-e4d6-4e1d-8de0-3cbb94108ad3", billVersion: 2,
    termsVersion: "0e0fc7aa-cae3-4a3c-9f91-387421023b69", billDigest: "a".repeat(64),
    acceptanceReference: "c835c08f-6ef3-4f2e-a09b-15562997dcb8", acceptanceDigest: "b".repeat(64),
    amountPaise: "24905", currency: "INR", paymentCategory: "FINAL_SERVICE_FEE",
    issuedAt: "2026-12-07T10:00:00.000Z", expiresAt: "2026-12-07T10:05:00.000Z", environment: "SYNTHETIC_TEST",
};
function quoteFor(value = claims) {
    const signature = crypto.createHmac("sha256", secret)
        .update(`indipay-final-service-payment-quote-v1\n${crypto.createHash("sha256").update(canonicalJson(value)).digest("hex")}`).digest("hex");
    return { ...value, signature };
}

test("accepts exact customer, application, bill and paise-bound synthetic quotation", () => {
    assert.deepEqual(validateQuote(quoteFor(), { userId: claims.customerAccount, applicationId: claims.applicationReference,
        now: Date.parse("2026-12-07T10:01:00Z"), env }), claims);
});

test("rejects modified amount, customer, bill, currency, environment and signature", () => {
    for (const [key, value] of [["amountPaise", "24906"], ["customerAccount", "customer-2"],
        ["billId", "e83a7184-e4d6-4e1d-8de0-3cbb94108ad3"], ["currency", "USD"], ["environment", "PRODUCTION"]]) {
        const altered = { ...quoteFor(), [key]: value };
        assert.throws(() => validateQuote(altered, { userId: claims.customerAccount,
            applicationId: claims.applicationReference, now: Date.parse("2026-12-07T10:01:00Z"), env }));
    }
    assert.throws(() => validateQuote({ ...quoteFor(), signature: "0".repeat(64) }, { userId: claims.customerAccount,
        applicationId: claims.applicationReference, now: Date.parse("2026-12-07T10:01:00Z"), env }));
});

test("rejects expired and overlong quotations", () => {
    const quote = quoteFor();
    assert.throws(() => validateQuote(quote, { userId: claims.customerAccount,
        applicationId: claims.applicationReference, now: Date.parse("2026-12-07T10:05:01Z"), env }));
    assert.throws(() => validateQuote(quote, { userId: "another-customer",
        applicationId: claims.applicationReference, now: Date.parse("2026-12-07T10:01:00Z"), env }));
});

test("Indipay authorization and worker URLs match Jaytrade processing routes", () => {
    const envWithTarget = { ...env, JAYTRADE_STATUS_API_URL: "http://127.0.0.1:5000/api/integrations/indipay/leads",
        INDIPAY_API_KEY: "synthetic-api-key" };
    const expected = "/api/integrations/indipay/leads/IND-TEST-0001/payments/CMREG-0123456789abcdefabcd/processing/final-service-payment/authorization";
    const generated = jaytradeUrl("IND-TEST-0001", "CMREG-0123456789abcdefabcd", "authorization", envWithTarget);
    assert.equal(generated.url.pathname, expected);
    assert.equal(finalPaymentPath("IND-TEST-0001", "CMREG-0123456789abcdefabcd", "authorization"), expected);
    assert.equal(finalPaymentPath("IND-TEST-0001", "CMREG-0123456789abcdefabcd", "confirmations"), expected.replace("authorization", "confirmations"));
    assert.equal(finalPaymentPath("IND-TEST-0001", "CMREG-0123456789abcdefabcd", "reconciliation/CMFIN-0123456789abcdefabcd"),
        expected.replace("authorization", "reconciliation/CMFIN-0123456789abcdefabcd"));
});

test("normal-local and manual modes fail closed before any quote or debit query", async () => {
    const noDatabase = new Proxy({}, { get() { throw new Error("database should not be accessed"); } });
    for (const rejectedEnv of [
        { ...env, MANUAL_FINANCIAL_TEST_MODE: "1", INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "1" },
        { ...env, NODE_ENV: "production", INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "1" },
        { ...env, INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "0" },
    ]) {
        assert.equal(await enabled(noDatabase, rejectedEnv), false);
        await assert.rejects(requestAuthorization({ db: noDatabase, userId: "customer-1", applicationId: "IND-TEST-0001",
            registrationPaymentReference: "CMREG-0123456789abcdefabcd", bill: {}, env: rejectedEnv }));
        await assert.rejects(pay({ db: noDatabase, userId: "customer-1", applicationId: "IND-TEST-0001",
            registrationPaymentReference: "CMREG-0123456789abcdefabcd", quote: quoteFor(), idempotencyKey: "FINALPAY:test-key-0001",
            confirmed: true, env: rejectedEnv }));
    }
});
