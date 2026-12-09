const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { test } = require("node:test");
const { PrismaClient } = require("../generated/prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const db = require("../src/config/prisma");
const app = require("../server");
const {
    customerMoneySummary,
    postCustomerMoneyEntry,
    reconcileCustomerMoneyAccount,
} = require("../src/customerMoney");

const ORIGIN = "http://localhost:5173";
const connectionString = process.env.DATABASE_URL;
const baseInput = (userId, actorUserId, values = {}) => ({
    userId,
    type: "VERIFIED_CREDIT",
    direction: "CREDIT",
    amountPaise: 1000,
    sourceOperation: "wallet_credit_request",
    sourceRecordId: randomUUID(),
    reference: "P9B:CREDIT:" + randomUUID(),
    idempotencyKey: "P9B:IDEMPOTENCY:" + randomUUID(),
    actorUserId,
    ...values,
});

test("Customer Money account, ledger, ownership and legacy separation on isolated PostgreSQL", async (t) => {
    assert.equal(new URL(connectionString).pathname, "/indipay_registration_phase2");
    const password = "synthetic-phase9b-password";
    const hash = require("bcryptjs").hashSync(password, 4);
    const users = [];
    const sessionIds = [];
    const legacyReferences = [];
    const creditIds = [];
    const registrationIds = [];
    const accountUserIds = [];
    const server = await new Promise((resolve) => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const root = `http://127.0.0.1:${server.address().port}`;

    async function createUser(role = "CUSTOMER", adminRole = null) {
        const user = await db.user.create({ data: {
            name: "Synthetic Phase 9B",
            email: `p9b-${randomUUID()}@example.invalid`,
            password: hash,
            role,
            adminRole,
        } });
        users.push(user.id);
        return user;
    }

    async function cookieFor(user) {
        const sid = randomUUID();
        await db.authSession.create({ data: { id: sid, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
        sessionIds.push(sid);
        return `indipay_token=${jwt.sign({ userId: user.id, sid }, process.env.JWT_SECRET, { expiresIn: "1h", algorithm: "HS256" })}`;
    }

    async function csrfFor(cookie) {
        const response = await fetch(root + "/api/auth/csrf", { headers: { Origin: ORIGIN, Cookie: cookie } });
        assert.equal(response.status, 200);
        return (await response.json()).csrfToken;
    }

    async function request(path, { cookie = "", method = "GET", body, csrf = false, headers = {} } = {}) {
        const requestHeaders = { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...headers };
        if (body !== undefined) requestHeaders["Content-Type"] = "application/json";
        if (csrf) requestHeaders["X-CSRF-Token"] = await csrfFor(cookie);
        const response = await fetch(root + path, {
            method,
            headers: requestHeaders,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
        return { status: response.status, data };
    }

    try {
        const customerA = await createUser();
        const customerB = await createUser();
        const finance = await createUser("ADMIN", "FINANCE");
        const cookieA = await cookieFor(customerA);
        const cookieB = await cookieFor(customerB);
        const financeCookie = await cookieFor(finance);
        accountUserIds.push(customerA.id, customerB.id);

        const utr = "P9B" + randomUUID().replaceAll("-", "").slice(0, 22);
        const demoReference = "DEMO-REG-" + randomUUID();
        await db.marketplaceWallet.create({ data: { userId: customerA.id, balancePaise: 300 } });
        const legacyRows = [
            { reference: `application-credit:${utr}`, amountPaise: 600 },
            { reference: `application:${demoReference}`, amountPaise: -600 },
            { reference: `credit:P9BADMIN${randomUUID().slice(0, 8)}`, amountPaise: 300 },
            { reference: `subscription:P9BSUB${randomUUID().slice(0, 8)}`, amountPaise: -100 },
            { reference: `order:P9BORDER${randomUUID().slice(0, 8)}`, amountPaise: -200 },
            { reference: `refund:P9BREFUND${randomUUID().slice(0, 8)}`, amountPaise: 150 },
            { reference: `reward:P9BREWARD${randomUUID().slice(0, 8)}`, amountPaise: 100 },
            { reference: `legacy:P9BUNKNOWN${randomUUID().slice(0, 8)}`, amountPaise: 50 },
        ];
        legacyReferences.push(...legacyRows.map((row) => row.reference));
        await db.marketplaceLedgerEntry.createMany({ data: legacyRows.map((row) => ({ ...row, userId: customerA.id })) });
        const demoCredit = await db.applicationDemoCredit.create({ data: {
            userId: customerA.id, applicationId: null, purpose: "application", amountPaise: 600,
            utr, mime: "image/png", evidence: Buffer.from("synthetic-demo-evidence"), status: "approved",
        } });
        creditIds.push(demoCredit.id);
        const demoRegistration = await db.applicationDemoRegistration.create({ data: {
            applicationId: "P9B-DEMO-" + randomUUID(), userId: customerA.id, service: "Synthetic service",
            department: "Synthetic department", staff: "Synthetic staff", amountPaise: 600,
            reference: demoReference, termsVersion: "demo-registration-v1", syncedAt: new Date(),
        } });
        registrationIds.push(demoRegistration.applicationId);

        await t.test("new account is zero and legacy/demo balance stays excluded", async () => {
            const anonymous = await request("/api/customer-money");
            assert.equal(anonymous.status, 401);
            const summary = await request("/api/customer-money", { cookie: cookieA });
            assert.equal(summary.status, 200);
            assert.equal(summary.data.customerMoney.availablePaise, 0);
            assert.equal(summary.data.customerMoney.currency, "INR");
            assert.equal(summary.data.customerMoney.transactions.length, 0);
            assert.equal(summary.data.wallet.balancePaise, 300, "legacy field stays available for compatibility");
            assert.equal(Array.isArray(summary.data.creditRequests), true, "legacy demo requests remain available at the top level for their existing UI");
            assert.equal(summary.data.creditRequests.length, 1);
            assert.equal(Object.hasOwn(summary.data.customerMoney, "creditRequests"), false, "demo request history is not part of Customer Money");
            assert.equal(summary.data.customerMoney.accountId.length > 0, true);
            const attemptedOtherUser = await request(`/api/customer-money?userId=${encodeURIComponent(customerB.id)}`, { cookie: cookieA });
            assert.equal(attemptedOtherUser.status, 200);
            assert.equal(attemptedOtherUser.data.customerMoney.accountId, summary.data.customerMoney.accountId);
            assert.equal(attemptedOtherUser.data.customerMoney.availablePaise, 0);
        });

        const verifiedCredit = baseInput(customerA.id, finance.id, { amountPaise: 1000 });
        await t.test("verified posting is atomic, idempotent, auditable and reconcilable", async () => {
            const posted = await postCustomerMoneyEntry(db, verifiedCredit);
            assert.equal(posted.replayed, false);
            const retry = await postCustomerMoneyEntry(db, verifiedCredit);
            assert.equal(retry.replayed, true);
            assert.equal(retry.entry.id, posted.entry.id);
            const summary = await customerMoneySummary(db, customerA.id);
            assert.equal(summary.availablePaise, 1000);
            assert.equal(summary.transactions.length, 1);
            assert.equal(summary.transactions[0].type, "VERIFIED_CREDIT");
            const reconciliation = await reconcileCustomerMoneyAccount(db, customerA.id);
            assert.equal(reconciliation.matched, true);
            assert.equal(reconciliation.storedPaise, 1000n);
            assert.equal(reconciliation.ledgerPaise, 1000n);
        });

        await t.test("insufficient and concurrent debits never overdraw the account", async () => {
            const tooMuch = {
                ...baseInput(customerA.id, null, { type: "REGISTRATION_PAYMENT", direction: "DEBIT", sourceOperation: "registration_payment", amountPaise: 1001 }),
            };
            await assert.rejects(postCustomerMoneyEntry(db, tooMuch), { status: 409 });
            const before = (await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise;
            const candidates = [0, 1].map(() => postCustomerMoneyEntry(db, {
                ...baseInput(customerA.id, null, { type: "REGISTRATION_PAYMENT", direction: "DEBIT", sourceOperation: "registration_payment", amountPaise: 700 }),
            }));
            const results = await Promise.allSettled(candidates);
            assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
            assert.equal(results.filter((result) => result.status === "rejected").length, 1);
            const after = await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } });
            assert.ok(after.balancePaise >= 0n);
            assert.equal(after.balancePaise, before - 700n);
        });

        await t.test("failed ledger insertion rolls back the balance update", async () => {
            const before = (await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise;
            await assert.rejects(postCustomerMoneyEntry(db, baseInput(customerA.id, "missing-synthetic-actor", { amountPaise: 200 })), { code: "P2003" });
            const after = (await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise;
            assert.equal(after, before);
            const reconciliation = await reconcileCustomerMoneyAccount(db, customerA.id);
            assert.equal(reconciliation.matched, true);
        });

        await t.test("compensating reversals are exact, same-account and unique", async () => {
            const debit = await db.customerMoneyLedgerEntry.findFirst({
                where: { userId: customerA.id, type: "REGISTRATION_PAYMENT" }, orderBy: { createdAt: "desc" },
            });
            assert.ok(debit);
            const reversal = {
                userId: customerA.id,
                type: "COMPENSATING_ADJUSTMENT",
                direction: "CREDIT",
                amountPaise: 700,
                sourceOperation: "compensating_adjustment",
                sourceRecordId: randomUUID(),
                reference: "P9B:REVERSAL:" + randomUUID(),
                idempotencyKey: "P9B:REVERSAL:IDEMPOTENCY:" + randomUUID(),
                actorUserId: finance.id,
                reversalOfId: debit.id,
            };
            await assert.rejects(postCustomerMoneyEntry(db, { ...reversal, amountPaise: 699 }), { status: 409 });
            await assert.rejects(postCustomerMoneyEntry(db, reversal), /dedicated compensation operation/);
            const serviceDebit = await postCustomerMoneyEntry(db, {
                userId: customerA.id, type: "SERVICE_BILL_PAYMENT", direction: "DEBIT", amountPaise: 100,
                sourceOperation: "service_bill_payment", sourceRecordId: randomUUID(),
                reference: "P9B:SERVICE:" + randomUUID(), idempotencyKey: "P9B:SERVICE:" + randomUUID(),
            });
            const allowedReversal = { ...reversal, amountPaise: 100, reversalOfId: serviceDebit.entry.id };
            await assert.rejects(postCustomerMoneyEntry(db, { ...allowedReversal, amountPaise: 99 }), { status: 409 });
            const posted = await postCustomerMoneyEntry(db, allowedReversal);
            assert.equal(posted.replayed, false);
            const retry = await postCustomerMoneyEntry(db, allowedReversal);
            assert.equal(retry.replayed, true);
            assert.equal((await reconcileCustomerMoneyAccount(db, customerA.id)).matched, true);
        });

        let customerBEntry;
        await t.test("concurrent duplicate submissions post one transaction", async () => {
            const duplicate = baseInput(customerB.id, finance.id, { amountPaise: 500 });
            const results = await Promise.all([
                postCustomerMoneyEntry(db, duplicate),
                postCustomerMoneyEntry(db, duplicate),
            ]);
            assert.equal(results.filter((result) => !result.replayed).length, 1);
            assert.equal(results.filter((result) => result.replayed).length, 1);
            assert.equal(results[0].entry.id, results[1].entry.id);
            customerBEntry = results[0];
        });
        await t.test("history is owner-scoped, paginated and unavailable without authentication", async () => {
            assert.equal((await request("/api/customer-money/transactions")).status, 401);
            const own = await request("/api/customer-money/transactions?limit=1", { cookie: cookieA });
            assert.equal(own.status, 200);
            assert.equal(own.data.transactions.length, 1);
            assert.equal(own.data.transactions.some((row) => row.id === customerBEntry.entry.id), false);
            assert.ok(own.data.nextCursor);
            const nextPage = await request(`/api/customer-money/transactions?limit=1&cursor=${encodeURIComponent(own.data.nextCursor)}`, { cookie: cookieA });
            assert.equal(nextPage.status, 200);
            assert.equal(nextPage.data.transactions.length, 1);
            assert.notEqual(nextPage.data.transactions[0].id, own.data.transactions[0].id);
            const foreignCursor = await request(`/api/customer-money/transactions?cursor=${encodeURIComponent(customerBEntry.entry.id)}`, { cookie: cookieA });
            assert.equal(foreignCursor.status, 404);
            assert.equal((await request("/api/customer-money/transactions?limit=101", { cookie: cookieA })).status, 422);
        });

        await t.test("legacy mutation paths remain frozen and do not change genuine balances", async () => {
            const before = (await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise;
            const financeCsrf = await csrfFor(financeCookie);
            const directCredit = await request(`/api/marketplace/admin/wallets/${encodeURIComponent(customerA.id)}/credits`, {
                cookie: financeCookie, method: "POST", csrf: false,
                headers: { "X-CSRF-Token": financeCsrf, "X-Indipay-Marketplace": "1", "Content-Type": "application/json" },
                body: { amount: 50, reference: "P9BMANUAL" + randomUUID().replaceAll("-", "").slice(0, 12), confirmed: true, remarks: "Synthetic blocked request" },
            });
            assert.equal(directCredit.status, 403);
            assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise, before);
            assert.equal((await request("/api/registration-demo/wallet", { cookie: cookieA })).status, 404);
            const noCsrf = await request("/api/customer-money/transactions", {
                cookie: cookieA, method: "POST", body: { userId: customerB.id, amountPaise: 1 },
            });
            assert.equal(noCsrf.status, 403);
            const withCsrf = await request("/api/customer-money/transactions", {
                cookie: cookieA, method: "POST", csrf: true, body: { userId: customerB.id, amountPaise: 1 },
            });
            assert.equal(withCsrf.status, 404);
            assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customerA.id } })).balancePaise, before);
        });

        await t.test("balance persists through a fresh Prisma client", async () => {
            const fresh = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
            try {
                const account = await fresh.customerMoneyAccount.findUnique({ where: { userId: customerA.id } });
                const entries = await fresh.customerMoneyLedgerEntry.findMany({ where: { userId: customerA.id } });
                assert.ok(account);
                assert.equal(account.balancePaise, entries.reduce((sum, row) => sum + (row.direction === "CREDIT" ? row.amountPaise : -row.amountPaise), 0n));
                assert.equal((await fresh.marketplaceWallet.findUnique({ where: { userId: customerA.id } })).balancePaise, 300);
            } finally { await fresh.$disconnect(); }
        });
    } finally {
        await server.close();
        await db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT set_config('indipay.test_fixture_cleanup_token', ${process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
            await tx.customerMoneyLedgerEntry.deleteMany({ where: { userId: { in: users } } });
            await tx.customerMoneyAccount.deleteMany({ where: { userId: { in: accountUserIds } } });
        });
        await db.marketplaceLedgerEntry.deleteMany({ where: { reference: { in: legacyReferences } } });
        await db.marketplaceWallet.deleteMany({ where: { userId: { in: users } } });
        await db.applicationDemoCredit.deleteMany({ where: { id: { in: creditIds } } });
        await db.applicationDemoRegistration.deleteMany({ where: { applicationId: { in: registrationIds } } });
        await db.authSession.deleteMany({ where: { id: { in: sessionIds } } });
        await db.user.deleteMany({ where: { id: { in: users } } });
    }
});
