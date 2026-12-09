"use strict";
// Run only on the explicitly authorized isolated 37-migration database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes, createHmac } = require("node:crypto");
const { target, inspect } = require("./run_s6_migration_guarded");
const ORIGIN = "http://localhost:5173";
const REVISION = "20261209100000_merchant_store_branding";
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";

test("S6.3 guarded isolated merchant registration HTTP integration", { timeout: 90000 }, async () => {
    if (process.env.NODE_ENV === "production" || ["RENDER","VERCEL","FLY_APP_NAME","AWS_EXECUTION_ENV","K_SERVICE"].some(k => process.env[k]) || process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") throw new Error("Explicit isolated S6 test authorization is required.");
    const settings = target(false);
    const before = await inspect(settings);
    assert.equal(before.revision, REVISION);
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
    const users = [];
    let server;
    const run = randomUUID();
    try {
        // Do not collide with or remove old interrupted test fixtures or other local data.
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
        const buyer=await actor("buyer"),other=await actor("other"),admin=await actor("admin","ADMIN","MARKETPLACE"),finance=await actor("finance","ADMIN","FINANCE"),legacyAdmin=await actor("legacy","ADMIN",null);
        const prefix="/api/marketplace/merchant-management";
        const call=(suffix,...args)=>request(prefix+suffix,...args);
        async function put(path,user,body,status=200,csrf=true){const r=await call(path,user,"PUT",body,csrf);assert.equal(r.status,status,JSON.stringify(r.data));return r.data.registration;}
        const input={username:"s6-"+run.replaceAll("-","").slice(0,24),name:"Synthetic store",description:"Not a commercial store",businessName:"Synthetic business",contactEmail:"merchant@example.invalid",contactPhone:"9000000000",version:0};
        const review=(version,status)=>({version,status,reason:"Synthetic review",confirmed:true});
        assert.equal((await call("/mine")).status,401);
        assert.equal((await call("/reviews",buyer)).status,403);
        assert.equal((await call("/reviews",finance)).status,403);
        assert.equal((await call("/reviews",legacyAdmin)).status,403);
        await put("/mine",buyer,input,403,false);
        await put("/mine",buyer,{...input,userId:other.id},422);
        let row=await put("/mine",buyer,input);assert.equal(row.status,"PENDING");assert.equal(row.version,1);
        await put("/mine",other,input,409);
        assert.equal((await call("/mine",other)).data.registration,null);
        await put("/mine",buyer,input,409);
        const path=`/reviews/${buyer.id}`;
        await put(path,buyer,review(1,"APPROVED"),403);
        await put(path,finance,review(1,"APPROVED"),403);
        await put(path,admin,{...review(1,"APPROVED"),confirmed:false},422);
        row=await put(path,admin,review(1,"REJECTED"));assert.equal(row.status,"REJECTED");
        row=await put("/mine",buyer,{...input,version:2});assert.equal(row.status,"PENDING");
        const concurrent=await Promise.all([1,2].map(()=>call(path,admin,"PUT",review(3,"APPROVED"))));assert.deepEqual(concurrent.map(x=>x.status).sort((a,b)=>a-b),[200,409]);
        assert.equal((await call("/mine",buyer)).data.registration.status,"APPROVED");
        assert.equal(await db.marketplaceStore.count({where:{userId:buyer.id}}),0);
        assert.equal((await db.user.findUnique({where:{id:buyer.id}})).role,"CUSTOMER");
        row=await put(path,admin,review(4,"SUSPENDED"));assert.equal(row.status,"SUSPENDED");
        await put("/mine",buyer,{...input,version:5},409);
        row=await put(path,admin,review(5,"APPROVED"));assert.equal(row.status,"APPROVED");
        row=await put("/mine",buyer,{...input,name:"Edited synthetic store",version:6});assert.equal(row.status,"APPROVED");assert.equal(row.version,7);assert.equal(row.name,"Edited synthetic store");assert.equal((await call("/mine",buyer)).data.registration.status,"APPROVED");await put("/mine",buyer,{...input,version:6},409);
        const productId=randomUUID(), productPath=`/mine/products/${productId}`;
        const draft={name:"Synthetic draft",description:"Private test product",category:"Electronics",price:499,original:599,stock:3,images:[PHOTO],version:null};
        assert.equal((await call("/mine/products",other)).status,403);
        assert.equal((await call(productPath,buyer,"PUT",draft,false)).status,403);
        assert.equal((await call(productPath,buyer,"PUT",{...draft,sellerId:other.id})).status,422);
        assert.equal((await call(productPath,buyer,"PUT",{...draft,images:["data:image/svg+xml;base64,AAAA"]})).status,422);
        const created=await call(productPath,buyer,"PUT",draft);assert.equal(created.status,200,JSON.stringify(created.data));
        const first=created.data.product;assert.equal(first.status,"DRAFT");assert.equal(first.active,false);
        assert.equal((await call(productPath,buyer,"PUT",draft)).data.product.id,productId);
        assert.equal((await call("/mine/products",buyer)).data.products.length,1);
        const store=await db.marketplaceStore.findUnique({where:{userId:buyer.id}});assert.equal(store.subscriptionStatus,"pending");assert.equal(store.subscriptionReference,null);assert.equal(store.plan,null);
        assert.equal((await request("/api/marketplace/catalog")).data.products.some(p=>p.id===productId),false);
        const edited=await call(productPath,buyer,"PUT",{...draft,stock:4,version:first.version});assert.equal(edited.status,200,JSON.stringify(edited.data));assert.equal(edited.data.product.stock,4);
        assert.equal((await call(productPath,buyer,"PUT",{...draft,stock:5,version:first.version})).status,409);
        const variant={id:randomUUID(),attributes:{Size:"M",Colour:"Navy"},price:499,original:599,stock:3,active:true};
        const optionDraft={...draft,stock:0,variants:[variant],version:edited.data.product.version};
        const withVariant=await call(productPath,buyer,"PUT",optionDraft);assert.equal(withVariant.status,200,JSON.stringify(withVariant.data));
        assert.equal(withVariant.data.product.variants[0].id,variant.id);
        assert.equal((await db.marketplaceVariant.findUnique({where:{id:variant.id}})).stock,3);
        const changed=await call(productPath,buyer,"PUT",{...optionDraft,version:withVariant.data.product.version,variants:[{...variant,stock:5}]});assert.equal(changed.status,200,JSON.stringify(changed.data));
        assert.equal(changed.data.product.variants[0].id,variant.id);
        assert.equal((await call(productPath,buyer,"PUT",optionDraft)).status,409);
        const publicationPath=productPath+"/publication", adminPath="/managed-products/"+productId;
        assert.equal((await call(publicationPath,other,"PUT",{version:changed.data.product.version,published:true})).status,403);
        assert.equal((await call(publicationPath,buyer,"PUT",{version:changed.data.product.version,published:true},false)).status,403);
        const published=await call(publicationPath,buyer,"PUT",{version:changed.data.product.version,published:true});assert.equal(published.status,200,JSON.stringify(published.data));assert.equal(published.data.product.status,"PUBLISHED");
        assert.equal((await call(publicationPath,buyer,"PUT",{version:changed.data.product.version,published:false})).status,409);
        const catalogue=await request("/api/marketplace/catalog");assert.equal(catalogue.status,200,JSON.stringify(catalogue.data));
        const listed=catalogue.data.products.find(p=>p.id===productId);assert(listed);assert.equal(listed.variants[0].stock,5);assert.equal(listed.hasVariants,true);
        const storeView=catalogue.data.stores.find(s=>s.userId===buyer.id);assert(storeView);assert.equal(storeView.username,input.username);assert(!Object.hasOwn(storeView,"contactEmail"));
        const cartPath="/api/marketplace/shopping-state/superstore/cart", wishPath="/api/marketplace/shopping-state/superstore/wishlist";
        const cartBody={productId,variantId:variant.id,quantity:1,expectedQuantity:0};
        assert.equal((await request(cartPath,buyer,"PUT",cartBody)).status,404);
        assert.equal((await request(cartPath,other,"PUT",{...cartBody,quantity:6})).status,409);
        assert.equal((await request(cartPath,other,"PUT",cartBody)).status,200);
        assert.equal((await request(wishPath,other,"PUT",{productId,value:true})).status,200);
        const lists=await request("/api/marketplace/shopping-state",other);assert.equal(lists.status,200);assert(lists.data.superstore.cart.some(p=>p.productId===productId&&p.variantId===variant.id));assert(lists.data.superstore.savedProductIds.includes(productId));
        assert.equal((await request(cartPath,other,"PUT",{...cartBody,quantity:0,expectedQuantity:1})).status,200);
        assert.equal((await request(wishPath,other,"PUT",{productId,value:false})).status,200);
        assert.equal((await call("/managed-products",buyer)).status,403);assert.equal((await call("/managed-products",finance)).status,403);
        assert.equal((await call(adminPath,admin)).data.product.id,productId);
        const adminEdited=await call(adminPath,admin,"PUT",{...optionDraft,name:"Edited by admin",version:published.data.product.version,remarks:"Synthetic moderation"});assert.equal(adminEdited.status,200,JSON.stringify(adminEdited.data));assert.equal(adminEdited.data.product.status,"PUBLISHED");
        const unpublished=await call(publicationPath,buyer,"PUT",{version:adminEdited.data.product.version,published:false});assert.equal(unpublished.status,200);assert.equal(unpublished.data.product.status,"DRAFT");
        assert.equal((await request("/api/marketplace/catalog")).data.products.some(p=>p.id===productId),false);
        assert.equal((await request(cartPath,other,"PUT",cartBody)).status,404);
        assert.equal((await call(adminPath+"/archive",admin,"PUT",{version:unpublished.data.product.version,remarks:"Synthetic removal"})).status,200);
        assert.equal((await call(publicationPath,buyer,"PUT",{version:unpublished.data.product.version,published:true})).status,404);
        assert.equal((await call("/mine/products",buyer)).data.products.length,0);
        assert.equal((await call(productPath,buyer)).status,404);
        row=await put("/mine",buyer,{...input,name:"Store with drafts",version:7});assert.equal(row.status,"APPROVED");assert.equal(row.version,8);
        assert.equal((await db.marketplaceStore.findUnique({where:{userId:buyer.id}})).name,"Store with drafts");
        const branding={version:8,logo:PHOTO,banner:PHOTO};
        assert.equal((await call("/mine/branding",other)).status,403);
        assert.equal((await call("/mine/branding",buyer,"PUT",branding,false)).status,403);
        assert.equal((await call("/mine/branding",buyer,"PUT",{...branding,logo:"data:image/svg+xml;base64,AAAA"})).status,422);
        assert.equal((await call("/mine/branding",buyer,"PUT",{...branding,userId:other.id})).status,422);
        const saved=await call("/mine/branding",buyer,"PUT",branding);assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.version,9);
        assert.deepEqual((await call("/mine/branding",buyer)).data,{...branding,version:9});
        assert.equal((await call("/mine/branding",buyer,"PUT",branding)).status,409);
        assert.equal((await call("/mine",buyer)).data.registration.status,"APPROVED");
        assert.equal((await call("/mine/branding",buyer,"PUT",{version:9,logo:null,banner:null})).status,200);
        assert.equal(await db.merchantStoreBranding.count({where:{userId:buyer.id}}),0);
        assert.equal(await db.adminAudit.count({where:{actorId:admin.id,target:buyer.id,action:{startsWith:"merchant.registration."}}}),4);
        process.env.MERCHANT_MANAGEMENT_LOCAL_ENABLED="0";assert.equal((await call("/mine",buyer)).status,503);process.env.MERCHANT_MANAGEMENT_LOCAL_ENABLED="1";
        process.env.NODE_ENV="production";try{assert.equal((await call("/mine",buyer)).status,503);}finally{process.env.NODE_ENV="development";}
        for(const endpoint of ["/checkout","/merchant/registration","/merchant/payment"])assert.equal((await request("/api/marketplace"+endpoint,buyer,"POST",{})).status,403);
        assert.deepEqual((await inspect(settings)).financial,before.financial);
    }finally{
        if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
        try{
            await inspect(settings);
            const ids=users.map(u=>u.id);
            const owned=await db.user.findMany({where:{id:{in:ids}},select:{id:true,email:true}});
            assert(owned.every(u=>users.some(x=>x.id===u.id&&x.email===u.email)));
            const digest=(limit,identity)=>{const ns=createHmac("sha256",secret).update(`${limit}:60000`).digest("hex").slice(0,16);return createHmac("sha256",secret).update(`${ns}:${identity}`).digest("hex");};
            const rateKeys=[...["127.0.0.1","::ffff:127.0.0.1"].map(ip=>digest(240,`merchant-management-ip:${ip}`)),...ids.map(id=>digest(30,`merchant-management-write:${id}`)),...["127.0.0.1","::ffff:127.0.0.1"].map(ip=>digest(240,`shopping-state-ip:${ip}`)),...ids.map(id=>digest(30,`shopping-state-write:${id}`))];
            await db.$transaction(async tx=>{
                await tx.adminAudit.deleteMany({where:{actorId:{in:ids},target:{in:ids},action:{startsWith:"merchant.registration."}}});
                // Only delete products belonging to the exact synthetic accounts in this run.
                const fixtureProducts=await tx.marketplaceProduct.findMany({where:{sellerId:{in:ids}},select:{id:true}});
                await tx.adminAudit.deleteMany({where:{actorId:{in:ids},target:{in:fixtureProducts.map(p=>p.id)},action:{in:["merchant.product.edit","merchant.product.archive"]}}});
                await tx.marketplaceCartItem.deleteMany({where:{userId:{in:ids},productId:{in:fixtureProducts.map(p=>p.id)}}});
                await tx.marketplaceProductState.deleteMany({where:{userId:{in:ids},productKey:{in:fixtureProducts.map(p=>p.id)}}});
                await tx.marketplaceProduct.deleteMany({where:{sellerId:{in:ids}}});
                await tx.marketplaceStore.deleteMany({where:{userId:{in:ids}}});
                await tx.merchantRegistration.deleteMany({where:{userId:{in:ids}}});
                await tx.authSession.deleteMany({where:{userId:{in:ids}}});
                await tx.user.deleteMany({where:{id:{in:ids},email:{startsWith:`s6-${run}-`,endsWith:"@example.invalid"}}});
                await tx.rateLimitCounter.deleteMany({where:{key:{in:rateKeys}}});
            });
            assert.equal(await db.user.count({where:{id:{in:ids}}}),0);
            assert.equal(await db.merchantRegistration.count({where:{userId:{in:ids}}}),0);
            assert.deepEqual((await inspect(settings)).financial,before.financial);
        }finally{await db.$disconnect();}
    }
});
