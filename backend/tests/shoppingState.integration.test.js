"use strict";
// Run only on the explicitly authorized isolated S6 database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes, createHmac } = require("node:crypto");
const { target, inspect } = require("./run_s6_migration_guarded");
const ORIGIN = "http://localhost:5173";
const REVISION = "20261209100000_merchant_store_branding";
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";

test("S6.4D.1 guarded isolated merchant/customer shopping-state HTTP integration", { timeout: 90000 }, async () => {
    if (process.env.NODE_ENV === "production" || ["RENDER","VERCEL","FLY_APP_NAME","AWS_EXECUTION_ENV","K_SERVICE"].some(k => process.env[k]) || process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") throw new Error("Explicit isolated S6 test authorization is required.");
    const settings = target(false);
    const before = await inspect(settings);
    assert.equal(before.revision, REVISION, "The isolated S6 schema must be at the verified 37-migration checkpoint.");
    const secret = randomBytes(32).toString("hex");
    // No financial workers, outbound financial exercise, or legacy wallet mutation is enabled.
    Object.assign(process.env, {
        DATABASE_URL: settings.connectionString, NODE_ENV: "development", RESALE_LOCAL_ENABLED: "1", SHOPPING_STATE_LOCAL_ENABLED: "1", MERCHANT_MANAGEMENT_LOCAL_ENABLED: "1",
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
    const users = [], listingIds = [], productIds = [], storeIds = [];
    let server;
    const run = randomUUID();
    try {
        // Do not collide with or remove old interrupted test fixtures or other local data.
        assert.equal(await db.resaleListing.count(), 0, "Use a clean isolated S6 catalogue; existing listings require separate review.");
        assert.equal(await db.user.count({ where: { email: { startsWith: "s6-", endsWith: "@example.invalid" } } }), 0, "An older fixture scope exists; review it separately.");
        const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role, session_user AS session_role, host(inet_server_addr()) AS address, inet_server_port() AS port`;
        assert(require("../src/resale/localGate").identityMatches({db: settings.database, role: settings.role}, identity));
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
        const seller = await actor("seller"), buyer = await actor("buyer"), other = await actor("other"), admin = await actor("marketplace", "ADMIN", "MARKETPLACE");
        const prefix = "/api/marketplace/shopping-state";
        const call = (suffix, ...args) => request(prefix + suffix, ...args);
        async function put(path, user, body, status = 200, csrf = true) {
            const r = await call(path, user, "PUT", body, csrf);
            assert.equal(r.status, status, JSON.stringify(r.data)); return r.data;
        }
        async function state(user) { const r = await call("", user); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; }
        assert.equal((await call("")).status, 401);
        assert.equal((await call("", admin)).status, 403);
        const merchant = await actor("merchant"), merchantPeer = await actor("merchant-peer"), suspendedMerchant = await actor("merchant-suspended");
        async function approvedMerchant(actor, suffix, suspended = false) {
            storeIds.push(actor.id);
            await db.merchantRegistration.create({data:{userId:actor.id,username:`s6${run.slice(0,8)}${suffix}`,name:`Synthetic ${suffix}`,description:"Isolated approved merchant fixture",businessName:`Synthetic ${suffix} business`,contactEmail:`s6-${run}-${suffix}@example.invalid`,contactPhone:"9876543210",status:"APPROVED"}});
            await db.marketplaceStore.create({data:{userId:actor.id,name:`Synthetic ${suffix} store`,description:"Isolated fixture",profile:{indipayApprovedMerchantDraftStoreV1:true},subscriptionStatus:"pending",merchantSuspended:suspended}});
        }
        await approvedMerchant(merchant,"merchant-a");
        await approvedMerchant(merchantPeer,"merchant-b");
        await approvedMerchant(suspendedMerchant,"merchant-suspended",true);
        assert.equal((await call("", merchant)).status, 200, "An approved merchant remains a regular customer for shopping state.");
        const productId = randomUUID(), ownProductId = randomUUID(), variantId = randomUUID(), inactiveId = randomUUID(), archivedId = randomUUID(), suspendedProductId = randomUUID();
        productIds.push(productId, ownProductId, inactiveId, archivedId, suspendedProductId);
        const fields = sellerId => ({sellerId,name:"Synthetic product",description:"Isolated fixture",category:"Electronics",price:100,original:100,stock:5,image:""});
        await db.marketplaceProduct.create({data:{...fields(merchantPeer.id),id:productId,variants:{create:{id:variantId,attributes:{color:"blue"},price:100,original:100,stock:5}}}});
        await db.marketplaceProduct.create({data:{...fields(merchant.id),id:ownProductId,name:"Own synthetic product"}});
        await db.marketplaceProduct.create({data:{...fields(merchantPeer.id),id:inactiveId,active:false}});
        await db.marketplaceProduct.create({data:{...fields(merchantPeer.id),id:archivedId,deletedAt:new Date()}});
        await db.marketplaceProduct.create({data:{...fields(suspendedMerchant.id),id:suspendedProductId}});
        const cart = (quantity, expectedQuantity, variant = variantId, product = productId) => ({productId:product,variantId:variant,quantity,expectedQuantity});
        const wishlist = (value, id = productId) => ({productId:id,value});
        await put("/superstore/cart",buyer,cart(1,0),403,false);
        await put("/superstore/cart",buyer,{...cart(1,0),userId:other.id},422);
        await put("/superstore/cart",buyer,cart(1,0,null),409);
        await put("/superstore/cart",buyer,cart(6,0),409);
        await put("/superstore/cart",buyer,cart(1,0,null,inactiveId),404);
        await put("/superstore/cart",buyer,cart(1,0,null,archivedId),404);
        await put("/superstore/cart",buyer,cart(1,0,null,suspendedProductId),404);
        await put("/superstore/wishlist",buyer,wishlist(true,suspendedProductId),404);
        await put("/superstore/wishlist",merchant,wishlist(true,ownProductId));
        const selfPurchase = await call("/superstore/cart",merchant,"PUT",cart(1,0,null,ownProductId));
        assert.equal(selfPurchase.status,403);
        assert.equal(selfPurchase.data.code,"SELF_PURCHASE_RESTRICTED");
        assert.match(selfPurchase.data.message,/cannot add it to your cart/i);
        assert.deepEqual((await state(merchant)).superstore.savedProductIds,[ownProductId]);
        await put("/superstore/cart",merchant,cart(1,0));
        await put("/superstore/wishlist",merchant,wishlist(true));
        await put("/superstore/cart",buyer,cart(1,0));
        await put("/superstore/cart",buyer,cart(1,0));
        assert.deepEqual((await state(buyer)).superstore.cart,[{productId,variantId,quantity:1}]);
        assert.deepEqual((await state(other)).superstore.cart,[]);
        const races = await Promise.all([2,3].map(q=>call("/superstore/cart",buyer,"PUT",cart(q,1))));
        assert.deepEqual(races.map(r=>r.status).sort((a,b)=>a-b),[200,409]);
        const current = (await state(buyer)).superstore.cart[0].quantity;
        assert([2,3].includes(current));
        await put("/superstore/cart",buyer,cart(4,1),409);
        await put("/superstore/wishlist",buyer,wishlist(true));
        assert.deepEqual((await state(other)).superstore.savedProductIds,[]);
        await put("/superstore/cart/move-to-wishlist",buyer,{productId,variantId,expectedQuantity:current});
        assert.deepEqual((await state(buyer)).superstore.cart,[]);
        assert.deepEqual((await state(buyer)).superstore.savedProductIds,[productId]);
        await put("/superstore/wishlist",buyer,wishlist(false));
        await put("/superstore/cart",buyer,cart(1,0));
        await db.marketplaceProduct.update({where:{id:productId},data:{active:false}});
        await put("/superstore/cart",buyer,cart(0,1));
        const id = randomUUID(); listingIds.push(id);
        const rp = "/api/marketplace/resale";
        const payload = {id,name:"Synthetic camera",brand:"",category:"Electronics",condition:"Good",price:249,location:"Test district",description:"Not a real listing",negotiable:true,images:[PHOTO]};
        const flag = value => ({listingId:id,value});
        assert.equal((await request(rp+"/mine",seller,"POST",payload)).status,200);
        await put("/resale/cart",buyer,flag(true),404);
        assert.equal((await request(rp+`/mine/${id}/submit`,seller,"POST",{version:1})).status,200);
        assert.equal((await request(rp+`/moderation/${id}/approve`,admin,"POST",{version:2,reason:"Synthetic approval"})).status,200);
        await put("/resale/cart",seller,flag(true),404);
        await put("/resale/cart",buyer,flag(true));
        await put("/resale/wishlist",buyer,flag(true));
        assert.deepEqual((await state(buyer)).resale.items,[{listingId:id,saved:true,inCart:true}]);
        assert.equal((await state(buyer)).resale.listings[0].available,false);
        assert.deepEqual((await state(other)).resale.items,[]);
        await put("/resale/cart",buyer,flag(false));
        assert.deepEqual((await state(buyer)).resale.items,[{listingId:id,saved:true,inCart:false}]);
        assert.equal((await request(rp+`/mine/${id}/archive`,seller,"POST",{version:3})).status,200);
        await put("/resale/cart",buyer,flag(true),404);
        assert.deepEqual((await state(buyer)).resale.listings,[]);
        await put("/resale/wishlist",buyer,flag(false));
        assert.deepEqual((await state(buyer)).resale.items,[]);
        process.env.SHOPPING_STATE_LOCAL_ENABLED="0";
        assert.equal((await call("",buyer)).status,503);
        process.env.SHOPPING_STATE_LOCAL_ENABLED="1";
        process.env.NODE_ENV="production";
        try { assert.equal((await call("",buyer)).status,503); } finally { process.env.NODE_ENV="development"; }
        assert.equal((await request("/api/marketplace/checkout",buyer,"POST",{})).status,403);
        assert.equal((await request(`/api/marketplace/admin/wallets/${buyer.id}/credits`,admin,"POST",{})).status,403);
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
            const rateKeys = [digest(240,"resale-ip:127.0.0.1"), digest(240,"resale-ip:::ffff:127.0.0.1"), ...ids.map(id => digest(30,`resale-write:${id}`)), ...["127.0.0.1","::ffff:127.0.0.1"].map(ip=>digest(240,`shopping-state-ip:${ip}`)), ...ids.map(id=>digest(30,`shopping-state-write:${id}`))];
            await db.$transaction(async tx => {
                const products = await tx.marketplaceProduct.findMany({where:{id:{in:productIds}},select:{id:true,sellerId:true}});
                assert(products.every(p=>storeIds.includes(p.sellerId)));
                assert.equal(await tx.marketplaceCartItem.count({where:{productId:{in:productIds},userId:{notIn:ids}}}),0);
                assert.equal(await tx.marketplaceProductState.count({where:{productKey:{in:productIds},userId:{notIn:ids}}}),0);
                assert.equal(await tx.resaleShoppingState.count({where:{listingId:{in:ownedIds},userId:{notIn:ids}}}),0);
                await tx.marketplaceCartItem.deleteMany({where:{userId:{in:ids},productId:{in:productIds}}});
                await tx.marketplaceProductState.deleteMany({where:{userId:{in:ids},productKey:{in:productIds}}});
                await tx.resaleShoppingState.deleteMany({where:{userId:{in:ids},listingId:{in:ownedIds}}});
                await tx.marketplaceVariant.deleteMany({where:{productId:{in:productIds}}});
                await tx.marketplaceProduct.deleteMany({where:{id:{in:productIds},sellerId:{in:storeIds}}});
                await tx.marketplaceStore.deleteMany({where:{userId:{in:storeIds}}});
                await tx.merchantRegistration.deleteMany({where:{userId:{in:storeIds}}});
                await tx.resaleModerationEvent.deleteMany({ where: { listingId: { in: ownedIds }, actorId: { in: ids } } });
                await tx.resaleListingImage.deleteMany({ where: { listingId: { in: ownedIds } } });
                await tx.resaleListing.deleteMany({ where: { id: { in: ownedIds }, sellerId: { in: ids } } });
                await tx.authSession.deleteMany({ where: { userId: { in: ids } } });
                await tx.user.deleteMany({ where: { id: { in: ids }, email: { endsWith: "@example.invalid", startsWith: `s6-${run}-` } } });
                await tx.rateLimitCounter.deleteMany({ where: { key: { in: rateKeys } } });
            });
            assert.equal(await db.resaleListing.count({ where: { id: { in: listingIds } } }), 0);
            assert.equal(await db.marketplaceProduct.count({where:{id:{in:productIds}}}),0);
            assert.equal(await db.marketplaceStore.count({where:{userId:{in:storeIds}}}),0);
            assert.equal(await db.user.count({ where: { id: { in: ids } } }), 0);
            assert.deepEqual((await inspect(settings)).financial, before.financial);
        } finally { await db.$disconnect(); }
    }
});
