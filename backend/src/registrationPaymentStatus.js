"use strict";

const { CONTRACT_VERSION, validateAuthoritativeDecision, validatePayload } = require("./registrationPaymentConfirmationWorker");
const { compensationRecordProblems, verifyClosureEvidence } = require("./customerMoneyCompensation");
const { verifyDecisionEvidenceMac } = require("./customerMoneyConfirmationEvidence");

const labels = {
    UNPAID: "Registration payment not received",
    CONFIRMATION_PENDING: "Payment confirmation in progress",
    ACCEPTED: "Payment confirmed",
    PAYMENT_REVIEW: "Payment under review",
    REVERSAL_PENDING: "Wallet reversal pending",
    REVERSAL_REVIEW: "Wallet reversal under review",
    COMPENSATED: "Money returned to wallet",
};

function unpaidPaymentStatus(applicationReference, paymentActionsPermitted = false) {
    return { applicationReference, state: "UNPAID", message: labels.UNPAID, paymentActionsPermitted,
        registrationActivationPending: false };
}

function deriveRegistrationPaymentStatus(payment, env = process.env) {
    const { ledgerEntry: debit, confirmationOutbox: outbox, compensation, application } = payment;
    const account = debit?.account;
    const validDebit = application && debit && account && payment.status === "RECORDED" && payment.confirmationStatus === "PENDING" &&
        application.userId === payment.userId && application.applicationId === payment.applicationId &&
        debit.id === payment.ledgerEntryId && debit.userId === payment.userId &&
        account.id === debit.accountId && account.userId === payment.userId && account.currency === "INR" &&
        debit.type === "REGISTRATION_PAYMENT" && debit.direction === "DEBIT" &&
        debit.fundingClassification === "VERIFIED_CUSTOMER_FUNDS" && debit.sourceOperation === "registration_payment" &&
        debit.sourceRecordId === payment.id && debit.reference === payment.paymentReference &&
        debit.reversalOfId === null && debit.amountPaise === payment.amountPaise &&
        typeof payment.amountPaise === "bigint" && payment.amountPaise > 0n &&
        payment.amountPaise <= 10_000_000n && payment.createdAt instanceof Date && Number.isFinite(payment.createdAt.getTime());
    const response = (state, details = {}) => ({
        applicationReference: payment.applicationId, paymentReference: payment.paymentReference,
        ...(validDebit ? { amountPaise: Number(debit.amountPaise), currency: account.currency, recordedAt: debit.createdAt } : {}),
        state, message: labels[state], paymentActionsPermitted: false,
        registrationActivationPending: state === "ACCEPTED", ...details,
    });
    const payload = outbox?.payload;
    if (!validDebit || !outbox || outbox.paymentId !== payment.id || outbox.paymentReference !== payment.paymentReference ||
        outbox.contractVersion !== CONTRACT_VERSION || !validatePayload(payload, outbox.payloadDigest) ||
        payload.paymentReference !== payment.paymentReference || payload.applicationReference !== payment.applicationId ||
        payload.ledgerReference !== debit.id || payload.amountPaise !== Number(debit.amountPaise) ||
        payload.offerId !== payment.offerId || payload.offerVersion !== payment.offerVersion ||
        payload.service !== payment.service || payload.department !== payment.department || payload.staff !== payment.staff ||
        payload.paymentTimestamp !== payment.createdAt.toISOString()) return response("PAYMENT_REVIEW");

    const evidence = outbox.decisionEvidence;
    if (!["DELIVERED", "CLOSED"].includes(outbox.status)) {
        return response(!compensation && !debit.reversal && !outbox.recovery && !evidence &&
            outbox.decisionEvidenceMac == null && outbox.decisionRecordedAt == null &&
            ["PENDING", "CLAIMED", "RETRYABLE"].includes(outbox.status) ? "CONFIRMATION_PENDING" : "PAYMENT_REVIEW");
    }
    const validated = validateAuthoritativeDecision(evidence, payload, outbox.payloadDigest);
    if (validated.kind !== "decision" || validated.status !== outbox.status ||
        !(outbox.decisionRecordedAt instanceof Date) || !Number.isFinite(outbox.decisionRecordedAt.getTime()) || outbox.failureClass !== null ||
        outbox.leaseId !== null || outbox.leaseExpiresAt !== null || outbox.attemptCount < 1) {
        return response("PAYMENT_REVIEW");
    }
    if (outbox.status === "DELIVERED") {
        const trusted = outbox.decisionEvidenceMac === null || verifyDecisionEvidenceMac({
            outboxId: outbox.id, paymentReference: payment.paymentReference, payloadDigest: outbox.payloadDigest, evidence,
        }, outbox.decisionEvidenceMac, env);
        return trusted && !compensation && !debit.reversal && !outbox.recovery
            ? response("ACCEPTED", { confirmedAt: evidence.decisionAt }) : response("PAYMENT_REVIEW");
    }
    if (!verifyClosureEvidence({ payment, application, ledger: debit, account, outbox }, env).valid) {
        return response("REVERSAL_REVIEW");
    }
    if (compensation) {
        const problems = compensationRecordProblems({ ...compensation, payment, application, account,
            originalDebitLedgerEntry: debit, outbox }, env);
        if (problems.length || debit.reversal?.id !== compensation.compensationLedgerEntryId ||
            !Number.isFinite(compensation.createdAt?.getTime())) return response("REVERSAL_REVIEW");
        return response("COMPENSATED", { compensationReference: compensation.compensationReference,
            compensationAmountPaise: Number(compensation.amountPaise), compensatedAt: compensation.createdAt });
    }
    return response(outbox.recovery?.manualReview || debit.reversal ? "REVERSAL_REVIEW" : "REVERSAL_PENDING");
}

function paymentSnapshots(db, userId, args = {}) {
    return db.$transaction(async (tx) => {
        // Prisma's nested relation loader can queue sibling queries on one pg
        // transaction connection. Keep one snapshot and await each batched query.
        const payments = await tx.customerMoneyRegistrationPayment.findMany({
            ...args, where: { ...args.where, userId },
        });
        if (!payments.length) return [];
        const paymentIds = payments.map(({ id }) => id);
        const debitIds = payments.map(({ ledgerEntryId }) => ledgerEntryId);
        const applications = await tx.application.findMany({
            where: { applicationId: { in: payments.map(({ applicationId }) => applicationId) } },
            select: { applicationId: true, userId: true },
        });
        const entries = await tx.customerMoneyLedgerEntry.findMany({
            where: { OR: [{ id: { in: debitIds } }, { reversalOfId: { in: debitIds } }] },
        });
        const accounts = await tx.customerMoneyAccount.findMany({
            where: { id: { in: [...new Set(entries.map(({ accountId }) => accountId))] } },
        });
        const outboxes = await tx.customerMoneyRegistrationConfirmationOutbox.findMany({
            where: { paymentId: { in: paymentIds } },
        });
        const recoveries = await tx.customerMoneyRegistrationRecovery.findMany({
            where: { outboxId: { in: outboxes.map(({ id }) => id) } },
        });
        const compensations = await tx.customerMoneyRegistrationPaymentCompensation.findMany({
            where: { paymentId: { in: paymentIds } },
        });
        const audits = compensations.length ? await tx.customerMoneyRegistrationPaymentCompensationAudit.findMany({
            where: { compensationId: { in: compensations.map(({ id }) => id) } },
        }) : [];
        const index = (rows, field) => new Map(rows.map((row) => [row[field], row]));
        const applicationsById = index(applications, "applicationId");
        const ledgerById = index(entries, "id");
        const reversalsByDebit = index(entries.filter(({ reversalOfId }) => reversalOfId), "reversalOfId");
        const accountsById = index(accounts, "id");
        const outboxesByPayment = index(outboxes, "paymentId");
        const recoveriesByOutbox = index(recoveries, "outboxId");
        const compensationsByPayment = index(compensations, "paymentId");
        const auditsByCompensation = new Map();
        for (const audit of audits) {
            const list = auditsByCompensation.get(audit.compensationId) ?? [];
            list.push(audit);
            auditsByCompensation.set(audit.compensationId, list);
        }
        return payments.map((payment) => {
            const debit = ledgerById.get(payment.ledgerEntryId);
            const outbox = outboxesByPayment.get(payment.id);
            const compensation = compensationsByPayment.get(payment.id);
            return {
                ...payment,
                application: applicationsById.get(payment.applicationId),
                ledgerEntry: debit && { ...debit, account: accountsById.get(debit.accountId), reversal: reversalsByDebit.get(debit.id) },
                confirmationOutbox: outbox && { ...outbox, recovery: recoveriesByOutbox.get(outbox.id) },
                compensation: compensation && { ...compensation,
                    compensationLedgerEntry: ledgerById.get(compensation.compensationLedgerEntryId),
                    auditEvents: auditsByCompensation.get(compensation.id) ?? [] },
            };
        });
    }, { isolationLevel: "RepeatableRead" });
}

module.exports = { deriveRegistrationPaymentStatus, paymentSnapshots, unpaidPaymentStatus };
