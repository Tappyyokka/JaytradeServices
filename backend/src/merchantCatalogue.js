"use strict";
const { publishedStore } = require("./merchantSubscription");
const { configuredTarget } = require("./resale/localGate");
const localEnvironment = require("./resale/environmentMiddleware");
const requested = (env = process.env) => env.MERCHANT_MANAGEMENT_LOCAL_ENABLED === "1";
function localEnabled(env = process.env) {
    return !["RENDER","VERCEL","FLY_APP_NAME","AWS_EXECUTION_ENV","K_SERVICE"].some(k => env[k]) && Boolean(configuredTarget(env, "MERCHANT_MANAGEMENT_LOCAL_ENABLED"));
}
function managedStoreWhere() {
    return { merchantSuspended:false, profile:{path:["indipayApprovedMerchantDraftStoreV1"],equals:true},
        subscriptionStatus:"pending", plan:null, pendingPlan:null, subscriptionIntent:null, subscriptionStart:null,
        subscriptionEnd:null, subscriptionReference:null, subscriptionProductLimit:null,
        user:{isActive:true,role:"CUSTOMER",merchantRegistration:{is:{status:"APPROVED"}}} };
}
function catalogueStoreWhere(env = process.env) {
    return requested(env) ? (localEnabled(env) ? managedStoreWhere() : {userId:{in:[]}}) : publishedStore();
}
function guard(db) {
    const verify = localEnvironment(db,"MERCHANT_MANAGEMENT_LOCAL_ENABLED");
    return (req,res,next) => {
        if (!requested()) return next();
        res.set("Cache-Control","no-store");
        if (!localEnabled()) return res.status(503).json({message:"Local merchant catalogue unavailable."});
        return verify(req,res,next);
    };
}
function publicManagedStore(row) {
    const registration = row.user.merchantRegistration;
    return {userId:row.userId,name:registration.name,description:registration.description,username:registration.username,
        profile:{status:"approved",logo:registration.branding?.logo ?? null,cover:registration.branding?.banner ?? null},followers:row._count.followers};
}
const managedStoreSelect = {userId:true,user:{select:{merchantRegistration:{select:{name:true,description:true,username:true,branding:{select:{logo:true,banner:true}}}}}},_count:{select:{followers:{where:{following:true}}}}};
module.exports = {requested,localEnabled,managedStoreWhere,catalogueStoreWhere,guard,publicManagedStore,managedStoreSelect};
