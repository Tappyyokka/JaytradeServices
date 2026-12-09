const crypto = require("node:crypto");
const express = require("express");
const prisma = require("../src/config/prisma");
const { authenticateCustomer } = require("./auth");
const { getDocumentStorage } = require("../src/privateApplicationDocumentStorage");

const router = express.Router();
const APPLICATION_ID = /^[A-Za-z0-9_-]{1,100}$/;
const DOCUMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeEqual(actual, expected) {
    const left = Buffer.from(String(actual || ""));
    const right = Buffer.from(String(expected || ""));
    return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

async function auditDocument(data) {
    const safeData = { ...data };
    // Do not let attacker-controlled path text break security audit writes or
    // be interpreted by PostgreSQL as a UUID. Retain the event and omit only
    // the malformed identifier.
    if (safeData.documentId && !DOCUMENT_ID.test(safeData.documentId)) safeData.documentId = null;
    try { await prisma.applicationDocumentAudit.create({ data: safeData }); }
    catch (error) {
        console.error("Application document audit write failed:", error.code || error.name);
        throw new Error("Application document audit is temporarily unavailable.");
    }
}

function privateHeaders(res, document, disposition) {
    res.set({
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-site",
    });
    res.attachment(document.originalFilename);
    res.type(document.verifiedMimeType);
    if (disposition === "inline" && ["image/jpeg", "image/png"].includes(document.verifiedMimeType)) {
        res.set("Content-Disposition", "inline; filename*=UTF-8''" + encodeURIComponent(document.originalFilename));
    }
}

async function streamDocument(res, document, preview = false) {
    if (document.securityStatus !== "CLEAN") return res.status(423).json({ success: false, message: "This document is awaiting a security scan." });
    try {
        const opened = await getDocumentStorage().open(document.storageKey);
        if (opened.size !== Number(document.fileSize)) {
            opened.stream.destroy();
            return res.status(503).json({ success: false, message: "This document is temporarily unavailable." });
        }
        privateHeaders(res, document, preview ? "inline" : "attachment");
        res.set("Content-Length", String(opened.size));
        opened.stream.on("error", () => { if (!res.headersSent) res.status(503); else res.destroy(); });
        return opened.stream.pipe(res);
    } catch {
        return res.status(503).json({ success: false, message: "This document is temporarily unavailable." });
    }
}

async function customerApplication(req) {
    if (!APPLICATION_ID.test(req.params.applicationId)) return null;
    return prisma.application.findFirst({
        where: { applicationId: req.params.applicationId, userId: req.user.id },
        select: { applicationId: true, userId: true },
    });
}

function publicDocument(document) {
    return {
        id: document.id,
        filename: document.originalFilename,
        mimeType: document.verifiedMimeType,
        size: Number(document.fileSize),
        uploadedAt: document.uploadedAt,
        securityStatus: document.securityStatus,
        available: document.securityStatus === "CLEAN",
    };
}

router.get("/api/applications/:applicationId/documents", authenticateCustomer, async (req, res) => {
    const application = await customerApplication(req);
    if (!application) {
        await auditDocument({ applicationId: req.params.applicationId.slice(0, 100), actorUserId: req.user.id,
            actorType: "customer", action: "list_denied" });
        return res.sendStatus(404);
    }
    const documents = await prisma.applicationDocument.findMany({
        where: { applicationId: application.applicationId }, orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
    });
    await auditDocument({ applicationId: application.applicationId, actorUserId: req.user.id,
        actorType: "customer", action: "list" });
    return res.json({ applicationId: application.applicationId, documents: documents.map(publicDocument) });
});

router.get("/api/applications/:applicationId/documents/:documentId", authenticateCustomer, async (req, res) => {
    const application = await customerApplication(req);
    if (!application || !DOCUMENT_ID.test(req.params.documentId)) {
        await auditDocument({ applicationId: req.params.applicationId.slice(0, 100), documentId: req.params.documentId,
            actorUserId: req.user.id, actorType: "customer", action: "download_denied" });
        return res.sendStatus(404);
    }
    const document = await prisma.applicationDocument.findFirst({
        where: { id: req.params.documentId, applicationId: application.applicationId },
    });
    if (!document) {
        await auditDocument({ applicationId: application.applicationId, documentId: req.params.documentId,
            actorUserId: req.user.id, actorType: "customer", action: "download_denied" });
        return res.sendStatus(404);
    }
    await auditDocument({ applicationId: application.applicationId, documentId: document.id,
        actorUserId: req.user.id, actorType: "customer", action: "download" });
    return streamDocument(res, document, false);
});

router.use("/api/integrations/jaytrade/applications/:applicationId/documents", async (req, res, next) => {
    const key = process.env.INDIPAY_DOCUMENTS_API_KEY;
    if (!key || !safeEqual(req.get("X-Indipay-Documents-Key"), key)) {
        await auditDocument({ applicationId: String(req.params.applicationId || "").slice(0, 100),
            documentId: req.params.documentId || null, actorType: "jaytrade_service", action: "service_auth_denied" });
        return res.sendStatus(401);
    }
    if (!APPLICATION_ID.test(req.params.applicationId)) return res.sendStatus(404);
    next();
});

router.get("/api/integrations/jaytrade/applications/:applicationId/documents", async (req, res) => {
    const documents = await prisma.applicationDocument.findMany({
        where: { applicationId: req.params.applicationId }, orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
    });
    await auditDocument({ applicationId: req.params.applicationId, actorType: "jaytrade_service", action: "list" });
    return res.json({ success: true, applicationId: req.params.applicationId, documents: documents.map(publicDocument) });
});

router.get("/api/integrations/jaytrade/applications/:applicationId/documents/:documentId", async (req, res) => {
    if (!DOCUMENT_ID.test(req.params.documentId)) return res.sendStatus(404);
    const document = await prisma.applicationDocument.findFirst({
        where: { id: req.params.documentId, applicationId: req.params.applicationId },
    });
    if (!document) return res.sendStatus(404);
    const preview = req.query.preview === "1";
    await auditDocument({ applicationId: req.params.applicationId, documentId: document.id,
        actorType: "jaytrade_service", action: preview ? "preview" : "download" });
    return streamDocument(res, document, preview);
});

module.exports = { router, safeEqual, streamDocument, publicDocument, auditDocument };
