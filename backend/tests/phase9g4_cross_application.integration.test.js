"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PDFParse } = require("pdf-parse");
const { parse } = require("dotenv");
const { Client } = require("pg");
const { test } = require("node:test");
const { closeBrowser, closeHttpServer } = require("./phase9g4_teardown");

const envFile = path.join(__dirname, "../.env.phase2.local");
const isolated = parse(fs.readFileSync(envFile));
const expectedDb = "indipay_registration_phase2";
const expectedRole = "indipay_phase2_app";
const expectedMigrations = [
    "20261203100000_customer_money_registration_outbox",
    "20261203103000_customer_money_outbox_contract_version",
    "20261203110000_customer_money_confirmation_delivery_worker",
    "20261203111000_customer_money_confirmation_decision_evidence",
    "20261204120000_customer_money_manual_verification_audit",
    "20261204130000_customer_money_registration_payment_compensation",
    "20261204140000_customer_money_registration_recovery",
    "20261207120000_requested_loan_amount",
];

async function verifyIndipayDatabase() {
    const configuredUrl = new URL(isolated.INDIPAY_DEMO_DATABASE_URL || "http://invalid");
    if (configuredUrl.pathname !== `/${expectedDb}` || configuredUrl.username !== expectedRole ||
        !["localhost", "127.0.0.1", "::1"].includes(configuredUrl.hostname.replace(/^\[|\]$/g, "")) ||
        (configuredUrl.port && configuredUrl.port !== "5432") || process.env.NODE_ENV === "production" || process.env.RENDER) {
        throw new Error("Phase 9G.4 refused an unapproved Indipay database configuration.");
    }
    const client = new Client({ connectionString: isolated.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS database_name,
            inet_server_addr()::text AS address, inet_server_port() AS port,
            current_user AS current_role, session_user AS session_role`);
        const address = identity.address?.split("/")[0];
        if (identity.database_name !== expectedDb || !["127.0.0.1", "::1"].includes(address) ||
            identity.port !== 5432 || identity.current_role !== expectedRole || identity.session_role !== expectedRole) {
            throw new Error("Phase 9G.4 refused a mismatched connected Indipay database identity.");
        }
        const { rows: migrations } = await client.query(`SELECT migration_name FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`);
        const expectedCount = process.env.PHASE9J9_SCENARIO ? [33, 34] : [32, 33, 34];
        if (!expectedCount.includes(migrations.length) ||
            (migrations.length >= 33 && !migrations.some(row => row.migration_name === "20261208120000_customer_money_synthetic_final_refund")) ||
            (migrations.length === 34 && !migrations.some(row => row.migration_name === "20261208140000_resale_listing_foundation")) ||
            expectedMigrations.some((name) => !migrations.some((row) => row.migration_name === name)) ||
            !migrations.some((row) => row.migration_name === "20261207190000_customer_money_final_service_payment_exercise")) {
            throw new Error("Phase 9J.5 requires the 32-revision isolated Indipay schema.");
        }
        const guard = await client.query(`SELECT count(*)::int AS count FROM indipay_demo_guard.isolation
            WHERE purpose='indipay-registration' AND token=$1 AND database_name=current_database() AND login_role=session_user`,
        [isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
        if (guard.rows[0].count !== 1) throw new Error("Phase 9G.4 isolated Indipay cleanup and synthetic guard did not match.");
        console.log(`Indipay guard passed: ${identity.database_name}, ${address}:5432, ${identity.current_role}/${identity.session_role}, ${migrations.length} migrations.`);
        return migrations.length;
    } finally { await client.end(); }
}

test("recorded Customer Money payments reach real Jaytrade v2 endpoints and closure evidence authorizes only atomic compensation",
{ skip: !process.env.PHASE9G4_FIXTURES_JSON && "Run via Jaytrade's guarded cross-application runner." }, async (t) => {
    const fixtures = JSON.parse(process.env.PHASE9G4_FIXTURES_JSON || "[]");
    const phase9hActivation = process.env.PHASE9H_ACTIVATION_TEST === "1";
    const phase9i6Completion = process.env.PHASE9I6_COMPLETION_TEST === "1";
    const phase9j4Billing = process.env.PHASE9J4_BILLING_TEST === "1";
    const phase9j5Payment = process.env.PHASE9J5_PAYMENT_TEST === "1";
    const financeMode = process.env.PHASE9J9_SCENARIO || "";
    assert.equal(phase9i6Completion && !phase9hActivation, false,
        "Phase 9I.6 browser completion requires the existing guarded activation fixture.");
    assert.equal(fixtures.length, phase9hActivation ? 6 : 5,
        "the guarded Jaytrade runner supplies only the isolated approval fixtures required for this mode");
    assert.ok(process.env.JAYTRADE_CONFIRMATION_API_URL);
    const migrationCount = await verifyIndipayDatabase();

    Object.assign(process.env, {
        NODE_ENV: "development", DATABASE_URL: isolated.INDIPAY_DEMO_DATABASE_URL,
        JWT_SECRET: isolated.JWT_SECRET, INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION,
        INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1", CUSTOMER_MONEY_REGISTRATION_LIVE: "0",
        ...(phase9j5Payment ? { INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "1" } : {}),
        INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED: "1",
        INDIPAY_CONFIRMATION_HMAC_SECRET: process.env.PHASE9G4_TEST_HMAC_SECRET,
        INDIPAY_CONFIRMATION_TRUSTED_ORIGINS: new URL(process.env.JAYTRADE_CONFIRMATION_API_URL).origin,
        FRONTEND_URL: "http://localhost:5173",
        JAYTRADE_STATUS_API_URL: `${process.env.JAYTRADE_CONFIRMATION_API_URL}/api/integrations/indipay/leads`,
        INDIPAY_API_KEY: process.env.PHASE9G4_TEST_API_KEY,
        MANUAL_FINANCIAL_TEST_MODE: "0", INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "0",
    });
    assert.ok(process.env.INDIPAY_CONFIRMATION_HMAC_SECRET?.length >= 32);
    const db = require("../src/config/prisma");
    const { postCustomerMoneyEntry, reconcileCustomerMoneyAccount } = require("../src/customerMoney");
    const { compensateRegistrationPayment } = require("../src/customerMoneyCompensation");
    const { recoverBatch, recoveryInventory } = require("../src/registrationPaymentRecovery");
    const { generateRegistrationPaymentAcknowledgementPdf } = require("../src/registrationPaymentPdf");
    const { recordRegistrationPayment, registrationQuote, registrationPaymentAcknowledgement } = require("../src/customerMoneyRegistration");
    const { CLAIM_LEASE_SECONDS, CONFIRMATION_PATH, STATUSES, claimNextOutbox,
        deliverClaim, deliverOne, persistOutcome } = require("../src/registrationPaymentConfirmationWorker");
    const { canonicalJson } = require("../src/customerMoneyRegistration");
    const { signServiceRequest } = require("../src/serviceRequestAuth");

    const fixtureUsers = [];
    let cleanupClient;
    let statusServer;
    let browser;
    let releaseOldBrowserResponse;
    let oldBrowserResponseFinished;
    let createdPayments = [];
    try {
        const password = require("bcryptjs").hashSync("Phase9G4-synthetic-only-password", 4);
        const finance = await db.user.create({ data: {
            name: "Synthetic Phase 9G.4 Finance", email: `p9cd-phase9g4-finance-${crypto.randomUUID()}@example.invalid`,
            password, role: "ADMIN", adminRole: "FINANCE", isActive: true,
        } });
        const customer = await db.user.create({ data: {
            name: "Synthetic Phase 9G.4 Customer", email: `p9cd-phase9g4-customer-${crypto.randomUUID()}@example.invalid`,
            password, role: "CUSTOMER", isActive: true,
        } });
        fixtureUsers.push(finance.id, customer.id);
        const session = await db.authSession.create({ data: { id: crypto.randomUUID(), userId: customer.id, expiresAt: new Date(Date.now() + 3600000) } });
        const token = require("jsonwebtoken").sign({ userId: customer.id, sid: session.id }, process.env.JWT_SECRET,
            { expiresIn: "1h", algorithm: "HS256" });
        const express = require("express");
        const fixtureHost = express();
        fixtureHost.use(require("../server"));
        if (process.env.PHASE9G6_BROWSER === "1") {
            const dist = path.resolve(__dirname, "../../frontend-react/dist");
            assert.ok(fs.existsSync(path.join(dist, "index.html")), "build the React frontend before the browser audit");
            fixtureHost.use(express.static(dist));
            fixtureHost.get(["/applications", "/applications/payment-acknowledgement", "/applications/payment", "/announcements", "/wallet", "/wallet/add-money"], (_req, res) =>
                res.sendFile(path.join(dist, "index.html")));
        }
        await new Promise((resolve) => { statusServer = fixtureHost.listen(0, "127.0.0.1", resolve); });
        const statusOrigin = `http://127.0.0.1:${statusServer.address().port}`;
        let paymentPage;
        if (process.env.PHASE9G6_BROWSER === "1") {
            const { chromium } = require(process.env.PHASE9G6_PLAYWRIGHT_MODULE);
            browser = await chromium.launch({ headless: true });
            const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
            await context.addCookies([{ name: "indipay_token", value: token, url: statusOrigin, httpOnly: true }]);
            paymentPage = await context.newPage();
            paymentPage.on("response", (response) => {
                if (/\/api\/(auth\/me|customer-money\/registration-payments\/)/.test(response.url()))
                    console.log(`Phase 9H browser API ${new URL(response.url()).pathname}: ${response.status()}`);
            });
            await attachIsolatedApiRoute(paymentPage, token);
        }
        async function attachIsolatedApiRoute(page, sessionToken) {
            await page.route("**/*", async (route) => {
                const request = route.request();
                const requested = new URL(request.url());
                if (requested.origin === statusOrigin) return route.continue();
                if (requested.origin !== "http://localhost:5002") return route.abort();
                const origin = request.headers().origin ?? statusOrigin;
                const corsHeaders = {
                    "access-control-allow-origin": origin,
                    "access-control-allow-credentials": "true",
                    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
                    "access-control-allow-headers": "content-type,x-csrf-token,x-indipay-service-document,x-document-name,x-document-version,idempotency-key",
                    "vary": "Origin",
                };
                if (request.method() === "OPTIONS") {
                    return route.fulfill({ status: 204, headers: corsHeaders });
                }
                const forwarded = await route.fetch({
                    url: `${statusOrigin}${requested.pathname}${requested.search}`,
                    headers: { ...request.headers(), origin: "http://localhost:5173", cookie: `indipay_token=${sessionToken}` },
                });
                const headers = { ...forwarded.headers(), ...corsHeaders };
                return route.fulfill({ response: forwarded, headers });
            });
        }
        async function checkReceiptInBrowser(payment, message, { refresh = false } = {}) {
            if (!paymentPage) return;
            if (refresh) await paymentPage.getByRole("button", { name: "Refresh status" }).click();
            else await paymentPage.goto(`${statusOrigin}/applications/payment-acknowledgement?paymentReference=${payment.paymentReference}`);
            try {
                await paymentPage.getByText(message, { exact: true }).waitFor({ timeout: 8000 });
            } catch (error) {
                const rendered = await paymentPage.locator("body").innerText().catch(() => "<body unavailable>");
                const cookies = await paymentPage.context().cookies(statusOrigin);
                throw new Error(`Acknowledgement browser did not show ${message}; cookies=${cookies.map(cookie => cookie.name).join(",")}; rendered=${rendered.slice(0, 1800)}`, { cause: error });
            }
            assert.equal(await paymentPage.getByRole("button", { name: "Confirm Customer Money payment" }).count(), 0);
            assert.equal(await paymentPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        }
        async function statusApi(payment, expectedState, expectedHttpStatus = 200) {
            const result = await fetch(`http://127.0.0.1:${statusServer.address().port}/api/customer-money/registration-payments/${payment.paymentReference}/acknowledgement`,
                { headers: { Cookie: `indipay_token=${token}` } });
            assert.equal(result.status, expectedHttpStatus, await result.clone().text());
            if (expectedHttpStatus !== 200) return;
            assert.match(result.headers.get("cache-control"), /no-store/);
            const body = await result.json();
            assert.equal(body.currentPaymentStatus.state, expectedState);
            assert.equal(body.currentPaymentStatus.paymentActionsPermitted, false);
            assert.equal(body.acknowledgement.jaytradeConfirmationStatus, "PENDING");
            assert.doesNotMatch(JSON.stringify(body), /decisionEvidence|payloadDigest|leaseId|failureClass/);
            return body.currentPaymentStatus;
        }
        async function checkCompletedLifecycleInBrowser(payment, targetPage = paymentPage, ownerToken = token) {
            if (!targetPage) return;
            const response = await fetch(`http://127.0.0.1:${statusServer.address().port}/api/customer-money/registration-payments/${payment.paymentReference}/acknowledgement`,
                { headers: { Cookie: `indipay_token=${ownerToken}` } });
            assert.equal(response.status, 200);
            const body = await response.json();
            assert.equal(body.acknowledgement.paymentReference, payment.paymentReference);
            // Ordinary Phase 9G.4 mode exercises the completion UI contract
            // with a synthetic response. Phase 9H mode below uses a real
            // isolated accepted payment and Jaytrade activation instead.
            if (phase9hActivation) {
                assert.equal(body.currentPaymentStatus.state, "ACCEPTED");
                assert.equal(body.registrationLifecycle.state, "COMPLETED",
                    "Indipay must retrieve the persisted Jaytrade activation through the authenticated status API");
            } else {
                body.registrationLifecycle = { state: "COMPLETED",
                    applicationReference: body.acknowledgement.applicationReference,
                    registeredAt: "2026-12-04T10:20:30.000Z" };
                body.currentPaymentStatus = { ...body.currentPaymentStatus, state: "ACCEPTED",
                    paymentActionsPermitted: false, registrationActivationPending: false };
                body.acknowledgement.jaytradeConfirmationStatus = "ACCEPTED";
            }
            const pathname = `/api/customer-money/registration-payments/${payment.paymentReference}/acknowledgement`;
            const matcher = `**${pathname}`;
            await targetPage.route(matcher, (route) => route.fulfill({ status: 200,
                contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(body) }));
            for (const width of [390, 1440]) {
                await targetPage.setViewportSize({ width, height: 844 });
                await targetPage.goto(`${statusOrigin}/applications/payment-acknowledgement?paymentReference=${payment.paymentReference}`);
                await targetPage.getByText("Registration completed", { exact: true }).waitFor({ timeout: 8000 });
                await targetPage.getByText("Payment confirmed", { exact: true }).waitFor();
                assert.equal(await targetPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                await targetPage.reload();
                await targetPage.getByText("Registration completed", { exact: true }).waitFor();
            }
            await targetPage.unroute(matcher);
        }
        await postCustomerMoneyEntry(db, {
            userId: customer.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: 60000,
            sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(),
            reference: `P9G4-CREDIT-${crypto.randomUUID()}`,
            idempotencyKey: `P9G4-CREDIT-KEY-${crypto.randomUUID()}`, actorUserId: finance.id,
        });

        async function createPaidFixture(fixture, owner = customer) {
            const application = await db.application.create({ data: {
                applicationId: fixture.applicationReference, userId: owner.id,
                fullName: "Synthetic Phase 9G.4 Applicant", mobile: "9000000000", email: owner.email,
                service: fixture.service, address: "1 Synthetic Road", district: "Synthetic District",
                state: "Synthetic State", pincode: "123456", status: "Pending",
                leadId: String(fixture.leadId), leadSyncStatus: "SYNCED",
            } });
            const quote = await registrationQuote(db, owner.id, application.applicationId);
            assert.equal(quote.offer.amountPaise, fixture.amountPaise);
            assert.equal(quote.offer.service, fixture.service);
            const paymentResult = await recordRegistrationPayment(db, owner.id, application.applicationId, {
                confirmed: true, offerToken: quote.offerToken, idempotencyKey: `P9G4-PAY-${crypto.randomUUID()}`,
            });
            assert.equal(paymentResult.replayed, false);
            const payment = await db.customerMoneyRegistrationPayment.findUnique({
                where: { paymentReference: paymentResult.payment.paymentReference }, include: { ledgerEntry: true, confirmationOutbox: true },
            });
            assert.ok(payment?.confirmationOutbox);
            assert.equal(payment.confirmationOutbox.status, "PENDING");
            assert.equal(payment.confirmationOutbox.contractVersion, "indipay-jaytrade-registration-confirmation-v2");
            assert.equal(payment.confirmationOutbox.payload.leadId, fixture.leadId);
            assert.equal(payment.confirmationOutbox.payload.applicationReference, fixture.applicationReference);
            assert.equal(payment.confirmationOutbox.payloadDigest, crypto.createHash("sha256")
                .update(canonicalJson(payment.confirmationOutbox.payload), "utf8").digest("hex"));
            createdPayments.push({ application, payment });
            return { application, payment };
        }

        const workerEnv = process.env;
        const url = new URL(process.env.JAYTRADE_CONFIRMATION_API_URL);
        const signingNow = () => Date.now() - 295000;
        const first = await createPaidFixture(fixtures[0]);
        if (!paymentPage) await statusApi(first.payment, "CONFIRMATION_PENDING");
        await checkReceiptInBrowser(first.payment, "Payment confirmation in progress");
        if (paymentPage) {
            await paymentPage.goto(`${statusOrigin}/applications?id=${first.application.applicationId}`);
            await paymentPage.getByText("Payment confirmation in progress", { exact: true }).first().waitFor({ timeout: 8000 });
            await paymentPage.goto(`${statusOrigin}/applications/payment?id=${first.application.applicationId}`);
            await paymentPage.waitForURL("**/applications/payment-acknowledgement?*", { timeout: 8000 });
            await paymentPage.getByText("Payment confirmation in progress", { exact: true }).waitFor({ timeout: 8000 });
            assert.equal(await paymentPage.getByRole("button", { name: "Confirm Customer Money payment" }).count(), 0);
            let captured;
            let finished;
            const responseCaptured = new Promise((resolve) => { captured = resolve; });
            oldBrowserResponseFinished = new Promise((resolve) => { finished = resolve; });
            const release = new Promise((resolve) => { releaseOldBrowserResponse = resolve; });
            await paymentPage.route("**/acknowledgement", async (route) => {
                const request = route.request();
                const target = new URL(request.url());
                const response = await route.fetch({
                    url: statusOrigin + target.pathname + target.search,
                    headers: { ...request.headers(), cookie: `indipay_token=${token}` },
                    timeout: 5000,
                });
                captured();
                await release;
                await route.fulfill({ response }).catch(() => {});
                finished();
            }, { times: 1 });
            await paymentPage.getByRole("button", { name: "Refresh status" }).click();
            await Promise.race([responseCaptured, new Promise((_resolve, reject) =>
                setTimeout(() => reject(new Error("The stale-response fixture did not capture the pending status.")), 6000).unref())]);
        }
        const firstAckBefore = await registrationPaymentAcknowledgement(db, customer.id, first.payment.paymentReference);
        let committedPostResolve;
        let releasePost;
        const committedPost = new Promise((resolve) => { committedPostResolve = resolve; });
        const releasePostWait = new Promise((resolve) => { releasePost = resolve; });
        const calls = { post: 0, get: 0 };
        const lossyFetch = async (input, init) => {
            const method = init.method;
            if (method === "POST") {
                calls.post += 1;
                const response = await fetch(input, init);
                const responseText = await response.clone().text();
                let body;
                try { body = JSON.parse(responseText); } catch { body = null; }
                committedPostResolve({ status: response.status, body });
                await releasePostWait;
                if (response.status !== 200 || body?.outcome !== "accepted") {
                    throw new Error(`Synthetic Jaytrade POST did not accept: HTTP ${response.status} ${responseText}`);
                }
                throw new Error("synthetic lost response after Jaytrade committed acceptance");
            }
            if (method === "GET") calls.get += 1;
            return fetch(input, init);
        };
        const firstDelivery = deliverOne(db, { env: workerEnv, fetchImpl: lossyFetch, signingNow });
        const committed = await Promise.race([committedPost, new Promise((_, reject) => setTimeout(() => reject(new Error("Jaytrade POST did not respond")), 12000))]);
        if (committed.status !== 200 || committed.body?.outcome !== "accepted") {
            releasePost();
            await firstDelivery;
            assert.fail(`Synthetic Jaytrade POST response was not accepted: ${JSON.stringify(committed)}`);
        }
        const competingWorker = await deliverOne(db, { env: workerEnv, fetchImpl: async () => {
            throw new Error("a second worker must not obtain the active lease");
        }, signingNow });
        assert.equal(competingWorker, false, "a competing worker cannot claim the active lease");
        releasePost();
        assert.equal(await firstDelivery, true);
        assert.deepEqual(calls, { post: 1, get: 1 }, "lost POST response was recovered by signed reconciliation without a duplicate POST");
        let firstOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: first.payment.id } });
        assert.equal(firstOutbox.status, "DELIVERED");
        assert.equal((await statusApi(first.payment, "ACCEPTED")).registrationActivationPending, true);
        await checkReceiptInBrowser(first.payment, "Payment confirmed", { refresh: true });
        if (paymentPage) {
            releaseOldBrowserResponse();
            await oldBrowserResponseFinished;
            await paymentPage.getByText("Payment confirmed", { exact: true }).waitFor({ timeout: 8000 });
            await paymentPage.setViewportSize({ width: 1366, height: 900 });
            await paymentPage.evaluate(() => localStorage.setItem("indipay-theme", "dark"));
            await paymentPage.reload();
            await paymentPage.locator('.indipay-app-shell[data-theme="dark"]').waitFor();
            await paymentPage.getByText("Payment confirmed", { exact: true }).waitFor({ timeout: 8000 });
            await paymentPage.getByText("Awaiting registration completion", { exact: true }).waitFor({ timeout: 8000 });
        }
        assert.equal(firstOutbox.decisionEvidence.decision, "ACCEPTED");
        assert.equal(firstOutbox.decisionEvidence.payloadDigest, firstOutbox.payloadDigest);
        const ledgerCountBeforeOrphanAttempt = await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } });
        await assert.rejects(db.$transaction(async (tx) => {
            const account = await tx.customerMoneyAccount.findUnique({ where: { userId: customer.id } });
            return tx.customerMoneyLedgerEntry.create({ data: {
                accountId: account.id,
                userId: customer.id, type: "REGISTRATION_PAYMENT_COMPENSATION", fundingClassification: "VERIFIED_CUSTOMER_FUNDS",
                direction: "CREDIT", amountPaise: first.payment.amountPaise,
                sourceOperation: "registration_payment_compensation", sourceRecordId: first.payment.id,
                reference: `CMCMP-ORPHAN-${crypto.randomUUID()}`, idempotencyKey: `CMCMP:ORPHAN:${crypto.randomUUID()}`,
                actorUserId: null, reversalOfId: first.payment.ledgerEntryId,
            } });
        }, { isolationLevel: "Serializable" }), "a compensation credit without an immutable compensation record cannot commit");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), ledgerCountBeforeOrphanAttempt);
        assert.equal(await deliverOne(db, { env: workerEnv, fetchImpl: async () => {
            throw new Error("terminal outbox must not redeliver");
        }, signingNow }), false, "duplicate worker polling does not claim a delivered record");
        assert.deepEqual(await registrationPaymentAcknowledgement(db, customer.id, first.payment.paymentReference), firstAckBefore);

        const second = await createPaidFixture(fixtures[1]);
        const staleClaim = await claimNextOutbox(db);
        assert.equal(staleClaim.paymentReference, second.payment.paymentReference);
        const reclaimed = await claimNextOutbox(db, { now: new Date(staleClaim.leaseExpiresAt.getTime() + 1000) });
        assert.equal(reclaimed.id, staleClaim.id);
        assert.equal(reclaimed.recoveredLease, true);
        assert.ok(reclaimed.claimGeneration > staleClaim.claimGeneration);
        const staleWrite = await persistOutcome(db, staleClaim, {
            status: STATUSES.RETRYABLE, failureClass: "STALE_TEST_RESULT", nextAttemptAt: new Date(),
        });
        assert.equal(staleWrite, false, "expired lease generation cannot overwrite the reclaimer");
        assert.equal(await deliverClaim(db, reclaimed, { destination: url, env: workerEnv, signingNow }), true);
        const secondOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: second.payment.id } });
        assert.equal(secondOutbox.status, "DELIVERED");
        assert.equal(secondOutbox.decisionEvidence.decision, "ACCEPTED");

        const third = await createPaidFixture(fixtures[2]);
        const thirdAckBeforeCompensation = await registrationPaymentAcknowledgement(db, customer.id, third.payment.paymentReference);
        const closePayload = third.payment.confirmationOutbox.payload;
        const closeDigest = third.payment.confirmationOutbox.payloadDigest;
        await assert.rejects(compensateRegistrationPayment(db, third.payment.paymentReference, { env: workerEnv }),
            { status: 409 }, "a pending payment cannot be compensated");
        const fabricatedClosure = {
            success: true, outcome: "closed", replayed: false, confirmationId: "caller-supplied-confirmation",
            paymentReference: third.payment.paymentReference, applicationReference: third.application.applicationId,
            leadId: closePayload.leadId, offerId: closePayload.offerId, offerVersion: closePayload.offerVersion,
            amountPaise: closePayload.amountPaise, currency: closePayload.currency, ledgerReference: closePayload.ledgerReference,
            paymentTimestamp: closePayload.paymentTimestamp, contractVersion: closePayload.contractVersion,
            payloadDigest: closeDigest, environment: "SYNTHETIC", decision: "CLOSED_NOT_ACCEPTED",
            decisionAt: new Date().toISOString(),
        };
        await assert.rejects(db.customerMoneyRegistrationConfirmationOutbox.update({
            where: { paymentId: third.payment.id }, data: { status: "CLOSED", decisionEvidence: fabricatedClosure,
                decisionRecordedAt: new Date(), failureClass: null },
        }), /authenticated immutable decision evidence/i);
        assert.equal((await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: third.payment.id } })).status,
            "PENDING", "failed evidence insertion leaves the outbox unchanged");
        const closeEndpoint = `${CONFIRMATION_PATH}/${encodeURIComponent(third.payment.paymentReference)}/close`;
        const closeHeaders = signServiceRequest({ method: "POST", endpoint: closeEndpoint,
            contractVersion: closePayload.contractVersion, payloadDigest: closeDigest,
            env: workerEnv, now: signingNow() });
        const closeResponse = await fetch(new URL(closeEndpoint, url), { method: "POST", redirect: "error",
            headers: { ...closeHeaders, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(closePayload), signal: AbortSignal.timeout(5000) });
        assert.equal(closeResponse.status, 200, await closeResponse.clone().text());
        assert.equal((await closeResponse.json()).decision, "CLOSED_NOT_ACCEPTED");
        const uncommittedClosure = new Proxy(db, {
            get(target, key) {
                if (key === "$executeRawUnsafe") return async () => { throw new Error("synthetic loss before closure persistence"); };
                const value = Reflect.get(target, key, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
        await assert.rejects(deliverOne(uncommittedClosure, { env: workerEnv, signingNow }), /loss before closure persistence/);
        const interruptedOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: third.payment.id } });
        assert.equal(interruptedOutbox.status, "CLAIMED");
        assert.equal((await recoveryInventory(db)).find((row) => row.paymentReference === third.payment.paymentReference).status,
            "PENDING_CONFIRMATION");
        const restartEnv = { ...workerEnv, INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "1" };
        assert.equal(await recoverBatch(db, { env: restartEnv }), 0, "an uncommitted decision cannot authorize recovery");
        const restartedClaim = await claimNextOutbox(db, { now: new Date(interruptedOutbox.leaseExpiresAt.getTime() + 1) });
        assert.equal(restartedClaim.paymentReference, third.payment.paymentReference);
        assert.equal(await deliverClaim(db, restartedClaim, { destination: url, env: workerEnv, signingNow }), true);
        const thirdOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: third.payment.id } });
        assert.equal(thirdOutbox.status, "CLOSED");
        await statusApi(third.payment, "REVERSAL_PENDING");
        await checkReceiptInBrowser(third.payment, "Wallet reversal pending");
        assert.equal(thirdOutbox.decisionEvidence.decision, "CLOSED_NOT_ACCEPTED");
        assert.match(thirdOutbox.decisionEvidenceMac, /^[0-9a-f]{64}$/);
        await assert.rejects(compensateRegistrationPayment(db, first.payment.paymentReference, { env: workerEnv }),
            { status: 409 }, "an authenticated ACCEPTED decision cannot authorize compensation");

        function failingCreateClient(base, modelName) {
            return new Proxy(base, {
                get(target, key) {
                    if (key === "$transaction") return (callback, options) => target.$transaction((tx) => callback(new Proxy(tx, {
                        get(txTarget, txKey) {
                            const delegate = Reflect.get(txTarget, txKey, txTarget);
                            if (txKey === modelName) return new Proxy(delegate, {
                                get(delegateTarget, delegateKey) {
                                    if (delegateKey === "create") return async () => { throw new Error(`synthetic forced ${modelName} insertion failure`); };
                                    const method = Reflect.get(delegateTarget, delegateKey, delegateTarget);
                                    return typeof method === "function" ? method.bind(delegateTarget) : method;
                                },
                            });
                            return typeof delegate === "function" ? delegate.bind(txTarget) : delegate;
                        },
                    })), options);
                    const value = Reflect.get(target, key, target);
                    return typeof value === "function" ? value.bind(target) : value;
                },
            });
        }

        const thirdBalanceBefore = await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } });
        const thirdLedgerCountBefore = await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } });
        for (const failedModel of ["customerMoneyRegistrationPaymentCompensation", "customerMoneyRegistrationPaymentCompensationAudit"]) {
            await assert.rejects(compensateRegistrationPayment(failingCreateClient(db, failedModel), third.payment.paymentReference,
                { env: workerEnv }), new RegExp(`synthetic forced ${failedModel} insertion failure`));
            assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise,
                thirdBalanceBefore.balancePaise, `${failedModel} failure rolls back the wallet credit`);
            assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), thirdLedgerCountBefore,
                `${failedModel} failure rolls back the compensation ledger entry`);
            assert.equal(await db.customerMoneyRegistrationPaymentCompensation.count({ where: { paymentId: third.payment.id } }), 0);
        }
        const recoveryEnv = { ...workerEnv, INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "1" };
        const recoveryStatus = async (paymentReference) =>
            (await recoveryInventory(db)).find((row) => row.paymentReference === paymentReference);
        assert.equal((await recoveryStatus(third.payment.paymentReference)).status, "AWAITING_COMPENSATION");
        assert.equal((await recoveryStatus(first.payment.paymentReference)).status, "ACCEPTED");
        await assert.rejects(db.customerMoneyRegistrationRecovery.create({ data: {
            outboxId: thirdOutbox.id, attempts: 0, nextAttemptAt: new Date(),
        } }), /check constraint/i);
        assert.equal(await recoverBatch(db, { env: workerEnv }), 0, "recovery is opt-in");
        await assert.rejects(recoverBatch(db, { env: { ...recoveryEnv, NODE_ENV: "production" } }),
            { code: "SYNTHETIC_WORKER_DISABLED" });
        const interrupted = new Proxy(db, {
            get(target, key) {
                if (key === "$transaction") return (callback, options) => target.$transaction(async (tx) => {
                    await callback(tx);
                    throw Object.assign(new Error("synthetic interruption before commit"), { code: "P1001" });
                }, options);
                const value = Reflect.get(target, key, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
        const lostClaim = new Proxy(interrupted, {
            get(target, key) {
                if (key === "$executeRaw") return async () => { throw new Error("synthetic crash before retry bookkeeping"); };
                return Reflect.get(target, key);
            },
        });
        await assert.rejects(recoverBatch(lostClaim, { env: recoveryEnv }), /crash before retry bookkeeping/);
        const abandoned = await recoveryStatus(third.payment.paymentReference);
        assert.equal(abandoned.status, "CLAIMED_OR_INTERRUPTED");
        assert.equal(await recoverBatch(db, { env: recoveryEnv }), 0, "active claim prevents early recovery");
        assert.equal(await recoverBatch(interrupted, { env: recoveryEnv,
            now: () => new Date(abandoned.nextAttemptAt.getTime() + 1) }), 0);
        const retryStatus = await recoveryStatus(third.payment.paymentReference);
        assert.equal(retryStatus.status, "RETRY_SCHEDULED", JSON.stringify(retryStatus));
        const staleRecoveryWrite = await db.customerMoneyRegistrationRecovery.updateMany({
            where: { outboxId: thirdOutbox.id, attempts: abandoned.attempts, manualReview: false },
            data: { manualReview: true },
        });
        assert.equal(staleRecoveryWrite.count, 0, "an expired recovery worker cannot block its replacement");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), thirdLedgerCountBefore);
        assert.equal(await recoverBatch(db, { env: recoveryEnv }), 0, "retry waits for its durable due time");
        assert.equal(await recoverBatch(db, { env: recoveryEnv, now: () => new Date(retryStatus.nextAttemptAt.getTime() + 1) }), 1,
            "a fresh recovery scan discovers the committed closure and retries after interruption");
        const thirdCompensation = await compensateRegistrationPayment(db, third.payment.paymentReference, { env: workerEnv });
        assert.equal(thirdCompensation.replayed, true);
        const completedStatus = await statusApi(third.payment, "COMPENSATED");
        assert.equal(completedStatus.compensationAmountPaise, 12345);
        assert.equal(completedStatus.compensationReference, thirdCompensation.compensation.compensationReference);
        await checkReceiptInBrowser(third.payment, "Money returned to wallet", { refresh: true });
        if (paymentPage) {
            await paymentPage.getByText(new RegExp(completedStatus.compensationReference)).waitFor({ timeout: 8000 });
            console.log("Phase 9G.6 browser verified pending, accepted, awaiting reversal and compensated acknowledgement states.");
        }
        const storedCompensation = await db.customerMoneyRegistrationPaymentCompensation.findUniqueOrThrow({
            where: { paymentId: third.payment.id },
        });
        await assert.rejects(db.customerMoneyRegistrationPaymentCompensation.create({
            data: { ...storedCompensation, id: crypto.randomUUID() },
        }), { code: "P2002" });
        await assert.rejects(db.customerMoneyRegistrationPaymentCompensationAudit.updateMany({
            where: { compensationId: storedCompensation.id }, data: { details: {} },
        }), /immutable/i);
        await assert.rejects(db.customerMoneyRegistrationPaymentCompensationAudit.deleteMany({
            where: { compensationId: storedCompensation.id },
        }), /immutable/i);
        assert.equal(thirdCompensation.compensation.amountPaise, Number(third.payment.amountPaise));
        assert.equal(thirdCompensation.compensation.postCompensationBalancePaise, 35310);
        const repeatedThirdCompensation = await Promise.all(Array.from({ length: 5 }, () =>
            compensateRegistrationPayment(db, third.payment.paymentReference, { env: workerEnv })));
        assert.ok(repeatedThirdCompensation.every((result) => result.replayed &&
            result.compensation.compensationReference === thirdCompensation.compensation.compensationReference));
        await assert.rejects(db.customerMoneyRegistrationPaymentCompensation.update({
            where: { paymentId: third.payment.id }, data: { compensationReference: `CMCMP-${crypto.randomUUID()}` },
        }), /immutable/i);
        await assert.rejects(db.customerMoneyRegistrationPaymentCompensation.delete({
            where: { paymentId: third.payment.id },
        }), /immutable/i);
        await assert.rejects(db.customerMoneyRegistrationConfirmationOutbox.update({
            where: { paymentId: third.payment.id }, data: { decisionEvidenceMac: "0".repeat(64) },
        }), /decision evidence is immutable/i);
        await assert.rejects(db.customerMoneyRegistrationConfirmationOutbox.update({
            where: { paymentId: third.payment.id }, data: { status: "PENDING" },
        }), /terminal delivery decisions cannot be changed/i);
        assert.deepEqual(await registrationPaymentAcknowledgement(db, customer.id, third.payment.paymentReference),
            thirdAckBeforeCompensation, "compensation never rewrites the historical payment receipt");

        const fourth = await createPaidFixture(fixtures[3]);
        const changeResponse = await fetch(`${url.origin}/__phase9g4_fixture/change_approval`, {
            method: "POST", headers: { "Content-Type": "application/json",
                "X-Phase9G4-Fixture-Token": process.env.PHASE9G4_FIXTURE_CONTROL_TOKEN },
            body: JSON.stringify({ applicationReference: fixtures[3].applicationReference }),
            redirect: "error", signal: AbortSignal.timeout(5000),
        });
        assert.equal(changeResponse.status, 200, await changeResponse.clone().text());
        const walletBeforeRetry = await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } });
        const ledgerBeforeRetry = await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } });
        assert.equal(await deliverOne(db, { env: workerEnv, signingNow }), true);
        const fourthOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: fourth.payment.id } });
        assert.equal(fourthOutbox.status, "RETRYABLE");
        assert.equal(fourthOutbox.decisionEvidence, null);
        assert.equal(fourthOutbox.failureClass, "AUTHORITATIVE_CONFLICT_UNRESOLVED");
        assert.equal((await recoveryStatus(fourth.payment.paymentReference)).status, "DELIVERY_RETRY_SCHEDULED");
        assert.equal(await recoverBatch(db, { env: recoveryEnv }), 0, "an unresolved delivery does not enter recovery");
        assert.equal((await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } })).balancePaise,
            walletBeforeRetry.balancePaise, "retryable delivery does not change the wallet balance");
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), ledgerBeforeRetry,
            "retryable delivery does not create ledger entries");
        await assert.rejects(compensateRegistrationPayment(db, fourth.payment.paymentReference, { env: workerEnv }),
            { status: 409 }, "a retryable outbox without authenticated closure evidence cannot authorize compensation");

        const fourthPayload = fourth.payment.confirmationOutbox.payload;
        const fourthCloseEndpoint = `${CONFIRMATION_PATH}/${encodeURIComponent(fourth.payment.paymentReference)}/close`;
        const fourthCloseHeaders = signServiceRequest({ method: "POST", endpoint: fourthCloseEndpoint,
            contractVersion: fourthPayload.contractVersion, payloadDigest: fourth.payment.confirmationOutbox.payloadDigest,
            env: workerEnv, now: signingNow() });
        const fourthCloseResponse = await fetch(new URL(fourthCloseEndpoint, url), { method: "POST", redirect: "error",
            headers: { ...fourthCloseHeaders, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(fourthPayload), signal: AbortSignal.timeout(5000) });
        assert.equal(fourthCloseResponse.status, 200, await fourthCloseResponse.clone().text());
        assert.equal((await fourthCloseResponse.json()).decision, "CLOSED_NOT_ACCEPTED",
            "Phase 9G.5A historical approval snapshot permits closure after the mutable approval changed");
        await db.customerMoneyRegistrationConfirmationOutbox.update({
            where: { paymentId: fourth.payment.id }, data: { nextAttemptAt: new Date() },
        });
        assert.equal(await deliverOne(db, { env: workerEnv, signingNow }), true,
            "the worker reconciles the durable closed decision before any retry POST");
        const fourthClosedOutbox = await db.customerMoneyRegistrationConfirmationOutbox.findUnique({ where: { paymentId: fourth.payment.id } });
        assert.equal(fourthClosedOutbox.status, "CLOSED");
        assert.equal(fourthClosedOutbox.decisionEvidence.decision, "CLOSED_NOT_ACCEPTED");
        assert.match(fourthClosedOutbox.decisionEvidenceMac, /^[0-9a-f]{64}$/);

        const retryDb = (() => {
            let injectOnce = true;
            return new Proxy(db, {
                get(target, key) {
                    if (key === "$transaction") return (callback, options) => {
                        if (injectOnce) {
                            injectOnce = false;
                            return target.$transaction(callback, options).then(() => {
                                throw Object.assign(new Error("synthetic loss of acknowledgement after commit"), { code: "P1001" });
                            });
                        }
                        return target.$transaction(callback, options);
                    };
                    const value = Reflect.get(target, key, target);
                    return typeof value === "function" ? value.bind(target) : value;
                },
            });
        })();
        const fundingReference = `P9G5B-FUND-${crypto.randomUUID()}`;
        const fundingKey = `P9G5B-FUND-KEY-${crypto.randomUUID()}`;
        const billId = crypto.randomUUID();
        const billReference = `P9G5B-BILL-${crypto.randomUUID()}`;
        const billKey = `P9G5B-BILL-KEY-${crypto.randomUUID()}`;
        const concurrentResults = await Promise.all([
            ...Array.from({ length: 6 }, () => recoverBatch(retryDb, { env: recoveryEnv })),
            postCustomerMoneyEntry(db, { userId: customer.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: 800,
                sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(), reference: fundingReference,
                idempotencyKey: fundingKey, actorUserId: finance.id }),
            postCustomerMoneyEntry(db, { userId: customer.id, type: "SERVICE_BILL_PAYMENT", direction: "DEBIT", amountPaise: 200,
                sourceOperation: "service_bill_payment", sourceRecordId: billId, reference: billReference, idempotencyKey: billKey }),
        ]);
        assert.equal(concurrentResults.slice(0, 6).reduce((sum, result) => sum + result, 0), 0,
            "the worker lost acknowledgement of the committed credit");
        assert.equal((await recoveryStatus(fourth.payment.paymentReference)).status, "COMPENSATED");
        assert.equal(await recoverBatch(db, { env: recoveryEnv, now: () => new Date(Date.now() + 120000) }), 0,
            "a committed compensation is never rediscovered even after the claim expires");
        const secondCompensation = await db.customerMoneyRegistrationPaymentCompensation.findUnique({ where: { paymentId: fourth.payment.id } });
        assert.ok([35110n, 35310n, 35910n, 36110n].includes(secondCompensation.postCompensationBalancePaise),
            "the immutable post-credit balance reflects the serialized funding/debit/compensation order");

        for (const { application, payment } of createdPayments) {
            const current = await db.customerMoneyRegistrationPayment.findUnique({
                where: { id: payment.id }, include: { ledgerEntry: true },
            });
            assert.equal(current.status, "RECORDED");
            assert.equal(current.confirmationStatus, "PENDING", "delivery state does not overwrite payment accounting state");
            assert.equal(current.ledgerEntry.direction, "DEBIT");
            assert.equal(current.ledgerEntry.amountPaise, current.amountPaise);
            assert.deepEqual(await registrationPaymentAcknowledgement(db, customer.id, payment.paymentReference),
                await registrationPaymentAcknowledgement(db, customer.id, payment.paymentReference));
            assert.equal(application.status, "Pending");
        }
        const reconciliation = await reconcileCustomerMoneyAccount(db, customer.id);
        const [independent] = await db.$queryRaw`
            SELECT
                sum("amountPaise") FILTER (WHERE "type" = 'REGISTRATION_PAYMENT') AS debits,
                sum("amountPaise") FILTER (WHERE "type" = 'REGISTRATION_PAYMENT_COMPENSATION') AS recovery,
                sum(CASE WHEN direction = 'CREDIT' THEN "amountPaise" ELSE -"amountPaise" END) AS net
              FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ${customer.id}
        `;
        assert.equal(String(independent.debits), "49380");
        assert.equal(String(independent.recovery), "24690");
        assert.equal(String(independent.net), "35910");
        assert.equal(reconciliation.matched, true);
        assert.equal(reconciliation.differencePaise, 0n);
        const finalAccount = await db.customerMoneyAccount.findUnique({ where: { userId: customer.id } });
        assert.equal(finalAccount.balancePaise, walletBeforeRetry.balancePaise +
            BigInt(fourth.payment.amountPaise) + 800n - 200n,
            "one compensation plus concurrent funding/debit operations preserve the exact ledger balance");
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: customer.id } }), 4);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id, type: "REGISTRATION_PAYMENT" } }), 4);
        assert.equal(await db.customerMoneyRegistrationPaymentCompensation.count({ where: { userId: customer.id } }), 2);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id, type: "REGISTRATION_PAYMENT_COMPENSATION" } }), 2);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: customer.id } }), ledgerBeforeRetry + 3,
            "the only ledger changes after delivery are the compensation, funding and service debit");
        assert.equal(reconciliation.compensationIssues.length, 0);
        assert.equal(await db.customerMoneyRegistrationPaymentAudit.count({ where: { paymentId: third.payment.id } }), 1);
        const firstAckAfterWalletTransactions = await registrationPaymentAcknowledgement(db, customer.id, first.payment.paymentReference);
        assert.deepEqual(firstAckAfterWalletTransactions, firstAckBefore,
            "compensation, later funding and debit do not alter the original acknowledgement");
        const historicalPdf = await generateRegistrationPaymentAcknowledgementPdf(firstAckAfterWalletTransactions);
        const historicalPdfParser = new PDFParse({ data: historicalPdf });
        try {
            const historicalPdfText = (await historicalPdfParser.getText()).text.replace(/\s+/g, " ").trim();
            assert.ok(historicalPdfText.includes(first.payment.paymentReference));
            assert.ok(historicalPdfText.includes("INR 123.45"), "PDF uses the original immutable payment amount");
            assert.ok(historicalPdfText.includes("INR 476.55"), "PDF uses the original post-debit balance");
            assert.ok(!historicalPdfText.includes("INR 359.10"), "PDF never substitutes the later current wallet balance");
        } finally { await historicalPdfParser.destroy(); }
        const otherCustomer = await db.user.create({ data: {
            name: "Synthetic Recovery Audit Customer", email: `p9cd-recovery-audit-${crypto.randomUUID()}@example.invalid`,
            password, role: "CUSTOMER", isActive: true,
        } });
        fixtureUsers.push(otherCustomer.id);
        await postCustomerMoneyEntry(db, {
            userId: otherCustomer.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: 15000,
            sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(),
            reference: `P9G5D-FUND-${crypto.randomUUID()}`, idempotencyKey: `P9G5D-FUND-${crypto.randomUUID()}`,
            actorUserId: finance.id,
        });
        const { payment: fifth } = await createPaidFixture(fixtures[4], otherCustomer);
        if (paymentPage && !phase9hActivation) {
            const otherSession = await db.authSession.create({ data: {
                id: crypto.randomUUID(), userId: otherCustomer.id, expiresAt: new Date(Date.now() + 3600000),
            } });
            const otherToken = require("jsonwebtoken").sign({ userId: otherCustomer.id, sid: otherSession.id }, process.env.JWT_SECRET,
                { expiresIn: "1h", algorithm: "HS256" });
            const completedContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
            await completedContext.addCookies([{ name: "indipay_token", value: otherToken, url: statusOrigin, httpOnly: true }]);
            const completedPage = await completedContext.newPage();
            await attachIsolatedApiRoute(completedPage, otherToken);
            await checkCompletedLifecycleInBrowser(fifth, completedPage, otherToken);
            await completedContext.close();
        }
        await statusApi(fifth, null, 404);
        const fifthPath = `${CONFIRMATION_PATH}/${encodeURIComponent(fifth.paymentReference)}/close`;
        const fifthOutbox = fifth.confirmationOutbox;
        const fifthClose = await fetch(new URL(fifthPath, url), {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
            headers: { ...signServiceRequest({ method: "POST", endpoint: fifthPath, contractVersion: fifthOutbox.contractVersion,
                payloadDigest: fifthOutbox.payloadDigest, env: workerEnv, now: signingNow() }), "Content-Type": "application/json" },
            body: JSON.stringify(fifthOutbox.payload),
        });
        assert.equal(fifthClose.status, 200, await fifthClose.clone().text());
        assert.equal((await fifthClose.json()).decision, "CLOSED_NOT_ACCEPTED");
        assert.equal(await deliverOne(db, { env: workerEnv, signingNow }), true);
        assert.equal(await recoverBatch(db, { env: recoveryEnv }), 1);
        const otherAccount = await db.customerMoneyAccount.findUniqueOrThrow({ where: { userId: otherCustomer.id } });
        assert.equal(otherAccount.balancePaise, 15000n);
        const otherEntries = await db.customerMoneyLedgerEntry.findMany({ where: { userId: otherCustomer.id } });
        assert.deepEqual(otherEntries.map(({ type, amountPaise }) => [type, amountPaise]).sort(), [
            ["REGISTRATION_PAYMENT", 12345n], ["REGISTRATION_PAYMENT_COMPENSATION", 12345n], ["VERIFIED_CREDIT", 15000n],
        ]);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: otherCustomer.id } }), 1);
        const otherCompensation = await db.customerMoneyRegistrationPaymentCompensation.findUniqueOrThrow({ where: { paymentId: fifth.id } });
        assert.equal(otherCompensation.accountId, otherAccount.id);
        assert.equal(await db.customerMoneyRegistrationPaymentCompensationAudit.count({ where: { compensationId: otherCompensation.id } }), 1);
        assert.equal((await db.customerMoneyAccount.findUniqueOrThrow({ where: { userId: customer.id } })).balancePaise, 35910n);
        if (phase9hActivation) {
            const activationCustomer = await db.user.create({ data: {
                name: "Synthetic Phase 9H Activation Customer",
                email: `p9cd-phase9h-activation-${crypto.randomUUID()}@example.invalid`, password,
                role: "CUSTOMER", isActive: true,
            } });
            fixtureUsers.push(activationCustomer.id);
            await postCustomerMoneyEntry(db, {
                userId: activationCustomer.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: 15000,
                sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(),
                reference: `P9H-FUND-${crypto.randomUUID()}`, idempotencyKey: `P9H-FUND-${crypto.randomUUID()}`,
                actorUserId: finance.id,
            });
            const { payment: activationPayment } = await createPaidFixture(fixtures[5], activationCustomer);
            if (phase9j5Payment) {
                await postCustomerMoneyEntry(db, {
                    userId: activationCustomer.id, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: 50000,
                    sourceOperation: "wallet_credit_request", sourceRecordId: crypto.randomUUID(),
                    reference: `P9J5-FUND-${crypto.randomUUID()}`, idempotencyKey: `P9J5-FUND-KEY-${crypto.randomUUID()}`,
                    actorUserId: finance.id,
                });
            }
            const activationAckBefore = await registrationPaymentAcknowledgement(db, activationCustomer.id,
                activationPayment.paymentReference);
            const activationPdfBefore = await generateRegistrationPaymentAcknowledgementPdf(activationAckBefore);
            const extractPdfText = async (bytes) => {
                const parser = new PDFParse({ data: bytes });
                try { return (await parser.getText()).text.replace(/\s+/g, " ").trim(); }
                finally { await parser.destroy(); }
            };
            const activationPdfTextBefore = await extractPdfText(activationPdfBefore);
            assert.equal(await deliverOne(db, { env: workerEnv, signingNow }), true);
            const activationSession = await db.authSession.create({ data: {
                id: crypto.randomUUID(), userId: activationCustomer.id, expiresAt: new Date(Date.now() + 3600000),
            } });
            const activationToken = require("jsonwebtoken").sign({ userId: activationCustomer.id, sid: activationSession.id }, process.env.JWT_SECRET,
                { expiresIn: "1h", algorithm: "HS256" });
            const completedContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
            await completedContext.addCookies([{ name: "indipay_token", value: activationToken, url: statusOrigin, httpOnly: true }]);
            const completedPage = await completedContext.newPage();
            await attachIsolatedApiRoute(completedPage, activationToken);
            await completedPage.goto(`${statusOrigin}/applications?id=${encodeURIComponent(activationPayment.applicationId)}`);
            await completedPage.locator(".customer-application-card").waitFor();
            assert.deepEqual(await completedPage.locator(".applications-type-tab strong").allTextContents(), ["1", "0"]);
            assert.equal(await completedPage.locator(".registered-service-journey").count(), 0);
            const activationResponse = await fetch(new URL("/__phase9h_fixture/activate", url), {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
                headers: { "Content-Type": "application/json", "X-Phase9H-Fixture-Token": process.env.PHASE9G4_FIXTURE_CONTROL_TOKEN },
                body: JSON.stringify({ paymentReference: activationPayment.paymentReference }),
            });
            assert.equal(activationResponse.status, 200, await activationResponse.clone().text());
            assert.equal((await activationResponse.json()).state, "ACTIVATED");

            await completedPage.getByRole("button", { name: "Refresh applications" }).click();
            await completedPage.locator(".registered-service-journey").waitFor();
            assert.deepEqual(await completedPage.locator(".applications-type-tab strong").allTextContents(), ["0", "1"]);
            await checkCompletedLifecycleInBrowser(activationPayment, completedPage, activationToken);

            if (paymentPage) {
                const applicationPage = await completedContext.newPage();
                await attachIsolatedApiRoute(applicationPage, activationToken);
                await applicationPage.goto(`${statusOrigin}/applications?id=${encodeURIComponent(activationPayment.applicationId)}`);
                await applicationPage.getByText("Service documents", { exact: true }).waitFor({ timeout: 12000 });
                const journey = applicationPage.locator(".registered-service-journey");
                assert.equal(await journey.locator("[aria-current=step] strong").innerText(), "Registered");
                assert.equal(await journey.locator(".application-progress-step").count(), 4);
                assert.equal(await applicationPage.getByLabel("Choose a file").count(), 0);
                const tabs = applicationPage.locator(".applications-type-tab");
                assert.deepEqual(await tabs.locator("strong").allTextContents(), ["0", "1"]);
                await tabs.first().click();
                assert.equal(await applicationPage.locator(".customer-application-card").count(), 0);
                await tabs.last().click();
                assert.equal(await applicationPage.locator(".customer-application-card").count(), 1);
                const blockedProgress = "**/api/service-processing/customer-money/**";
                await applicationPage.route(blockedProgress, (route) => route.abort());
                await applicationPage.getByRole("button", { name: "Refresh applications" }).click();
                await applicationPage.getByText("Showing the last verified service progress.").waitFor();
                assert.deepEqual(await tabs.locator("strong").allTextContents(), ["0", "1"]);
                assert.equal(await journey.locator("[aria-current=step] strong").innerText(), "Registered");
                await applicationPage.unroute(blockedProgress);
                const screenshotDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "indipay-phase9i4-"));
                for (const width of [320, 390, 430, 1440]) {
                    await applicationPage.setViewportSize({ width, height: 900 });
                    for (const theme of ["light", "dark"]) {
                        await applicationPage.evaluate((value) => localStorage.setItem("indipay-theme", value), theme);
                        await applicationPage.reload();
                        await journey.waitFor();
                        assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                        await applicationPage.screenshot({ path: path.join(screenshotDir, `${width}-${theme}.png`) });
                    }
                }
                console.log("Phase 9I.4 screenshots:", screenshotDir);
                await applicationPage.getByRole("heading", { name: "Identity proof", exact: true }).waitFor();
                assert.equal(await applicationPage.locator(".registered-document-request").innerText().then((value) => value.includes("Required")), true);
                assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                const proofPath = path.join(require("node:os").tmpdir(), `p9i2-proof-${crypto.randomUUID()}.jpg`);
                fs.copyFileSync(process.env.PHASE9I2_FIXTURE_PNG, proofPath);
                let staffContext;
                try {
                    staffContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
                    let staffPage = await staffContext.newPage();
                    await staffPage.goto(`${url.origin}/login`);
                    await staffPage.locator("[name=email]").fill(fixtures[5].staff_email);
                    await staffPage.locator("[name=password]").fill("Phase9G4-synthetic-only-password");
                    await staffPage.locator("button[type=submit]").click();
                    await staffPage.waitForLoadState("domcontentloaded");
                    const detailUrl = `${url.origin}/registered-customers?q=${encodeURIComponent(activationPayment.applicationId)}`;
                    await staffPage.goto(detailUrl);
                    await staffPage.getByRole("link", { name: "View details" }).click();
                    await staffPage.getByRole("button", { name: "Begin service processing" }).click();
                    await staffPage.getByText(/Current internal stage: Documents Collection/).waitFor();
                    await applicationPage.locator(".registered-documents-refresh").click();
                    await journey.locator("[aria-current=step] strong").filter({ hasText: "Documents Collection" }).waitFor();
                    await applicationPage.getByLabel("Choose a file").setInputFiles(proofPath);
                    await applicationPage.getByRole("button", { name: "Submit document" }).click();
                    await applicationPage.getByText("Document submitted for employee review.", { exact: true }).waitFor();
                    await applicationPage.getByText("Submitted for review", { exact: true }).waitFor();
                    await staffPage.reload();
                    const serviceUrl = staffPage.url();
                    const signInStaff = async (page, email) => {
                        await page.goto(`${url.origin}/login`);
                        await page.locator("[name=email]").fill(email);
                        await page.locator("[name=password]").fill("Phase9G4-synthetic-only-password");
                        await page.locator("button[type=submit]").click();
                        await page.waitForLoadState("domcontentloaded");
                        await page.goto(serviceUrl);
                    };
                    for (const width of [390, 1440]) {
                        const manager = await browser.newContext({ viewport: { width, height: 900 } });
                        try {
                            const managementPage = await manager.newPage();
                            await signInStaff(managementPage, fixtures[5].head_email);
                            const account = await managementPage.locator("script[src$='/jaytrade-theme.js']").getAttribute("data-account");
                            const theme = width === 390 ? "dark" : "light";
                            await managementPage.evaluate(({ account, theme }) =>
                                localStorage.setItem("jaytrade-theme:" + account, theme), { account, theme });
                            await managementPage.reload();
                            assert.equal(await managementPage.locator("html").getAttribute("data-jaytrade-theme"), theme);
                            const form = managementPage.locator("form").filter({ has: managementPage.getByLabel("Replacement executive") });
                            await form.getByLabel("Replacement executive").selectOption(String(fixtures[5].replacement_id));
                            await form.getByLabel("Reason for reassignment").fill("Synthetic workload transfer");
                            assert.equal(await managementPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                            if (width === 1440) {
                                await form.getByRole("button", { name: "Confirm reassignment" }).click();
                                await managementPage.getByText("Service reassigned.", { exact: true }).waitFor();
                                await managementPage.getByText("Assignment history", { exact: true }).click();
                                await managementPage.getByText("Synthetic workload transfer", { exact: true }).waitFor();
                            }
                            await managementPage.screenshot({ path: path.join(screenshotDir, `management-${width}.png`) });
                        } finally { await manager.close(); }
                    }
                    const oldReview = staffPage.locator(".registered-document").filter({ hasText: "Identity proof" });
                    const privateFile = await oldReview.getByRole("link", { name: /Download/ }).getAttribute("href");
                    assert.equal((await staffPage.request.get(new URL(privateFile, serviceUrl).href)).status(), 404);
                    await oldReview.getByRole("combobox").selectOption("verified");
                    const deniedReview = staffPage.waitForResponse((response) =>
                        response.request().method() === "POST" && response.url().includes("/documents/"));
                    await oldReview.getByRole("button", { name: "Save review" }).click();
                    assert.equal((await deniedReview).status(), 403);
                    assert.equal((await staffPage.goto(serviceUrl)).status(), 404);
                    await staffContext.close();
                    staffContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
                    staffPage = await staffContext.newPage();
                    await signInStaff(staffPage, fixtures[5].replacement_email);
                    assert.equal((await staffPage.request.get(new URL(privateFile, serviceUrl).href)).status(), 200);
                    await applicationPage.locator(".registered-documents-refresh").click();
                    await applicationPage.getByText(fixtures[5].replacement_name, { exact: true }).waitFor();
                    assert.deepEqual(await tabs.locator("strong").allTextContents(), ["0", "1"]);
                    const staleReviewer = await staffContext.newPage();
                    await staleReviewer.goto(detailUrl);
                    await staleReviewer.getByRole("link", { name: "View details" }).click();
                    const review = staffPage.locator(".registered-document").filter({ hasText: "Identity proof" });
                    await review.getByRole("combobox").selectOption("rejected");
                    await review.getByLabel(/Customer-facing rejection or resubmission reason/).fill("Please provide a clear synthetic scan.");
                    const rejectResponse = staffPage.waitForResponse((response) =>
                        response.request().method() === "POST" && response.url().includes("/documents/"));
                    await review.getByRole("button", { name: "Save review" }).click();
                    assert.equal((await rejectResponse).status(), 302);

                    await applicationPage.locator(".registered-documents-refresh").click();
                    await applicationPage.getByText("Rejected", { exact: true }).waitFor();
                    await applicationPage.getByText("Please provide a clear synthetic scan.", { exact: true }).waitFor();
                    await applicationPage.getByLabel("Choose a file").setInputFiles(proofPath);
                    await applicationPage.getByRole("button", { name: "Resubmit document" }).click();
                    await applicationPage.getByText("Document submitted for employee review.", { exact: true }).waitFor();

                    const staleForm = staleReviewer.locator(".registered-document").filter({ hasText: "Identity proof" });
                    await staleForm.getByRole("combobox").selectOption("verified");
                    const staleReviewResponse = staleReviewer.waitForResponse((response) =>
                        response.request().method() === "POST" && response.url().includes("/documents/"));
                    await staleForm.getByRole("button", { name: "Save review" }).click();
                    assert.equal((await staleReviewResponse).status(), 409, "review opened before resubmission must not verify the new version");

                    await staleReviewer.goto(`${url.origin}/registered-customers?q=${encodeURIComponent(activationPayment.applicationId)}`);
                    await staleReviewer.getByRole("link", { name: "View details" }).click();
                    const currentReview = staleReviewer.locator(".registered-document").filter({ hasText: "Identity proof" });
                    await currentReview.getByRole("combobox").selectOption("verified");
                    const verifyResponse = staleReviewer.waitForResponse((response) =>
                        response.request().method() === "POST" && response.url().includes("/documents/"));
                    await currentReview.getByRole("button", { name: "Save review" }).click();
                    assert.equal((await verifyResponse).status(), 302);
                    await applicationPage.locator(".registered-documents-refresh").click();
                    await applicationPage.getByText("Verified", { exact: true }).waitFor();
                    const notifications = await completedContext.newPage();
                    await attachIsolatedApiRoute(notifications, activationToken);
                    await notifications.goto(`${statusOrigin}/announcements`);
                    const transferNotice = notifications.getByRole("button", { name: /A new executive has been assigned/ });
                    await transferNotice.waitFor();
                    assert.equal(await transferNotice.count(), 1);
                    await notifications.reload();
                    await transferNotice.waitFor();
                    assert.equal(await transferNotice.count(), 1);
                    await transferNotice.click();
                    await notifications.getByText(fixtures[5].replacement_name, { exact: true }).waitFor();
                    assert.equal(await notifications.locator(".customer-application-card").count(), 1);
                    await notifications.close();
                    if (phase9i6Completion) {
                        const advanceCurrentStage = async (page, note) => {
                            const stageForm = page.locator("form.registered-form").filter({ has: page.getByLabel("Stage action") });
                            await stageForm.getByLabel("Stage action").selectOption("advance");
                            await stageForm.getByLabel("Internal stage remarks").fill(note);
                            const response = page.waitForResponse((item) =>
                                item.request().method() === "POST" && item.url().includes("/update"));
                            await stageForm.getByRole("button", { name: "Update stage" }).click();
                            assert.equal((await response).status(), 302);
                            await page.getByText(/Current internal stage:/).waitFor();
                        };
                        for (const name of ["Documents Collection", "Documents Verification", "Application Preparation",
                            "Application Submitted", "Institution Follow-up"]) {
                            await advanceCurrentStage(staleReviewer, `Synthetic ${name} completed`);
                        }
                        const completionManager = await browser.newContext({ viewport: { width: 1440, height: 900 } });
                        try {
                            const completionPage = await completionManager.newPage();
                            await signInStaff(completionPage, fixtures[5].head_email);
                            await advanceCurrentStage(completionPage, "Synthetic final processing complete");
                            await completionPage.locator("#service-completion")
                                .getByText("Configured terminal outcome: Loan Disbursed", { exact: true }).waitFor();
                            const completionForm = completionPage.locator("#service-completion form");
                            await completionForm.getByLabel("Verified disbursement reference").fill("SYNTH-P9I6-LOAN-DISB-001");
                            await completionForm.getByLabel("Evidence date").fill(fixtures[5].completionDate);
                            await completionForm.getByLabel("Completion remarks").fill("Synthetic disbursement evidence reviewed by the department head.");
                            completionPage.once("dialog", (dialog) => dialog.accept());
                            const completionResponse = completionPage.waitForResponse((response) =>
                                response.request().method() === "POST" && response.url().includes("/update"));
                            await completionForm.getByRole("button", { name: "Record Loan Disbursed" }).click();
                            assert.equal((await completionResponse).status(), 302);
                            await completionPage.locator("#service-completion").getByText(/Billing readiness:/).waitFor();
                            const completionSection = completionPage.locator("#service-completion");
                            await completionSection.getByText("Billing readiness:", { exact: true }).waitFor();
                            const completionText = await completionSection.innerText();
                            assert.match(completionText, /Billing readiness:\s*Review Required\./);
                            assert.match(completionText,
                                /No approved final service billing policy or commercial terms are configured/);
                            await completionPage.getByText(/New CMREG service bills are unavailable/).waitFor();
                            assert.equal(await completionPage.locator("#bills form").count(), 0,
                                "completion must not create or expose a final bill before commercial policy exists");
                            const staffShot = path.join(screenshotDir, "completion-management-1440-light.png");
                            await completionPage.screenshot({ path: staffShot, fullPage: true });
                            await completionPage.setViewportSize({ width: 390, height: 844 });
                            const account = await completionPage.locator("script[src$='/jaytrade-theme.js']").getAttribute("data-account");
                            await completionPage.evaluate((account) => localStorage.setItem("jaytrade-theme:" + account, "dark"), account);
                            await completionPage.reload();
                            await completionPage.locator("#service-completion").getByText("Loan Disbursed", { exact: true }).waitFor();
                            const mobileOverflow = await completionPage.evaluate(() => ({
                                width: document.documentElement.scrollWidth, viewport: innerWidth,
                                elements: [...document.querySelectorAll("body *")].map((element) => {
                                    const rect = element.getBoundingClientRect();
                                    return {tag: element.tagName, className: String(element.className || "").slice(0, 100),
                                        right: Math.round(rect.right), left: Math.round(rect.left),
                                        text: (element.innerText || "").slice(0, 70)};
                                }).filter((item) => item.right > innerWidth + 1 || item.left < -1).slice(0, 12),
                            }));
                            assert.ok(mobileOverflow.width <= mobileOverflow.viewport + 1,
                                `390px service page horizontal overflow: ${JSON.stringify(mobileOverflow)}`);
                            await completionPage.screenshot({ path: path.join(screenshotDir, "completion-management-390-dark.png"), fullPage: true });

                            await applicationPage.reload();
                            const journey = applicationPage.locator(".registered-service-journey");
                            const finalMilestone = journey.locator(".application-progress-step").last();
                            await finalMilestone.locator("strong").getByText("Loan Disbursed", { exact: true }).waitFor();
                            await finalMilestone.locator(".application-progress-marker").waitFor();
                            assert.equal(await finalMilestone.evaluate((element) => element.classList.contains("is-complete")), true);
                            assert.deepEqual(await tabs.locator("strong").allTextContents(), ["0", "1"]);
                            await applicationPage.getByText("Service updates", { exact: true }).click();
                            await applicationPage.getByText(/Your loan has been disbursed\./).waitFor();
                            await applicationPage.locator(".application-payment-disclosure-heading").click();
                            await applicationPage.getByRole("button", { name: /Payment acknowledgement/ }).waitFor();
                            if (phase9j4Billing) {
                                const billingPath = `/api/service-processing/customer-money/${activationPayment.applicationId}/${activationPayment.paymentReference}/final-billing`;
                                const billingUrl = `${serviceUrl.split("?")[0]}/final-billing`;
                                const financialState = async () => ({
                                    account: await db.customerMoneyAccount.findUniqueOrThrow({ where: { userId: activationCustomer.id } }),
                                    ledger: await db.customerMoneyLedgerEntry.findMany({ where: { userId: activationCustomer.id }, orderBy: { id: "asc" } }),
                                    payment: await db.customerMoneyRegistrationPayment.findMany({ where: { userId: activationCustomer.id } }),
                                });
                                const beforeBilling = await financialState();
                                const disclosure = applicationPage.locator("details.company-bills").filter({ hasText: "Final service billing" });
                                const customerSummary = disclosure.locator("summary");
                                await customerSummary.focus();
                                await applicationPage.keyboard.press("Enter");
                                await disclosure.getByText("Final service billing is under review.").waitFor();
                                assert.equal((await staleReviewer.goto(billingUrl)).status(), 403);
                                assert.equal((await fetch(statusOrigin + billingPath)).status, 401);
                                assert.equal((await fetch(statusOrigin + billingPath, { headers: { Cookie: `indipay_token=${token}` } })).status, 404);

                                const mdContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
                                const mdPage = await mdContext.newPage();
                                await signInStaff(mdPage, fixtures[5].billing_md_email);
                                await mdPage.getByRole("link", { name: "Review final service billing" }).click();
                                await mdPage.getByRole("heading", { name: "Final service billing", exact: true }).waitFor();
                                await mdPage.getByText("Unapproved commercial decisions").click();
                                await mdPage.getByText("Separation between proposer and approver", { exact: true }).waitFor();
                                assert.equal(await mdPage.getByRole("button", { name: "Create non-payable synthetic bill" }).count(), 0);
                                await mdPage.getByLabel("Currency", { exact: true }).selectOption("INR");
                                await mdPage.getByLabel("Tax treatment", { exact: true }).selectOption("EXCLUSIVE_EXPLICIT");
                                for (const [name, value] of Object.entries({
                                    issuer: "Synthetic issuer", valid_until: "2099-01-01", due_date: "2099-02-01",
                                    refund_terms: "Synthetic terms for verification.", explanation: "Private synthetic explanation.",
                                    source_reference: "PRIVATE-9J4-BROWSER", reason: "Synthetic initial proposal",
                                    description_1: "Synthetic service charge", quantity_1: "2", unit_1: "12500",
                                    discount_1: "100", tax_1: "5", statutory_1: "0",
                                })) await mdPage.locator(`[name="${name}"]`).fill(value);
                                await mdPage.getByRole("button", { name: "Save proposal revision" }).click();
                                await mdPage.getByText("Fee proposal · revision 1").waitFor();
                                await mdPage.getByRole("button", { name: "Validate saved proposal" }).click();
                                await mdPage.getByText(/Server calculated total: 24905 paise/).waitFor();
                                await mdPage.getByRole("button", { name: "Create non-payable synthetic bill" }).click();
                                await mdPage.getByRole("heading", { name: "Synthetic bill version 1" }).waitFor();
                                await mdPage.screenshot({ path: path.join(screenshotDir, "phase9j4-md-review.png"), fullPage: true });

                                await applicationPage.reload();
                                await disclosure.locator("summary").click();
                                // The customer bill uses a middle dot as its separator; match the wording,
                                // not a different punctuation mark, so the assertion reflects the rendered UI.
                                await disclosure.getByRole("heading", { name: /Synthetic test bill .* non-payable/ }).waitFor();
                                await disclosure.getByText("Total final service fee: ₹249.05").waitFor();
                                assert.doesNotMatch(await disclosure.innerText(), /PRIVATE-9J4-BROWSER|Private synthetic explanation/);
                                const acceptButton = disclosure.getByRole("button", { name: "Accept synthetic bill" });
                                assert.equal(await acceptButton.isEnabled(), false);
                                await disclosure.getByRole("checkbox").check();
                                const accepted = applicationPage.waitForResponse((response) =>
                                    response.url().includes(billingPath) && response.request().method() === "POST");
                                await acceptButton.click();
                                const acceptanceResponse = await accepted;
                                assert.equal(acceptanceResponse.status(), 200, await acceptanceResponse.text());
                                await disclosure.getByText(/Synthetic acceptance recorded/).waitFor();
                                if (phase9j5Payment) {
                                    const exercise = disclosure.locator(".final-service-bill__exercise");
                                    await exercise.getByRole("heading", { name: "Synthetic payment exercise" }).waitFor();
                                    assert.match(await disclosure.innerText(), /commercial bill is non-payable/i);
                                    const preDebit = await financialState();
                                    assert.ok(preDebit.account.balancePaise >= 24905n,
                                        "the fixture has separately funded synthetic Customer Money");
                                    const prepareQuote = exercise.getByRole("button", { name: "Prepare synthetic payment quote" });
                                    const quoteResponsePromise = applicationPage.waitForResponse((response) =>
                                        response.url().includes("/api/customer-money/final-service-payments/") &&
                                        response.url().endsWith("/authorization") && response.request().method() === "POST");
                                    await prepareQuote.focus();
                                    await applicationPage.keyboard.press("Enter");
                                    const quoteResponse = await quoteResponsePromise;
                                    assert.equal(quoteResponse.status(), 200, await quoteResponse.text());
                                    const paymentQuote = (await quoteResponse.json()).quote;
                                    assert.equal(paymentQuote.amountPaise, "24905");
                                    await exercise.getByText(/Exact authorized exercise amount:/).waitFor();
                                    assert.match(await exercise.innerText(), /₹249\.05/);
                                    const { pay } = require("../src/finalServicePayment");
                                    const rollbackState = await financialState();
                                    for (const failurePoint of ["afterLedger", "afterPayment", "beforeOutbox", "afterOutbox", "beforeAudit"]) {
                                        await assert.rejects(pay({ db, userId: activationCustomer.id,
                                            applicationId: activationPayment.applicationId,
                                            registrationPaymentReference: activationPayment.paymentReference,
                                            quote: paymentQuote,
                                            idempotencyKey: `FINALPAY:${crypto.randomUUID()}`,
                                            confirmed: true, hooks: { [failurePoint]: async () => {
                                                throw new Error(`synthetic ${failurePoint} failure`);
                                            } },
                                        }), new RegExp(`synthetic ${failurePoint} failure`));
                                        assert.deepEqual(await financialState(), rollbackState,
                                            `${failurePoint} failure rolls back the debit, balance and registration payment`);
                                        assert.equal(await db.customerMoneyFinalServicePaymentExercise.count({
                                            where: { userId: activationCustomer.id },
                                        }), 0, `${failurePoint} failure leaves no final payment`);
                                        assert.equal(await db.customerMoneyFinalServicePaymentOutbox.count({
                                            where: { payment: { userId: activationCustomer.id } },
                                        }), 0, `${failurePoint} failure leaves no final payment outbox`);
                                    }
                                    console.log("Phase 9J.5 PostgreSQL rollback checks passed at after-ledger, after-payment, before/after-outbox and before-audit failure points.");
                                    const explicitConfirmation = exercise.getByLabel(/I understand this records a synthetic Customer Money debit/);
                                    const confirmPayment = exercise.getByRole("button", { name: "Confirm synthetic test payment" });
                                    assert.equal(await confirmPayment.isEnabled(), false,
                                        "a visible quotation alone must not debit Customer Money");
                                    await explicitConfirmation.check();
                                    const paymentResponsePromise = applicationPage.waitForResponse((response) =>
                                        response.url().includes("/api/customer-money/final-service-payments/") &&
                                        response.request().method() === "POST");
                                    await confirmPayment.click();
                                    const paymentResponse = await paymentResponsePromise;
                                    assert.equal(paymentResponse.status(), 201, await paymentResponse.text());
                                    const paymentBody = await paymentResponse.json();
                                    assert.equal(paymentBody.payment.amountPaise, 24905);
                                    assert.equal(paymentBody.payment.environment, "SYNTHETIC_TEST");
                                    assert.equal(paymentBody.payment.confirmationStatus, "PENDING");
                                    const paymentReceipt = disclosure.locator(".final-service-bill__receipt");
                                    await paymentReceipt.getByRole("heading", { name: "Synthetic payment recorded", exact: true }).waitFor();
                                    assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

                                    const debitState = await financialState();
                                    assert.equal(debitState.account.balancePaise, preDebit.account.balancePaise - 24905n);
                                    assert.equal(debitState.ledger.length, preDebit.ledger.length + 1,
                                        "one synthetic payment creates one Customer Money ledger debit");
                                    assert.equal(debitState.payment.length, preDebit.payment.length,
                                        "final service payment does not create another registration payment");
                                    const finalPayment = await db.customerMoneyFinalServicePaymentExercise.findUniqueOrThrow({
                                        where: { paymentReference: paymentBody.payment.paymentReference }, include: { ledgerEntry: true, outbox: true },
                                    });
                                    assert.equal(finalPayment.ledgerEntry.type, "SERVICE_BILL_PAYMENT");
                                    assert.equal(finalPayment.ledgerEntry.direction, "DEBIT");
                                    assert.equal(finalPayment.balanceAfterPaise, debitState.account.balancePaise);
                                    assert.equal(finalPayment.outbox.status, "PENDING");
                                    assert.equal(finalPayment.outbox.payload.serviceName, finalPayment.serviceName,
                                        "the immutable delivery payload includes the authoritative bill service name");

                                    const ackPath = `/api/customer-money/final-service-payments/acknowledgements/${finalPayment.paymentReference}`;
                                    const ownerAck = await fetch(statusOrigin + ackPath, { headers: { Cookie: `indipay_token=${activationToken}` } });
                                    assert.equal(ownerAck.status, 200, await ownerAck.clone().text());
                                    assert.match(ownerAck.headers.get("cache-control"), /no-store/);
                                    const acknowledgement = await ownerAck.json();
                                    assert.equal(acknowledgement.amountPaise, 24905);
                                    assert.equal(acknowledgement.paymentReference, finalPayment.paymentReference);
                                    assert.equal(acknowledgement.applicationReference, activationPayment.applicationId);
                                    assert.equal(acknowledgement.ledgerReference, finalPayment.ledgerEntry.reference);
                                    assert.equal(acknowledgement.postPaymentBalancePaise, Number(finalPayment.balanceAfterPaise));
                                    assert.equal(acknowledgement.confirmationStatus, "PENDING");
                                    assert.equal(acknowledgement.commercialPayment, false);
                                    assert.equal(acknowledgement.registrationCompleted, false);
                                    assert.equal((await fetch(statusOrigin + ackPath)).status, 401,
                                        "unauthenticated acknowledgements are rejected");
                                    assert.equal((await fetch(statusOrigin + ackPath, { headers: { Cookie: `indipay_token=${token}` } })).status, 404,
                                        "another customer cannot retrieve the acknowledgement");

                                    const finalWorker = require("../src/finalServicePaymentWorker");
                                    assert.equal(process.env.INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE, "1");
                                    assert.equal(process.env.INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE, "1");
                                    assert.equal(process.env.INDIPAY_REGISTRATION_DEMO, "1");
                                    assert.doesNotThrow(() => require("../src/registrationPaymentConfirmationWorker").trustedDestination(process.env));
                                    assert.equal(await require("../src/registrationDemoIsolation").registrationDemoIsolationMatches(db), true,
                                        "delivery worker uses the same verified isolated cleanup token");
                                    assert.ok(await finalWorker.workerEnabled(db),
                                        "all guarded synthetic delivery worker prerequisites pass");
                                    let delivered = await db.customerMoneyFinalServicePaymentOutbox.findUniqueOrThrow({ where: { paymentId: finalPayment.id } });
                                    for (let attempt = 0; delivered.status !== "DELIVERED" && attempt < 100; attempt += 1) {
                                        await finalWorker.runOnce(db);
                                        const waitMs = Math.max(100, Math.min(500,
                                            delivered.nextAttemptAt ? delivered.nextAttemptAt.getTime() - Date.now() : 100));
                                        await new Promise((resolve) => setTimeout(resolve, waitMs));
                                        delivered = await db.customerMoneyFinalServicePaymentOutbox.findUniqueOrThrow({ where: { paymentId: finalPayment.id } });
                                    }
                                    assert.equal(delivered.status, "DELIVERED",
                                        `synthetic delivery outcome: status=${delivered.status} attempts=${delivered.attemptCount} failure=${delivered.failureClass || "none"}`);
                                    const confirmedAck = await fetch(statusOrigin + ackPath, { headers: { Cookie: `indipay_token=${activationToken}` } });
                                    assert.equal((await confirmedAck.json()).confirmationStatus, "CONFIRMED_SYNTHETIC_EXERCISE");
                                    if (process.env.PHASE9J7_ACCOUNTING_TEST === "1") {
                                        const beforeAccounting = await financialState();
                                        const finance = financeMode ? require("./phase9j9_finance_checks") : null;
                                        if (finance) await finance.beforeApproval(db, finalPayment, financialState);
                                        const accounting = await fetch(process.env.JAYTRADE_CONFIRMATION_API_URL + "/__phase9j7_fixture/verify", {
                                            method: "POST",
                                            headers: { "X-Phase9G4-Fixture-Token": process.env.PHASE9G4_FIXTURE_CONTROL_TOKEN },
                                            signal: AbortSignal.timeout(120_000),
                                        });
                                        assert.equal(accounting.status, 200, await accounting.clone().text());
                                        const accountingResult = await accounting.json();
                                        assert.equal(accountingResult.success, true);
                                        assert.deepEqual(await financialState(), beforeAccounting,
                                            "journal, allocation and earnings do not touch Customer Money");
                                        if (finance) await finance.verify({
                                            db, mode: financeMode, finalPayment, financialState, statusOrigin,
                                            ownerToken: activationToken, outsiderToken: token, caseId: accountingResult.caseId,
                                        });
                                    }
                                    await paymentReceipt.getByRole("button", { name: "Refresh payment status" }).click();
                                    await paymentReceipt.getByText("Jaytrade recorded the synthetic test confirmation.", { exact: true }).waitFor();
                                    const beforeReload = await financialState();
                                    await applicationPage.reload();
                                    const refreshedDisclosure = applicationPage.locator("details.company-bills").filter({ hasText: "Final service billing" });
                                    await refreshedDisclosure.locator("summary").click();
                                    await refreshedDisclosure.getByText("Synthetic payment recorded", { exact: true }).waitFor();
                                    await refreshedDisclosure.getByText("Jaytrade recorded the synthetic test confirmation.", { exact: true }).waitFor();
                                    if (financeMode === "refund") {
                                        const refund = refreshedDisclosure.getByRole("region", { name: "Synthetic refund acknowledgement" });
                                        await refund.getByText("Synthetic refund credited to Customer Money.", { exact: true }).waitFor();
                                        await refund.getByText("₹249.05", { exact: true }).waitFor();
                                    }
                                    assert.equal(await finalWorker.runOnce(db), 0,
                                        "repeated acknowledgement retrieval does not redeliver or debit again");
                                    assert.deepEqual(await financialState(), beforeReload,
                                        "refresh and repeated status retrieval preserve the historical ledger and balance");
                                    assert.equal(await db.customerMoneyFinalServicePaymentExercise.count({
                                        where: { userId: activationCustomer.id, billId: finalPayment.billId, billVersion: 1 },
                                    }), 1);
                                    assert.equal(await db.customerMoneyFinalServicePaymentOutbox.count({
                                        where: { paymentId: finalPayment.id, status: "DELIVERED" },
                                    }), 1);
                                    console.log("Phase 9J.5 Chromium verified the exact synthetic debit, protected acknowledgement, durable Jaytrade delivery, customer ownership, refresh idempotency and immutable bill non-payability.");
                                } else {
                                    await disclosure.getByText("Payment unavailable.").waitFor();
                                    assert.deepEqual(await financialState(), beforeBilling);
                                }
                                for (const width of [320, 390, 430, 1440]) {
                                    await applicationPage.setViewportSize({ width, height: 900 });
                                    for (const theme of ["light", "dark"]) {
                                        await applicationPage.evaluate((value) => localStorage.setItem("indipay-theme", value), theme);
                                        await applicationPage.reload();
                                        await disclosure.locator("summary").click();
                                        await disclosure.getByText(/Synthetic acceptance recorded/).waitFor();
                                        if (phase9j5Payment) {
                                            await disclosure.getByText("Jaytrade recorded the synthetic test confirmation.", { exact: true }).waitFor();
                                            if (financeMode === "refund") await disclosure.getByText(
                                                "Synthetic refund credited to Customer Money.", { exact: true }).waitFor();
                                            assert.match(await disclosure.innerText(), /Balance after debit\s*₹277\.50/);
                                        }
                                        assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                                        if ((width === 320 && theme === "dark") || (width === 1440 && theme === "light")) {
                                            await disclosure.screenshot({ path: path.join(screenshotDir, `phase9j4-customer-${width}-${theme}.png`) });
                                        }
                                    }
                                }
                                await mdPage.reload();
                                await mdPage.getByText("Customer acceptance recorded", { exact: true }).waitFor();
                                await mdContext.close();
                                console.log("Phase 9J.4 guarded Chromium accepted the exact synthetic bill; Indipay account, ledger and registration payment were unchanged.");
                            }
                            for (const width of [320, 390, 430, 1440]) {
                                await applicationPage.setViewportSize({ width, height: 900 });
                                for (const theme of ["light", "dark"]) {
                                    await applicationPage.evaluate((value) => localStorage.setItem("indipay-theme", value), theme);
                                    await applicationPage.reload();
                                    await journey.locator(".application-progress-step").last().waitFor();
                                    assert.equal(await journey.locator(".application-progress-step").last()
                                        .evaluate((element) => element.classList.contains("is-complete")), true);
                                    assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                                    await applicationPage.screenshot({
                                        path: path.join(screenshotDir, `completion-customer-${width}-${theme}.png`),
                                    });
                                }
                            }
                            const shellPadding = await applicationPage.locator(".indipay-app-shell").evaluate((element) =>
                                Number.parseFloat(getComputedStyle(element).paddingBottom));
                            const navigationPosition = await applicationPage.locator(".indipay-bottom-nav").evaluate((element) =>
                                getComputedStyle(element).position);
                            assert.ok(shellPadding >= 96, `desktop content should reserve space below fixed navigation: ${shellPadding}px`);
                            assert.equal(navigationPosition, "fixed");
                            await applicationPage.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
                            const bottomGeometry = await applicationPage.evaluate(() => ({
                                contentBottom: document.querySelector(".customer-applications-page").getBoundingClientRect().bottom,
                                navigationTop: document.querySelector(".indipay-bottom-nav").getBoundingClientRect().top,
                            }));
                            assert.ok(bottomGeometry.contentBottom <= bottomGeometry.navigationTop + 1,
                                `the final application content should scroll clear of the fixed navigation: ${JSON.stringify(bottomGeometry)}`);
                            await applicationPage.screenshot({
                                path: path.join(screenshotDir, "applications-bottom-navigation-1440-light.png"),
                            });

                            // Exercise the other customer pages affected by the shared desktop shell spacing.
                            for (const [pathName, heading] of [["/wallet", "My Wallet"], ["/wallet/add-money", "Add Money"], ["/announcements", "Announcements"]]) {
                                for (const width of [320, 390, 430, 1440]) {
                                    await applicationPage.setViewportSize({ width, height: 900 });
                                    for (const theme of ["light", "dark"]) {
                                        await applicationPage.evaluate((value) => localStorage.setItem("indipay-theme", value), theme);
                                        await applicationPage.goto(`${statusOrigin}${pathName}`);
                                        await applicationPage.getByRole("heading", { name: heading, exact: true }).waitFor();
                                        const geometry = await applicationPage.evaluate(() => ({
                                            viewport: innerWidth,
                                            document: document.documentElement.scrollWidth,
                                            shellPadding: Number.parseFloat(getComputedStyle(document.querySelector(".indipay-app-shell")).paddingBottom),
                                        }));
                                        assert.ok(geometry.document <= geometry.viewport + 1,
                                            `${pathName} ${width}px ${theme} overflow: ${JSON.stringify(geometry)}`);
                                        if (width >= 900) assert.ok(geometry.shellPadding >= 96,
                                            `${pathName} should reserve desktop navigation space: ${JSON.stringify(geometry)}`);
                                        await applicationPage.screenshot({
                                            path: path.join(screenshotDir, `${pathName.slice(1).replaceAll("/", "-")}-${width}-${theme}.png`),
                                        });
                                    }
                                }
                            }
                            await applicationPage.setViewportSize({ width: 320, height: 844 });
                            await applicationPage.goto(`${statusOrigin}/wallet`);
                            await applicationPage.getByRole("heading", { name: "My Wallet", exact: true }).waitFor();
                            await applicationPage.getByRole("button", { name: "Reward information" }).click();
                            const modalStacking = await applicationPage.locator(".wallet-info-overlay").evaluate((overlay) => ({
                                modalZ: Number.parseInt(getComputedStyle(overlay).zIndex, 10),
                                navigationZ: Number.parseInt(getComputedStyle(document.querySelector(".indipay-bottom-nav")).zIndex || "0", 10),
                            }));
                            assert.ok(modalStacking.modalZ > modalStacking.navigationZ,
                                `wallet modal must layer above the fixed navigation: ${JSON.stringify(modalStacking)}`);
                            await applicationPage.locator(".wallet-info-overlay").screenshot({
                                path: path.join(screenshotDir, "wallet-modal-320-light.png"),
                            });
                            await applicationPage.getByRole("button", { name: "Close" }).click();
                            console.log("Phase 9I.6 Chromium verified final loan milestone, notification, billing review and responsive themes.");
                        } finally { await completionManager.close(); }
                    }
                    assert.equal(await applicationPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                    console.log("Phase 9I.2 Chromium verified activated CMREG request, private upload, employee rejection, owner resubmission, stale review denial, current verification and mobile layout.");
                    await staleReviewer.close();
                    await staffContext.close();
                } finally {
                    if (staffContext) await staffContext.close().catch(() => {});
                    fs.rmSync(proofPath, { force: true });
                }
                await applicationPage.waitForLoadState("networkidle", { timeout: 10000 });
                await applicationPage.unrouteAll({ behavior: "wait" });
                await applicationPage.close();
            }
            await completedContext.close();
            const activationAckAfter = await registrationPaymentAcknowledgement(db, activationCustomer.id,
                activationPayment.paymentReference);
            const activationPdfAfter = await generateRegistrationPaymentAcknowledgementPdf(activationAckAfter);
            assert.deepEqual(activationAckAfter, activationAckBefore,
                "activation status does not rewrite the historical payment acknowledgement");
            assert.equal(await extractPdfText(activationPdfAfter), activationPdfTextBefore,
                "activation status does not rewrite the historical PDF contents");
            const activationAccount = await db.customerMoneyAccount.findUniqueOrThrow({ where: { userId: activationCustomer.id } });
            const activationEntries = await db.customerMoneyLedgerEntry.findMany({ where: { userId: activationCustomer.id } });
            assert.equal(activationAccount.balancePaise, financeMode === "refund" ? 52655n : phase9j5Payment ? 27750n : 2655n);
            assert.deepEqual(activationEntries.map(({ type, amountPaise }) => [type, amountPaise]).sort(), phase9j5Payment ? [
                ...(financeMode === "refund" ? [["AUTHORIZED_REFUND", 24905n]] : []),
                ["REGISTRATION_PAYMENT", 12345n], ["SERVICE_BILL_PAYMENT", 24905n],
                ["VERIFIED_CREDIT", 15000n], ["VERIFIED_CREDIT", 50000n],
            ] : [["REGISTRATION_PAYMENT", 12345n], ["VERIFIED_CREDIT", 15000n]]);
            const activationReconciliation = await reconcileCustomerMoneyAccount(db, activationCustomer.id);
            assert.equal(activationReconciliation.matched, true);
            assert.equal(activationReconciliation.differencePaise, 0n);
            assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: activationCustomer.id } }), 1,
                "activation does not create a second Indipay registration payment");
            if (phase9j5Payment) {
                const reconciliation = await reconcileCustomerMoneyAccount(db, activationCustomer.id);
                assert.equal(reconciliation.matched, true);
                assert.equal(await db.customerMoneyFinalServicePaymentExercise.count({ where: { userId: activationCustomer.id } }), 1);
                assert.equal(await db.customerMoneyFinalServicePaymentOutbox.count({ where: {
                    payment: { userId: activationCustomer.id }, status: "DELIVERED",
                } }), 1);
            }
            console.log("Phase 9H Indipay Chromium verified the live authenticated Jaytrade COMPLETED status; only the original debit remained.");
        }
        console.log("PHASE9G4_RESULTS=" + JSON.stringify({ outboxStatuses: [firstOutbox.status, secondOutbox.status,
            thirdOutbox.status, fourthClosedOutbox.status], accountBalancePaise: Number(finalAccount.balancePaise),
            registrationDebits: 4, compensationCredits: 2, duplicatePostsAfterLostResponse: calls.post }));
    } finally {
        releaseOldBrowserResponse?.();
        if (browser) await closeBrowser(browser, 15000);
        if (statusServer) await closeHttpServer(statusServer, 15000);
        await db.$disconnect().catch(() => {});
        if (fixtureUsers.length) {
            const client = new Client({ connectionString: isolated.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
            await client.connect();
            try {
                const { rows: [identity] } = await client.query(`SELECT current_database() AS database_name,
                    inet_server_addr()::text AS address, inet_server_port() AS port,
                    current_user AS current_role, session_user AS session_role`);
                if (identity.database_name !== expectedDb || !["127.0.0.1", "::1"].includes(identity.address?.split("/")[0]) ||
                    identity.port !== 5432 || identity.current_role !== expectedRole || identity.session_role !== expectedRole) {
                    throw new Error("Refusing Phase 9G.4 Indipay cleanup after database identity changed.");
                }
                await client.query("BEGIN");
                try {
                    await client.query("SELECT set_config('indipay.test_fixture_cleanup_token', $1, true)",
                        [isolated.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
                    await client.query('DELETE FROM "AuthSession" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    const rateSecret = process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET;
                    const rateNamespace = crypto.createHmac("sha256", rateSecret).update("12:60000").digest("hex").slice(0, 16);
                    const rateKeys = fixtureUsers.map((id) => crypto.createHmac("sha256", rateSecret)
                        .update(`${rateNamespace}:${id}`).digest("hex"));
                    await client.query('DELETE FROM "RateLimitCounter" WHERE "key" = ANY($1::text[])', [rateKeys]);
                    await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensationAudit" WHERE "compensationId" IN (SELECT id FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyRegistrationConfirmationOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    if (migrationCount === 33) await client.query('DELETE FROM "CustomerMoneyFinalServiceRefund" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    await client.query('DELETE FROM "CustomerMoneyAccount" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    await client.query('DELETE FROM "Application" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                    await client.query('DELETE FROM "User" WHERE id = ANY($1::text[])', [fixtureUsers]);
                    // Recover only exact synthetic prefixes from interrupted guarded runs.
                    const orphans = await client.query('SELECT id FROM "User" WHERE email LIKE \'p9g4-cross-%@example.invalid\' OR email LIKE \'p9h-activation-%@example.invalid\' OR email LIKE \'p9cd-phase9h-activation-%@example.invalid\'');
                    const orphanIds = orphans.rows.map((row) => row.id);
                    if (orphanIds.length) {
                        await client.query('DELETE FROM "AuthSession" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('UPDATE "User" SET email = \'p9cd-phase9g4-cleanup-\' || id || \'@example.invalid\' WHERE id = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensationAudit" WHERE "compensationId" IN (SELECT id FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyRegistrationConfirmationOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        if (migrationCount === 33) await client.query('DELETE FROM "CustomerMoneyFinalServiceRefund" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "CustomerMoneyAccount" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "Application" WHERE "userId" = ANY($1::text[])', [orphanIds]);
                        await client.query('DELETE FROM "User" WHERE id = ANY($1::text[])', [orphanIds]);
                    }
                    await client.query("COMMIT");
                } catch (error) { await client.query("ROLLBACK"); throw error; }
                const remaining = await client.query('SELECT count(*)::int AS count FROM "User" WHERE id = ANY($1::text[])', [fixtureUsers]);
                assert.equal(remaining.rows[0].count, 0, "synthetic Indipay users were cleaned");
                const remainingFixtureRows = await client.query(`
                    SELECT
                      (SELECT count(*)::int FROM "Application" WHERE "userId" = ANY($1::text[])) AS applications,
                      (SELECT count(*)::int FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[])) AS payments,
                      (SELECT count(*)::int FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[])) AS final_payments,
                      (SELECT count(*)::int FROM "CustomerMoneyFinalServicePaymentOutbox" WHERE "paymentId" IN
                        (SELECT id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE "userId" = ANY($1::text[]))) AS final_outboxes,
                      (SELECT count(*)::int FROM "CustomerMoneyRegistrationConfirmationOutbox"
                        WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))) AS outboxes,
                      (SELECT count(*)::int FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])) AS ledger_entries`,
                [fixtureUsers]);
                assert.deepEqual(remainingFixtureRows.rows[0], { applications: 0, payments: 0, final_payments: 0,
                    final_outboxes: 0, outboxes: 0, ledger_entries: 0 },
                    "synthetic applications, payments, outboxes and ledger rows were cleaned");
                const remainingCompensations = await client.query('SELECT count(*)::int AS count FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[])', [fixtureUsers]);
                const remainingCompensationAudits = await client.query('SELECT count(*)::int AS count FROM "CustomerMoneyRegistrationPaymentCompensationAudit" WHERE "compensationId" IN (SELECT id FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[]))', [fixtureUsers]);
                assert.equal(remainingCompensations.rows[0].count, 0, "synthetic compensation records were cleaned");
                assert.equal(remainingCompensationAudits.rows[0].count, 0, "synthetic compensation audits were cleaned");
                const oldPrefixRemaining = await client.query('SELECT count(*)::int AS count FROM "User" WHERE email LIKE \'p9g4-cross-%@example.invalid\' OR email LIKE \'p9h-activation-%@example.invalid\' OR email LIKE \'p9cd-phase9h-activation-%@example.invalid\'');
                assert.equal(oldPrefixRemaining.rows[0].count, 0, "synthetic users from interrupted guarded runs were cleaned");
                console.log("Indipay cleanup verified: zero synthetic users, applications, registration payments, outboxes, ledger entries or compensations.");
            } finally { await client.end(); }
        }
    }
});
