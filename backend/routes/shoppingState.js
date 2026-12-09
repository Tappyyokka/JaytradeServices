"use strict";
const express = require("express");
const db = require("../src/config/prisma");
const { authenticateCustomer } = require("./auth");
const localEnvironment = require("../src/resale/environmentMiddleware");
const rateLimit = require("../src/rateLimit");
const S = require("../src/shoppingState");
const { protectMutation } = require("../src/csrf");
const { allowedOriginsFromEnvironment } = require("../src/httpSecurityConfig");
const router = express.Router();
// Never route unknown paths/methods through to the frozen marketplace mutation routes.
router.use((req, res, next) => {
    if (process.env.SHOPPING_STATE_LOCAL_ENABLED !== "1" || process.env.AWS_EXECUTION_ENV || process.env.K_SERVICE) return res.status(503).json({ message: "Shopping state is disabled in this environment." });
    next();
});
router.use(localEnvironment(db));
router.use(require("../src/merchantCatalogue").guard(db));
router.use(rateLimit({ limit: 240, windowMs: 60000, key: req => `shopping-state-ip:${req.ip}` }));
router.use(authenticateCustomer);
router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.user.role !== "CUSTOMER") return res.status(403).json({ message: "Customer account required." });
    if (!["GET", "HEAD"].includes(req.method) && req.get("X-Indipay-Marketplace") !== "1") return res.status(403).json({ message: "Invalid shopping-state request." });
    next();
});
// Apply the existing CSRF implementation even if server-level middleware order changes.
router.use((req,res,next) => protectMutation(req,res,next,allowedOriginsFromEnvironment()));
const limit = rateLimit({ limit: 30, windowMs: 60000, key: req => `shopping-state-write:${req.user.id}` });
router.use((req,res,next) => ["GET","HEAD"].includes(req.method) ? next() : limit(req,res,next));
router.use(express.json({ limit: "8kb", strict: true }));
function handle(fn) { return async (req, res) => {
    try { res.json(await fn(req)); }
    catch (error) {
        const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : ["P2002","P2034"].includes(error.code) ? 409 : 500;
        if (status === 500) console.error("Shopping-state request failed:", error.code || error.name);
        const message = status === 500 ? "Shopping state temporarily unavailable." : status === 409 && !error.status ? "Shopping state changed. Refresh and retry." : error.message;
        const code = status < 500 && /^[A-Z][A-Z0-9_]{2,47}$/.test(error.code || "") ? error.code : undefined;
        res.status(status).json({ message, ...(code ? { code } : {}) });
    }
}; }
const transaction = fn => db.$transaction(fn, { isolationLevel: "Serializable", timeout: 15000 });
router.get("/", handle(req => db.$transaction(tx => S.readState(tx, req.user.id), { isolationLevel: "RepeatableRead", timeout: 15000 })));
router.put("/superstore/cart", handle(req => { const input = S.cartInput(req.body); return transaction(tx => S.updateCart(tx, req.user.id, input)); }));
router.put("/superstore/wishlist", handle(req => { const input = S.flagInput(req.body,"productId"); return transaction(tx => S.updateWishlist(tx, req.user.id, input)); }));
router.put("/superstore/cart/move-to-wishlist", handle(req => { const input = S.cartInput(req.body,true); return transaction(tx => S.moveToWishlist(tx, req.user.id, input)); }));
router.put("/resale/cart", handle(req => { const input = S.flagInput(req.body,"listingId"); return transaction(tx => S.updateResale(tx, req.user.id, input,"inCart")); }));
router.put("/resale/wishlist", handle(req => { const input = S.flagInput(req.body,"listingId"); return transaction(tx => S.updateResale(tx, req.user.id, input,"saved")); }));
router.use((_req,res) => res.status(404).json({ message: "Shopping-state route unavailable." }));
router.use((err,_req,res,_next) => res.status(err.type === "entity.too.large" ? 413 : 400).json({ message: "Invalid or oversized shopping-state request." }));
module.exports = router;
