"use strict";

const crypto = require("node:crypto");
const { registrationDemoEnabled, registrationDemoIsolationMatches } = require("./registrationDemoIsolation");
const { postCustomerMoneyEntryInTransaction } = require("./customerMoney");
const { canAdmin } = require("./adminAccess");

const MIN_REQUEST_PAISE = 100;
const MAX_REQUEST_PAISE = 10_000_000;
const REFERENCE = /^[A-Z0-9][A-Z0-9._/-]{7,79}$/;
const IDEMPOTENCY = /^[A-Za-z0-9][A-Za-z0-9:_.-]{7,119}$/;

const fail = require("./fail");

function isRetryableTransactionConflict(error) {
    const sqlState = error.meta?.code ?? error.meta?.driverAdapterError?.cause?.originalCode;
    return error.code === "P2034" || (error.code === "P2010" && ["40001", "40P01"].includes(sqlState));
}

function unavailableInstructions() {
    return { enabled: false, mode: "DISABLED", methods: [], message: "Customer Money funding requests are unavailable until an authorized test configuration is enabled." };
}

function parseInstructions(env) {
    if (env.MANUAL_FINANCIAL_TEST_MODE === "1" && !env.INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON) {
        return { id: "synthetic-manual-local", version: "local-v1", sourceScope: "synthetic-manual-local",
            methods: [{ id: "manual_synthetic", label: "Synthetic local payment", destinationLabel: "No transfer destination",
                destination: "No payment account exists. Do not transfer money.",
                instructions: ["Enter any unique synthetic reference. No real transfer is made."] }] };
    }
    let config;
    try { config = JSON.parse(env.INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON || "null"); }
    catch { return null; }
    if (!config || config.mode !== "SYNTHETIC_TEST" || config.testOnly !== true ||
        !/^synthetic-[a-z0-9-]{3,80}$/.test(config.id || "") ||
        !/^[A-Za-z0-9._-]{1,80}$/.test(config.version || "") ||
        !/^synthetic-[A-Za-z0-9._-]{3,100}$/.test(config.sourceScope || "") ||
        !Array.isArray(config.methods) || config.methods.length < 1 || config.methods.length > 4) return null;
    const methods = [];
    for (const method of config.methods) {
        if (!method || !/^[a-z][a-z0-9_-]{2,39}$/.test(method.id || "") ||
            typeof method.label !== "string" || method.label.length < 3 || method.label.length > 80 ||
            typeof method.destinationLabel !== "string" || method.destinationLabel.length > 80 ||
            method.destination !== "No payment account exists. Do not transfer money." ||
            !Array.isArray(method.instructions) || method.instructions.length < 1 || method.instructions.length > 8 ||
            method.instructions.some((line) => typeof line !== "string" || line.length < 3 || line.length > 300 || !/no (real )?transfer/i.test(line))) return null;
        methods.push({ id: method.id, label: method.label, destinationLabel: method.destinationLabel,
            destination: method.destination, instructions: method.instructions });
    }
    return { id: config.id, version: config.version, sourceScope: config.sourceScope, methods };
}

async function activeFundingInstructions(db, env = process.env) {
    if ((env.MANUAL_FINANCIAL_TEST_MODE !== "1" && env.CUSTOMER_MONEY_FUNDING_TEST_MODE !== "1") || env.NODE_ENV !== "development" || env.RENDER ||
        env.CUSTOMER_MONEY_FUNDING_LIVE === "1" || typeof env.JWT_SECRET !== "string" || env.JWT_SECRET.length < 32) return unavailableInstructions();
    const authorized = env.MANUAL_FINANCIAL_TEST_MODE === "1"
        ? await registrationDemoEnabled(db, env) : await registrationDemoIsolationMatches(db, env);
    if (!authorized) return unavailableInstructions();
    const config = parseInstructions(env);
    if (!config) return unavailableInstructions();
    return { enabled: true, mode: "SYNTHETIC_TEST", notice: "Test only. No real payment destination exists; do not transfer money.",
        instructionId: config.id, instructionVersion: config.version, sourceScope: config.sourceScope, methods: config.methods };
}

function requestDigest(fields, document, secret) {
    const digest = crypto.createHmac("sha256", secret || "");
    digest.update("indipay-customer-money-funding-v1\0");
    digest.update(JSON.stringify({ amountPaise: Number(fields.amountPaise), paymentMethod: fields.paymentMethod,
        customerTransactionReference: fields.customerTransactionReference, paymentInstructionVersion: fields.paymentInstructionVersion,
        originalFilename: document.originalFilename, mimeType: document.verifiedMimeType, size: document.fileSize, sha256: document.sha256 }));
    return digest.digest("hex");
}

function validateFundingFields(raw, config, idempotencyKey) {
    const amountPaise = typeof raw.amountPaise === "string" && /^\d{1,8}$/.test(raw.amountPaise)
        ? Number(raw.amountPaise) : NaN;
    const paymentMethod = String(raw.paymentMethod || "");
    const customerTransactionReference = String(raw.customerTransactionReference || "").trim().toUpperCase();
    if (!Number.isSafeInteger(amountPaise) || amountPaise < MIN_REQUEST_PAISE || amountPaise > MAX_REQUEST_PAISE) {
        fail(422, "Enter an amount between ₹1 and ₹1,00,000 in whole paise.");
    }
    if (!config.methods.some((method) => method.id === paymentMethod)) fail(422, "Choose a configured payment method.");
    if (!REFERENCE.test(customerTransactionReference)) fail(422, "Enter a transaction reference from 8 to 80 valid characters.");
    if (raw.paymentInstructionVersion !== config.version) fail(409, "Payment instructions changed. Review the current instructions and submit again.");
    if (typeof idempotencyKey !== "string" || !IDEMPOTENCY.test(idempotencyKey)) fail(422, "Refresh the form and try again.");
    return { amountPaise: BigInt(amountPaise), paymentMethod, customerTransactionReference, idempotencyKey };
}

function publicRequest(row) {
    return {
        id: row.id,
        requestedAmountPaise: Number(row.requestedAmountPaise),
        paymentMethod: row.paymentMethod,
        customerTransactionReference: row.customerTransactionReference,
        paymentInstructionId: row.paymentInstructionId,
        paymentInstructionVersion: row.paymentInstructionVersion,
        status: row.status,
        submittedAt: row.submittedAt,
        reviewedAt: row.reviewedAt,
        rejectionReason: row.status === "REJECTED" ? row.rejectionReason : null,
        verifiedAmountPaise: row.status === "APPROVED" && row.verifiedAmountPaise != null ? Number(row.verifiedAmountPaise) : null,
        ledgerReference: row.ledgerEntry?.reference ?? null,
        proof: row.proof ? { id: row.proof.id, filename: row.proof.originalFilename,
            mimeType: row.proof.verifiedMimeType, size: Number(row.proof.fileSize),
            securityStatus: row.proof.securityStatus } : null,
        timeline: (row.auditEvents ?? []).map((event) => ({ action: event.action, createdAt: event.createdAt })),
    };
}

async function submitFundingRequest(db, userId, rawFields, document, idempotencyKey, config, storage, scanStatus) {
    const input = validateFundingFields(rawFields, config, idempotencyKey);
    const digest = requestDigest(input, document, process.env.JWT_SECRET);
    const lookup = { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } };
    const existing = await db.customerMoneyFundingRequest.findUnique({ where: lookup, include: { proof: true } });
    if (existing) {
        if (existing.submissionDigest !== digest) fail(409, "This submission key was already used for different payment evidence.");
        return { request: publicRequest(existing), replayed: true };
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
        const storageKey = crypto.randomUUID();
        await storage.put(storageKey, document.content);
        try {
            const result = await db.$transaction(async (tx) => {
                const raced = await tx.customerMoneyFundingRequest.findUnique({ where: lookup, include: { proof: true } });
                if (raced) {
                    if (raced.submissionDigest !== digest) fail(409, "This submission key was already used for different payment evidence.");
                    return { row: raced, created: false };
                }
                const row = await tx.customerMoneyFundingRequest.create({ data: {
                    userId, requestedAmountPaise: input.amountPaise, paymentMethod: input.paymentMethod,
                    customerTransactionReference: input.customerTransactionReference,
                    paymentInstructionId: config.id, paymentInstructionVersion: config.version,
                    paymentSourceScope: config.sourceScope, idempotencyKey: input.idempotencyKey,
                    submissionDigest: digest,
                } });
                await tx.customerMoneyFundingProof.create({ data: {
                    requestId: row.id, storageKey, originalFilename: document.originalFilename,
                    verifiedMimeType: document.verifiedMimeType, fileSize: BigInt(document.fileSize),
                    sha256: document.sha256, securityStatus: scanStatus,
                } });
                await tx.customerMoneyFundingAudit.create({ data: {
                    requestId: row.id, actorUserId: userId, actorType: "customer", action: "REQUEST_SUBMITTED",
                    details: { paymentMethod: input.paymentMethod, amountPaise: Number(input.amountPaise) },
                } });
                await tx.customerMoneyFundingNotification.create({ data: { requestId: row.id, userId, event: "SUBMITTED" } });
                const complete = await tx.customerMoneyFundingRequest.findUnique({ where: { id: row.id } });
                const proof = await tx.customerMoneyFundingProof.findUnique({ where: { requestId: row.id } });
                const ledgerEntry = complete.ledgerEntryId
                    ? await tx.customerMoneyLedgerEntry.findUnique({ where: { id: complete.ledgerEntryId }, select: { reference: true } })
                    : null;
                const auditEvents = await tx.customerMoneyFundingAudit.findMany({ where: { requestId: row.id }, orderBy: { createdAt: "asc" } });
                const hydrated = { ...complete, proof, ledgerEntry, auditEvents };
                return { row: hydrated, created: true };
            }, { isolationLevel: "Serializable" });
            if (!result.created) await storage.remove(storageKey).catch(() => {});
            return { request: publicRequest(result.row), replayed: !result.created };
        } catch (error) {
            await storage.remove(storageKey).catch(() => {});
            if (error.code === "P2002") {
                const replay = await db.customerMoneyFundingRequest.findUnique({ where: lookup, include: { proof: true } });
                if (replay) {
                    if (replay.submissionDigest !== digest) fail(409, "This submission key was already used for different payment evidence.");
                    return { request: publicRequest(replay), replayed: true };
                }
                fail(409, "This transaction reference or request key has already been submitted.");
            }
            if (isRetryableTransactionConflict(error) && attempt < 2) continue;
            throw error;
        }
    }
    fail(409, "The request changed concurrently. Refresh and submit again.");
}

async function customerFundingRequests(db, userId, { limit = 25, cursor = "" } = {}) {
    const take = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 25;
    let cursorRow;
    if (cursor) {
        cursorRow = await db.customerMoneyFundingRequest.findFirst({ where: { id: cursor, userId }, select: { id: true } });
        if (!cursorRow) fail(404, "Funding request cursor is unavailable.");
    }
    const rows = await db.customerMoneyFundingRequest.findMany({
        where: { userId }, orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        ...(cursorRow ? { cursor: { id: cursorRow.id }, skip: 1 } : {}), take: take + 1,
        include: { proof: true, ledgerEntry: { select: { reference: true } }, auditEvents: { orderBy: { createdAt: "asc" } } },
    });
    const hasMore = rows.length > take;
    const page = hasMore ? rows.slice(0, take) : rows;
    return { requests: page.map(publicRequest), nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
}

async function lockFundingRequest(tx, id) {
    const rows = await tx.$queryRaw`SELECT id FROM "CustomerMoneyFundingRequest" WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) fail(404, "Funding request is unavailable.");
    return tx.customerMoneyFundingRequest.findUnique({ where: { id }, include: { ledgerEntry: true } });
}

async function decideFundingRequest(db, { id, reviewerId, decision, verifiedExternalReference, verifiedAmountPaise, remarks }, config) {
    if (!["APPROVED", "REJECTED"].includes(decision)) fail(422, "Choose a valid finance decision.");
    const externalReference = String(verifiedExternalReference || "").trim().toUpperCase();
    if (decision === "APPROVED" && (!REFERENCE.test(externalReference) || !Number.isSafeInteger(verifiedAmountPaise))) {
        fail(422, "Enter a valid independently verified reference and amount.");
    }
    if (typeof remarks !== "string" || remarks.trim().length < 3 || remarks.trim().length > 1000) {
        fail(422, decision === "REJECTED" ? "Enter a rejection reason." : "Enter finance review remarks.");
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            return await db.$transaction(async (tx) => {
                const request = await lockFundingRequest(tx, id);
                if (request.userId === reviewerId) fail(403, "You cannot review your own Customer Money funding request.");
                if (request.status === decision && decision === "REJECTED" && request.reviewedById === reviewerId && request.rejectionReason === remarks.trim()) {
                    return { request, replayed: true };
                }
                if (request.status === "APPROVED" && decision === "APPROVED" && request.verifiedExternalReference === externalReference &&
                    request.verifiedAmountPaise === BigInt(verifiedAmountPaise)) return { request, replayed: true };
                if (request.status !== "PENDING") fail(409, "This funding request has already been decided.");
                if (decision === "APPROVED" && (!config || request.paymentInstructionId !== config.id ||
                    request.paymentInstructionVersion !== config.version || request.paymentSourceScope !== config.sourceScope)) {
                    fail(409, "The request uses retired payment instructions and needs separate finance reconciliation.");
                }

                if (decision === "REJECTED") {
                    await tx.customerMoneyFundingRequest.update({ where: { id }, data: {
                        status: "REJECTED", reviewedById: reviewerId, reviewedAt: new Date(),
                        rejectionReason: remarks.trim(), reviewRemarks: remarks.trim(),
                    } });
                    await tx.customerMoneyFundingAudit.create({ data: { requestId: id, actorUserId: reviewerId,
                        actorType: "finance", action: "REQUEST_REJECTED", details: { reason: remarks.trim() } } });
                    await tx.customerMoneyFundingNotification.create({ data: { requestId: id, userId: request.userId, event: "REJECTED" } });
                    return { request: await tx.customerMoneyFundingRequest.findUnique({ where: { id }, include: { ledgerEntry: true } }), replayed: false };
                }

                if (verifiedAmountPaise !== Number(request.requestedAmountPaise)) fail(409, "The independently verified amount must exactly match the request. Refer mismatches for separate reconciliation.");
                let verification = await tx.customerMoneyMockVerificationRecord.findUnique({
                    where: { paymentSourceScope_externalReference: { paymentSourceScope: request.paymentSourceScope, externalReference } },
                });
                if (!verification && process.env.MANUAL_FINANCIAL_TEST_MODE === "1") {
                    verification = await tx.customerMoneyMockVerificationRecord.create({ data: {
                        paymentSourceScope: request.paymentSourceScope, externalReference,
                        amountPaise: request.requestedAmountPaise, source: "SYNTHETIC_SETTLEMENT_RECORD",
                        evidenceDigest: crypto.createHash("sha256").update(JSON.stringify({ requestId: request.id,
                            externalReference, amountPaise: Number(request.requestedAmountPaise), reviewerId })).digest("hex"),
                    } });
                    await tx.customerMoneyFundingAudit.create({ data: { requestId: id, actorUserId: reviewerId,
                        actorType: "finance", action: "SYNTHETIC_VERIFICATION_CREATED",
                        details: { externalReference, amountPaise: Number(request.requestedAmountPaise) } } });
                }
                if (!verification || verification.source !== "SYNTHETIC_SETTLEMENT_RECORD" || BigInt(verification.amountPaise) !== request.requestedAmountPaise) {
                    fail(409, "No matching synthetic settlement record exists. A screenshot or customer reference is not independent verification.");
                }
                const consumed = await tx.customerMoneyFundingRequest.findFirst({ where: { verificationRecordId: verification.id } });
                if (consumed) fail(409, "This settlement reference has already been consumed by another request.");

                const posted = await postCustomerMoneyEntryInTransaction(tx, {
                    userId: request.userId, type: "VERIFIED_CREDIT", direction: "CREDIT", amountPaise: verifiedAmountPaise,
                    sourceOperation: "customer_money_funding", sourceRecordId: request.id,
                    reference: `CMF:${request.id}`, idempotencyKey: `CMF:APPROVAL:${request.id}`,
                    actorUserId: reviewerId,
                });
                await tx.customerMoneyFundingRequest.update({ where: { id }, data: {
                    status: "APPROVED", reviewedById: reviewerId, reviewedAt: new Date(),
                    verifiedExternalReference: externalReference, verifiedAmountPaise: BigInt(verifiedAmountPaise),
                    verificationSource: "SYNTHETIC_SETTLEMENT_RECORD", verificationRecordId: verification.id,
                    ledgerEntryId: posted.entry.id, reviewRemarks: remarks.trim(),
                } });
                await tx.customerMoneyFundingAudit.create({ data: { requestId: id, actorUserId: reviewerId,
                    actorType: "finance", action: "REQUEST_APPROVED", details: {
                        externalReference, amountPaise: verifiedAmountPaise, verificationRecordId: verification.id,
                        ledgerEntryId: posted.entry.id, verificationSource: "SYNTHETIC_SETTLEMENT_RECORD",
                    } } });
                await tx.customerMoneyFundingNotification.create({ data: { requestId: id, userId: request.userId, event: "APPROVED" } });
                return { request: await tx.customerMoneyFundingRequest.findUnique({ where: { id }, include: { ledgerEntry: true } }), replayed: false };
            }, { isolationLevel: "Serializable" });
        } catch (error) {
            if (isRetryableTransactionConflict(error) && attempt < 2) continue;
            if (error.code === "P2002") fail(409, "The verified payment reference or approval has already been recorded.");
            throw error;
        }
    }
    fail(409, "The request changed concurrently. Refresh and review it again.");
}

async function financeFundingRequests(db, { status, page = 1 }) {
    const where = status && status !== "ALL" ? { status } : {};
    const [rows, total] = await Promise.all([
        db.customerMoneyFundingRequest.findMany({ where, orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
            take: 25, skip: (page - 1) * 25, include: { user: { select: { id: true, name: true, accountId: true, email: true } },
                proof: { select: { id: true, originalFilename: true, verifiedMimeType: true, fileSize: true, securityStatus: true } },
                ledgerEntry: { select: { id: true, reference: true } },
                auditEvents: { orderBy: { createdAt: "asc" } } } }),
        db.customerMoneyFundingRequest.count({ where }),
    ]);
    return { rows: rows.map((row) => ({ ...publicRequest(row), customer: row.user,
        verifiedExternalReference: row.verifiedExternalReference,
        reviewedById: row.reviewedById, reviewRemarks: row.reviewRemarks,
        verificationSource: row.verificationSource,
        auditEvents: row.auditEvents.map((event) => ({ action: event.action, actorUserId: event.actorUserId,
            actorType: event.actorType, details: event.details, createdAt: event.createdAt })) })), total, page, size: 25 };
}

function isFinanceReviewer(user) { return canAdmin(user, "finance", true); }

module.exports = {
    activeFundingInstructions, customerFundingRequests, decideFundingRequest, financeFundingRequests,
    isFinanceReviewer, parseInstructions, publicRequest, submitFundingRequest, validateFundingFields,
};
