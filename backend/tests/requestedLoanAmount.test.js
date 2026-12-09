const test = require("node:test");
const assert = require("node:assert/strict");
const { validateRequestedLoanAmount, serializeApplication } = require("../src/requestedLoanAmount");
const { fingerprintSubmission, parseMultipart, DocumentInputError } = require("../src/applicationDocuments");

test("requested loan amounts convert whole rupees to exact paise at supported bounds", () => {
    for (const [rupees, paise] of [["1", "100"], ["500000", "50000000"], ["1000000", "100000000"], ["100000000", "10000000000"]]) {
        const result = validateRequestedLoanAmount("Housing Loan", rupees, "requested-loan-v1");
        assert.equal(result.paise.toString(), paise);
        assert.equal(result.canonicalRupees, rupees);
    }
});

test("new journey requires an amount and rejects noncanonical or ineligible values", () => {
    for (const value of ["0", "-1", "1.5", "1e6", "01", "100000001", 1000, true]) {
        assert.ok(validateRequestedLoanAmount("Personal Loan", value, "requested-loan-v1").error, String(value));
    }
    assert.ok(validateRequestedLoanAmount("Housing Loan", undefined, "requested-loan-v1").error);
    assert.ok(validateRequestedLoanAmount("GST Registration", "1000", "requested-loan-v1").error);
    assert.ok(validateRequestedLoanAmount("GST Registration", "1000").error);
});

test("amount-free legacy submissions remain compatible and response serialization is explicit", () => {
    assert.equal(validateRequestedLoanAmount("Housing Loan", undefined).paise, null);
    assert.equal(validateRequestedLoanAmount("GST Registration", undefined).paise, null);
    assert.equal(serializeApplication({ requestedLoanAmountPaise: 100000000n }).requestedLoanAmountPaise, "100000000");
    assert.equal(serializeApplication({ requestedLoanAmountPaise: null }).requestedLoanAmountPaise, null);
});

test("multipart application parser accepts amount fields and keeps funding allowlist separate", () => {
    const boundary = "requested-loan-test";
    const part = (name, value) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    const end = Buffer.from(`--${boundary}--\r\n`);
    const parsed = parseMultipart(Buffer.concat([part("requestedLoanAmountRupees", "1000000"), part("applicationFlowVersion", "requested-loan-v1"), end]), `multipart/form-data; boundary=${boundary}`);
    assert.equal(parsed.fields.requestedLoanAmountRupees, "1000000");
    assert.equal(parsed.fields.applicationFlowVersion, "requested-loan-v1");
    assert.throws(() => parseMultipart(Buffer.concat([part("requestedLoanAmountRupees", "1000000"), end]), `multipart/form-data; boundary=${boundary}`, { allowedFields: ["amountPaise"] }), DocumentInputError);
});

test("amount changes alter new submission fingerprints while amount-free legacy digest is unchanged", () => {
    const secret = "synthetic-test-secret";
    const docs = [];
    const base = { fullName: "Test User", service: "Housing Loan" };
    const oldFingerprint = fingerprintSubmission(base, docs, secret);
    assert.equal(fingerprintSubmission({ ...base }, docs, secret), oldFingerprint);
    assert.notEqual(
        fingerprintSubmission({ ...base, requestedLoanAmountRupees: "1000000" }, docs, secret),
        fingerprintSubmission({ ...base, requestedLoanAmountRupees: "2000000" }, docs, secret),
    );
});
