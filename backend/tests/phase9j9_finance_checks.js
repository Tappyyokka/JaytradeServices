"use strict";

const assert = require("node:assert/strict");
const { postCustomerMoneyEntryInTransaction } = require("../src/customerMoney");
const { runOnce } = require("../src/syntheticFinalRefund");

async function beforeApproval(db, payment, financialState) {
    const baseline = await financialState();
    assert.deepEqual(await runOnce(db), { processed: 0, pending: 0, next: "" });
    await assert.rejects(runOnce(db, { fetchImpl: async () => {
        throw new Error("Synthetic ambiguous approval transport timeout");
    } }));
    assert.deepEqual(await financialState(), baseline, "a timeout cannot authorize a credit");
    await assert.rejects(db.$transaction(tx => postCustomerMoneyEntryInTransaction(tx, {
        userId: payment.userId, amountPaise: payment.amountPaise, type: "AUTHORIZED_REFUND",
        sourceOperation: "final_service_payment_refund", sourceRecordId: "guard-test",
        idempotencyKey: "phase9j9-no-approval", reference: "phase9j9-no-approval",
        reversalOfId: payment.ledgerEntryId, direction: "CREDIT",
    })));
    assert.deepEqual(await financialState(), baseline, "the deferred ledger trigger rolled back a credit without evidence");
}

async function verify({ db, mode, finalPayment, financialState, statusOrigin, ownerToken, outsiderToken }) {
    const baseline = await financialState();
    const endpoint = statusOrigin + "/api/customer-money/final-service-payments/refunds/" + finalPayment.paymentReference;
    const ownerHeaders = { Cookie: `indipay_token=${ownerToken}` };
    assert.equal((await fetch(endpoint)).status, 401);
    assert.equal((await fetch(endpoint, { headers: { Cookie: `indipay_token=${outsiderToken}` } })).status, 404);
    if (mode === "refund") {
        const approved = await fetch(endpoint, { headers: ownerHeaders });
        assert.equal(approved.status, 200);
        assert.deepEqual(await approved.json(), { status: "APPROVED" });
        const interruptedDelivery = { fetchImpl: async (url, opts) => {
            if (url.pathname.endsWith("/confirm")) throw new Error("Synthetic interrupted receipt delivery");
            return fetch(url, opts);
        } };
        const noConfirmations = await Promise.all([runOnce(db, interruptedDelivery), runOnce(db, interruptedDelivery)]);
        assert.ok(noConfirmations.every(result => result.pending === 1));
        const originalReceipt = await db.customerMoneyFinalServiceRefund.findUniqueOrThrow({
            where: { paymentId: finalPayment.id },
        });
        const pending = await fetch(endpoint, { headers: ownerHeaders });
        assert.equal((await pending.json()).reconciled, false);
        await Promise.all([runOnce(db), runOnce(db)]);
        assert.deepEqual(await runOnce(db), { processed: 0, pending: 0, next: "" });
        const record = await db.customerMoneyFinalServiceRefund.findUniqueOrThrow({
            where: { paymentId: finalPayment.id }, include: { creditLedgerEntry: true },
        });
        assert.deepEqual(record.receipt, originalReceipt.receipt, "retry preserves the exact original receipt");
        assert.equal(record.creditLedgerEntryId, originalReceipt.creditLedgerEntryId);
        assert.equal(record.createdAt.getTime(), originalReceipt.createdAt.getTime());
        assert.equal(record.creditLedgerEntry.reversalOfId, finalPayment.ledgerEntryId);
        assert.equal(record.creditLedgerEntry.amountPaise, 24905n);
        await assert.rejects(db.customerMoneyFinalServiceRefund.update({
            where: { reference: record.reference }, data: { approvalDigest: "0".repeat(64) },
        }));
        const after = await financialState();
        assert.equal(after.account.balancePaise - baseline.account.balancePaise, 24905n);
        assert.equal(after.ledger.length - baseline.ledger.length, 1);
        assert.deepEqual(after.ledger.filter(line => line.direction === "DEBIT"),
            baseline.ledger.filter(line => line.direction === "DEBIT"));
        const acknowledgement = await fetch(endpoint, { headers: ownerHeaders });
        const status = await acknowledgement.json();
        assert.equal(status.status, "CREDITED");
        assert.equal(status.reconciled, true);
        assert.equal(status.amountPaise, "24905");
    } else {
        assert.deepEqual(await runOnce(db), { processed: 0, pending: 0, next: "" });
        assert.deepEqual(await financialState(), baseline, "synthetic settlement created no Customer Money movement");
    }
    const result = await fetch(process.env.JAYTRADE_CONFIRMATION_API_URL + "/__phase9j9_fixture/verify", {
        method: "POST", signal: AbortSignal.timeout(120_000),
        headers: { "X-Phase9G4-Fixture-Token": process.env.PHASE9G4_FIXTURE_CONTROL_TOKEN },
    });
    assert.equal(result.status, 200, await result.clone().text());
}

module.exports = { beforeApproval, verify };
