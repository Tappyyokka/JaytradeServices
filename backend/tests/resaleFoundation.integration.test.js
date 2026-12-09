"use strict";
// Run only on the explicitly authorized isolated 34-migration database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes, createHmac } = require("node:crypto");
const { target, inspect } = require("./run_s6_migration_guarded");
const ORIGIN = "http://localhost:5173";
const REVISION = "20261208140000_resale_listing_foundation";
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";

test("S6 guarded isolated listing lifecycle and authorization", { timeout: 90000 }, async () => {
    if (process.env.NODE_ENV === "production" || process.env.RENDER || process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") throw new Error("Explicit isolated S6 test authorization is required.");
    const settings = target(false);
    const before = await inspect(settings);
    assert([REVISION, "20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(before.revision));
    const secret = randomBytes(32).toString("hex");
    // No financial workers, outbound financial exercise, or legacy wallet mutation is enabled.
    Object.assign(process.env, {
        DATABASE_URL: settings.connectionString, NODE_ENV: "development", RESALE_LOCAL_ENABLED: "1",
        JWT_SECRET: secret, RATE_LIMIT_HASH_SECRET: secret, INDIPAY_REGISTRATION_DEMO_ISOLATION: settings.token,
        INDIPAY_REGISTRATION_DEMO: "0", INDIPAY_DURABLE_DELIVERY: "0", MANUAL_FINANCIAL_TEST_MODE: "0",
        INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED: "0", INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "0",
        INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "0", INDIPAY_CUSTOMER_MONEY_REGISTRATION_TEST_MODE: "0",
        CUSTOMER_MONEY_FUNDING_TEST_MODE: "0", CUSTOMER_MONEY_FINAL_SERVICE_PAYMENT_LIVE: "0",
        INDIPAY_SYNTHETIC_FINANCE_WORKER: "0", INDIPAY_SYNTHETIC_FINANCE_DECISION: "",
        INDIPAY_SUPERSTORE_CHECKOUT_DEMO: "0", INDIPAY_MERCHANT_PAYMENT_DEMO: "0",
    });
    const db = require("../src/config/prisma");
    const jwt = require("jsonwebtoken");
    const bcrypt = require("bcryptjs");
    const users = [], listingIds = [];
    let server;
    const run = randomUUID();
    try {
        // Do not collide with or remove old interrupted test fixtures or other local data.
        assert.equal(await db.resaleListing.count(), 0, "Use a clean isolated S6 catalogue; existing listings require separate review.");
        assert.equal(await db.user.count({ where: { email: { startsWith: "s6-", endsWith: "@example.invalid" } } }), 0, "An older fixture scope exists; review it separately.");
        const app = require("../server");
        server = await new Promise((resolve, reject) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); listener.once("error", reject); });
        const base = `http://127.0.0.1:${server.address().port}`;
        async function actor(kind, role = "CUSTOMER", adminRole = null) {
            const id = randomUUID();
            const email = `s6-${run}-${kind}@example.invalid`;
            // Track exact intended IDs before writes so partial failures remain scoped.
            users.push({ id, email });
            await db.user.create({ data: { id, email, name: `S6 synthetic ${kind}`, password: bcrypt.hashSync(randomUUID(), 4), role, adminRole } });
            const sid = randomUUID();
            await db.authSession.create({ data: { id: sid, userId: id, expiresAt: new Date(Date.now() + 300000) } });
            const cookie = `indipay_token=${jwt.sign({ userId: id, sid }, secret, { algorithm: "HS256", expiresIn: "5m" })}`;
            const response = await fetch(base + "/api/auth/csrf", { headers: { Origin: ORIGIN, Cookie: cookie }, signal: AbortSignal.timeout(10000) });
            assert.equal(response.status, 200);
            return { id, cookie, csrf: (await response.json()).csrfToken };
        }
        async function request(path, user, method = "GET", body, withCsrf = true) {
            const response = await fetch(base + path, { method, headers: { Origin: ORIGIN, ...(user ? { Cookie: user.cookie } : {}), ...(user && withCsrf ? { "X-CSRF-Token": user.csrf } : {}), "X-Indipay-Marketplace": "1", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000) });
            return { status: response.status, data: await response.json() };
        }
        const seller = await actor("seller"), outsider = await actor("outsider"), admin = await actor("marketplace", "ADMIN", "MARKETPLACE"), finance = await actor("finance", "ADMIN", "FINANCE");
        const prefix = "/api/marketplace/resale";
        const id = randomUUID(); listingIds.push(id);
        const payload = { id, name: "Synthetic camera", brand: "", category: "Electronics", condition: "Good", price: 249, location: "Test district", description: "Not a real listing", negotiable: true, images: [PHOTO] };
        const call = (suffix, ...args) => request(prefix + suffix, ...args);
        assert.equal((await call("/mine", seller, "POST", payload, false)).status, 403);
        assert.equal((await call("/mine", seller, "POST", { ...payload, sellerId: outsider.id })).status, 422);
        const created = await call("/mine", seller, "POST", payload);
        assert.equal(created.status, 200, created.data.message); assert.equal(created.data.listing.status, "DRAFT");
        assert.equal((await call("/mine", seller, "POST", payload)).data.listing.id, id);
        assert.equal(await db.resaleListing.count({ where: { id } }), 1);
        assert.equal((await call(`/mine/${id}`, outsider)).status, 404);
        assert.equal((await call(`/mine/${id}/photo/0`, outsider)).status, 404);
        assert.equal((await call(`/catalog/${id}/photo/0`)).status, 404);
        assert.equal((await call("/catalog")).data.listings.some(x => x.id === id), false);
        assert.equal((await call(`/mine/${id}`, seller)).data.listing.images[0], PHOTO);
        assert.equal((await call("/moderation", seller)).status, 403);
        assert.equal((await call("/moderation", finance)).status, 403);
        const submitted = await call(`/mine/${id}/submit`, seller, "POST", { version: 1 }); assert.equal(submitted.status, 200);
        assert.equal((await call(`/catalog/${id}/photo/0`)).status, 404);
        assert.equal((await call(`/moderation/${id}/photo/0`, admin)).status, 200);
        assert.equal((await call(`/moderation/${id}/reject`, seller, "POST", { version: 2, reason: "Synthetic review" })).status, 403);
        const rejected = await call(`/moderation/${id}/reject`, admin, "POST", { version: 2, reason: "Synthetic review" }); assert.equal(rejected.status, 200);
        assert.equal((await call(`/mine/${id}`, seller)).data.listing.lastDecision.reason, "Synthetic review");
        const { id: _id, ...edit } = payload;
        assert.equal((await call(`/mine/${id}`, outsider, "PUT", { ...edit, version: 3 })).status, 404);
        const updated = await call(`/mine/${id}`, seller, "PUT", { ...edit, name: "Edited synthetic camera", version: 3 }); assert.equal(updated.status, 200);
        assert.equal((await call(`/mine/${id}/submit`, seller, "POST", { version: 4 })).status, 200);
        const decisions = await Promise.all([1,2].map(() => call(`/moderation/${id}/approve`, admin, "POST", { version: 5, reason: "Synthetic approval" })));
        assert.deepEqual(decisions.map(r => r.status).sort((a,b) => a-b), [200,409]);
        const publicItem = (await call("/catalog")).data.listings.find(x => x.id === id);
        assert.equal(publicItem.status, "PUBLISHED"); assert.equal(publicItem.price, 249); assert.equal(publicItem.available, false);
        for (const field of ["sellerId", "email", "phone", "images", "lastDecision"]) assert.equal(Object.hasOwn(publicItem, field), false);
        assert.equal((await call(`/catalog/${id}/photo/0`)).data.image, PHOTO);
        assert.equal((await call(`/mine/${id}`, seller, "PUT", { ...edit, version: 3 })).status, 409);
        assert.equal((await call(`/mine/${id}`, seller, "PUT", { ...edit, version: 6 })).data.listing.status, "DRAFT");
        assert.equal((await call(`/catalog/${id}/photo/0`)).status, 404);
        assert.equal((await call(`/mine/${id}/submit`, seller, "POST", { version: 7 })).status, 200);
        assert.equal((await call(`/moderation/${id}/approve`, admin, "POST", { version: 8, reason: "Re-reviewed" })).status, 200);
        assert.equal((await call(`/mine/${id}/sold`, seller, "POST", { version: 9 })).status, 200);
        assert.equal((await call(`/catalog/${id}/photo/0`)).status, 404);
        assert.equal((await call(`/mine/${id}/archive`, seller, "POST", { version: 10 })).status, 200);
        assert.equal((await call("/mine", seller)).data.listings.length, 0);
        assert.equal((await request("/api/marketplace/checkout", seller, "POST", {})).status, 403);
        assert.equal((await request(`/api/marketplace/admin/wallets/${seller.id}/credits`, finance, "POST", {})).status, 403);
        assert.deepEqual((await inspect(settings)).financial, before.financial);
    } finally {
        if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        try {
            // Recheck authorized target before removing only exact test-owned records.
            await inspect(settings);
            const ids = users.map(u => u.id);
            const ownedUsers = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } });
            assert(ownedUsers.every(u => users.some(expected => expected.id === u.id && expected.email === u.email)));
            const ownedListings = await db.resaleListing.findMany({ where: { id: { in: listingIds } }, select: { id: true, sellerId: true } });
            assert(ownedListings.every(row => ids.includes(row.sellerId)));
            const ownedIds = ownedListings.map(row => row.id);
            const digest = (limit, identity) => { const namespace = createHmac("sha256", secret).update(`${limit}:60000`).digest("hex").slice(0,16); return createHmac("sha256", secret).update(`${namespace}:${identity}`).digest("hex"); };
            const rateKeys = [digest(240,"resale-ip:127.0.0.1"), digest(240,"resale-ip:::ffff:127.0.0.1"), ...ids.map(id => digest(30,`resale-write:${id}`))];
            await db.$transaction(async tx => {
                await tx.resaleModerationEvent.deleteMany({ where: { listingId: { in: ownedIds }, actorId: { in: ids } } });
                await tx.resaleListingImage.deleteMany({ where: { listingId: { in: ownedIds } } });
                await tx.resaleListing.deleteMany({ where: { id: { in: ownedIds }, sellerId: { in: ids } } });
                await tx.authSession.deleteMany({ where: { userId: { in: ids } } });
                await tx.user.deleteMany({ where: { id: { in: ids }, email: { endsWith: "@example.invalid", startsWith: `s6-${run}-` } } });
                await tx.rateLimitCounter.deleteMany({ where: { key: { in: rateKeys } } });
            });
            assert.equal(await db.resaleListing.count({ where: { id: { in: listingIds } } }), 0);
            assert.equal(await db.user.count({ where: { id: { in: ids } } }), 0);
            assert.deepEqual((await inspect(settings)).financial, before.financial);
        } finally { await db.$disconnect(); }
    }
});
