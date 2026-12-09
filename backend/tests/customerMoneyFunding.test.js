const assert = require("node:assert/strict");
const test = require("node:test");
const { activeFundingInstructions, isFinanceReviewer, parseInstructions, validateFundingFields } = require("../src/customerMoneyFunding");

const secret = "synthetic-phase9cd-secret-with-at-least-32-characters";
const config = { mode: "SYNTHETIC_TEST", testOnly: true, id: "synthetic-phase9cd", version: "v1",
    sourceScope: "synthetic-phase9cd-account", methods: [{ id: "synthetic-transfer", label: "Synthetic transfer",
        destinationLabel: "Test only", destination: "No payment account exists. Do not transfer money.",
        instructions: ["Use synthetic references only; no real transfer of money."] }] };
const env = { NODE_ENV: "development", JWT_SECRET: secret, CUSTOMER_MONEY_FUNDING_TEST_MODE: "1",
    CUSTOMER_MONEY_FUNDING_LIVE: "0", INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64),
    INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify(config) };

test("funding instructions fail closed unless isolated synthetic mode and authorized instructions are present", async () => {
    assert.deepEqual(await activeFundingInstructions({ $queryRaw: async () => [{ allowed: true }] }, {}), {
        enabled: false, mode: "DISABLED", methods: [],
        message: "Customer Money funding requests are unavailable until an authorized test configuration is enabled.",
    });
    const live = await activeFundingInstructions({ $queryRaw: async () => [{ allowed: true }] }, { ...env, CUSTOMER_MONEY_FUNDING_LIVE: "1" });
    assert.equal(live.enabled, false);
    const noSecret = await activeFundingInstructions({ $queryRaw: async () => [{ allowed: true }] }, { ...env, JWT_SECRET: "short" });
    assert.equal(noSecret.enabled, false);
    const noGuard = await activeFundingInstructions({ $queryRaw: async () => [{ allowed: false }] }, env);
    assert.equal(noGuard.enabled, false);
    const enabled = await activeFundingInstructions({ $queryRaw: async () => [{ allowed: true }] }, env);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.methods[0].destination, "No payment account exists. Do not transfer money.");
    assert.equal(Object.hasOwn(enabled, "sourceScope"), true, "the internal helper retains scope; API route removes it");
});

test("payment instructions reject live or customer-controlled destinations", () => {
    assert.equal(parseInstructions({ INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify({ ...config,
        methods: [{ ...config.methods[0], destination: "pay@example.com" }] }) }), null);
    assert.equal(parseInstructions({ INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify({ ...config,
        methods: [{ ...config.methods[0], instructions: ["Transfer to this personal account"] }] }) }), null);
    assert.ok(parseInstructions({ INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify(config) }));
});

test("funding fields enforce paise range, configured method, instruction version and idempotency", () => {
    const parsed = parseInstructions({ INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify(config) });
    const valid = { amountPaise: "100", paymentMethod: "synthetic-transfer",
        customerTransactionReference: "SYNTH-123456", paymentInstructionVersion: "v1" };
    assert.equal(validateFundingFields(valid, parsed, "submission-key-123").amountPaise, 100n);
    for (const amountPaise of ["99", "10000001", "1.00", "-1", ""])
        assert.throws(() => validateFundingFields({ ...valid, amountPaise }, parsed, "submission-key-123"), { status: 422 });
    assert.throws(() => validateFundingFields({ ...valid, paymentMethod: "other" }, parsed, "submission-key-123"), { status: 422 });
    assert.throws(() => validateFundingFields({ ...valid, paymentInstructionVersion: "stale" }, parsed, "submission-key-123"), { status: 409 });
    assert.throws(() => validateFundingFields({ ...valid, customerTransactionReference: "tiny" }, parsed, "submission-key-123"), { status: 422 });
    assert.throws(() => validateFundingFields(valid, parsed, "bad"), { status: 422 });
});

test("finance review is limited to finance write permission and the Super Admin", () => {
    assert.equal(isFinanceReviewer({ role: "ADMIN", adminRole: "FINANCE" }), true);
    assert.equal(isFinanceReviewer({ role: "ADMIN", adminRole: null }), true);
    assert.equal(isFinanceReviewer({ role: "ADMIN", adminRole: "SUPER" }), true);
    for (const user of [{ role: "ADMIN", adminRole: "AUDITOR" },
        { role: "CUSTOMER", adminRole: "FINANCE" }, null]) assert.equal(isFinanceReviewer(user), false);
});
