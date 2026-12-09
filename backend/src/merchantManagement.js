"use strict";
const fail = require("./fail");
const { audit } = require("./adminAccess");
const { managed } = require("./merchantProductDrafts");
const fields = ["username", "name", "description", "businessName", "contactEmail", "contactPhone", "version"];
function exact(body, keys) {
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== keys.length || keys.some(k => !Object.hasOwn(body,k))) fail(422,"Invalid merchant fields.");
}
function text(value, max, min = 1) {
    if (typeof value !== "string" || value.length > max || /[\x00-\x1f\x7f]/.test(value) || value.trim().length < min) fail(422,"Check merchant text fields.");
    return value.trim();
}
function version(v, initial = false) {
    if (!Number.isSafeInteger(v) || v < (initial ? 0 : 1) || v >= 2147483647) fail(422,"Invalid version.");
    return v;
}
function registrationInput(body) {
    exact(body,fields);
    const username = text(body.username,32,3).toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username)) fail(422,"Use 3–32 letters, numbers, underscores or hyphens for the store username.");
    const contactEmail = text(body.contactEmail,150).toLowerCase(), contactPhone = text(body.contactPhone,10);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || !/^[0-9]{10}$/.test(contactPhone)) fail(422,"Enter a valid email and 10-digit business phone.");
    return { username, name:text(body.name,100), description:text(body.description,1000), businessName:text(body.businessName,150), contactEmail, contactPhone, version:version(body.version,true) };
}
const transitions = { PENDING: ["APPROVED","REJECTED"], APPROVED:["SUSPENDED"], SUSPENDED:["APPROVED"] };
function decisionInput(body) {
    exact(body,["version","status","reason","confirmed"]);
    if (body.confirmed !== true || !["APPROVED","REJECTED","SUSPENDED"].includes(body.status)) fail(422,"Confirm a valid review action.");
    return {version:version(body.version),status:body.status,reason:text(body.reason,1000,3)};
}
function canReview(user) { return user?.role === "ADMIN" && ["SUPER","MARKETPLACE"].includes(user.adminRole); }
async function submit(tx,userId,input) {
    const {version:expected,...data}=input;
    const existing=await tx.merchantRegistration.findUnique({where:{userId}});
    if ((existing?.version ?? 0)!==expected) fail(409,"Registration changed. Refresh and retry.");
    if (existing && !["APPROVED","REJECTED"].includes(existing.status)) fail(409,"Registration cannot be edited in its current state.");
    // Existing legacy merchants are not migrated or changed by this workflow.
    const store = await tx.marketplaceStore.findUnique({where:{userId}});
    if (store && (!existing || !managed(store))) fail(409,"An existing legacy store requires separate review.");
    if (await tx.marketplaceStore.findFirst({where:{username:{equals:data.username,mode:"insensitive"}},select:{userId:true}})) fail(409,"Store username unavailable.");
    if (existing) {
        const changed=await tx.merchantRegistration.updateMany({where:{userId,version:expected,status:existing.status},data:{...data,status:existing.status === "APPROVED" ? "APPROVED" : "PENDING",reviewReason:existing.status === "APPROVED" ? existing.reviewReason : null,version:{increment:1}}});
        if(changed.count!==1) fail(409,"Registration changed. Refresh and retry.");
        if(store) await tx.marketplaceStore.update({where:{userId},data:{name:data.name,description:data.description}});
        return tx.merchantRegistration.findUnique({where:{userId}});
    }
    return tx.merchantRegistration.create({data:{...data,userId}});
}
async function review(tx,admin,userId,input) {
    if (!canReview(admin)) fail(403,"Marketplace administrator permission required.");
    const row=await tx.merchantRegistration.findUnique({where:{userId}});
    if(!row) fail(404,"Registration not found.");
    if(row.version!==input.version || !transitions[row.status]?.includes(input.status)) fail(409,"Review state changed or action unavailable.");
    const changed=await tx.merchantRegistration.updateMany({where:{userId,version:input.version,status:row.status},data:{status:input.status,reviewReason:input.reason,version:{increment:1}}});
    if(changed.count!==1) fail(409,"Review state changed.");
    await audit(tx,admin,`merchant.registration.${input.status.toLowerCase()}`,userId,input.reason);
    return tx.merchantRegistration.findUnique({where:{userId}});
}
module.exports={registrationInput,decisionInput,canReview,submit,review};
