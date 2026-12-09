"use strict";

const { compensateRegistrationPayment } = require("./customerMoneyCompensation");
const { verifyDecisionEvidenceMac } = require("./customerMoneyConfirmationEvidence");
const { assertWorkerConfiguration, CONTRACT_VERSION } = require("./registrationPaymentConfirmationWorker");

const MAX_ATTEMPTS = 8;
const CLAIM_SECONDS = 60;
const MAX_BATCH = 10;
const INTERVAL_MS = 5000;

function recoveryEnabled(env) {
    return env.INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED === "1";
}

async function claimRecovery(db, now) {
    // The claim commits before the financial transaction. Its attempt number fences
    // failure writes, and its due time allows another worker to recover an abandoned claim.
    const timestamp = now.toISOString();
    const [claim] = await db.$queryRaw`
        WITH candidate AS (
            SELECT o.id, o."paymentReference", o."contractVersion", o."payloadDigest",
                   o."decisionEvidence", o."decisionEvidenceMac"
              FROM "CustomerMoneyRegistrationConfirmationOutbox" o
              LEFT JOIN "CustomerMoneyRegistrationRecovery" r ON r."outboxId" = o.id
             WHERE o.status = 'CLOSED'
               AND (r."outboxId" IS NULL OR (NOT r."manualReview" AND r."nextAttemptAt" <= ${timestamp}::timestamptz))
               AND NOT EXISTS (SELECT 1 FROM "CustomerMoneyRegistrationPaymentCompensation" c WHERE c."outboxId" = o.id)
             ORDER BY COALESCE(r."nextAttemptAt", o."decisionRecordedAt", o."createdAt"), o.id
             LIMIT 1
             FOR KEY SHARE OF o SKIP LOCKED
        ), claimed AS (
            INSERT INTO "CustomerMoneyRegistrationRecovery" AS r ("outboxId", attempts, "nextAttemptAt")
            SELECT id, 1, ${timestamp}::timestamptz + (${CLAIM_SECONDS} * interval '1 second') FROM candidate
            ON CONFLICT ("outboxId") DO UPDATE SET
                attempts = CASE WHEN r.attempts < ${MAX_ATTEMPTS} THEN r.attempts + 1 ELSE r.attempts END,
                "nextAttemptAt" = excluded."nextAttemptAt",
                "manualReview" = r.attempts >= ${MAX_ATTEMPTS},
                "failureClass" = CASE WHEN r.attempts >= ${MAX_ATTEMPTS} THEN 'RETRY_EXHAUSTED' END
            WHERE NOT r."manualReview" AND r."nextAttemptAt" <= ${timestamp}::timestamptz
            RETURNING *
        )
        SELECT candidate.*, claimed.attempts, claimed."manualReview"
          FROM claimed JOIN candidate ON candidate.id = claimed."outboxId"
    `;
    return claim;
}

function failureClass(error, claim, env) {
    if (error.status === 404 || error.status === 409 || error.status === 422) {
        if (claim.decisionEvidence?.decision === "ACCEPTED") return "CONTRADICTORY_ACCEPTANCE";
        if (!claim.decisionEvidenceMac) return "MISSING_EVIDENCE_MAC";
        if (claim.contractVersion !== CONTRACT_VERSION) return "UNSUPPORTED_CONTRACT";
        if (!verifyDecisionEvidenceMac({
            outboxId: claim.id, paymentReference: claim.paymentReference,
            payloadDigest: claim.payloadDigest, evidence: claim.decisionEvidence,
        }, claim.decisionEvidenceMac, env)) return "INVALID_EVIDENCE_MAC";
        return "ELIGIBILITY_OR_ACCOUNTING_CONFLICT";
    }
    return "RECOVERY_EXECUTION_FAILED";
}

function transient(error) {
    const adapterCause = error?.meta?.driverAdapterError?.cause ?? error?.cause;
    if (["DatabaseNotReachable", "ConnectionClosed", "SocketTimeout"].includes(adapterCause?.kind)) return true;
    const code = adapterCause?.originalCode ?? error?.meta?.code ?? error?.code;
    return /^(08|53)/.test(code || "") || [
        "40001", "40P01", "55P03", "57P01", "57P02", "57P03",
        "P1001", "P1002", "P1008", "P1017", "P2024", "P2028", "P2034",
        "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT",
        "COMPENSATION_GATE_UNAVAILABLE", "COMPENSATION_TRANSACTION_CONFLICT",
    ].includes(code);
}

async function recoverBatch(db, { env = process.env, now = () => new Date() } = {}) {
    if (!recoveryEnabled(env)) return 0;
    await assertWorkerConfiguration(db, env);
    let completed = 0;
    for (let count = 0; count < MAX_BATCH; count += 1) {
        const claim = await claimRecovery(db, now());
        if (!claim) break;
        if (claim.manualReview) continue;
        try {
            if (claim.decisionEvidence?.decision === "ACCEPTED") {
                throw Object.assign(new Error("Contradictory acceptance on closed outbox."), { status: 409 });
            }
            await compensateRegistrationPayment(db, claim.paymentReference, { env });
            // The immutable compensation record is the completion marker.
            completed += 1;
        } catch (error) {
            const retry = transient(error);
            const exhausted = claim.attempts >= MAX_ATTEMPTS;
            const classification = retry
                ? (exhausted ? "RETRY_EXHAUSTED" : "TEMPORARY_FAILURE")
                : failureClass(error, claim, env);
            const next = new Date(now().getTime() + Math.min(15 * (2 ** (claim.attempts - 1)), 900) * 1000);
            await db.$executeRaw`
                UPDATE "CustomerMoneyRegistrationRecovery"
                   SET "nextAttemptAt" = ${next.toISOString()}::timestamptz,
                       "failureClass" = ${classification},
                       "manualReview" = ${!retry || exhausted}
                 WHERE "outboxId" = ${claim.id}
                   AND attempts = ${claim.attempts} AND NOT "manualReview"
            `;
        }
    }
    return completed;
}

async function recoveryInventory(db) {
    return db.$queryRaw`
        SELECT p."paymentReference", COALESCE(r.attempts, 0) AS attempts,
               CASE WHEN o.status = 'DELIVERED' AND o."decisionEvidence"->>'decision' = 'ACCEPTED' THEN 'ACCEPTED'
                    WHEN o.status = 'DELIVERED' THEN 'DELIVERY_MANUAL_REVIEW'
                    WHEN o.id IS NULL OR (o.status <> 'CLOSED' AND o."contractVersion" <> ${CONTRACT_VERSION})
                        THEN 'DELIVERY_MANUAL_REVIEW'
                    WHEN o.status = 'RETRYABLE' THEN 'DELIVERY_RETRY_SCHEDULED'
                    WHEN o.status = 'MANUAL_REVIEW' THEN 'DELIVERY_MANUAL_REVIEW'
                    WHEN o.status <> 'CLOSED' THEN 'PENDING_CONFIRMATION'
                    WHEN c.id IS NOT NULL THEN 'COMPENSATED'
                    WHEN r."manualReview" THEN 'MANUAL_REVIEW'
                    WHEN o."decisionEvidence"->>'decision' = 'ACCEPTED' THEN 'CONTRADICTORY_ACCEPTANCE'
                    WHEN o."decisionEvidenceMac" IS NULL THEN 'MISSING_EVIDENCE_MAC'
                    WHEN r."failureClass" = 'TEMPORARY_FAILURE' THEN 'RETRY_SCHEDULED'
                    WHEN r."nextAttemptAt" > CURRENT_TIMESTAMP THEN 'CLAIMED_OR_INTERRUPTED'
                    ELSE 'AWAITING_COMPENSATION' END AS status,
               CASE WHEN c.id IS NULL THEN r."failureClass" END AS "failureClass",
               CASE WHEN o.id IS NULL THEN 'MISSING_OUTBOX'
                    WHEN o.status <> 'CLOSED' AND o."contractVersion" <> ${CONTRACT_VERSION} THEN 'UNSUPPORTED_CONTRACT'
                    ELSE o."failureClass" END AS "deliveryFailureClass",
               CASE WHEN c.id IS NULL AND NOT r."manualReview" THEN r."nextAttemptAt" END AS "nextAttemptAt"
          FROM "CustomerMoneyRegistrationPayment" p
          LEFT JOIN "CustomerMoneyRegistrationConfirmationOutbox" o ON o."paymentId" = p.id
          LEFT JOIN "CustomerMoneyRegistrationRecovery" r ON r."outboxId" = o.id
          LEFT JOIN "CustomerMoneyRegistrationPaymentCompensation" c ON c."outboxId" = o.id
         ORDER BY p."createdAt", p.id
    `;
}

async function startRegistrationPaymentRecovery(db, env = process.env) {
    if (!recoveryEnabled(env)) return null;
    await assertWorkerConfiguration(db, env);
    await db.customerMoneyRegistrationRecovery.findFirst({ select: { outboxId: true } });
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            await recoverBatch(db, { env });
        } catch {
            console.error("Customer Money registration recovery scan failed.");
        } finally { running = false; }
    }, INTERVAL_MS);
    timer.unref();
    return timer;
}

module.exports = { recoverBatch, recoveryInventory, startRegistrationPaymentRecovery };
