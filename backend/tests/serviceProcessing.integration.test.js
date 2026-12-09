"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { test } = require("node:test");

test("CMREG service processing HTTP routes require owner-bound payment and relay the exact activated binding", async (t) => {
    const authPath = require.resolve("../routes/auth");
    const prismaPath = require.resolve("../src/config/prisma");
    const ratePath = require.resolve("../src/rateLimit");
    const routePath = require.resolve("../routes/serviceProcessing");
    const saved = new Map([authPath, prismaPath, ratePath, routePath].map((key) => [key, require.cache[key]]));
    const priorEnv = Object.fromEntries(["INDIPAY_SERVICE_PROCESSING", "JAYTRADE_STATUS_API_URL", "INDIPAY_API_KEY",
        "NODE_ENV", "DATABASE_URL", "RENDER", "MANUAL_FINANCIAL_TEST_MODE", "INDIPAY_REGISTRATION_DEMO",
        "INDIPAY_REGISTRATION_DEMO_ISOLATION", "INDIPAY_CONFIRMATION_HMAC_SECRET"].map((key) => [key, process.env[key]]));
    const originalFetch = global.fetch;
    const seen = [];
    const owner = "synthetic-customer-owner";
    const applicationId = "P9I2-APP-HTTP-001";
    const paymentReference = "CMREG-12345678-1234-4234-8234-123456789abc";
    const contract = "jaytrade-final-service-billing-v1";
    let allowOwner = true;
    const fakePrisma = {
        $queryRaw: async (strings) => strings.join("").includes("indipay_demo_guard")
            ? [{ allowed: true }] : [{ db: "indipay_registration_phase2", role: "indipay_phase2_app",
                session_role: "indipay_phase2_app", address: "::1", port: 5432 }],
        applicationDemoRegistration: { findFirst: async () => null },
        application: { findFirst: async ({ where }) => where.userId === owner && where.applicationId === applicationId && allowOwner
            ? { applicationId, service: "Synthetic Service", leadId: "123", leadSyncStatus: "SYNCED" } : null },
        customerMoneyRegistrationPayment: { findFirst: async ({ where }) => where.userId === owner && where.applicationId === applicationId && where.paymentReference === paymentReference && allowOwner
            ? { applicationId, paymentReference, userId: owner, service: "Synthetic Service", status: "RECORDED" } : null },
    };
    require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: fakePrisma };
    require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
        authenticateCustomer: (req, res, next) => {
            if (!req.get("X-Synthetic-Authenticated-User")) return res.sendStatus(401);
            req.user = { id: req.get("X-Synthetic-Authenticated-User") };
            next();
        },
    } };
    require.cache[ratePath] = { id: ratePath, filename: ratePath, loaded: true, exports: () => (_req, _res, next) => next() };
    delete require.cache[routePath];
    process.env.INDIPAY_SERVICE_PROCESSING = "1";
    process.env.JAYTRADE_STATUS_API_URL = "http://jaytrade.test/api/integrations/indipay/leads";
    process.env.INDIPAY_API_KEY = "synthetic-route-test-key";
    global.fetch = async (url, options) => {
        seen.push({ url: String(url), options });
        if (String(url).endsWith("/final-billing")) {
            return Response.json({ contract, applicationId, bill: null });
        }
        return new Response(JSON.stringify({ applicationId, service: "Synthetic Service",
            customerProgress: { status: "available", currentStageId: "registered", currentStageLabel: "Registered",
                serviceStatus: "NOT_STARTED", stages: [{ id: "registered", label: "Registered", state: "current" }],
                updates: [] }, documents: [] }), {
            status: 200, headers: { "content-type": "application/json" },
        });
    };

    const app = express();
    app.use("/api/service-processing", require(routePath));
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/service-processing`;
    t.after(async () => {
        await new Promise((resolve) => server.close(resolve));
        global.fetch = originalFetch;
        for (const [key, value] of Object.entries(priorEnv)) value === undefined ? delete process.env[key] : process.env[key] = value;
        for (const [key, value] of saved) value ? require.cache[key] = value : delete require.cache[key];
    });

    const path = `/customer-money/${applicationId}/${paymentReference}`;
    const unauthenticated = await httpFetch(base + path);
    assert.equal(unauthenticated.status, 401);
    assert.equal(seen.length, 0);

    const ownerResponse = await httpFetch(base + path, { headers: { "X-Synthetic-Authenticated-User": owner } });
    assert.equal(ownerResponse.status, 200);
    const ownerBody = await ownerResponse.json();
    assert.deepEqual(ownerBody.documents, []);
    assert.deepEqual(ownerBody.customerProgress, { status: "available", currentStageId: "registered",
        currentStageLabel: "Registered", serviceStatus: "NOT_STARTED",
        stages: [{ id: "registered", label: "Registered", state: "current" }], updates: [] });
    assert.equal(seen[0].url, `http://jaytrade.test/api/integrations/indipay/leads/${applicationId}/payments/${paymentReference}/processing`);
    assert.equal(seen[0].options.headers["X-API-Key"], "synthetic-route-test-key");

    const customerStageMutation = await httpFetch(base + path, {
        method: "POST", headers: { "X-Synthetic-Authenticated-User": owner },
    });
    assert.equal(customerStageMutation.status, 404, "customer progress is read-only; no stage mutation route is exposed");
    assert.equal(seen.length, 1, "a customer stage mutation must not be relayed to Jaytrade");

    allowOwner = false;
    const foreignResponse = await httpFetch(base + path, { headers: { "X-Synthetic-Authenticated-User": "another-customer" } });
    assert.equal(foreignResponse.status, 404);
    assert.equal(seen.length, 1, "foreign owner must be rejected before contacting Jaytrade");
    allowOwner = true;

    const uploadResponse = await httpFetch(base + path + "/documents/11111111-1111-4111-8111-111111111111", {
        method: "POST",
        headers: {
            "X-Synthetic-Authenticated-User": owner,
            "X-Indipay-Service-Document": "1",
            "X-Document-Name": "test.pdf",
            "X-Document-Version": "0",
            "Content-Type": "application/pdf",
        },
        body: Buffer.from("%PDF synthetic bytes"),
    });
    assert.equal(uploadResponse.status, 200);
    assert.equal(seen[1].options.method, "POST");
    assert.equal(seen[1].options.headers["X-Document-Version"], "0");
    assert.equal(Buffer.from(seen[1].options.body).toString(), "%PDF synthetic bytes");

    const invalidReference = await httpFetch(base + `/customer-money/${applicationId}/not-a-payment`, {
        headers: { "X-Synthetic-Authenticated-User": owner },
    });
    assert.equal(invalidReference.status, 404);
    assert.equal(seen.length, 2);

    const billingPath = base + path + "/final-billing";
    const authenticated = { "X-Synthetic-Authenticated-User": owner };
    Object.assign(process.env, { NODE_ENV: "development", MANUAL_FINANCIAL_TEST_MODE: "0",
        INDIPAY_REGISTRATION_DEMO: "1", INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64),
        INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-billing-bridge-test-secret" });
    delete process.env.RENDER;
    process.env.DATABASE_URL = "postgresql://postgres:synthetic@localhost:5432/indipay";
    assert.equal((await httpFetch(billingPath, { headers: authenticated })).status, 404);
    assert.equal(seen.length, 2);
    process.env.DATABASE_URL = "postgresql://indipay_phase2_app:synthetic@localhost:5432/indipay_registration_phase2";
    assert.equal((await httpFetch(billingPath)).status, 401);
    assert.equal((await httpFetch(billingPath, { headers: { "X-Synthetic-Authenticated-User": "foreign" } })).status, 404);
    assert.equal(seen.length, 2);
    const billing = await httpFetch(billingPath, { headers: authenticated });
    assert.equal(billing.status, 200);
    assert.equal(billing.headers.get("cache-control"), "private, no-store");
    assert.equal((await billing.json()).bill, null);
    assert.equal(seen[2].options.headers["X-Indipay-Billing-Account"], owner);
    assert.equal(seen[2].options.headers["X-Indipay-Billing-Lead"], "123");
    assert.match(seen[2].options.headers["X-Indipay-Signature"], /^v1=[a-f0-9]{64}$/);
    assert.equal((await httpFetch(billingPath, { method: "POST", headers: authenticated })).status, 422);
    assert.equal(seen.length, 3);
    const acceptance = { billId: "0a000000-1234-4234-8234-123456789abc", version: 1,
        digest: "a".repeat(64), currency: "INR", totalPaise: "24905", confirmed: true };
    const posted = await httpFetch(billingPath, {
        method: "POST", headers: { ...authenticated, "Content-Type": "application/json" },
        body: JSON.stringify(acceptance),
    });
    assert.equal(posted.status, 200);
    assert.equal(seen[3].options.method, "POST");
    assert.deepEqual(JSON.parse(seen[3].options.body), acceptance);
});

function httpFetch(url, options = {}) {
    return new Promise((resolve, reject) => {
        const request = http.request(url, { method: options.method || "GET", headers: options.headers }, (response) => {
            const chunks = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.on("end", () => resolve(new Response(Buffer.concat(chunks), {
                status: response.statusCode, headers: response.headers,
            })));
        });
        request.on("error", reject);
        if (options.body) request.write(options.body);
        request.end();
    });
}
