"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { authenticateCustomer } = require("./auth");
const prisma = require("../src/config/prisma");
const rateLimit = require("../src/rateLimit");
const { parseFundingSubmission, scanDocument, validateDocuments } = require("../src/applicationDocuments");
const { getDocumentStorage } = require("../src/privateApplicationDocumentStorage");
const {
    activeFundingInstructions, customerFundingRequests, isFinanceReviewer, submitFundingRequest,
} = require("../src/customerMoneyFunding");

const router = express.Router();

const fail = require("../src/fail");

async function auditProof(requestId, user, actorType, preview) {
    await prisma.customerMoneyFundingAudit.create({ data: {
        requestId, actorUserId: user?.id ?? null, actorType,
        action: "PROOF_ACCESSED", details: { preview },
    } });
}

function proofHeaders(res, proof, preview) {
    res.set({
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-site",
    });
    const safeName = encodeURIComponent(proof.originalFilename);
    res.set("Content-Disposition", preview && ["image/jpeg", "image/png"].includes(proof.verifiedMimeType)
        ? `inline; filename*=UTF-8''${safeName}` : `attachment; filename*=UTF-8''${safeName}`);
    res.type(proof.verifiedMimeType);
}

async function streamProof(res, proof, preview) {
    if (proof.securityStatus !== "CLEAN") return res.status(423).json({ message: "This payment proof is awaiting a security scan." });
    try {
        const opened = await getDocumentStorage().open(proof.storageKey);
        if (!Number.isSafeInteger(opened.size) || opened.size !== Number(proof.fileSize) || opened.size > 10 * 1024 * 1024) {
            opened.stream.destroy();
            return res.status(503).json({ message: "Payment proof is temporarily unavailable." });
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of opened.stream) {
            size += chunk.length;
            if (size > Number(proof.fileSize)) throw new Error("Private proof size changed.");
            chunks.push(chunk);
        }
        const content = Buffer.concat(chunks, size);
        const digest = crypto.createHash("sha256").update(content).digest("hex");
        if (size !== Number(proof.fileSize) || digest !== proof.sha256) {
            return res.status(503).json({ message: "Payment proof is temporarily unavailable." });
        }
        proofHeaders(res, proof, preview);
        res.set("Content-Length", String(content.length));
        return res.send(content);
    } catch {
        return res.status(503).json({ message: "Payment proof is temporarily unavailable." });
    }
}

function customerOnly(req, res, next) {
    if (!["CUSTOMER", "SELLER"].includes(req.user.role)) return res.status(403).json({ message: "Customer access required." });
    next();
}

router.get("/api/customer-money/funding/instructions", authenticateCustomer, customerOnly, async (req, res) => {
    try {
        const config = await activeFundingInstructions(prisma);
        if (!config.enabled) return res.json(config);
        const publicConfig = { ...config };
        delete publicConfig.sourceScope;
        return res.json(publicConfig);
    }
    catch (error) {
        console.error("Customer Money funding instructions failed:", error.code || error.name);
        return res.status(503).json({ ...await activeFundingInstructions(prisma).catch(() => ({ enabled: false, methods: [] })) });
    }
});

router.get("/api/customer-money/funding-requests", authenticateCustomer, customerOnly, async (req, res) => {
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 25 : /^\d{1,3}$/.test(String(rawLimit)) ? Number(rawLimit) : NaN;
    const cursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || cursor.length > 120) {
        return res.status(422).json({ message: "Use a funding history page size from 1 to 100 and a valid cursor." });
    }
    try { return res.json(await customerFundingRequests(prisma, req.user.id, { limit, cursor })); }
    catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        console.error("Customer Money funding history failed:", error.code || error.name);
        return res.status(503).json({ message: "Funding request history is temporarily unavailable." });
    }
});

router.post("/api/customer-money/funding-requests", authenticateCustomer, customerOnly,
    rateLimit({ limit: 8, windowMs: 15 * 60 * 1000, key: (req) => req.user.id }), async (req, res) => {
        let config;
        try {
            config = await activeFundingInstructions(prisma);
            if (!config.enabled) return res.status(404).json({ message: config.message });
            const submission = await parseFundingSubmission(req);
            if (submission.files.length !== 1) fail(422, "Upload one payment proof document.");
            const [document] = validateDocuments(submission.files);
            const scanned = await scanDocument(document.content);
            const scanStatus = scanned === "QUARANTINED" && config.mode === "SYNTHETIC_TEST" &&
                (process.env.MANUAL_FINANCIAL_TEST_MODE === "1" || process.env.CUSTOMER_MONEY_SYNTHETIC_SCAN_RESULT === "CLEAN") ? "CLEAN" : scanned;
            if (scanStatus === "INFECTED") fail(422, "The payment proof was rejected by the security scan.");
            const result = await submitFundingRequest(prisma, req.user.id, submission.fields, document,
                req.get("Idempotency-Key"), { id: config.instructionId, version: config.instructionVersion,
                    sourceScope: config.sourceScope, methods: config.methods },
                getDocumentStorage(), scanStatus);
            return res.status(result.replayed ? 200 : 201).json({ success: true, ...result,
                message: "Request received. Funds remain unavailable until finance review is complete." });
        } catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            if (error.code === "P2002") return res.status(409).json({ message: "This transaction reference or request key has already been submitted." });
            console.error("Customer Money funding request failed:", error.code || error.name);
            return res.status(503).json({ message: "Funding request could not be submitted. Please retry." });
        }
    });

router.get("/api/customer-money/funding-requests/:id/proof", authenticateCustomer, async (req, res) => {
    try {
        const request = await prisma.customerMoneyFundingRequest.findUnique({ where: { id: req.params.id }, include: { proof: true } });
        if (!request || !request.proof) return res.sendStatus(404);
        let actorType;
        if (req.user.id === request.userId && ["CUSTOMER", "SELLER"].includes(req.user.role)) actorType = "customer";
        else if (isFinanceReviewer(req.user)) actorType = "finance";
        else return res.sendStatus(404);
        const preview = req.query.preview === "1";
        await auditProof(request.id, req.user, actorType, preview);
        return streamProof(res, request.proof, preview);
    } catch (error) {
        console.error("Customer Money proof access failed:", error.code || error.name);
        return res.status(503).json({ message: "Payment proof is temporarily unavailable." });
    }
});

module.exports = { router, streamProof, proofHeaders };
