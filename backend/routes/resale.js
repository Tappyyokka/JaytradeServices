"use strict";
const express = require("express");
const prisma = require("../src/config/prisma");
const { authenticateCustomer } = require("./auth");
const rateLimit = require("../src/rateLimit");
const V = require("../src/resale/validation");
const localEnvironment = require("../src/resale/environmentMiddleware");
const router = express.Router();
const pageSize = 20;
const fields = { id: true, name: true, category: true, brand: true, condition: true, pricePaise: true, location: true, description: true, negotiable: true, status: true, version: true, createdAt: true, updatedAt: true, publishedAt: true, _count: { select: { images: true } } };
const ownerFields = { ...fields, moderation: { orderBy: { version: "desc" }, take: 1, select: { action: true, reason: true } } };
function view(row, owner = false) {
    const { pricePaise, _count, moderation, ...rest } = row;
    return { ...rest, price: Number(pricePaise) / 100, original: Number(pricePaise) / 100, photoCount: _count.images, listingType: "RESALE", seller: owner ? "Your listing" : "Individual seller", available: false, stock: 0, ...(owner ? { lastDecision: moderation?.[0] ?? null } : {}) };
}
function handle(fn) { return async (req, res) => { try { const result = await fn(req); res.json(result); } catch (e) { const status = Number.isInteger(e.status) && e.status >= 400 && e.status < 500 ? e.status : ["P2002", "P2034"].includes(e.code) ? 409 : 500; if (status === 500) console.error("Resale request failed:", e.code || e.name); res.status(status).json({ message: status === 500 ? "Resale temporarily unavailable." : status === 409 && !e.status ? "Listing changed. Refresh and retry." : e.message }); } }; }
// Mounted before the frozen legacy marketplace router. Never opens its mutation gate.
router.use(localEnvironment(prisma));
router.use(rateLimit({ limit: 240, windowMs: 60000, key: req => `resale-ip:${req.ip}` }));
const publicWhere = { status: "PUBLISHED", seller: { isActive: true, role: "CUSTOMER" } };
function pagination(query) {
    if (query.page !== undefined && (typeof query.page !== "string" || !/^[1-9]\d{0,2}$/.test(query.page))) V.fail(422, "Invalid page.");
    const page = Number(query.page || 1); if (page > 100) V.fail(422, "Page limit reached."); return { skip: (page - 1) * pageSize, take: pageSize + 1, page };
}
router.get("/catalog", handle(async req => {
    const { page, ...paging } = pagination(req.query);
    const rows = await prisma.resaleListing.findMany({ where: publicWhere, select: fields, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], ...paging });
    return { listings: rows.slice(0, pageSize).map(r => view(r)), hasMore: rows.length > pageSize && page < 100 };
}));
function imagePosition(value) { if (!/^[0-4]$/.test(value)) V.fail(404, "Photo unavailable."); return Number(value); }
router.get("/catalog/:id/photo/:position", handle(async req => {
    const photo = await prisma.resaleListingImage.findFirst({ where: { listingId: V.uuid(req.params.id), position: imagePosition(req.params.position), listing: publicWhere }, select: { mimeType: true, content: true } });
    if (!photo) V.fail(404, "Photo unavailable."); return { image: V.dataUrl(photo) };
}));
router.use(authenticateCustomer);
router.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) && req.get("X-Indipay-Marketplace") !== "1") return res.status(403).json({ message: "Invalid Resale request." });
    next();
});
const writeLimit = rateLimit({ limit: 30, windowMs: 60000, key: r => `resale-write:${r.user.id}` });
router.use((req, res, next) => ["GET", "HEAD"].includes(req.method) ? next() : writeLimit(req, res, next));
router.use(express.json({ limit: "8500kb", strict: true }));
function seller(req) { if (req.user.role !== "CUSTOMER") V.fail(403, "Customer account required."); return req.user.id; }
function moderator(req) { if (!V.moderationAllowed(req.user)) V.fail(403, "Marketplace moderation permission required."); return req.user.id; }
async function event(tx, listing, actorId, action, reason = "") { await tx.resaleModerationEvent.create({ data: { listingId: listing.id, actorId, action, reason, version: listing.version } }); }
async function owned(tx, id, sellerId) { const row = await tx.resaleListing.findFirst({ where: { id: V.uuid(id), sellerId }, select: ownerFields }); if (!row) V.fail(404, "Listing unavailable."); return row; }
async function change(tx, row, expected, data) {
    if (row.version !== expected) V.fail(409, "Listing changed. Refresh and retry.");
    const updated = await tx.resaleListing.updateMany({ where: { id: row.id, version: expected, status: row.status }, data: { ...data, version: { increment: 1 } } });
    if (updated.count !== 1) V.fail(409, "Listing changed. Refresh and retry.");
    return tx.resaleListing.findUnique({ where: { id: row.id }, select: ownerFields });
}
function transaction(fn) { return prisma.$transaction(fn, { isolationLevel: "Serializable", timeout: 15000 }); }
router.get("/mine", handle(async req => ({ listings: (await prisma.resaleListing.findMany({ where: { sellerId: seller(req), status: { not: "ARCHIVED" } }, select: ownerFields, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 30 })).map(r => view(r, true)) })));
router.get("/mine/:id", handle(async req => {
    const row = await prisma.resaleListing.findFirst({ where: { id: V.uuid(req.params.id), sellerId: seller(req) }, select: { ...ownerFields, images: { select: { mimeType: true, content: true }, orderBy: { position: "asc" } } } });
    if (!row) V.fail(404, "Listing unavailable."); const { images, ...rest } = row; return { listing: { ...view(rest, true), images: images.map(V.dataUrl) } };
}));
router.get("/mine/:id/photo/:position", handle(async req => {
    const photo = await prisma.resaleListingImage.findFirst({ where: { listingId: V.uuid(req.params.id), position: imagePosition(req.params.position), listing: { sellerId: seller(req) } }, select: { mimeType: true, content: true } });
    if (!photo) V.fail(404, "Photo unavailable."); return { image: V.dataUrl(photo) };
}));
router.post("/mine", handle(async req => {
    const sellerId = seller(req), value = V.listing(req.body);
    return transaction(async tx => {
        const existing = await tx.resaleListing.findUnique({ where: { id: value.id }, select: { ...ownerFields, sellerId: true, images: { select: { sha256: true }, orderBy: { position: "asc" } } } });
        if (existing) {
            const same = existing.sellerId === sellerId && existing.status === "DRAFT" && existing.version === 1 && Object.entries(value.data).every(([k,v]) => existing[k] === v) && existing.images.length === value.images.length && existing.images.every((p,i) => p.sha256 === value.images[i].sha256);
            if (!same) V.fail(409, "Listing ID already used. Refresh My Listings.");
            const { sellerId: _seller, images: _images, ...rest } = existing; return { listing: view(rest, true) };
        }
        if (await tx.resaleListing.count({ where: { sellerId } }) >= 30) V.fail(409, "Local listing quota reached (30 including archived)." );
        const row = await tx.resaleListing.create({ data: { ...value.data, id: value.id, sellerId, images: { create: value.images } }, select: ownerFields });
        await event(tx, row, sellerId, "CREATE"); return { listing: view(row, true) };
    });
}));
router.put("/mine/:id", handle(async req => {
    const sellerId = seller(req), value = V.listing(req.body, true);
    return transaction(async tx => {
        const row = await owned(tx, req.params.id, sellerId);
        if (!V.EDITABLE.includes(row.status)) V.fail(409, "Listing cannot be edited in this state.");
        const updated = await change(tx, row, value.version, { ...value.data, status: "DRAFT", publishedAt: null });
        await tx.resaleListingImage.deleteMany({ where: { listingId: row.id } });
        await tx.resaleListingImage.createMany({ data: value.images.map(p => ({ ...p, listingId: row.id })) });
        await event(tx, updated, sellerId, "EDIT"); return { listing: view(await owned(tx, row.id, sellerId), true) };
    });
}));
router.post("/mine/:id/:action", handle(async req => {
    const sellerId = seller(req); V.strict(req.body, ["version"]); const expected = V.version(req.body.version);
    const action = req.params.action; if (!["submit", "archive", "sold"].includes(action)) V.fail(404, "Action unavailable.");
    return transaction(async tx => {
        const row = await owned(tx, req.params.id, sellerId);
        const status = V.transition(row.status, action);
        const updated = await change(tx, row, expected, { status, ...(status === "PENDING_APPROVAL" ? { publishedAt: null } : {}) });
        await event(tx, updated, sellerId, action.toUpperCase()); return { listing: view(updated, true) };
    });
}));
router.get("/moderation", handle(async req => {
    moderator(req); const { page, ...paging } = pagination(req.query);
    const rows = await prisma.resaleListing.findMany({ where: { status: "PENDING_APPROVAL", seller: { isActive: true, role: "CUSTOMER" } }, select: fields, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], ...paging });
    return { listings: rows.slice(0, pageSize).map(r => view(r)), hasMore: rows.length > pageSize && page < 100 };
}));
router.get("/moderation/:id/photo/:position", handle(async req => {
    moderator(req); const photo = await prisma.resaleListingImage.findFirst({ where: { listingId: V.uuid(req.params.id), position: imagePosition(req.params.position), listing: { status: "PENDING_APPROVAL" } }, select: { mimeType: true, content: true } });
    if (!photo) V.fail(404, "Photo unavailable."); return { image: V.dataUrl(photo) };
}));
router.post("/moderation/:id/:action", handle(async req => {
    const actorId = moderator(req); V.strict(req.body, ["version", "reason"]); const expected = V.version(req.body.version), reason = V.text(req.body.reason, 1000);
    if (reason.length < 3 || !["approve", "reject"].includes(req.params.action)) V.fail(422, "Enter review remarks and a valid decision.");
    return transaction(async tx => {
        const row = await tx.resaleListing.findFirst({ where: { id: V.uuid(req.params.id), seller: { isActive: true, role: "CUSTOMER" } }, select: fields });
        if (!row) V.fail(404, "Listing unavailable.");
        const status = V.transition(row.status, req.params.action);
        if (status === "PUBLISHED" && row._count.images < 1) V.fail(409, "Cannot publish a listing without photos.");
        const updated = await change(tx, row, expected, { status, publishedAt: status === "PUBLISHED" ? new Date() : null });
        await event(tx, updated, actorId, req.params.action.toUpperCase(), reason); return { listing: view(updated, true) };
    });
}));
router.use((_req,res) => res.status(404).json({ message: "Resale route unavailable." }));
router.use((err, _req, res, _next) => res.status(err.type === "entity.too.large" ? 413 : 400).json({ message: "Invalid or oversized Resale request." }));
module.exports = router;
