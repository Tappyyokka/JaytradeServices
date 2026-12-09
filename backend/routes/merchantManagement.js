"use strict";
const express=require("express");
const db=require("../src/config/prisma");
const {authenticateCustomer}=require("./auth");
const {protectMutation}=require("../src/csrf");
const {allowedOriginsFromEnvironment}=require("../src/httpSecurityConfig");
const localEnvironment=require("../src/resale/environmentMiddleware");
const rateLimit=require("../src/rateLimit");
const S=require("../src/merchantManagement");
const B=require("../src/merchantBranding");
const P=require("../src/merchantProductDrafts");
const router=express.Router();
router.use((_req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(process.env.MERCHANT_MANAGEMENT_LOCAL_ENABLED!=="1" || process.env.NODE_ENV!=="development" || ["RENDER","VERCEL","FLY_APP_NAME","AWS_EXECUTION_ENV","K_SERVICE"].some(k=>process.env[k])) return res.status(503).json({message:"Merchant management is disabled."});
    next();
});
router.use(localEnvironment(db,"MERCHANT_MANAGEMENT_LOCAL_ENABLED"));
router.use(rateLimit({limit:240,windowMs:60000,key:req=>`merchant-management-ip:${req.ip}`}));
router.use(authenticateCustomer);
router.use((req,res,next)=>protectMutation(req,res,next,allowedOriginsFromEnvironment()));
const writeLimit=rateLimit({limit:30,windowMs:60000,key:req=>`merchant-management-write:${req.user.id}`});
router.use((req,res,next)=>{
    if(["GET","HEAD"].includes(req.method)) return next();
    if(req.get("X-Indipay-Marketplace")!=="1") return res.status(403).json({message:"Invalid merchant request."});
    return writeLimit(req,res,next);
});

const customer=(req,res,next)=>req.user.role==="CUSTOMER"?next():res.status(403).json({message:"Customer account required."});
const admin=(req,res,next)=>S.canReview(req.user)?next():res.status(403).json({message:"Marketplace administrator permission required."});
const handle=fn=>async(req,res)=>{try{res.json(await fn(req));}catch(e){const status=e.status||(["P2002","P2034"].includes(e.code)?409:500);if(status===500)console.error("Merchant management failed:",e.code||e.name);res.status(status).json({message:status===500?"Merchant management temporarily unavailable.":e.status?e.message:"Registration conflicts with another update. Refresh and retry."});}};
const tx=fn=>db.$transaction(fn,{isolationLevel:"Serializable",timeout:15000});
router.get("/mine/branding",customer,handle(req=>db.$transaction(t=>B.read(t,req.user.id),{isolationLevel:"RepeatableRead",timeout:15000})));
router.put("/mine/branding",customer,express.json({limit:"3600kb",strict:true}),handle(req=>{const input=B.input(req.body);return tx(t=>B.save(t,req.user.id,input));}));
// Non-commercial drafts share the merchant gate, authentication and CSRF middleware.
router.get("/mine/products",customer,handle(req=>{const after=req.query.after??"";if(typeof after!=="string")throw Object.assign(new Error("Invalid product cursor."),{status:422});return db.$transaction(t=>P.list(t,req.user.id,after),{isolationLevel:"RepeatableRead",timeout:15000});}));
router.get("/mine/products/:id",customer,handle(req=>db.$transaction(t=>P.detail(t,req.user.id,req.params.id),{isolationLevel:"RepeatableRead",timeout:15000})));
router.put("/mine/products/:id",customer,express.json({limit:"3000kb",strict:true}),handle(req=>tx(t=>P.save(t,req.user.id,req.params.id,req.body))));
router.put("/mine/products/:id/archive",customer,express.json({limit:"8kb",strict:true}),handle(req=>tx(t=>P.archive(t,req.user.id,req.params.id,req.body))));
router.put("/mine/products/:id/publication",customer,express.json({limit:"8kb",strict:true}),handle(req=>tx(t=>P.publication(t,req.user.id,req.params.id,req.body))));
router.get("/managed-products",admin,handle(req=>{const after=req.query.after??"";if(typeof after!=="string")throw Object.assign(new Error("Invalid product cursor."),{status:422});return db.$transaction(t=>P.adminList(t,req.user,after),{isolationLevel:"RepeatableRead",timeout:15000});}));
router.get("/managed-products/:id",admin,handle(req=>db.$transaction(t=>P.adminDetail(t,req.user,req.params.id),{isolationLevel:"RepeatableRead",timeout:15000})));
router.put("/managed-products/:id",admin,express.json({limit:"3000kb",strict:true}),handle(req=>tx(t=>P.adminSave(t,req.user,req.params.id,req.body))));
router.put("/managed-products/:id/archive",admin,express.json({limit:"8kb",strict:true}),handle(req=>tx(t=>P.adminArchive(t,req.user,req.params.id,req.body))));
router.use(express.json({limit:"8kb",strict:true}));
router.get("/mine",customer,handle(async req=>({registration:await db.merchantRegistration.findUnique({where:{userId:req.user.id}})})));
router.put("/mine",customer,handle(req=>{const input=S.registrationInput(req.body);return tx(async db=>({registration:await S.submit(db,req.user.id,input)}));}));
router.get("/reviews",admin,handle(async req=>{
    const {status="PENDING",after=""}=req.query;
    if(!["PENDING","APPROVED","REJECTED","SUSPENDED"].includes(status)||typeof after!=="string"||after.length>140) throw Object.assign(new Error("Invalid review filter."),{status:422});
    const rows=await db.merchantRegistration.findMany({where:{status,...(after?{userId:{gt:after}}:{})},orderBy:{userId:"asc"},take:51});
    return {registrations:rows.slice(0,50),next:rows.length>50?rows[49].userId:null};
}));
router.put("/reviews/:id",admin,handle(req=>{const input=S.decisionInput(req.body);if(typeof req.params.id!=="string"||req.params.id.length>140)throw Object.assign(new Error("Invalid registration ID."),{status:422});return tx(async db=>({registration:await S.review(db,req.user,req.params.id,input)}));}));
router.use((_req,res)=>res.status(404).json({message:"Merchant management route unavailable."}));
router.use((err,_req,res,_next)=>res.status(err.type==="entity.too.large"?413:400).json({message:"Invalid merchant request."}));
module.exports=router;
