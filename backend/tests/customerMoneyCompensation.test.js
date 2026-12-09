"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { canonicalJson } = require("../src/customerMoneyRegistration");
const { CONTRACT_VERSION, STATUSES } = require("../src/registrationPaymentConfirmationWorker");
const { createDecisionEvidenceMac } = require("../src/customerMoneyConfirmationEvidence");
const { compensationRecordProblems, compensateRegistrationPayment, reconcileCustomerMoneyCompensations,
    verifyClosureEvidence } = require("../src/customerMoneyCompensation");
const { deriveRegistrationPaymentStatus, unpaidPaymentStatus } = require("../src/registrationPaymentStatus");

const ENV = { INDIPAY_CONFIRMATION_HMAC_SECRET: "synthetic-compensation-secret-0123456789" };

function fixture(overrides = {}) {
    const payment = {
        id: "payment-synthetic-01",
        paymentReference: "CMREG-12345678-1234-1234-1234-123456789abc",
        userId: "customer-synthetic-01",
        applicationId: "APP-SYNTHETIC-1001",
        offerId: "a".repeat(64),
        offerVersion: "jaytrade-primary-approval-snapshot-v1",
        service: "Synthetic Registration Service",
        department: "Synthetic Department",
        staff: "Synthetic Staff",
        amountPaise: 12500n,
        status: "RECORDED",
        confirmationStatus: "PENDING",
        ledgerEntryId: "ledger-synthetic-01",
        createdAt: new Date("2026-12-04T08:00:00.000Z"),
    };
    const application = { applicationId: payment.applicationId, userId: payment.userId };
    const account = { id: "account-synthetic-01", userId: payment.userId, currency: "INR" };
    const ledger = {
        id: payment.ledgerEntryId, accountId: account.id, userId: payment.userId,
        type: "REGISTRATION_PAYMENT", fundingClassification: "VERIFIED_CUSTOMER_FUNDS", direction: "DEBIT",
        amountPaise: payment.amountPaise, sourceOperation: "registration_payment", sourceRecordId: payment.id,
        reference: payment.paymentReference, reversalOfId: null,
    };
    const payload = {
        contractVersion: CONTRACT_VERSION, paymentReference: payment.paymentReference,
        applicationReference: payment.applicationId, leadId: 1001, offerId: payment.offerId,
        offerVersion: payment.offerVersion, service: payment.service, department: payment.department,
        staff: payment.staff, amountPaise: Number(payment.amountPaise), currency: "INR",
        paymentTimestamp: payment.createdAt.toISOString(), ledgerReference: payment.ledgerEntryId,
        environment: "SYNTHETIC",
    };
    const payloadDigest = crypto.createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
    const decisionEvidence = {
        success: true, outcome: "closed", replayed: false, confirmationId: "confirmation-synthetic-01",
        paymentReference: payment.paymentReference, applicationReference: payment.applicationId,
        leadId: payload.leadId, offerId: payment.offerId, offerVersion: payment.offerVersion,
        amountPaise: payload.amountPaise, currency: "INR", ledgerReference: payment.ledgerEntryId,
        paymentTimestamp: payment.createdAt.toISOString(), contractVersion: CONTRACT_VERSION,
        payloadDigest, environment: "SYNTHETIC", decision: "CLOSED_NOT_ACCEPTED",
        decisionAt: "2026-12-04T08:01:00.000Z",
    };
    const outbox = {
        id: "outbox-synthetic-01", paymentId: payment.id, paymentReference: payment.paymentReference,
        contractVersion: CONTRACT_VERSION, payload, payloadDigest, status: STATUSES.CLOSED,
        attemptCount: 1, failureClass: null, leaseId: null, leaseExpiresAt: null,
        decisionEvidence, decisionRecordedAt: new Date("2026-12-04T08:01:01.000Z"),
        decisionEvidenceMac: createDecisionEvidenceMac({ outboxId: "outbox-synthetic-01",
            paymentReference: payment.paymentReference, payloadDigest, evidence: decisionEvidence }, ENV),
    };
    Object.assign(outbox, overrides.outbox || {});
    return { payment, application, account, ledger, payload, payloadDigest, decisionEvidence, outbox };
}

function validCompensationRecord() {
    const f = fixture();
    const compensationReference = "CMCMP-12345678-1234-1234-1234-123456789abc";
    const credit = {
        id: "comp-ledger-synthetic-01", accountId: f.account.id, userId: f.payment.userId,
        type: "REGISTRATION_PAYMENT_COMPENSATION", fundingClassification: "VERIFIED_CUSTOMER_FUNDS",
        direction: "CREDIT", amountPaise: f.payment.amountPaise,
        sourceOperation: "registration_payment_compensation", sourceRecordId: f.payment.id,
        reference: compensationReference, idempotencyKey: `CMCMP:${f.payment.id}`,
        actorUserId: null, reversalOfId: f.ledger.id,
    };
    const record = {
        id: "compensation-synthetic-01", compensationReference, paymentId: f.payment.id,
        payment: { ...f.payment, application: f.application, ledgerEntry: f.ledger },
        userId: f.payment.userId, accountId: f.account.id, account: f.account,
        applicationId: f.payment.applicationId, application: f.application,
        originalDebitLedgerEntryId: f.ledger.id, originalDebitLedgerEntry: f.ledger,
        amountPaise: f.payment.amountPaise, currency: "INR", outboxId: f.outbox.id,
        outbox: f.outbox, confirmationId: f.decisionEvidence.confirmationId,
        confirmationContractVersion: CONTRACT_VERSION, payloadDigest: f.payloadDigest,
        compensationLedgerEntryId: credit.id, compensationLedgerEntry: credit,
        postCompensationBalancePaise: 20000n,
        auditEvents: [{
            action: "COMPENSATION_RECORDED", actorType: "SYSTEM", actorUserId: null,
            details: { compensationId: "compensation-synthetic-01", paymentId: f.payment.id,
                compensationReference, confirmationId: f.decisionEvidence.confirmationId,
                amountPaise: Number(f.payment.amountPaise), payloadDigest: f.payloadDigest },
        }],
    };
    return { f, record };
}

test("payment projection distinguishes pending, review, trusted terminals and immutable compensation", () => {
    const { f, record } = validCompensationRecord();
    const base = { ...f.payment, application: f.application,
        ledgerEntry: { ...f.ledger, account: f.account, createdAt: f.payment.createdAt, reversal: null } };
    const project = (outbox, changes) => deriveRegistrationPaymentStatus({ ...base, confirmationOutbox: outbox, ...changes }, ENV);
    assert.equal(unpaidPaymentStatus(f.payment.applicationId, true).paymentActionsPermitted, true);
    for (const status of ["PENDING", "CLAIMED", "RETRYABLE", "MANUAL_REVIEW"]) {
        const pending = project({ ...f.outbox, status, decisionEvidence: null, decisionEvidenceMac: null, decisionRecordedAt: null });
        assert.equal(pending.state, status === "MANUAL_REVIEW" ? "PAYMENT_REVIEW" : "CONFIRMATION_PENDING");
        assert.equal(pending.paymentActionsPermitted, false);
    }
    assert.equal(project(null).state, "PAYMENT_REVIEW");
    assert.equal(project({ ...f.outbox, contractVersion: "v1" }).state, "PAYMENT_REVIEW");
    assert.equal(project({ ...f.outbox, decisionEvidenceMac: null }).state, "REVERSAL_REVIEW");
    assert.equal(project({ ...f.outbox, recovery: { failureClass: "TEMPORARY_FAILURE" } }).state, "REVERSAL_PENDING");
    assert.equal(project({ ...f.outbox, recovery: { manualReview: true } }).state, "REVERSAL_REVIEW");
    const evidence = { ...f.decisionEvidence, decision: "ACCEPTED", outcome: "accepted" };
    const historical = { ...f.outbox, status: "DELIVERED", decisionEvidence: evidence, decisionEvidenceMac: null };
    assert.equal(project(historical).state, "ACCEPTED");
    assert.equal(project(historical).registrationActivationPending, true);
    assert.equal(project({ ...historical, decisionEvidence: { ...evidence, amountPaise: 1 } }).state, "PAYMENT_REVIEW");
    assert.equal(project(historical, { compensation: record }).state, "PAYMENT_REVIEW");
    assert.equal(project({ ...historical, decisionEvidenceMac: f.outbox.decisionEvidenceMac }).state, "PAYMENT_REVIEW");
    assert.equal(project({ ...historical, decisionEvidenceMac: createDecisionEvidenceMac({
        outboxId: historical.id, paymentReference: historical.paymentReference, payloadDigest: historical.payloadDigest, evidence,
    }, ENV) }).state, "ACCEPTED");
    const completed = project(f.outbox, { compensation: { ...record, createdAt: f.payment.createdAt },
        ledgerEntry: { ...base.ledgerEntry, reversal: { id: record.compensationLedgerEntryId } } });
    assert.equal(completed.state, "COMPENSATED");
    assert.equal(completed.compensationAmountPaise, 12500);
    assert.equal(completed.compensationReference, record.compensationReference);
    assert.equal(completed.paymentActionsPermitted, false);
    assert.equal(Object.hasOwn(completed, "decisionEvidenceMac"), false);
    assert.equal(Object.hasOwn(completed, "payload"), false);
});

test("closure authorization requires a MAC-attested, exact v2 CLOSED_NOT_ACCEPTED decision", () => {
    const f = fixture();
    assert.equal(verifyClosureEvidence(f, ENV).valid, true);
    const rejected = [
        { status: "PENDING" },
        { status: "CLAIMED" },
        { status: "RETRYABLE" },
        { status: "MANUAL_REVIEW" },
        { status: "DELIVERED" },
        { decisionEvidence: null },
        { decisionEvidenceMac: null },
        { contractVersion: "indipay-jaytrade-registration-confirmation-v1" },
        { payloadDigest: "f".repeat(64) },
        { payload: { ...f.payload, amountPaise: 1 } },
    ];
    for (const change of rejected) {
        assert.equal(verifyClosureEvidence({ ...f, outbox: { ...f.outbox, ...change } }, ENV).valid, false);
    }
    const accepted = { ...f.outbox.decisionEvidence, decision: "ACCEPTED", outcome: "accepted" };
    assert.equal(verifyClosureEvidence({ ...f, outbox: { ...f.outbox, decisionEvidence: accepted } }, ENV).valid, false);
    const mutated = { ...f.outbox.decisionEvidence, amountPaise: 1 };
    assert.equal(verifyClosureEvidence({ ...f, outbox: { ...f.outbox, decisionEvidence: mutated } }, ENV).valid, false);
    assert.equal(verifyClosureEvidence(f, {}).valid, false, "missing service HMAC secret fails closed");
    assert.equal(verifyClosureEvidence(f, { INDIPAY_CONFIRMATION_HMAC_SECRET: "different-compensation-secret-0123456789" }).valid,
        false, "a different service secret cannot attest the closure");
});

test("compensation reconciliation identifies payment, debit, credit, evidence and audit mismatches", () => {
    const { f, record } = validCompensationRecord();
    assert.deepEqual(compensationRecordProblems(record, ENV), []);
    const mismatchedCredit = { ...record, compensationLedgerEntry: { ...record.compensationLedgerEntry, amountPaise: 1n } };
    assert.ok(compensationRecordProblems(mismatchedCredit, ENV).includes("COMPENSATION_CREDIT_LEDGER_MISMATCH"));
    const mismatchedOwner = { ...record, account: { ...f.account, userId: "foreign-customer" } };
    assert.ok(compensationRecordProblems(mismatchedOwner, ENV).includes("COMPENSATION_CUSTOMER_APPLICATION_BINDING_MISMATCH"));
    assert.ok(compensationRecordProblems({ ...record, originalDebitLedgerEntry: null }, ENV)
        .includes("COMPENSATION_ORIGINAL_DEBIT_MISMATCH"));
    assert.ok(compensationRecordProblems({ ...record, compensationLedgerEntry: null }, ENV)
        .includes("COMPENSATION_CREDIT_LEDGER_MISMATCH"));
    assert.ok(compensationRecordProblems({ ...record, auditEvents: [] }, ENV)
        .includes("COMPENSATION_AUDIT_MISSING_OR_MISMATCHED"));
    assert.ok(compensationRecordProblems({ ...record, amountPaise: 1n }, ENV)
        .includes("COMPENSATION_AMOUNT_CURRENCY_OR_BALANCE_MISMATCH"));
    const accepted = { ...f.outbox.decisionEvidence, decision: "ACCEPTED", outcome: "accepted" };
    const contradictory = { ...record, outbox: { ...f.outbox, status: "DELIVERED", decisionEvidence: accepted } };
    assert.ok(compensationRecordProblems(contradictory, ENV).includes("COMPENSATION_ASSOCIATED_WITH_ACCEPTED_OR_NONCLOSED_PAYMENT"));
    assert.ok(compensationRecordProblems(contradictory, ENV).includes("COMPENSATION_CLOSURE_EVIDENCE_MISSING_OR_INVALID"));
});

test("compensation API rejects caller-supplied amounts or closure evidence before database access", async () => {
    await assert.rejects(compensateRegistrationPayment({}, "CMREG-12345678-1234-1234-1234-123456789abc",
        { amountPaise: 1 }), { status: 422 });
    await assert.rejects(compensateRegistrationPayment({}, "CMREG-12345678-1234-1234-1234-123456789abc",
        { evidence: { decision: "CLOSED_NOT_ACCEPTED" } }), { status: 422 });
});

test("read-only reconciliation reports deliberately inconsistent compensation fixtures", async () => {
    const { f, record } = validCompensationRecord();
    const inconsistent = { ...record, amountPaise: 1n };
    const db = {
        customerMoneyRegistrationPaymentCompensation: { findMany: async () => [inconsistent] },
        customerMoneyLedgerEntry: { findMany: async () => [{ id: "orphan-compensation-ledger", reversalOfId: "missing-debit",
            sourceRecordId: "missing-payment", amountPaise: 12500n }] },
        $queryRaw: async () => [],
    };
    const result = await reconcileCustomerMoneyCompensations(db, f.payment.userId, f.account.id, ENV);
    assert.equal(result.matched, false);
    assert.ok(result.issues.includes("COMPENSATION_AMOUNT_CURRENCY_OR_BALANCE_MISMATCH"));
    assert.ok(result.issues.includes("ORPHAN_COMPENSATION_LEDGER_ENTRY"));
});
