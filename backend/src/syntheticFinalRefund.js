"use strict";

const crypto = require("node:crypto");
const { canonicalJson } = require("./customerMoneyRegistration");
const { canonicalDigest, enabled: paymentEnabled } = require("./finalServicePayment");
const { postCustomerMoneyEntryInTransaction } = require("./customerMoney");
const { isLoopback, trustedDestination } = require("./registrationPaymentConfirmationWorker");
const { configuredSecret, HEADER, signServiceRequest } = require("./serviceRequestAuth");
const fail = require("./fail");

const CONTRACT = "indipay-jaytrade-synthetic-final-refund-v1";
const DECISION = "SYNTHETIC_TEST_ONLY:full-refund-and-held-settlement-v1";
const PREFIX = "/api/integrations/indipay/v1/synthetic-final-refunds";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const uuid = new RegExp("^" + UUID + "$");
const refundReference = new RegExp("^CMREF-" + UUID + "$");
const paymentReference = /^CMFIN-[A-Za-z0-9-]{20,74}$/;
const fields = ["amountPaise", "applicationReference", "approvalId", "confirmationReference", "currency", "customerAccount",
    "environment", "originalLedgerReference", "paymentDigest", "paymentReference", "refundReference"];

async function enabled(db, env = process.env) {
    return env.INDIPAY_SYNTHETIC_FINANCE_DECISION === DECISION && await paymentEnabled(db, env);
}

function validApproval(value) {
    return value && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).sort().join(",") === fields.join(",") && fields.every(key => typeof value[key] === "string") &&
        uuid.test(value.approvalId) && uuid.test(value.confirmationReference) && refundReference.test(value.refundReference) &&
        paymentReference.test(value.paymentReference) && /^[a-f0-9]{64}$/.test(value.paymentDigest) &&
        /^(P9I6|P9J5)-[a-f0-9]{32}$/.test(value.applicationReference) &&
        /^[A-Za-z0-9_-]{1,80}$/.test(value.customerAccount) && value.originalLedgerReference === value.paymentReference &&
        /^[1-9][0-9]{0,15}$/.test(value.amountPaise) && BigInt(value.amountPaise) <= BigInt(Number.MAX_SAFE_INTEGER) &&
        value.currency === "INR" && value.environment === "SYNTHETIC_TEST";
}

function matchingMac(value, supplied, label, env) {
    if (typeof supplied !== "string" || !/^[a-f0-9]{64}$/.test(supplied)) return false;
    const expected = crypto.createHmac("sha256", configuredSecret(env)).update(label + "\n" + canonicalDigest(value)).digest();
    return crypto.timingSafeEqual(expected, Buffer.from(supplied, "hex"));
}

async function bridge(operation, data, env, fetchImpl) {
    const destination = trustedDestination(env);
    if (!isLoopback(destination.hostname) || !env.INDIPAY_API_KEY) fail(503, "Synthetic refund bridge unavailable.");
    const endpoint = PREFIX + "/" + operation;
    const body = canonicalJson(data);
    const headers = signServiceRequest({ method: "POST", endpoint, contractVersion: CONTRACT,
        payloadDigest: crypto.createHash("sha256").update(body).digest("hex"), env });
    const response = await fetchImpl(new URL(endpoint, destination), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { ...headers, "X-API-Key": env.INDIPAY_API_KEY, "Content-Type": "application/json" }, body,
    });
    if (!response.ok) fail(response.status === 404 && operation === "status" ? 404 : 503, "Synthetic refund bridge unavailable.");
    const { evidenceMac, ...envelope } = await response.json();
    if (envelope.contract !== CONTRACT || envelope.operation !== operation || envelope.requestNonce !== headers[HEADER.nonce] ||
        !matchingMac(envelope, evidenceMac, "jaytrade-synthetic-refund-response-v1", env)) {
        fail(503, "Synthetic refund response evidence is invalid.");
    }
    return envelope.result;
}

function independentPaymentMatches(payment, approval, env) {
    const original = payment?.ledgerEntry;
    const outbox = payment?.outbox;
    const decision = outbox?.decisionEvidence;
    return payment?.environment === "SYNTHETIC_TEST" && payment.currency === approval.currency &&
        payment.applicationId === approval.applicationReference && payment.userId === approval.customerAccount &&
        String(payment.amountPaise) === approval.amountPaise && original?.reference === approval.originalLedgerReference &&
        original.type === "SERVICE_BILL_PAYMENT" && original.direction === "DEBIT" &&
        original.accountId === payment.accountId && original.userId === payment.userId &&
        String(original.amountPaise) === approval.amountPaise &&
        outbox?.status === "DELIVERED" && outbox.payloadDigest === approval.paymentDigest &&
        canonicalDigest(outbox.payload) === approval.paymentDigest &&
        decision?.confirmationReference === approval.confirmationReference && decision.payloadDigest === approval.paymentDigest &&
        decision.paymentReference === approval.paymentReference && decision.outcome === "confirmed_synthetic_exercise" &&
        matchingMac(decision, outbox.decisionEvidenceMac, "jaytrade-final-service-payment-response-v1", env);
}

async function credit(db, approval, env) {
    if (!validApproval(approval)) fail(409, "Synthetic refund approval is invalid.");
    const approvalDigest = canonicalDigest(approval);
    return db.$transaction(async tx => {
        const [locked] = await tx.$queryRaw`SELECT id FROM "CustomerMoneyFinalServicePaymentExercise"
            WHERE "paymentReference"=${approval.paymentReference} FOR UPDATE`;
        if (!locked) fail(404, "Original payment is unavailable.");
        const payment = await tx.customerMoneyFinalServicePaymentExercise.findUnique({
            where: { id: locked.id }, include: { ledgerEntry: true, outbox: true, refund: true },
        });
        if (!independentPaymentMatches(payment, approval, env)) fail(409, "Refund approval does not match confirmed local evidence.");
        if (payment.refund) {
            if (payment.refund.reference !== approval.refundReference || payment.refund.approvalDigest !== approvalDigest) {
                fail(409, "An immutable refund already exists.");
            }
            return payment.refund.receipt;
        }
        await tx.$queryRaw`SELECT set_config('indipay.synthetic_final_refund_token', ${env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
        const { entry } = await postCustomerMoneyEntryInTransaction(tx, {
            userId: payment.userId, amountPaise: BigInt(approval.amountPaise),
            direction: "CREDIT", type: "AUTHORIZED_REFUND", sourceOperation: "final_service_payment_refund",
            sourceRecordId: approval.approvalId, idempotencyKey: approval.refundReference,
            reference: approval.refundReference, reversalOfId: payment.ledgerEntry.id,
        });
        const receipt = {
            approvalId: approval.approvalId, approvalDigest, refundReference: approval.refundReference,
            creditLedgerReference: entry.reference, paymentReference: approval.paymentReference,
            amountPaise: approval.amountPaise, currency: approval.currency, environment: approval.environment,
        };
        await tx.customerMoneyFinalServiceRefund.create({ data: {
            reference: approval.refundReference, paymentId: payment.id, creditLedgerEntryId: entry.id,
            approvalId: approval.approvalId, approvalDigest, approval, receipt,
        } });
        return receipt;
    });
}

async function runOnce(db, { env = process.env, fetchImpl = globalThis.fetch, after = "" } = {}) {
    if (!await enabled(db, env)) return { processed: 0, pending: 0, next: "" };
    const approvals = await bridge("pending", { after }, env, fetchImpl);
    if (!Array.isArray(approvals) || approvals.length > 20 || approvals.some(item => !validApproval(item))) {
        fail(503, "Synthetic refund queue response is invalid.");
    }
    let processed = 0;
    for (const approval of approvals) {
        try {
            const receipt = await credit(db, approval, env);
            const confirmed = await bridge("confirm", receipt, env, fetchImpl);
            if (confirmed?.status === "CREDITED" && confirmed.refundReference === approval.refundReference) processed += 1;
        } catch (error) {
            console.warn("Synthetic refund remains in reconciliation:", error.code || error.status || error.name);
        }
    }
    return { processed, pending: approvals.length - processed, next: approvals.length === 20 ? approvals.at(-1).approvalId : "" };
}

async function ownerStatus(db, userId, reference, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
    if (!paymentReference.test(reference) || !await enabled(db, env)) fail(404, "Synthetic refund status is unavailable.");
    const payment = await db.customerMoneyFinalServicePaymentExercise.findFirst({
        where: { paymentReference: reference, userId }, include: { refund: true },
    });
    if (!payment) fail(404, "Synthetic refund status is unavailable.");
    const status = await bridge("status", { paymentReference: reference, customerAccount: userId,
        applicationReference: payment.applicationId }, env, fetchImpl).then(body => body.status).catch(err => {
        if (err.status === 404) return "NONE";
        return "RECONCILIATION_REQUIRED";
    });
    if (payment.refund) return { status: "CREDITED", reconciled: status === "CREDITED",
        reference: payment.refund.reference, amountPaise: payment.refund.receipt.amountPaise,
        currency: payment.currency, creditedAt: payment.refund.createdAt };
    return { status: status === "CREDITED" ? "RECONCILIATION_REQUIRED" : status };
}

function start(db, env = process.env) {
    if (env.INDIPAY_SYNTHETIC_FINANCE_WORKER !== "1" || env.INDIPAY_SYNTHETIC_FINANCE_DECISION !== DECISION) return;
    let busy = false;
    let after = "";
    const timer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try { after = (await runOnce(db, { env, after })).next; }
        catch (error) { console.warn("Synthetic refund queue unavailable:", error.code || error.status || error.name); }
        finally { busy = false; }
    }, 30_000);
    timer.unref();
}

module.exports = { CONTRACT, DECISION, ownerStatus, runOnce, start, validApproval };
