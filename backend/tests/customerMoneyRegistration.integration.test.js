"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PDFParse } = require("pdf-parse");
const { parse } = require("dotenv");
const { Client } = require("pg");
const jwt = require("jsonwebtoken");
const { test } = require("node:test");

const envPath = path.join(__dirname, "../.env.phase2.local");
const isolated = parse(fs.readFileSync(envPath));
const configured = new URL(isolated.INDIPAY_DEMO_DATABASE_URL || "http://invalid");
if (configured.pathname !== "/indipay_registration_phase2" || configured.username !== "indipay_phase2_app" ||
    !["localhost", "127.0.0.1", "::1"].includes(configured.hostname.replace(/^\[|\]$/g, "")) ||
    process.env.NODE_ENV === "production" || process.env.RENDER) throw new Error("Unsafe Phase 9E Indipay test target.");

const origin = "http://localhost:5173";
const fakeJaytradeBase = "http://jaytrade-synthetic.invalid/api/registration";
const longSyntheticService = "Synthetic registration service with a deliberately long approved description that wraps across the acknowledgement document without clipping";
const longSyntheticCustomer = "Synthetic Applicant with a deliberately long authorized customer name for checking wrapping and page boundaries";
const statuses = new Map();
let app, db, base, listener, originalFetch;
let jaytradeGetCount = 0;
const userIds = [];
const rateKeys = new Set();
let syntheticLeadId = 900000;
function canonicalJsonForTest(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalJsonForTest).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJsonForTest(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
}

async function verifyDatabaseBeforeImport() {
    const client = new Client({ connectionString: isolated.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const identity = await client.query("SELECT current_database(), inet_server_addr()::text, inet_server_port(), current_user, session_user");
        const row = identity.rows[0];
        const address = row.inet_server_addr?.split("/")[0];
        if (row.current_database !== "indipay_registration_phase2" || !address || !["127.0.0.1", "::1"].includes(address) ||
            row.inet_server_port !== 5432 || row.current_user !== "indipay_phase2_app" || row.session_user !== "indipay_phase2_app") {
            throw new Error("Connected Indipay identity does not match the isolated Phase 9E database and role.");
        }
        const migration = await client.query('SELECT finished_at FROM "_prisma_migrations" WHERE migration_name=$1 AND rolled_back_at IS NULL',
            ["20261202150000_customer_money_registration_payments"]);
        if (!migration.rowCount || !migration.rows[0].finished_at) throw new Error("Phase 9E migration is not applied to the isolated Indipay database.");
        console.log("Guard passed: Indipay database identity, role and Phase 9E revision verified before application import.");
    } finally { await client.end(); }
}

function offer(applicationId, overrides = {}) {
    return {
        success: true, application_id: applicationId, lead_id: "lead-" + applicationId,
        status: "Primary Approval", customer_status: "Approved",
        registration: { demo: true, stage: "primary_approval", eligible: true, amount_paise: 400,
            service: "Synthetic loan service", department: "Synthetic finance", staff: "Synthetic officer",
            paid: false, payment_reference: null, registered_at: null },
        ...overrides,
    };
}

function limitKey(userId) {
    const secret = process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET || "";
    const namespace = crypto.createHmac("sha256", secret).update("12:60000").digest("hex").slice(0, 16);
    return crypto.createHmac("sha256", secret).update(`${namespace}:${userId}`).digest("hex");
}

test("Customer Money registration payment is isolated, owned, atomic, idempotent and pending until Jaytrade confirms", async (t) => {
    await verifyDatabaseBeforeImport();
    Object.assign(process.env, {
        NODE_ENV: "development", DATABASE_URL: isolated.INDIPAY_DEMO_DATABASE_URL,
        JWT_SECRET: isolated.JWT_SECRET,
        INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION,
        INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1",
        CUSTOMER_MONEY_REGISTRATION_LIVE: "0",
        INDIPAY_DURABLE_DELIVERY: "1",
        INDIPAY_SUPERSTORE_CHECKOUT_DEMO: "0",
        JAYTRADE_STATUS_API_URL: fakeJaytradeBase,
        INDIPAY_API_KEY: "synthetic-phase9e-test-key",
    });

    const { PrismaClient } = require("../generated/prisma/client");
    const { PrismaPg } = require("@prisma/adapter-pg");
    db = require("../src/config/prisma");
    app = require("../server");
    const { postCustomerMoneyEntry, reconcileCustomerMoneyAccount, customerMoneyTransactions } = require("../src/customerMoney");
    const { recordRegistrationPayment, registrationQuote } = require("../src/customerMoneyRegistration");
    const { decideFundingRequest } = require("../src/customerMoneyFunding");
    const server = await new Promise((resolve) => {
        listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    base = `http://127.0.0.1:${server.address().port}`;

    originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.hostname === "jaytrade-synthetic.invalid") {
            jaytradeGetCount += 1;
            const parts = url.pathname.split("/").filter(Boolean);
            const applicationId = decodeURIComponent(parts.at(-2) ?? "");
            const body = statuses.get(applicationId);
            return new Response(JSON.stringify(body ?? { success: false }), {
                status: body ? 200 : 404, headers: { "Content-Type": "application/json" },
            });
        }
        return originalFetch(input, init);
    };
    t.after(async () => {
        globalThis.fetch = originalFetch;
        if (listener) await new Promise((resolve) => listener.close(resolve));
        if (rateKeys.size) await db.rateLimitCounter.deleteMany({ where: { key: { in: [...rateKeys] } } });
        const cleanup = new Client({ connectionString: isolated.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
        await cleanup.connect();
        try {
            const identity = await cleanup.query("SELECT current_database(), inet_server_addr()::text, inet_server_port(), current_user, session_user");
            const row = identity.rows[0];
            const address = row.inet_server_addr?.split("/")[0];
            if (row.current_database !== "indipay_registration_phase2" || !address || !["127.0.0.1", "::1"].includes(address) ||
                row.inet_server_port !== 5432 || row.current_user !== "indipay_phase2_app" || row.session_user !== "indipay_phase2_app") {
                throw new Error("Refusing Phase 9E fixture cleanup: connected database identity changed.");
            }
            const fixtures = await cleanup.query('SELECT id FROM "User" WHERE email LIKE \'p9cd-regpay-%@example.invalid\'');
            const ids = fixtures.rows.map(({ id }) => id);
            if (ids.length) {
                await cleanup.query("BEGIN");
                try {
                    await cleanup.query("SELECT set_config('indipay.test_fixture_cleanup_token', $1, true)", [isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
                    const verificationIds = await cleanup.query('SELECT "verificationRecordId" FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]) AND "verificationRecordId" IS NOT NULL', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyRegistrationPaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyRegistrationConfirmationOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyFundingNotification" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyFundingProof" WHERE "requestId" IN (SELECT id FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyFundingAudit" WHERE "requestId" IN (SELECT id FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[])', [ids]);
                    if (verificationIds.rowCount) await cleanup.query('DELETE FROM "CustomerMoneyMockVerificationRecord" WHERE id = ANY($1::text[])', [verificationIds.rows.map(({ verificationRecordId }) => verificationRecordId)]);
                    await cleanup.query('DELETE FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "CustomerMoneyAccount" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "ApplicationDemoCredit" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "ApplicationDemoRegistration" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "ApplicationDelivery" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "ApplicationDocumentAudit" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "ApplicationDocument" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [ids]);
                    await cleanup.query('DELETE FROM "Application" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "MarketplaceLedgerEntry" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "MarketplaceWallet" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "AuthSession" WHERE "userId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "AdminAudit" WHERE "actorId" = ANY($1::text[])', [ids]);
                    await cleanup.query('DELETE FROM "User" WHERE id = ANY($1::text[])', [ids]);
                    await cleanup.query("COMMIT");
                    console.log(`Cleaned ${ids.length} synthetic Phase 9E registration-payment users and dependent fixtures.`);
                } catch (error) { await cleanup.query("ROLLBACK"); throw error; }
            }
            const remaining = await cleanup.query('SELECT count(*)::int AS count FROM "User" WHERE email LIKE \'p9cd-regpay-%@example.invalid\'');
            if (remaining.rows[0].count) throw new Error("Phase 9E synthetic customer fixtures remain after cleanup.");
        } finally { await cleanup.end(); }
    });

    const password = require("bcryptjs").hashSync("Synthetic-phase9e-password", 4);
    async function createUser({ role = "CUSTOMER", adminRole = null, isActive = true } = {}) {
        const user = await db.user.create({ data: {
            name: "Synthetic Phase 9E", email: `p9cd-regpay-${crypto.randomUUID()}@example.invalid`, password,
            role, adminRole, isActive,
        } });
        userIds.push(user.id);
        return user;
    }
    async function createApplication(user, fee = 400) {
        const applicationId = "P9E-" + crypto.randomUUID();
        // The v2 wire contract carries Jaytrade's database Lead id as a JSON integer.
        const leadId = String(++syntheticLeadId);
        const row = await db.application.create({ data: {
            applicationId, userId: user.id, fullName: longSyntheticCustomer, mobile: "9000000000",
            email: user.email, service: "Synthetic loan service", address: "1 Synthetic Road",
            district: "Synthetic District", state: "Synthetic State", pincode: "123456",
            status: "Pending", leadId, leadSyncStatus: "SYNCED",
        } });
        statuses.set(applicationId, offer(applicationId, { lead_id: leadId,
            registration: { ...offer(applicationId).registration, amount_paise: fee } }));
        return row;
    }
    async function addFunds(user, amountPaise) {
        return postCustomerMoneyEntry(db, {
            userId: user.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise,
            sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(),
            reference: "P9E:CREDIT:" + crypto.randomUUID(), idempotencyKey: "P9E:CREDIT:KEY:" + crypto.randomUUID(),
            actorUserId: finance.id,
        });
    }
    async function sessionFor(user) {
        const sid = crypto.randomUUID();
        await db.authSession.create({ data: { id: sid, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
        return `indipay_token=${jwt.sign({ userId: user.id, sid }, process.env.JWT_SECRET, { expiresIn: "1h", algorithm: "HS256" })}`;
    }
    async function csrfFor(cookie) {
        const response = await originalFetch(base + "/api/auth/csrf", { headers: { Origin: origin, Cookie: cookie } });
        assert.equal(response.status, 200);
        return (await response.json()).csrfToken;
    }
    async function call(pathname, { cookie = "", method = "GET", body, csrf = false, key, headers = {}, preserveRate = false } = {}) {
        const userId = cookie ? jwt.decode(cookie.slice("indipay_token=".length))?.userId : null;
        if (userId && !preserveRate) {
            const digest = limitKey(userId);
            rateKeys.add(digest);
            await db.rateLimitCounter.deleteMany({ where: { key: digest } });
        }
        const requestHeaders = { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...headers };
        if (body !== undefined) requestHeaders["Content-Type"] = "application/json";
        if (key) requestHeaders["Idempotency-Key"] = key;
        if (csrf) requestHeaders["X-CSRF-Token"] = await csrfFor(cookie);
        const response = await originalFetch(base + pathname, {
            method, headers: requestHeaders,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
        return { status: response.status, data };
    }
    const key = () => "P9E-KEY-" + crypto.randomUUID();
    async function quoteFor(cookie, applicationId) {
        const result = await call(`/api/customer-money/registration-payments/${encodeURIComponent(applicationId)}/quote`, { cookie });
        assert.equal(result.status, 200, JSON.stringify(result.data));
        return result.data;
    }
    async function payFor(cookie, applicationId, offerToken, idempotencyKey = key(), extra = {}) {
        return call(`/api/customer-money/registration-payments/${encodeURIComponent(applicationId)}`, {
            cookie, method: "POST", csrf: true, key: idempotencyKey,
            body: { confirmed: true, offerToken, ...extra },
        });
    }

    const finance = await createUser({ role: "ADMIN", adminRole: "FINANCE" });
    const customer = await createUser();
    const outsider = await createUser();
    const inactive = await createUser({ isActive: false });
    const administrator = await createUser({ role: "ADMIN", adminRole: "APPLICATION" });
    const customerCookie = await sessionFor(customer);
    const outsiderCookie = await sessionFor(outsider);
    const inactiveCookie = await sessionFor(inactive);
    const adminCookie = await sessionFor(administrator);
    const application = await createApplication(customer);
    statuses.set(application.applicationId, { ...statuses.get(application.applicationId), registration: {
        ...statuses.get(application.applicationId).registration, service: longSyntheticService,
    } });
    const foreignApplication = await createApplication(outsider);
    const legacyDemoApplication = await createApplication(customer);
    await db.applicationDemoRegistration.create({ data: {
        applicationId: legacyDemoApplication.applicationId, userId: customer.id,
        service: "Legacy demo service", department: "Synthetic", staff: "Synthetic staff",
        amountPaise: 400, reference: "DEMO-REG-" + crypto.randomUUID(), termsVersion: "demo-registration-v1",
    } });

    await db.marketplaceWallet.create({ data: { userId: customer.id, balancePaise: 900_000 } });
    await db.marketplaceLedgerEntry.create({ data: { userId: customer.id, reference: "P9E-LEGACY-" + crypto.randomUUID(), amountPaise: 900_000 } });
    await db.applicationDemoCredit.create({ data: {
        userId: customer.id, purpose: "application", amountPaise: 700_000, utr: "P9E" + crypto.randomUUID().replaceAll("-", "").slice(0, 22),
        mime: "image/png", evidence: Buffer.from("synthetic evidence"),
    } });
    const pendingFunding = await db.customerMoneyFundingRequest.create({ data: {
        userId: customer.id, requestedAmountPaise: 800_000n, paymentMethod: "synthetic-transfer",
        customerTransactionReference: "P9E-PENDING-" + crypto.randomUUID().slice(0, 20).toUpperCase(),
        paymentInstructionId: "synthetic-phase9cd", paymentInstructionVersion: "test-v1",
        paymentSourceScope: "synthetic-phase9cd-account", idempotencyKey: "P9E-PENDING-" + crypto.randomUUID(),
        submissionDigest: crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"),
    } });
    assert.equal(pendingFunding.status, "PENDING");
    await addFunds(customer, 500);

    await t.test("ownership, role, account status, quote source, pending funds and CSRF are enforced", async () => {
        const path = `/api/customer-money/registration-payments/${encodeURIComponent(application.applicationId)}/quote`;
        assert.equal((await call(path)).status, 401);
        assert.equal((await call(path, { cookie: outsiderCookie })).status, 404);
        assert.equal((await call(path, { cookie: inactiveCookie })).status, 401);
        assert.equal((await call(path, { cookie: adminCookie })).status, 403);
        const quote = await quoteFor(customerCookie, application.applicationId);
        assert.equal(quote.offer.amountPaise, 400, "fee comes from the authenticated synthetic Jaytrade approval snapshot");
        assert.equal(quote.balancePaise, 500, "legacy, demo and pending amounts do not increase Customer Money");
        const noCsrf = await call(`/api/customer-money/registration-payments/${application.applicationId}`, {
            cookie: customerCookie, method: "POST", key: key(), body: { confirmed: true, offerToken: quote.offerToken },
        });
        assert.equal(noCsrf.status, 403);
        assert.equal((await db.customerMoneyRegistrationPayment.count()).toString(), "0");
        const legacyPayment = await call(`/api/customer-money/registration-payments/${legacyDemoApplication.applicationId}/quote`, { cookie: customerCookie });
        assert.equal(legacyPayment.status, 409, "legacy demo registration rows cannot be paid again from Customer Money");
    });

    await t.test("shared rate limiting applies to registration payment history", async () => {
        const digest = limitKey(customer.id);
        rateKeys.add(digest);
        await db.rateLimitCounter.deleteMany({ where: { key: digest } });
        const outcomes = [];
        for (let count = 0; count < 13; count += 1) {
            outcomes.push(await call("/api/customer-money/registration-payments", { cookie: customerCookie, preserveRate: true }));
        }
        assert.equal(outcomes.filter((row) => row.status === 200).length, 12);
        assert.equal(outcomes.filter((row) => row.status === 429).length, 1);
        await db.rateLimitCounter.deleteMany({ where: { key: digest } });
    });

    await t.test("authoritative fee is debited atomically and a retry with a different key cannot pay twice", async () => {
        const quote = await quoteFor(customerCookie, application.applicationId);
        const paymentKey = key();
        const response = await payFor(customerCookie, application.applicationId, quote.offerToken, paymentKey, {
            amountPaise: 1, userId: outsider.id, applicationId: foreignApplication.applicationId,
        });
        assert.equal(response.status, 201, JSON.stringify(response.data));
        assert.equal(response.data.payment.amountPaise, 400, "client supplied amount and owner fields are ignored");
        assert.equal(response.data.remainingBalancePaise, 100);
        assert.equal(response.data.payment.status, "RECORDED");
        assert.equal(response.data.payment.confirmationStatus, "PENDING");
        assert.equal(response.data.registrationConfirmed, false);
        assert.equal(response.data.payment.applicationId, application.applicationId);

        const acknowledgementPath = `/api/customer-money/registration-payments/${encodeURIComponent(response.data.payment.paymentReference)}/acknowledgement`;
        const unauthenticatedAcknowledgement = await call(acknowledgementPath);
        assert.equal(unauthenticatedAcknowledgement.status, 401);
        const foreignAcknowledgement = await call(acknowledgementPath, { cookie: outsiderCookie });
        assert.equal(foreignAcknowledgement.status, 404, "another customer cannot retrieve or enumerate the acknowledgement");
        assert.equal((await call(acknowledgementPath, { cookie: adminCookie })).status, 403);
        const missingAcknowledgement = await call(`/api/customer-money/registration-payments/${encodeURIComponent("CMREG-missing")}/acknowledgement`, { cookie: customerCookie });
        assert.equal(missingAcknowledgement.status, 404);
        assert.equal(foreignAcknowledgement.data.message, missingAcknowledgement.data.message,
            "foreign and unknown references have the same response");

        const storedPayment = await db.customerMoneyRegistrationPayment.findUnique({
            where: { paymentReference: response.data.payment.paymentReference }, include: { ledgerEntry: true },
        });
        const outbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: storedPayment.id } });
        assert.ok(outbox, "payment and immutable confirmation outbox are created atomically");
        assert.equal(outbox.status, "PENDING");
        assert.equal(outbox.contractVersion, "indipay-jaytrade-registration-confirmation-v2");
        assert.equal(outbox.paymentReference, storedPayment.paymentReference);
        assert.equal(outbox.payload.currency, "INR");
        assert.equal(outbox.payload.environment, "SYNTHETIC");
        assert.equal(outbox.payload.amountPaise, Number(storedPayment.amountPaise));
        assert.equal(outbox.payload.leadId, Number(application.leadId), "v2 wire payload carries the actual numeric Jaytrade Lead id");
        assert.equal(outbox.payloadDigest, require("node:crypto").createHash("sha256").update(
            canonicalJsonForTest(outbox.payload), "utf8").digest("hex"));
        assert.equal(await db.customerMoneyRegistrationConfirmationOutbox.count({ where: { paymentId: storedPayment.id } }), 1);
        await assert.rejects(db.customerMoneyRegistrationConfirmationOutbox.update({
            where: { paymentId: storedPayment.id }, data: { payloadDigest: "0".repeat(64) },
        }));
        const { reconcileRegistrationPaymentOutbox } = require("../src/customerMoneyRegistration");
        assert.deepEqual(await reconcileRegistrationPaymentOutbox(db), [], "new payments are not reported missing");
        const ledgerCountBeforeAcknowledgement = await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } });
        const firstAcknowledgement = await call(acknowledgementPath, { cookie: customerCookie });
        assert.equal(firstAcknowledgement.status, 200, JSON.stringify(firstAcknowledgement.data));
        assert.equal(firstAcknowledgement.data.currentPaymentStatus.state, "CONFIRMATION_PENDING");
        assert.equal(firstAcknowledgement.data.currentPaymentStatus.paymentActionsPermitted, false);
        assert.doesNotMatch(JSON.stringify(firstAcknowledgement.data.currentPaymentStatus), /payload|decisionEvidence|leaseId/i);
        const myApplications = await call("/api/my-applications", { cookie: customerCookie });
        assert.equal(myApplications.status, 200);
        assert.equal(myApplications.data.registrationPayments.find((row) => row.applicationId === application.applicationId)
            .currentPaymentStatus.state, "CONFIRMATION_PENDING");
        const foreignApplications = await call("/api/my-applications", { cookie: outsiderCookie });
        assert.equal(foreignApplications.status, 200);
        assert.equal(foreignApplications.data.registrationPayments.length, 0);
        assert.deepEqual(firstAcknowledgement.data.acknowledgement, {
            paymentReference: storedPayment.paymentReference,
            applicationReference: storedPayment.applicationId,
            service: storedPayment.service,
            customerName: longSyntheticCustomer,
            amountPaise: Number(storedPayment.ledgerEntry.amountPaise),
            paymentTimestamp: storedPayment.ledgerEntry.createdAt.toISOString(),
            ledgerReference: storedPayment.ledgerEntry.reference,
            postPaymentBalancePaise: Number(storedPayment.balanceAfterPaise),
            paymentStatus: "RECORDED",
            jaytradeConfirmationStatus: "PENDING",
            registrationConfirmed: false,
        });
        const repeatedAcknowledgement = await call(acknowledgementPath, { cookie: customerCookie });
        assert.equal(repeatedAcknowledgement.status, 200);
        assert.deepEqual(repeatedAcknowledgement.data, firstAcknowledgement.data, "retrieval is repeatable and stable");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), ledgerCountBeforeAcknowledgement,
            "retrieving an acknowledgement creates no ledger transaction");
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: customer.id } }), 1,
            "retrieving an acknowledgement creates no payment record");
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise, 100n,
            "retrieving an acknowledgement does not debit Customer Money again");

        const pdfPath = `${acknowledgementPath}/pdf`;
        const download = async (cookie = "", reference = response.data.payment.paymentReference) => originalFetch(base + `/api/customer-money/registration-payments/${encodeURIComponent(reference)}/acknowledgement/pdf`, {
            headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
        });
        const pdfUnauthorized = await download();
        assert.equal(pdfUnauthorized.status, 401);
        const pdfForeign = await download(outsiderCookie);
        assert.equal(pdfForeign.status, 404);
        const pdfInvalid = await download(customerCookie, "not-a-payment-reference");
        assert.equal(pdfInvalid.status, 404);
        const pdfResponse = await download(customerCookie);
        assert.equal(pdfResponse.status, 200);
        assert.match(pdfResponse.headers.get("content-type"), /^application\/pdf/i);
        assert.match(pdfResponse.headers.get("content-disposition"), /^attachment; filename="CMREG-[A-Za-z0-9_-]+-acknowledgement\.pdf"$/);
        assert.match(pdfResponse.headers.get("cache-control"), /no-store/);
        const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
        assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
        const repeatedPdfResponse = await download(customerCookie);
        assert.equal(repeatedPdfResponse.status, 200, "the owner can download the same immutable acknowledgement again");
        assert.equal(repeatedPdfResponse.headers.get("content-type"), "application/pdf");
        const pdfCounts = {
            payments: await db.customerMoneyRegistrationPayment.count({ where: { userId: customer.id } }),
            ledger: await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }),
            balance: (await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise,
        };
        assert.deepEqual(pdfCounts, { payments: 1, ledger: ledgerCountBeforeAcknowledgement, balance: 100n },
            "repeated PDF downloads do not change the balance or create payments or ledger entries");
        const pdfParser = new PDFParse({ data: pdfBytes });
        let pdfText;
        try {
            const extracted = await pdfParser.getText();
            pdfText = extracted.text.replace(/\s+/g, " ").trim();
            const screenshots = await pdfParser.getScreenshot({ scale: 1.5, imageBuffer: true, imageDataUrl: false });
            const renderDirectory = path.join(__dirname, "../.tmp-pdf-tests");
            fs.mkdirSync(renderDirectory, { recursive: true });
            for (const page of screenshots.pages) fs.writeFileSync(path.join(renderDirectory, `registration-ack-page-${page.pageNumber}.png`), page.data);
            assert.equal(screenshots.pages.length, 1, "acknowledgement fits the intended single A4 page");
        } finally {
            await pdfParser.destroy();
        }
        for (const text of [response.data.payment.paymentReference, application.applicationId, longSyntheticService, longSyntheticCustomer, "INR 4.00",
            storedPayment.ledgerEntry.reference, "INR 1.00", "REGISTRATION CONFIRMATION PENDING", "Jaytrade has not confirmed registration",
            "not a registration confirmation or certificate", "SYNTHETIC TEST DOCUMENT", "Payment timestamp",
            new Date(storedPayment.ledgerEntry.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })]) {
            assert.ok(pdfText.includes(text), `Extracted PDF text includes ${text}`);
        }

        const retry = await payFor(customerCookie, application.applicationId, "invalid-on-purpose", key());
        assert.equal(retry.status, 200);
        assert.equal(retry.data.payment.id, response.data.payment.id);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: application.applicationId } }), 1);
        assert.equal(await db.customerMoneyRegistrationConfirmationOutbox.count({ where: { paymentId: response.data.payment.id } }), 1);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id, type: "REGISTRATION_PAYMENT" } }), 1);
        assert.equal(await db.customerMoneyRegistrationPaymentAudit.count({ where: { paymentId: response.data.payment.id } }), 1);
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise, 100n);
        const unchanged = await db.application.findUnique({ where: { applicationId: application.applicationId } });
        assert.equal(unchanged.status, "Pending");
        assert.equal(unchanged.leadSyncStatus, "SYNCED");
        const statusCallsBeforeRetryQuote = jaytradeGetCount;
        const alreadyPaid = await quoteFor(customerCookie, application.applicationId);
        assert.equal(alreadyPaid.payment.paymentReference, response.data.payment.paymentReference);
        assert.equal(alreadyPaid.registrationConfirmed, false);
        assert.equal(jaytradeGetCount, statusCallsBeforeRetryQuote, "persisted local payment does not call Jaytrade or claim confirmation");
        await assert.rejects(db.customerMoneyRegistrationPayment.update({
            where: { applicationId: application.applicationId }, data: { amountPaise: 1n },
        }));
        await assert.rejects(db.customerMoneyRegistrationPayment.delete({ where: { applicationId: application.applicationId } }));
        await assert.rejects(db.customerMoneyRegistrationPaymentAudit.updateMany({
            where: { paymentId: response.data.payment.id }, data: { details: { changed: true } },
        }));
        await assert.rejects(db.customerMoneyRegistrationPaymentAudit.deleteMany({ where: { paymentId: response.data.payment.id } }));
        const otherApp = await createApplication(customer, 100);
        const otherQuote = await quoteFor(customerCookie, otherApp.applicationId);
        const reusedKey = await payFor(customerCookie, otherApp.applicationId, otherQuote.offerToken, paymentKey);
        assert.equal(reusedKey.status, 409, "an idempotency identity cannot be reused across application payments");
        const history = await call("/api/customer-money/registration-payments", { cookie: customerCookie });
        assert.equal(history.status, 200);
        assert.equal(history.data.payments.length, 1);
        const transactions = await customerMoneyTransactions(db, customer.id, { limit: 10 });
        const debit = transactions.transactions.find((row) => row.type === "REGISTRATION_PAYMENT");
        assert.equal(debit.reference.startsWith("CMREG-"), true);
        assert.equal(debit.registrationPayment.applicationId, application.applicationId);
        assert.equal(debit.registrationPayment.service, longSyntheticService);
        assert.equal(debit.registrationPayment.paymentReference, response.data.payment.paymentReference,
            "transaction history exposes the persisted payment reference for acknowledgement navigation");
        await assert.rejects(db.customerMoneyLedgerEntry.update({ where: { id: response.data.payment.ledgerEntryId }, data: { amountPaise: 1n } }));
        await assert.rejects(db.customerMoneyRegistrationPaymentAudit.deleteMany({ where: { paymentId: response.data.payment.id } }));
        assert.equal((await reconcileCustomerMoneyAccount(db, customer.id)).matched, true);
        const fresh = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
        try {
            const persisted = await fresh.customerMoneyRegistrationPayment.findUnique({ where: { applicationId: application.applicationId } });
            assert.equal(persisted.confirmationStatus, "PENDING");
            assert.equal(persisted.paymentReference, response.data.payment.paymentReference);
        } finally { await fresh.$disconnect(); }

        const accountBeforeLaterFunding = await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } });
        const ledgerCountBeforeLaterFunding = await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } });
        const paymentCountBeforeLaterFunding = await db.customerMoneyRegistrationPayment.count({ where: { userId: customer.id } });
        const auditCountBeforeLaterFunding = await db.customerMoneyRegistrationPaymentAudit.count({ where: { paymentId: response.data.payment.id } });
        assert.equal(accountBeforeLaterFunding.balancePaise, 100n);

        const laterAmountPaise = 100;
        const laterExternalReference = "P9E-LATER-SETTLEMENT-" + crypto.randomUUID().slice(0, 16).toUpperCase();
        const laterFundingRequest = await db.customerMoneyFundingRequest.create({ data: {
            userId: customer.id, requestedAmountPaise: BigInt(laterAmountPaise), paymentMethod: "synthetic-transfer",
            customerTransactionReference: "P9E-LATER-REQUEST-" + crypto.randomUUID().slice(0, 16).toUpperCase(),
            paymentInstructionId: "synthetic-phase9cd", paymentInstructionVersion: "test-v1",
            paymentSourceScope: "synthetic-phase9cd-account", idempotencyKey: "P9E-LATER-FUND-" + crypto.randomUUID(),
            submissionDigest: crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"),
        } });
        await db.customerMoneyMockVerificationRecord.create({ data: {
            paymentSourceScope: "synthetic-phase9cd-account", externalReference: laterExternalReference,
            amountPaise: BigInt(laterAmountPaise), source: "SYNTHETIC_SETTLEMENT_RECORD",
            evidenceDigest: crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"),
        } });
        const laterFundingDecision = await decideFundingRequest(db, {
            id: laterFundingRequest.id, reviewerId: finance.id, decision: "APPROVED",
            verifiedExternalReference: laterExternalReference, verifiedAmountPaise: laterAmountPaise,
            remarks: "Synthetic isolated later wallet credit for historical acknowledgement regression",
        }, { id: "synthetic-phase9cd", version: "test-v1", sourceScope: "synthetic-phase9cd-account" });
        assert.equal(laterFundingDecision.request.status, "APPROVED");
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise, 200n,
            "a legitimate later synthetic wallet credit changes the current balance");

        const acknowledgementAfterLaterFunding = await call(acknowledgementPath, { cookie: customerCookie });
        assert.equal(acknowledgementAfterLaterFunding.status, 200);
        assert.deepEqual(acknowledgementAfterLaterFunding.data, firstAcknowledgement.data,
            "a later wallet transaction cannot alter the original amount, historical balance, timestamp or references");
        const pdfAfterLaterFunding = await download(customerCookie);
        assert.equal(pdfAfterLaterFunding.status, 200);
        assert.equal(pdfAfterLaterFunding.headers.get("content-type"), "application/pdf");
        const laterPdfParser = new PDFParse({ data: Buffer.from(await pdfAfterLaterFunding.arrayBuffer()) });
        try {
            const laterPdfText = (await laterPdfParser.getText()).text.replace(/\s+/g, " ").trim();
            assert.equal(laterPdfText, pdfText, "the re-downloaded PDF still expresses the same historical receipt values");
            for (const text of [storedPayment.paymentReference, storedPayment.applicationId, storedPayment.service,
                storedPayment.ledgerEntry.reference, "INR 4.00", "INR 1.00", "REGISTRATION CONFIRMATION PENDING",
                "SYNTHETIC TEST DOCUMENT"]) {
                assert.ok(laterPdfText.includes(text), `re-downloaded PDF retains ${text}`);
            }
        } finally { await laterPdfParser.destroy(); }
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: customer.id } }), paymentCountBeforeLaterFunding,
            "later wallet funding does not create or change registration payments");
        assert.equal(await db.customerMoneyRegistrationPaymentAudit.count({ where: { paymentId: response.data.payment.id } }), auditCountBeforeLaterFunding,
            "later wallet funding does not modify registration payment audit history");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), ledgerCountBeforeLaterFunding + 1,
            "the only added ledger entry is the explicitly approved synthetic funding credit");
        const laterFundingReconciliation = await reconcileCustomerMoneyAccount(db, customer.id);
        assert.equal(laterFundingReconciliation.matched, true);
        assert.equal(laterFundingReconciliation.storedPaise, 200n);
        assert.equal(laterFundingReconciliation.ledgerPaise, 200n);
    });

    await t.test("stale fee and ineligible approval offers are rejected before debit", async () => {
        const insufficient = await createApplication(customer, 201);
        const insufficientQuote = await quoteFor(customerCookie, insufficient.applicationId);
        assert.equal(insufficientQuote.balancePaise, 200);
        const notEnough = await payFor(customerCookie, insufficient.applicationId, insufficientQuote.offerToken);
        assert.equal(notEnough.status, 409);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: insufficient.applicationId } }), 0);
        const stale = await createApplication(customer, 250);
        const staleQuote = await quoteFor(customerCookie, stale.applicationId);
        statuses.set(stale.applicationId, { ...statuses.get(stale.applicationId), registration: {
            ...statuses.get(stale.applicationId).registration, amount_paise: 251,
        } });
        const stalePayment = await payFor(customerCookie, stale.applicationId, staleQuote.offerToken);
        assert.equal(stalePayment.status, 409);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: stale.applicationId } }), 0);
        statuses.set(stale.applicationId, { ...statuses.get(stale.applicationId), registration: {
            ...statuses.get(stale.applicationId).registration, eligible: false,
        } });
        const ineligible = await call(`/api/customer-money/registration-payments/${stale.applicationId}/quote`, { cookie: customerCookie });
        assert.equal(ineligible.status, 409);
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise, 200n);
    });

    await t.test("one application lock prevents concurrent duplicate debits", async () => {
        const concurrentCustomer = await createUser();
        const concurrentCookie = await sessionFor(concurrentCustomer);
        const concurrentApp = await createApplication(concurrentCustomer, 400);
        await addFunds(concurrentCustomer, 500);
        const quote = await quoteFor(concurrentCookie, concurrentApp.applicationId);
        const outcomes = await Promise.all([
            payFor(concurrentCookie, concurrentApp.applicationId, quote.offerToken, key()),
            payFor(concurrentCookie, concurrentApp.applicationId, quote.offerToken, key()),
        ]);
        assert.deepEqual(outcomes.map((row) => row.status).sort(), [200, 201]);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: concurrentApp.applicationId } }), 1);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: concurrentCustomer.id, type: "REGISTRATION_PAYMENT" } }), 1);
        assert.equal((await reconcileCustomerMoneyAccount(db, concurrentCustomer.id)).matched, true);
    });

    await t.test("concurrent apps cannot overspend the same Customer Money balance", async () => {
        const spender = await createUser();
        const spenderCookie = await sessionFor(spender);
        const firstApp = await createApplication(spender, 400);
        const secondApp = await createApplication(spender, 400);
        await addFunds(spender, 500);
        const [firstQuote, secondQuote] = await Promise.all([
            quoteFor(spenderCookie, firstApp.applicationId), quoteFor(spenderCookie, secondApp.applicationId),
        ]);
        const outcomes = await Promise.all([
            payFor(spenderCookie, firstApp.applicationId, firstQuote.offerToken),
            payFor(spenderCookie, secondApp.applicationId, secondQuote.offerToken),
        ]);
        assert.equal(outcomes.filter((row) => row.status === 201).length, 1);
        assert.equal(outcomes.filter((row) => row.status === 409).length, 1);
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: spender.id } })).balancePaise, 100n);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: spender.id } }), 1);
        assert.equal((await reconcileCustomerMoneyAccount(db, spender.id)).matched, true);
    });

    await t.test("approved synthetic funding becomes spendable only after explicit payment confirmation", async () => {
        const funder = await createUser();
        const funderCookie = await sessionFor(funder);
        const fundedApp = await createApplication(funder, 300);
        const quote = await quoteFor(funderCookie, fundedApp.applicationId);
        assert.equal(quote.balancePaise, 0);
        const zeroBalance = await payFor(funderCookie, fundedApp.applicationId, quote.offerToken);
        assert.equal(zeroBalance.status, 409);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: fundedApp.applicationId } }), 0);
        const sourceScope = "synthetic-phase9cd-account";
        const externalReference = "P9E-SETTLEMENT-" + crypto.randomUUID().slice(0, 18).toUpperCase();
        const fundingRequest = await db.customerMoneyFundingRequest.create({ data: {
            userId: funder.id, requestedAmountPaise: 300n, paymentMethod: "synthetic-transfer",
            customerTransactionReference: "P9E-REQUEST-" + crypto.randomUUID().slice(0, 16).toUpperCase(),
            paymentInstructionId: "synthetic-phase9cd", paymentInstructionVersion: "test-v1", paymentSourceScope: sourceScope,
            idempotencyKey: "P9E-FUND-" + crypto.randomUUID(), submissionDigest: crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"),
        } });
        const verification = await db.customerMoneyMockVerificationRecord.create({ data: {
            paymentSourceScope: sourceScope, externalReference, amountPaise: 300n,
            source: "SYNTHETIC_SETTLEMENT_RECORD", evidenceDigest: crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"),
        } });
        const decision = await decideFundingRequest(db, {
            id: fundingRequest.id, reviewerId: finance.id, decision: "APPROVED", verifiedExternalReference: externalReference,
            verifiedAmountPaise: 300, remarks: "Synthetic isolated test approval",
        }, { id: "synthetic-phase9cd", version: "test-v1", sourceScope });
        assert.equal(decision.request.status, "APPROVED");
        assert.equal(verification.source, "SYNTHETIC_SETTLEMENT_RECORD");
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: funder.id } })).balancePaise, 300n);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: fundedApp.applicationId } }), 0,
            "funding approval never triggers a registration debit");
        const response = await payFor(funderCookie, fundedApp.applicationId, quote.offerToken);
        assert.equal(response.status, 201);
        assert.equal(response.data.remainingBalancePaise, 0);
        assert.equal((await reconcileCustomerMoneyAccount(db, funder.id)).matched, true);
    });

    await t.test("ledger, payment and audit failures roll back the complete debit", async () => {
        const rollbackCustomer = await createUser();
        const rollbackApp = await createApplication(rollbackCustomer, 400);
        await addFunds(rollbackCustomer, 500);
        const quote = await registrationQuote(db, rollbackCustomer.id, rollbackApp.applicationId, {
            env: process.env, loadStatus: async (applicationId) => statuses.get(applicationId),
        });
        const baseBalance = (await db.customerMoneyAccount.findUnique({ where: { userId: rollbackCustomer.id } })).balancePaise;
        const baseAuditCount = await db.customerMoneyRegistrationPaymentAudit.count();
        const failedLedger = () => recordRegistrationPayment(db, rollbackCustomer.id, rollbackApp.applicationId,
            { confirmed: true, offerToken: quote.offerToken, idempotencyKey: key() }, {
                env: process.env, loadStatus: async (applicationId) => statuses.get(applicationId),
                afterLedgerPost: async () => { throw new Error("synthetic transaction failure after ledger posting"); },
            });
        await assert.rejects(failedLedger(), /synthetic transaction failure after ledger posting/);
        const failedPayment = () => recordRegistrationPayment(db, rollbackCustomer.id, rollbackApp.applicationId,
            { confirmed: true, offerToken: quote.offerToken, idempotencyKey: key() }, {
                env: process.env, loadStatus: async (applicationId) => statuses.get(applicationId),
                beforePaymentCreate: async () => { throw new Error("synthetic payment persistence fault"); },
            });
        await assert.rejects(failedPayment(), /synthetic payment persistence fault/);
        const failedAudit = () => recordRegistrationPayment(db, rollbackCustomer.id, rollbackApp.applicationId,
            { confirmed: true, offerToken: quote.offerToken, idempotencyKey: key() }, {
                env: process.env, loadStatus: async (applicationId) => statuses.get(applicationId),
                beforeAuditCreate: async () => { throw new Error("synthetic audit persistence fault"); },
            });
        await assert.rejects(failedAudit(), /synthetic audit persistence fault/);
        const failedOutbox = () => recordRegistrationPayment(db, rollbackCustomer.id, rollbackApp.applicationId,
            { confirmed: true, offerToken: quote.offerToken, idempotencyKey: key() }, {
                env: process.env, loadStatus: async (applicationId) => statuses.get(applicationId),
                beforeOutboxCreate: async () => { throw new Error("synthetic outbox persistence fault"); },
            });
        await assert.rejects(failedOutbox(), /synthetic outbox persistence fault/);
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: rollbackCustomer.id } })).balancePaise, baseBalance);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: rollbackCustomer.id, type: "REGISTRATION_PAYMENT" } }), 0);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { applicationId: rollbackApp.applicationId } }), 0);
        assert.equal(await db.customerMoneyRegistrationPaymentAudit.count(), baseAuditCount);
        assert.equal(await db.customerMoneyRegistrationConfirmationOutbox.count({ where: { payment: { applicationId: rollbackApp.applicationId } } }), 0);
        assert.equal((await reconcileCustomerMoneyAccount(db, rollbackCustomer.id)).matched, true);
    });

    assert.equal([...statuses.keys()].length > 0, true);
    assert.equal((await db.customerMoneyRegistrationPayment.count({ where: { userId: { in: userIds } } })).toString(), "4");
});
