const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { parse } = require("dotenv");
const { Client } = require("pg");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const envPath = path.join(__dirname, "../.env.phase2.local");
const isolated = parse(fs.readFileSync(envPath));
const configured = new URL(isolated.INDIPAY_DEMO_DATABASE_URL || "http://invalid");
if (configured.pathname !== "/indipay_registration_phase2" || configured.username !== "indipay_phase2_app" ||
    !["localhost", "127.0.0.1", "::1"].includes(configured.hostname.replace(/^\[|\]$/g, "")) ||
    process.env.NODE_ENV === "production" || process.env.RENDER) throw new Error("Unsafe Indipay funding test target.");

const origin = "http://localhost:5173";
const scope = "synthetic-phase9cd-account";
const instruction = { id: "synthetic-phase9cd", version: "test-v1", sourceScope: scope };
let app, db, privateRoot;

async function verifyDatabaseBeforeImport() {
  const client = new Client({ connectionString: isolated.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const identity = await client.query("SELECT current_database(), inet_server_addr()::text, inet_server_port()");
    const row = identity.rows[0];
    const address = row.inet_server_addr?.split("/")[0];
    if (row.current_database !== "indipay_registration_phase2" || !address || !["127.0.0.1", "::1"].includes(address) || row.inet_server_port !== 5432)
      throw new Error("Connected Indipay funding test identity mismatch.");
    const migration = await client.query("SELECT finished_at FROM \"_prisma_migrations\" WHERE migration_name=$1 AND rolled_back_at IS NULL", ["20261202140000_customer_money_funding_requests"]);
    if (!migration.rowCount || !migration.rows[0].finished_at) throw new Error("Phase 9C–9D migration is not applied to the isolated Indipay database.");
    console.log("Guard passed: indipay_registration_phase2 identity and Phase 9C–9D migration verified before app import.");
  } finally { await client.end(); }
}

function pngFixture(color = 8) {
  const crc32 = (buffer) => {
    let crc = 0xffffffff;
    for (const byte of buffer) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const name = Buffer.from(type); const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(Buffer.concat([name, data])));
    return Buffer.concat([size, name, data, sum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", header),
    chunk("IDAT", require("node:zlib").deflateSync(Buffer.from([0, 255, color, 12, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

test("Customer Money funding submit, private proof, finance approval, rejection, races and audit are isolated", async (t) => {
  await verifyDatabaseBeforeImport();
  Object.assign(process.env, {
    NODE_ENV: "development", DATABASE_URL: isolated.INDIPAY_DEMO_DATABASE_URL,
    JWT_SECRET: isolated.JWT_SECRET, INDIPAY_REGISTRATION_DEMO_ISOLATION: isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION,
    INDIPAY_REGISTRATION_DEMO: "0", INDIPAY_DURABLE_DELIVERY: "1", INDIPAY_SUPERSTORE_CHECKOUT_DEMO: "0",
    CUSTOMER_MONEY_FUNDING_TEST_MODE: "1", CUSTOMER_MONEY_FUNDING_LIVE: "0", CUSTOMER_MONEY_SYNTHETIC_SCAN_RESULT: "CLEAN",
    INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify({ mode: "SYNTHETIC_TEST", testOnly: true,
      id: instruction.id, version: instruction.version, sourceScope: scope,
      methods: [{ id: "synthetic-transfer", label: "Synthetic transfer", destinationLabel: "Test only",
        destination: "No payment account exists. Do not transfer money.", instructions: ["Use synthetic references only; no real transfer of money."] }] }),
  });
  delete process.env.INDIPAY_DOCUMENT_SCANNER;
  privateRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "indipay-phase9cd-private-"));
  process.env.INDIPAY_PRIVATE_DOCUMENTS_DIR = privateRoot;
  db = require("../src/config/prisma");
  app = require("../server");
  const service = require("../src/customerMoney");
  const funding = require("../src/customerMoneyFunding");
  const listener = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  const userIds = [];
  const sessionIds = [];
  const requestIds = [];
  const verificationIds = [];
  const rateKeys = [];
  const passwordHash = require("bcryptjs").hashSync("Synthetic-phase9cd-password", 4);
  const storedProofKeys = [];

  async function createUser(role = "CUSTOMER", adminRole = null, isActive = true) {
    const user = await db.user.create({ data: { name: "Synthetic Phase 9CD", email: `p9cd-${crypto.randomUUID()}@example.invalid`,
      password: passwordHash, role, adminRole, isActive } });
    userIds.push(user.id); return user;
  }
  async function cookieFor(user) {
    const sid = crypto.randomUUID();
    await db.authSession.create({ data: { id: sid, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
    sessionIds.push(sid);
    return `indipay_token=${jwt.sign({ userId: user.id, sid }, process.env.JWT_SECRET, { expiresIn: "1h", algorithm: "HS256" })}`;
  }
  async function csrfFor(cookie) {
    const response = await fetch(base + "/api/auth/csrf", { headers: { Origin: origin, Cookie: cookie } });
    if (!response.ok) throw new Error(`CSRF token failed (${response.status}).`);
    return (await response.json()).csrfToken;
  }
  async function call(pathname, { cookie = "", method = "GET", body, csrf = false, headers = {} } = {}) {
    const requestHeaders = { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...headers };
    let requestBody = body;
    if (body instanceof FormData) { /* Fetch sets the multipart boundary. */ }
    else if (body !== undefined) { requestHeaders["Content-Type"] = "application/json"; requestBody = JSON.stringify(body); }
    if (csrf) requestHeaders["X-CSRF-Token"] = await csrfFor(cookie);
    const response = await fetch(base + pathname, { method, headers: requestHeaders, ...(requestBody !== undefined ? { body: requestBody } : {}) });
    const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    return { response, data, status: response.status };
  }
  function submitRateKey(userId) {
    const keySecret = process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET;
    const namespace = crypto.createHmac("sha256", keySecret).update("8:900000").digest("hex").slice(0, 16);
    return crypto.createHmac("sha256", keySecret).update(`${namespace}:${userId}`).digest("hex");
  }
  async function clearSubmitLimit(cookie) {
    const userId = jwt.decode(cookie.slice("indipay_token=".length))?.userId;
    const key = submitRateKey(userId);
    if (!rateKeys.includes(key)) rateKeys.push(key);
    await db.rateLimitCounter.deleteMany({ where: { key } });
  }
  async function submit(userCookie, { amountPaise = 2500, reference = `CUST-${crypto.randomUUID().slice(0, 18).toUpperCase()}`,
      key = `P9CD-KEY-${crypto.randomUUID()}`, contents = pngFixture(), extraFields = {} } = {}) {
    await clearSubmitLimit(userCookie);
    const fields = { amountPaise: String(amountPaise), paymentMethod: "synthetic-transfer",
      customerTransactionReference: reference, paymentInstructionVersion: instruction.version, ...extraFields };
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    form.append("proof", new Blob([contents], { type: "image/png" }), "synthetic-proof.png");
    const result = await call("/api/customer-money/funding-requests", { cookie: userCookie, method: "POST", csrf: true,
      headers: { "Idempotency-Key": key }, body: form });
    if (result.data?.request?.id) requestIds.push(result.data.request.id);
    return result;
  }
  async function mockVerification(externalReference, amountPaise = 2500) {
    const row = await db.customerMoneyMockVerificationRecord.create({ data: { paymentSourceScope: scope,
      externalReference, amountPaise: BigInt(amountPaise), source: "SYNTHETIC_SETTLEMENT_RECORD",
      evidenceDigest: crypto.createHash("sha256").update(`mock:${externalReference}:${amountPaise}`).digest("hex") } });
    verificationIds.push(row.id); return row;
  }
  async function financeDecision(financeCookie, id, decision, fields = {}) {
    return call(`/api/admin-centre/funding-requests/${encodeURIComponent(id)}/${decision}`, { cookie: financeCookie,
      method: "POST", csrf: true, headers: { "X-Indipay-Admin": "1" },
      body: { confirmed: true, remarks: decision === "reject" ? "Synthetic rejection reason" : "Synthetic exact match review", ...fields } });
  }

  try {
    const customerA = await createUser(); const customerB = await createUser();
    const finance = await createUser("ADMIN", "FINANCE"); const superAdmin = await createUser("ADMIN", null);
    const support = await createUser("ADMIN", "SUPPORT");
    const inactive = await createUser("CUSTOMER", null, false);
    await db.customerMoneyAccount.create({ data: { userId: customerA.id } });
    await db.customerMoneyAccount.create({ data: { userId: customerB.id } });
    const cookieA = await cookieFor(customerA); const cookieB = await cookieFor(customerB);
    const financeCookie = await cookieFor(finance); const superCookie = await cookieFor(superAdmin);
    const supportCookie = await cookieFor(support);
    const inactiveCookie = await cookieFor(inactive);

    await t.test("instructions are authenticated, synthetic only, and disabled without authorization", async () => {
      assert.equal((await call("/api/customer-money/funding/instructions")).status, 401);
      const instructions = await call("/api/customer-money/funding/instructions", { cookie: cookieA });
      assert.equal(instructions.status, 200); assert.equal(instructions.data.enabled, true);
      assert.equal(Object.hasOwn(instructions.data, "sourceScope"), false);
      assert.equal(instructions.data.methods[0].destination, "No payment account exists. Do not transfer money.");
      process.env.CUSTOMER_MONEY_FUNDING_TEST_MODE = "0";
      assert.equal((await call("/api/customer-money/funding/instructions", { cookie: cookieA })).data.enabled, false);
      const disabled = await submit(cookieA);
      assert.equal(disabled.status, 404);
      process.env.CUSTOMER_MONEY_FUNDING_TEST_MODE = "1";
      assert.equal((await call("/api/customer-money/funding/instructions", { cookie: inactiveCookie })).status, 401);
    });

    await t.test("CSRF, ownership and strict multipart fields protect submission and private proof", async () => {
      const noCsrf = await call("/api/customer-money/funding-requests", { cookie: cookieA, method: "POST", body: {} });
      assert.equal(noCsrf.status, 403);
      const tampered = await submit(cookieA, { extraFields: { userId: customerB.id, status: "APPROVED" } });
      assert.equal(tampered.status, 422);
      const fakeFile = await submit(cookieA, { contents: Buffer.from("not a png") });
      assert.equal(fakeFile.status, 422);
      const created = await submit(cookieA);
      assert.equal(created.status, 201); assert.equal(created.data.request.status, "PENDING");
      assert.equal(created.data.request.requestedAmountPaise, 2500);
      assert.equal(created.data.request.proof.securityStatus, "CLEAN");
      const pendingId = created.data.request.id;
      const superSession = await call("/api/admin-centre/session", { cookie: superCookie });
      assert.equal(superSession.status, 200); assert.equal(superSession.data.role, "SUPER");
      assert.ok(superSession.data.sections.includes("fundingRequests"));
      assert.equal(superSession.data.customerMoneyFunding, true);
      const superQueue = await call("/api/admin-centre/funding-requests?status=PENDING", { cookie: superCookie });
      assert.equal(superQueue.status, 200);
      assert.ok(superQueue.data.rows.some((row) => row.id === pendingId));
      const overview = await call("/api/admin-centre/dashboard", { cookie: superCookie });
      assert.equal(overview.status, 200);
      assert.equal(overview.data.metrics.find(({ label }) => label === "Pending genuine Customer Money requests")?.value,
        await db.customerMoneyFundingRequest.count({ where: { status: "PENDING" } }));
      assert.equal((await call("/api/admin-centre/funding-requests?status=PENDING", { cookie: supportCookie })).status, 403);
      const before = await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } });
      assert.equal(before.balancePaise, 0n);
      const ownProof = await call(`/api/customer-money/funding-requests/${pendingId}/proof`, { cookie: cookieA });
      assert.equal(ownProof.status, 200); assert.equal(ownProof.response.headers.get("content-type"), "image/png");
      await ownProof.response.arrayBuffer();
      const foreignProof = await call(`/api/customer-money/funding-requests/${pendingId}/proof`, { cookie: cookieB });
      assert.equal(foreignProof.status, 404);
      assert.equal((await call(`/api/customer-money/funding-requests/${pendingId}/proof`)).status, 401);
      const financeProof = await call(`/api/customer-money/funding-requests/${pendingId}/proof`, { cookie: financeCookie });
      assert.equal(financeProof.status, 200);
      await financeProof.response.arrayBuffer();
      assert.equal((await call(`/api/customer-money/funding-requests/${pendingId}/proof`, { cookie: supportCookie })).status, 404);
      assert.ok(await db.customerMoneyFundingAudit.count({ where: { requestId: pendingId, action: "PROOF_ACCESSED" } }) >= 2);
      assert.equal((await call(`/api/customer-money/funding-requests?cursor=${encodeURIComponent(pendingId)}`, { cookie: cookieB })).status, 404);
    });

    await t.test("submission retries are idempotent; duplicate references and invalid amounts do not create credits", async () => {
      const sameRef = `CUST-${crypto.randomUUID().slice(0, 18).toUpperCase()}`;
      const key = `P9CD-KEY-${crypto.randomUUID()}`;
      const first = await submit(cookieA, { reference: sameRef, key });
      assert.equal(first.status, 201);
      const retry = await submit(cookieA, { reference: sameRef, key });
      assert.equal(retry.status, 200); assert.equal(retry.data.replayed, true);
      assert.equal(await db.customerMoneyFundingRequest.count({ where: { userId: customerA.id, customerTransactionReference: sameRef } }), 1);
      assert.equal(await db.customerMoneyFundingNotification.count({ where: { requestId: first.data.request.id, event: "SUBMITTED" } }), 1);
      const duplicate = await submit(cookieB, { reference: sameRef });
      assert.equal(duplicate.status, 409);
      const invalidAmount = await submit(cookieA, { amountPaise: 0 });
      assert.equal(invalidAmount.status, 422);
    });

    await t.test("Finance-only authorization and independent verification enforce approval", async () => {
      const pending = await submit(cookieA); assert.equal(pending.status, 201);
      const id = pending.data.request.id;
      await assert.rejects(funding.decideFundingRequest(db, { id, reviewerId: customerA.id, decision: "REJECTED",
        remarks: "Attempted self review" }, null), { status: 403 });
      assert.equal((await call("/api/admin-centre/funding-requests", { cookie: supportCookie })).status, 403);
      assert.equal((await call("/api/admin-centre/funding-requests", { cookie: cookieA })).status, 403);
      assert.equal((await call(`/api/admin-centre/funding-requests/${id}`, { cookie: financeCookie })).status, 200);
      const noCsrf = await call(`/api/admin-centre/funding-requests/${id}/approve`, { cookie: financeCookie,
        method: "POST", headers: { "X-Indipay-Admin": "1" }, body: { confirmed: true, remarks: "Test request", verifiedExternalReference: "VERIFY-123456", verifiedAmountPaise: 2500 } });
      assert.equal(noCsrf.status, 403);
      const absentVerification = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: "VERIFY-123456", verifiedAmountPaise: 2500 });
      assert.equal(absentVerification.status, 409);
      const noCredit = await db.customerMoneyFundingRequest.findUnique({ where: { id } });
      assert.equal(noCredit.status, "PENDING"); assert.equal(noCredit.ledgerEntryId, null);
      const mockRef = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(mockRef, 2500);
      const wrongAmount = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: mockRef, verifiedAmountPaise: 2499 });
      assert.equal(wrongAmount.status, 409);
      const otherRef = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(otherRef, 3000);
      const wrongEvidenceAmount = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: otherRef, verifiedAmountPaise: 2500 });
      assert.equal(wrongEvidenceAmount.status, 409);
      const balanceBefore = (await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise;
      assert.equal(balanceBefore, 0n);
    });

    await t.test("manual financial mode records typed synthetic evidence and approves atomically", async () => {
      const manualCustomer = await createUser();
      await db.customerMoneyAccount.create({ data: { userId: manualCustomer.id } });
      const manualCookie = await cookieFor(manualCustomer);
      const pending = await submit(manualCookie);
      assert.equal(pending.status, 201);
      const id = pending.data.request.id;
      const reference = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      const originalManualMode = process.env.MANUAL_FINANCIAL_TEST_MODE;
      try {
        process.env.MANUAL_FINANCIAL_TEST_MODE = "1";
        const result = await funding.decideFundingRequest(db, {
          id, reviewerId: finance.id, decision: "APPROVED", verifiedExternalReference: reference,
          verifiedAmountPaise: 2500, remarks: "Synthetic manual mode regression approval",
        }, instruction);
        assert.equal(result.replayed, false);
        assert.equal(result.request.status, "APPROVED");
        assert.equal(result.request.verifiedAmountPaise, 2500n);
        assert.equal(result.request.verifiedExternalReference, reference);
        const verification = await db.customerMoneyMockVerificationRecord.findUnique({
          where: { id: result.request.verificationRecordId },
        });
        verificationIds.push(verification.id);
        assert.equal(verification.paymentSourceScope, scope);
        assert.equal(verification.externalReference, reference);
        assert.equal(verification.amountPaise, 2500n);
        assert.equal(verification.source, "SYNTHETIC_SETTLEMENT_RECORD");
        assert.match(verification.evidenceDigest, /^[a-f0-9]{64}$/);
        assert.equal(await db.customerMoneyFundingAudit.count({ where: {
          requestId: id, action: "SYNTHETIC_VERIFICATION_CREATED", actorUserId: finance.id,
        } }), 1);
        const approvalAudit = await db.customerMoneyFundingAudit.findFirst({
          where: { requestId: id, action: "REQUEST_APPROVED" },
        });
        assert.equal(approvalAudit.details.verificationRecordId, verification.id);
        assert.equal(approvalAudit.details.verificationSource, "SYNTHETIC_SETTLEMENT_RECORD");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: {
          sourceOperation: "customer_money_funding", sourceRecordId: id,
        } }), 1);
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: manualCustomer.id } })).balancePaise, 2500n);
        const replay = await funding.decideFundingRequest(db, {
          id, reviewerId: finance.id, decision: "APPROVED", verifiedExternalReference: reference,
          verifiedAmountPaise: 2500, remarks: "Synthetic manual mode regression approval",
        }, instruction);
        assert.equal(replay.replayed, true);
        assert.equal(await db.customerMoneyMockVerificationRecord.count({ where: {
          paymentSourceScope: scope, externalReference: reference,
        } }), 1);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: {
          sourceOperation: "customer_money_funding", sourceRecordId: id,
        } }), 1);
      } finally {
        if (originalManualMode === undefined) delete process.env.MANUAL_FINANCIAL_TEST_MODE;
        else process.env.MANUAL_FINANCIAL_TEST_MODE = originalManualMode;
      }
    });

    await t.test("late approval failure rolls back ledger, account, status and audit atomically", async () => {
      const pending = await submit(cookieA); const id = pending.data.request.id;
      const ref = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(ref, 2500);
      await db.customerMoneyFundingNotification.create({ data: { requestId: id, userId: customerA.id, event: "APPROVED" } });
      const failed = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: ref, verifiedAmountPaise: 2500 });
      assert.equal(failed.status, 409);
      assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise, 0n);
      const row = await db.customerMoneyFundingRequest.findUnique({ where: { id } });
      assert.equal(row.status, "PENDING"); assert.equal(row.ledgerEntryId, null);
      assert.equal(await db.customerMoneyLedgerEntry.count({ where: { sourceOperation: "customer_money_funding", sourceRecordId: id } }), 0);
      assert.equal(await db.customerMoneyFundingAudit.count({ where: { requestId: id, action: "REQUEST_APPROVED" } }), 0);
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('indipay.test_fixture_cleanup_token', ${process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
        await tx.customerMoneyFundingNotification.deleteMany({ where: { requestId: id, event: "APPROVED" } });
      });
    });

    await t.test("approval credits exactly once, preserves submitted evidence, rejects duplicate settlement references and protects ledger history", async () => {
      const pending = await submit(cookieA); const id = pending.data.request.id;
      const proofBefore = await db.customerMoneyFundingProof.findUnique({ where: { requestId: id } });
      const verifyRef = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(verifyRef, 2500);
      const approved = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 });
      assert.equal(approved.status, 200); assert.equal(approved.data.replayed, false);
      const repeated = await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 });
      assert.equal(repeated.status, 200); assert.equal(repeated.data.replayed, true);
      const account = await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } });
      assert.equal(account.balancePaise, 2500n);
      const row = await db.customerMoneyFundingRequest.findUnique({ where: { id }, include: { proof: true } });
      assert.equal(row.status, "APPROVED"); assert.equal(row.verifiedAmountPaise, 2500n);
      assert.equal(row.customerTransactionReference, pending.data.request.customerTransactionReference);
      assert.equal(row.proof.sha256, proofBefore.sha256); assert.equal(row.proof.storageKey, proofBefore.storageKey);
      const proofPath = path.join(privateRoot, `${row.proof.storageKey}.blob`);
      const corrupted = await fsp.readFile(proofPath); corrupted[corrupted.length - 1] ^= 1;
      await fsp.writeFile(proofPath, corrupted);
      const tamperedProof = await call(`/api/customer-money/funding-requests/${id}/proof`, { cookie: cookieA });
      assert.equal(tamperedProof.status, 503, "tampered private proof bytes must not be served");
      const ledger = await db.customerMoneyLedgerEntry.findMany({ where: { sourceOperation: "customer_money_funding", sourceRecordId: id } });
      assert.equal(ledger.length, 1); assert.equal(ledger[0].amountPaise, 2500n);
      const reconciled = await service.reconcileCustomerMoneyAccount(db, customerA.id); assert.equal(reconciled.matched, true);
      const summary = await service.customerMoneySummary(db, customerA.id);
      assert.equal(summary.availablePaise, 2500); assert.equal(summary.transactions[0].reference, `CMF:${id}`);
      assert.equal(await db.customerMoneyFundingNotification.count({ where: { requestId: id, event: "APPROVED" } }), 1);
      const notices = await call("/api/marketplace/notifications", { cookie: cookieA });
      assert.equal(notices.status, 200);
      assert.equal(notices.data.events.some((event) => event.title === "Customer Money funding request approved"), true);
      const foreignPending = await submit(cookieB);
      assert.equal(foreignPending.status, 201);
      const reusedSettlement = await financeDecision(financeCookie, foreignPending.data.request.id, "approve",
        { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 });
      assert.equal(reusedSettlement.status, 409, "one settlement reference cannot fund a second customer's request");
      assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customerB.id } })).balancePaise, 0n);
      await assert.rejects(db.customerMoneyLedgerEntry.updateMany({ where: { id: ledger[0].id }, data: { amountPaise: 999n } }));
      await assert.rejects(db.customerMoneyLedgerEntry.deleteMany({ where: { id: ledger[0].id } }));
      await assert.rejects(db.$executeRawUnsafe('TRUNCATE TABLE "CustomerMoneyLedgerEntry"'));
      await assert.rejects(db.customerMoneyFundingProof.update({ where: { requestId: id }, data: { originalFilename: "changed.png" } }));
      await assert.rejects(db.customerMoneyFundingAudit.updateMany({ where: { requestId: id }, data: { actorType: "system" } }));
      await assert.rejects(db.customerMoneyFundingRequest.update({ where: { id }, data: { rejectionReason: "overwrite" } }));
      await assert.rejects(db.customerMoneyFundingNotification.deleteMany({ where: { requestId: id, event: "APPROVED" } }));
    });

    await t.test("rejection leaves the balance untouched and terminal requests cannot be reversed", async () => {
      const pending = await submit(cookieB); const id = pending.data.request.id;
      const balanceBefore = (await db.customerMoneyAccount.findUnique({ where: { userId: customerB.id } })).balancePaise;
      const rejected = await financeDecision(financeCookie, id, "reject");
      assert.equal(rejected.status, 200); assert.equal(rejected.data.request.status, "REJECTED");
      assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customerB.id } })).balancePaise, balanceBefore);
      assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customerB.id } }), 0);
      assert.equal((await financeDecision(financeCookie, id, "reject")).data.replayed, true);
      assert.equal((await financeDecision(financeCookie, id, "approve", { verifiedExternalReference: "VERIFY-REJECT-123", verifiedAmountPaise: 2500 })).status, 409);
      assert.equal(await db.customerMoneyFundingNotification.count({ where: { requestId: id, event: "REJECTED" } }), 1);
    });

    await t.test("concurrent identical submissions and finance decisions remain idempotent", async () => {
      const ref = `CUST-${crypto.randomUUID().slice(0, 18).toUpperCase()}`;
      const key = `P9CD-KEY-${crypto.randomUUID()}`;
      const posts = await Promise.all([submit(cookieA, { reference: ref, key }), submit(cookieA, { reference: ref, key })]);
      assert.ok(posts.every((result) => [200, 201].includes(result.status)));
      const requestId = posts[0].data.request.id;
      assert.equal(posts[1].data.request.id, requestId);
      assert.equal(await db.customerMoneyFundingRequest.count({ where: { id: requestId } }), 1);
      const verifyRef = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(verifyRef, 2500);
      const decisions = await Promise.all([financeDecision(financeCookie, requestId, "approve", { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 }),
        financeDecision(financeCookie, requestId, "approve", { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 })]);
      assert.ok(decisions.every((result) => result.status === 200));
      assert.equal(await db.customerMoneyLedgerEntry.count({ where: { sourceOperation: "customer_money_funding", sourceRecordId: requestId } }), 1);
    });

    await t.test("competing approval and rejection produce only one terminal decision", async () => {
      const pending = await submit(cookieA); const id = pending.data.request.id;
      const verifyRef = `VERIFY-${crypto.randomUUID().slice(0, 16).toUpperCase()}`;
      await mockVerification(verifyRef, 2500);
      const [approve, reject] = await Promise.all([
        financeDecision(financeCookie, id, "approve", { verifiedExternalReference: verifyRef, verifiedAmountPaise: 2500 }),
        financeDecision(financeCookie, id, "reject"),
      ]);
      assert.equal([approve, reject].filter((result) => result.status === 200).length, 1);
      assert.equal([approve, reject].filter((result) => result.status === 409).length, 1);
      const final = await db.customerMoneyFundingRequest.findUnique({ where: { id } });
      assert.ok(["APPROVED", "REJECTED"].includes(final.status));
      assert.equal(await db.customerMoneyFundingNotification.count({ where: { requestId: id, event: { in: ["APPROVED", "REJECTED"] } } }), 1);
      assert.equal(await db.customerMoneyLedgerEntry.count({ where: { sourceOperation: "customer_money_funding", sourceRecordId: id } }), final.status === "APPROVED" ? 1 : 0);
    });

    await t.test("private access and shared request limits require an active authenticated customer", async () => {
      const rateUser = await createUser(); const rateCookie = await cookieFor(rateUser);
      rateKeys.push(submitRateKey(rateUser.id));
      const csrf = await csrfFor(rateCookie);
      const results = [];
      for (let i = 0; i < 9; i += 1) {
        const response = await fetch(base + "/api/customer-money/funding-requests", { method: "POST",
          headers: { Origin: origin, Cookie: rateCookie, "X-CSRF-Token": csrf }, body: "" });
        results.push(response.status);
      }
      assert.equal(results.filter((status) => status === 429).length, 1);
      assert.equal(results.filter((status) => status === 415).length, 8);
    });
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    const proofs = await db.customerMoneyFundingProof.findMany({ where: { request: { userId: { in: userIds } } }, select: { storageKey: true } });
    for (const proof of proofs) storedProofKeys.push(proof.storageKey);
    const { getDocumentStorage } = require("../src/privateApplicationDocumentStorage");
    const storage = getDocumentStorage();
    for (const key of storedProofKeys) await storage.remove(key).catch(() => {});
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('indipay.test_fixture_cleanup_token', ${process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
      await tx.customerMoneyFundingAudit.deleteMany({ where: { request: { userId: { in: userIds } } } });
      await tx.customerMoneyFundingNotification.deleteMany({ where: { request: { userId: { in: userIds } } } });
      await tx.customerMoneyFundingProof.deleteMany({ where: { request: { userId: { in: userIds } } } });
      await tx.customerMoneyFundingRequest.deleteMany({ where: { userId: { in: userIds } } });
      await tx.customerMoneyMockVerificationRecord.deleteMany({ where: { id: { in: verificationIds } } });
      await tx.customerMoneyLedgerEntry.deleteMany({ where: { userId: { in: userIds } } });
      await tx.customerMoneyAccount.deleteMany({ where: { userId: { in: userIds } } });
      await tx.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await tx.rateLimitCounter.deleteMany({ where: { key: { in: rateKeys } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    });
    await db.$disconnect();
    await fsp.rm(privateRoot, { recursive: true, force: true });
  }
});
