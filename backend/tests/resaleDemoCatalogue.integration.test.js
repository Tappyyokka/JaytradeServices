"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { target, inspect } = require("./run_s6_migration_guarded");
const C = require("../scripts/resale-demo-catalogue");
const { preflight, writeSeed } = require("../scripts/seed-resale-demo");
const { inspectFixtures, cleanup } = require("../scripts/cleanup-resale-demo");
const { assertPrismaIdentity } = require("../src/resale/operatorDatabase");

const REVISION = "20261208140000_resale_listing_foundation";

test("S6.1 guarded isolated persistent demo catalogue seed, API, idempotency and cleanup", { timeout: 180000 }, async () => {
    if (process.env.NODE_ENV === "production" || process.env.RENDER || process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") {
        throw new Error("Explicit isolated S6 test authorization is required.");
    }
    const settings = target(false);
    const before = await inspect(settings);
    assert([REVISION, "20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(before.revision));
    const secret = randomBytes(32).toString("hex");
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
    const bcrypt = require("bcryptjs");
    const moderatorId = randomUUID();
    let server = null, sessionId = null, seeded = false;
    const unrelatedSellerId = randomUUID(), unrelatedListingId = randomUUID();
    try {
        await assertPrismaIdentity(db, settings);
        const oldFixture = await db.user.count({ where: { OR: [
            { id: { in: C.sellers.map(s => s.id) } }, { email: { in: C.sellers.map(s => s.email) } },
        ] } });
        const oldListings = await db.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) } } });
        assert.equal(oldFixture, 0, "Existing S6.1 deterministic fixtures require separate review.");
        assert.equal(oldListings, 0, "Existing S6.1 deterministic listings require separate review.");
        await db.user.create({ data: { id: moderatorId, name: "S6 isolated test moderator", email: `s6-test-moderator-${randomUUID()}@example.invalid`, password: await bcrypt.hash(randomBytes(32).toString("hex"), 4), role: "ADMIN", adminRole: "MARKETPLACE" } });
        await db.user.create({ data: { id: unrelatedSellerId, name: "Unrelated isolated fixture seller", email: `s6-unrelated-${randomUUID()}@example.invalid`, password: await bcrypt.hash(randomBytes(32).toString("hex"), 4), role: "CUSTOMER" } });
        await db.resaleListing.create({ data: { id: unrelatedListingId, sellerId: unrelatedSellerId, name: "Unrelated draft", brand: "Test", category: "Other", condition: "Good", pricePaise: 10000n, location: "Isolated", description: "Unrelated cleanup preservation fixture", negotiable: false, status: "DRAFT", version: 1, updatedAt: new Date() } });

        // A late image constraint error must roll back the already attempted seller and listing writes.
        const broken = C.catalogue();
        broken[0].images[0] = { ...broken[0].images[0], content: Buffer.from("invalid PNG") };
        await assert.rejects(writeSeed(db, broken, moderatorId));
        assert.equal(await db.user.count({ where: { id: { in: C.sellers.map(s => s.id) } } }), 0);
        assert.equal(await db.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) } } }), 0);

        // An unrelated owner using a deterministic listing ID is a hard conflict and writes are rolled back.
        await assert.rejects(db.$transaction(async tx => {
            const p = C.products[0];
            await tx.resaleListing.create({ data: { id: p.id, sellerId: moderatorId, name: "Collision fixture", brand: "Test", category: "Electronics", condition: "Good", pricePaise: 10000n, location: "Isolated", description: "Conflict test", negotiable: false, status: "PUBLISHED", version: 1, publishedAt: new Date(), updatedAt: new Date() } });
            const state = await preflight(tx, C.catalogue(), moderatorId);
            assert(state.conflicts.some(message => message.includes("listing ID or ownership conflict")));
            throw new Error("ROLLBACK_COLLISION_TEST");
        }), /ROLLBACK_COLLISION_TEST/);
        assert.equal(await db.resaleListing.count({ where: { id: C.products[0].id } }), 0);

        const assets = C.catalogue();
        assert.equal(assets.flatMap(p => p.images).length, 45);
        await writeSeed(db, assets, moderatorId);
        seeded = true;
        await writeSeed(db, C.catalogue(), moderatorId); // deterministic repeated seed is a no-op
        const [sellerCount, listingCount, imageCount, eventCount] = await Promise.all([
            db.user.count({ where: { id: { in: C.sellers.map(s => s.id) } } }),
            db.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) }, status: "PUBLISHED" } }),
            db.resaleListingImage.count({ where: { listingId: { in: C.products.map(p => p.id) } } }),
            db.resaleModerationEvent.count({ where: { listingId: { in: C.products.map(p => p.id) } } }),
        ]);
        assert.equal(sellerCount, 5); assert.equal(listingCount, 15); assert.equal(imageCount, 45); assert.equal(eventCount, 45);

        const app = require("../server");
        server = await new Promise((resolve, reject) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); listener.once("error", reject); });
        const base = `http://127.0.0.1:${server.address().port}/api/marketplace/resale`;
        const catalogResponse = await fetch(`${base}/catalog`, { signal: AbortSignal.timeout(12000) });
        assert.equal(catalogResponse.status, 200);
        const catalog = await catalogResponse.json();
        assert.equal(catalog.listings.length, 15);
        for (const product of C.products) {
            const result = catalog.listings.find(item => item.id === product.id);
            assert(result, `catalog omitted ${product.name}`);
            assert.equal(result.price, product.price);
            assert.equal(result.condition, product.condition);
            assert.equal(result.location, product.location);
            assert.equal(result.photoCount, 3);
            assert.equal(result.available, false);
            const photoResponse = await fetch(`${base}/catalog/${product.id}/photo/0`, { signal: AbortSignal.timeout(12000) });
            assert.equal(photoResponse.status, 200);
            const photo = await photoResponse.json();
            const content = Buffer.from(photo.image.replace(/^data:image\/png;base64,/, ""), "base64");
            assert.deepEqual(content, assets.find(p => p.id === product.id).images[0].content);
        }

        // Any added activity blocks cleanup; removing that exact synthetic session restores safe cleanup.
        sessionId = randomUUID();
        await db.authSession.create({ data: { id: sessionId, userId: C.sellers[0].id, expiresAt: new Date(Date.now() + 300000) } });
        const unsafe = await inspectFixtures(db, settings);
        assert(unsafe.conflicts.some(message => message.includes("session")));
        await assert.rejects(cleanup(db, unsafe), /Cleanup refused/);
        assert.equal(await db.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) } } }), 15);
        await db.authSession.delete({ where: { id: sessionId } }); sessionId = null;

        if (["20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(before.revision)) {
            const key = { userId: unrelatedSellerId, listingId: C.products[0].id };
            await db.resaleShoppingState.create({ data: { ...key, saved: true } });
            try {
                const referenced = await inspectFixtures(db, settings);
                assert(referenced.conflicts.some(message => message.includes("shopping-state reference")));
                await assert.rejects(cleanup(db, referenced), /Cleanup refused/);
                assert.equal(await db.resaleShoppingState.count({ where: key }), 1);
            } finally {
                await db.resaleShoppingState.deleteMany({ where: key });
            }
        }

        const safe = await inspectFixtures(db, settings);
        assert.equal(safe.conflicts.length, 0, safe.conflicts.join("; "));
        await cleanup(db, safe);
        const again = await inspectFixtures(db, settings);
        assert.equal(again.conflicts.length, 0);
        await cleanup(db, again); // cleanup is idempotent
        seeded = false;
        const after = await inspect(settings);
        assert.deepEqual(after.financial, before.financial);
        assert.equal(await db.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) } } }), 0);
        assert.equal(await db.resaleListing.count({ where: { id: unrelatedListingId, sellerId: unrelatedSellerId } }), 1);
    } finally {
        if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        if (sessionId) await db.authSession.deleteMany({ where: { id: sessionId, userId: C.sellers[0].id } });
        if (seeded) {
            const state = await inspectFixtures(db, settings);
            if (!state.conflicts.length && !state.missing.length) await cleanup(db, state);
        }
        await db.resaleListing.deleteMany({ where: { id: unrelatedListingId, sellerId: unrelatedSellerId } });
        await db.user.deleteMany({ where: { id: unrelatedSellerId, email: { startsWith: "s6-unrelated-", endsWith: "@example.invalid" }, role: "CUSTOMER" } });
        await db.user.deleteMany({ where: { id: moderatorId, email: { startsWith: "s6-test-moderator-", endsWith: "@example.invalid" }, role: "ADMIN", adminRole: "MARKETPLACE" } });
        const final = await inspect(settings);
        assert.deepEqual(final.financial, before.financial);
        await db.$disconnect();
    }
});
