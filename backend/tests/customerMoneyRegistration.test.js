"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
    approvedOffer, customerMoneyRegistrationEnabled, registrationCompletionStatus, verifyOfferToken,
} = require("../src/customerMoneyRegistration");

const application = { applicationId: "SYN-APP-9E", leadId: "synthetic-lead-9e", leadSyncStatus: "SYNCED" };
const status = (overrides = {}) => ({
    success: true, application_id: application.applicationId, lead_id: application.leadId,
    status: "Primary Approval", customer_status: "Approved",
    registration: { demo: true, stage: "primary_approval", eligible: true, amount_paise: 12500,
        service: "Synthetic service", department: "Synthetic department", staff: "Synthetic officer", paid: false },
    ...overrides,
});
const env = { JWT_SECRET: "synthetic-phase-9e-signing-secret-0123456789" };

test("registration payment feature gate is opt-in and remains unavailable in production or live modes", async () => {
    const db = { $queryRaw: async () => [{ allowed: true }] };
    assert.equal(await customerMoneyRegistrationEnabled(db, { NODE_ENV: "development", INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64), INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "0" }), false);
    assert.equal(await customerMoneyRegistrationEnabled(db, { NODE_ENV: "production", INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64), INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1" }), false);
    assert.equal(await customerMoneyRegistrationEnabled(db, { NODE_ENV: "development", RENDER: "true", INDIPAY_REGISTRATION_DEMO: "1",
        INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64), INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1" }), false);
    assert.equal(await customerMoneyRegistrationEnabled(db, { NODE_ENV: "development", CUSTOMER_MONEY_REGISTRATION_LIVE: "1",
        INDIPAY_REGISTRATION_DEMO: "1", INDIPAY_REGISTRATION_DEMO_ISOLATION: "a".repeat(64),
        INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "1" }), false);
});

test("approved offer identity binds application, lead, fee, service, department and staff", () => {
    const first = approvedOffer(application, status());
    assert.equal(first.amountPaise, 12500);
    for (const changed of [
        status({ registration: { ...status().registration, amount_paise: 13000 } }),
        status({ registration: { ...status().registration, service: "Changed service" } }),
        status({ registration: { ...status().registration, department: "Changed department" } }),
        status({ registration: { ...status().registration, staff: "Changed officer" } }),
    ]) assert.notEqual(approvedOffer(application, changed).offerId, first.offerId);
    assert.throws(() => approvedOffer(application, status({ application_id: "OTHER" })), { status: 409 });
    assert.throws(() => approvedOffer(application, status({ lead_id: "other-lead" })), { status: 409 });
});

test("untrusted, stale, paid, rejected or malformed offers fail closed", () => {
    for (const value of [
        status({ success: false }),
        status({ registration: { ...status().registration, demo: false } }),
        status({ registration: { ...status().registration, eligible: false } }),
        status({ registration: { ...status().registration, paid: true } }),
        status({ registration: { ...status().registration, amount_paise: 0 } }),
        status({ registration: { ...status().registration, amount_paise: 10000001 } }),
        status({ registration: { ...status().registration, staff: " " } }),
        status({ status: "Rejected" }),
        status({ customer_status: "Cancelled" }),
    ]) assert.throws(() => approvedOffer(application, value), { status: 409 });
});

test("signed offer tokens are bound to customer and application and reject tampering and expiry", () => {
    const offer = approvedOffer(application, status());
    const exp = Math.floor(Date.now() / 1000) + 300;
    const jwt = require("jsonwebtoken");
    const token = jwt.sign({ purpose: "customer-money-registration-offer", userId: "customer-a",
        applicationId: application.applicationId, leadId: offer.leadId, offerId: offer.offerId,
        offerVersion: offer.offerVersion, amountPaise: offer.amountPaise, service: offer.service,
        department: offer.department, staff: offer.staff, exp }, env.JWT_SECRET, { algorithm: "HS256" });
    assert.equal(verifyOfferToken(token, "customer-a", application.applicationId, env).offerId, offer.offerId);
    assert.throws(() => verifyOfferToken(token, "customer-b", application.applicationId, env), { status: 409 });
    assert.throws(() => verifyOfferToken(token, "customer-a", "OTHER", env), { status: 409 });
    assert.throws(() => verifyOfferToken(token + "x", "customer-a", application.applicationId, env), { status: 409 });
    assert.throws(() => verifyOfferToken(token, "customer-a", application.applicationId, env,
        new Date((exp + 1) * 1000)), { status: 409 });
});

test("registration completion projection is owner-scoped and requires exact Jaytrade activation bindings", async () => {
    const payment = { paymentReference: "CMREG-SYNTHETIC-9H", applicationId: application.applicationId,
        amountPaise: 12500n, service: "Synthetic service" };
    const db = {
        customerMoneyRegistrationPayment: { findFirst: async ({ where }) =>
            where.userId === "owner-a" && where.paymentReference === payment.paymentReference ? payment : null },
        application: { findFirst: async ({ where }) => where.userId === "owner-a" ? application : null },
    };
    const stamp = "2026-12-04T10:20:30.000Z";
    const completed = await registrationCompletionStatus(db, "owner-a", payment.paymentReference, {
        env: { JAYTRADE_STATUS_API_URL: "http://jaytrade.test/status", INDIPAY_API_KEY: "synthetic-key" },
        loadStatus: async () => ({ success: true, application_id: application.applicationId, lead_id: application.leadId,
            registration: { stage: "completed", paid: true, payment_reference: payment.paymentReference,
                amount_paise: 12500, service: payment.service, registered_at: stamp } }),
    });
    assert.deepEqual(completed, { state: "COMPLETED", applicationReference: application.applicationId, registeredAt: stamp });

    const noLongerCompleted = await registrationCompletionStatus(db, "owner-a", payment.paymentReference, {
        loadStatus: async () => ({ success: true, application_id: application.applicationId, lead_id: application.leadId,
            registration: { stage: "completed", paid: true, payment_reference: "CMREG-OTHER",
                amount_paise: 12500, service: payment.service, registered_at: stamp } }),
    });
    assert.equal(noLongerCompleted.state, "NOT_COMPLETED");
    const unavailable = await registrationCompletionStatus(db, "owner-a", payment.paymentReference, {
        loadStatus: async () => { throw new Error("synthetic Jaytrade outage"); },
    });
    assert.equal(unavailable.state, "UNAVAILABLE");
    await assert.rejects(registrationCompletionStatus(db, "owner-b", payment.paymentReference), { status: 404 });
});
