"use strict";
const fail=require("./fail");
const {validateDocument}=require("./applicationDocuments");
const MAX={logo:512*1024,banner:2*1024*1024};
function image(value,kind){
    if(value===null)return null;
    if(typeof value!=="string")fail(422,"Select a JPEG or PNG image.");
    if(value.length>Math.ceil(MAX[kind]/3)*4+32)fail(413,"Image exceeds size limit.");
    const match=/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if(!match)fail(422,"Select a JPEG or PNG image.");
    const content=Buffer.from(match[2],"base64");
    if(!content.length||content.length>MAX[kind]||content.toString("base64")!==match[2])fail(422,"Invalid image encoding or size.");
    const checked=validateDocument({originalFilename:match[1]==="image/png"?"image.png":"image.jpg",declaredMimeType:match[1],content});
    return `data:${checked.verifiedMimeType};base64,${content.toString("base64")}`;
}
function input(body){
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==3||!["logo","banner","version"].every(k=>Object.hasOwn(body,k)))fail(422,"Invalid branding fields.");
    if(!Number.isSafeInteger(body.version)||body.version<1||body.version>=2147483647)fail(422,"Invalid version.");
    return {version:body.version,logo:image(body.logo,"logo"),banner:image(body.banner,"banner")};
}
async function read(tx,userId){
    const registration=await tx.merchantRegistration.findUnique({where:{userId}});
    if(registration?.status!=="APPROVED")fail(403,"Approved merchant required.");
    const branding=await tx.merchantStoreBranding.findUnique({where:{userId},select:{logo:true,banner:true}});
    return {version:registration.version,logo:branding?.logo??null,banner:branding?.banner??null};
}
async function save(tx,userId,{version,logo,banner}){
    const row=await tx.merchantRegistration.findUnique({where:{userId}});
    if(row?.status!=="APPROVED")fail(403,"Approved merchant required.");
    if(row.version!==version)fail(409,"Store changed. Refresh and retry.");
    const changed=await tx.merchantRegistration.updateMany({where:{userId,version,status:"APPROVED"},data:{version:{increment:1}}});
    if(changed.count!==1)fail(409,"Store changed. Refresh and retry.");
    if(logo===null&&banner===null)await tx.merchantStoreBranding.deleteMany({where:{userId}});
    else await tx.merchantStoreBranding.upsert({where:{userId},create:{userId,logo,banner},update:{logo,banner}});
    return {version:version+1,logo,banner};
}
module.exports={image,input,read,save};
