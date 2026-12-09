"use strict";
// Run only on the explicitly authorized isolated 36-migration database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes, createHmac } = require("node:crypto");
const { target, inspect } = require("./run_s6_migration_guarded");
const ORIGIN = "http://localhost:5173";
const REVISION = "20261208180000_merchant_registration_foundation";
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";

test("S6.3 guarded isolated merchant registration HTTP integration", { timeout: 90000 }, async () => {
    if (process.env.NODE_ENV === "production" || ["RENDER","VERCEL","FLY_APP_NAME","AWS_EXECUTION_ENV","K_SERVICE"].some(k => process.env[k]) || process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") throw new Error("Explicit isolated S6 test authorization is required.");
    const settings = target(false);
    const before = await inspect(settings);
    assert.equal(before.revision, REVISION);
    const secret = randomBytes(32).toString("hex");
    // No financial workers, outbound financial exercise, or legacy wallet mutation is enabled.
    Object.assign(process.env, {
        DATABASE_URL: settings.connectionString, NODE_ENV: "development", RESALE_LOCAL_ENABLED: "1", SHOPPING_STATE_LOCAL_ENABLED: "0", MERCHANT_MANAGEMENT_LOCAL_ENABLED: "1",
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
        row=await put("/mine",buyer,{...input,name:"Edited synthetic store",version:6});assert.equal(row.status,"PENDING");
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
            const rateKeys=[...["127.0.0.1","::ffff:127.0.0.1"].map(ip=>digest(240,`merchant-management-ip:${ip}`)),...ids.map(id=>digest(30,`merchant-management-write:${id}`))];
            await db.$transaction(async tx=>{
                await tx.adminAudit.deleteMany({where:{actorId:{in:ids},target:{in:ids},action:{startsWith:"merchant.registration."}}});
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
