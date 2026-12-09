"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/shoppingState");
const status = code => error => error.status === code;
const user = "buyer", product = "product", listing = "listing";
const input = (quantity = 1, expectedQuantity = 0, variantId = null) => S.cartInput({ productId: product, variantId, quantity, expectedQuantity });
function fake({ stock = 3, variants = [], available = true, resaleAvailable = true, cartQuantity = 0, saved = false, liked = true, resale = null, cartCount = 0, savedCount = 0 } = {}) {
    const calls = [], state = { cartQuantity, saved, liked, resale };
    const check = (key) => { assert.equal(key.userId,user); return key; };
    return { calls, state, db: {
        marketplaceProduct: { async findFirst({where}) { calls.push(["product",where]); assert.equal(where.id,product); assert.equal(where.sellerId.not,user); assert.equal(where.active,true); assert.equal(where.deletedAt,null); assert.equal(where.store.subscriptionStatus,"active"); return available ? {id:product,stock,variants} : null; } },
        marketplaceCartItem: {
            async findUnique({where}) { check(where.userId_productId_variantKey); return state.cartQuantity ? {quantity:state.cartQuantity} : null; },
            async count({where}) { check(where); return cartCount; },
            async upsert({where,create,update}) { check(where.userId_productId_variantKey); check(create); calls.push(["cart-upsert",update]); state.cartQuantity=update.quantity; },
            async deleteMany({where}) { check(where); calls.push(["cart-delete",where]); state.cartQuantity=0; },
            async findMany({where}) { check(where); return state.cartQuantity ? [{productId:product,variantKey:"",quantity:state.cartQuantity}] : []; }
        },
        marketplaceProductState: {
            async findUnique({where}) { check(where.userId_productKey); return {saved:state.saved}; },
            async count({where}) { check(where); assert.equal(where.saved,true); return savedCount; },
            async upsert({where,create,update}) { check(where.userId_productKey); check(create); assert.deepEqual(update,{saved:true}); calls.push(["wishlist-upsert",update]); state.saved=true; },
            async updateMany({where,data}) { check(where); assert.deepEqual(data,{saved:false}); calls.push(["wishlist-remove",data]); state.saved=false; },
            async findMany({where}) { check(where); return state.saved ? [{productKey:product}] : []; }
        },
        resaleListing: {
            async findFirst({where}) { assert.equal(where.id,listing); assert.equal(where.status,"PUBLISHED"); assert.equal(where.sellerId.not,user); assert.equal(where.seller.isActive,true); return resaleAvailable ? {id:listing} : null; },
            async findMany({where}) { assert.equal(where.status,"PUBLISHED"); assert.equal(where.sellerId.not,user); assert.deepEqual(where.id.in,[listing]); return resaleAvailable ? [{id:listing,name:"Camera",pricePaise:12300n,_count:{images:2}}] : []; }
        },
        resaleShoppingState: {
            async findUnique({where}) { check(where.userId_listingId); return state.resale; },
            async count({where}) { check(where); return 0; },
            async upsert({where,create,update}) { check(where.userId_listingId); check(create); state.resale=update; },
            async deleteMany({where}) { check(where); state.resale=null; },
            async findMany({where}) { check(where); return state.resale ? [{listingId:listing,...state.resale}] : []; }
        }
    }};
}
test("strict input rejects spoofed user and unexpected keys", () => {
    assert.throws(() => S.cartInput({productId:product,variantId:null,quantity:1,expectedQuantity:0,userId:"victim"}),status(422));
    assert.throws(() => S.flagInput({productId:product,value:true,userId:"victim"},"productId"),status(422));
});
test("quantity, identifiers and booleans validated", () => {
    for(const q of [-1,101,1.5,"2",null]) assert.throws(() => input(q),status(422));
    assert.throws(() => S.flagInput({listingId:" x",value:true},"listingId"),status(422));
    assert.throws(() => S.flagInput({listingId:listing,value:"true"},"listingId"),status(422));
    assert.throws(() => input(1,0,""),status(422));
});
test("cart uses authenticated owner, adds and removes idempotently", async () => {
    const {db,state,calls}=fake();
    await S.updateCart(db,user,input(2)); await S.updateCart(db,user,input(2));
    assert.equal(state.cartQuantity,2); assert.equal(calls.filter(c=>c[0]==="cart-upsert").length,1);
    await S.updateCart(db,user,input(0,2)); await S.updateCart(db,user,input(0,2)); assert.equal(state.cartQuantity,0);
});
test("cart rejects stale absolute quantities", async () => {
    const {db,state}=fake({cartQuantity:2}); await assert.rejects(S.updateCart(db,user,input(3,1)),status(409)); assert.equal(state.cartQuantity,2);
});
test("stock and unpublished products are rejected", async () => {
    await assert.rejects(S.updateCart(fake({stock:1}).db,user,input(2)),status(409));
    await assert.rejects(S.updateCart(fake({available:false}).db,user,input()),status(404));
});
test("variant stock and membership are enforced", async () => {
    const variants=[{id:"v1",active:true,stock:2},{id:"v2",active:false,stock:50}];
    const {db,state}=fake({variants});
    for(const variant of [null,"v2","wrong"]) await assert.rejects(S.updateCart(db,user,input(1,0,variant)),status(409));
    await assert.rejects(S.updateCart(db,user,input(3,0,"v1")),status(409));
    await S.updateCart(db,user,input(2,0,"v1")); assert.equal(state.cartQuantity,2);
});
test("cart cap enforced for new rows", async () => {
    await assert.rejects(S.updateCart(fake({cartCount:100}).db,user,input()),status(409));
});
test("unavailable cart entry can still be removed", async () => {
    const {db,state}=fake({available:false,cartQuantity:2}); await S.updateCart(db,user,input(0,2)); assert.equal(state.cartQuantity,0);
});
test("wishlist retains likes and supports stale removal", async () => {
    const {db,state}=fake(); await S.updateWishlist(db,user,{productId:product,value:true}); assert.equal(state.saved,true);
    await S.updateWishlist(db,user,{productId:product,value:false}); assert.equal(state.saved,false); assert.equal(state.liked,true);
    await S.updateWishlist(fake({available:false,saved:true}).db,user,{productId:product,value:false});
});
test("wishlist additions reject unavailable products and excessive counts", async () => {
    const data={productId:product,value:true};
    await assert.rejects(S.updateWishlist(fake({available:false}).db,user,data),status(404));
    await assert.rejects(S.updateWishlist(fake({savedCount:250}).db,user,data),status(409));
});
test("move to wishlist sets saved and removes cart; retries are idempotent", async () => {
    const {db,state}=fake({cartQuantity:2}); const move=S.cartInput({productId:product,variantId:null,expectedQuantity:2},true);
    await S.moveToWishlist(db,user,move); await S.moveToWishlist(db,user,move); assert.equal(state.saved,true); assert.equal(state.cartQuantity,0);
});
test("failed move leaves the existing cart in the fake service", async () => {
    const {db,state}=fake({cartQuantity:2,available:false}); await assert.rejects(S.moveToWishlist(db,user,S.cartInput({productId:product,variantId:null,expectedQuantity:2},true)),status(404)); assert.equal(state.cartQuantity,2);
});
test("Resale flags remain independent and false/false removes state", async () => {
    const {db,state}=fake(); await S.updateResale(db,user,{listingId:listing,value:true},"saved"); await S.updateResale(db,user,{listingId:listing,value:true},"inCart");
    await S.updateResale(db,user,{listingId:listing,value:false},"saved"); assert.deepEqual(state.resale,{saved:false,inCart:true});
    await S.updateResale(db,user,{listingId:listing,value:false},"inCart"); assert.equal(state.resale,null);
});
test("non-public/own Resale additions rejected; stale removal allowed", async () => {
    const {db,state}=fake({resaleAvailable:false,resale:{saved:true,inCart:false}});
    await assert.rejects(S.updateResale(db,user,{listingId:listing,value:true},"inCart"),status(404));
    await S.updateResale(db,user,{listingId:listing,value:false},"saved"); assert.equal(state.resale,null);
});
test("private state returns only own rows and public Resale details, no BigInt in JSON", async () => {
    const {db}=fake({cartQuantity:2,saved:true,resale:{saved:true,inCart:true}}); const state=await S.readState(db,user);
    assert.deepEqual(state.superstore,{cart:[{productId:product,quantity:2,variantId:null}],savedProductIds:[product]});
    assert.equal(state.resale.listings[0].price,123); assert.equal(state.resale.listings[0].available,false); assert.doesNotThrow(()=>JSON.stringify(state));
    const stale=await S.readState(fake({resaleAvailable:false,resale:{saved:true,inCart:false}}).db,user);
    assert.equal(stale.resale.items.length,1); assert.equal(stale.resale.listings.length,0);
});

test("shared local gate refuses production and connected identity mismatches", async () => {
    const localEnvironment = require("../src/resale/environmentMiddleware");
    const envKeys = ["RESALE_LOCAL_ENABLED","NODE_ENV","DATABASE_URL","RENDER","VERCEL","FLY_APP_NAME"];
    const before = Object.fromEntries(envKeys.map(key => [key,process.env[key]]));
    try {
        Object.assign(process.env,{RESALE_LOCAL_ENABLED:"1",NODE_ENV:"development",DATABASE_URL:"postgresql://postgres:dummy@localhost:5432/indipay"});
        for(const key of ["RENDER","VERCEL","FLY_APP_NAME"]) delete process.env[key];
        let reads=0;
        const run=async identity=>{
            let code=200, called=false;
            const db={$queryRaw:async()=>{reads++;return [identity];}};
            const res={status(value){code=value;return this;},json(){return this;}};
            await localEnvironment(db)({},res,()=>{called=true;});
            return {code,called};
        };
        const local={db:"indipay",role:"postgres",session_role:"postgres",address:"::1",port:5432};
        assert.deepEqual(await run(local),{code:200,called:true});
        assert.deepEqual(await run({...local,db:"other"}),{code:503,called:false});
        assert.deepEqual(await run({...local,address:"1.2.3.4"}),{code:503,called:false});
        process.env.NODE_ENV="production";
        assert.deepEqual(await run(local),{code:503,called:false});
        assert.equal(reads,3);
    } finally {
        for(const key of envKeys) if(before[key]===undefined) delete process.env[key]; else process.env[key]=before[key];
    }
});
