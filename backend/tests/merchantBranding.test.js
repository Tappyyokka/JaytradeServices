"use strict";
const {test}=require("node:test");const assert=require("node:assert/strict");
const B=require("../src/merchantBranding");
const PHOTO="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";
test("accepts structurally validated PNG and null removal",()=>assert.deepEqual(B.input({version:1,logo:PHOTO,banner:null}),{version:1,logo:PHOTO,banner:null}));
test("rejects spoofed ownership, invalid version, SVG, malformed PNG and oversized input",()=>{for(const body of [{version:1,logo:null,banner:null,userId:"spoof"},{version:0,logo:null,banner:null},{version:1,logo:"data:image/svg+xml;base64,AAAA",banner:null},{version:1,logo:"data:image/png;base64,AAAA",banner:null},{version:1,logo:"a".repeat(800000),banner:null}])assert.throws(()=>B.input(body));});
test("nonapproved and stale registrations cannot write",async()=>{const tx={merchantRegistration:{findUnique:async()=>({status:"PENDING",version:1})}};await assert.rejects(B.save(tx,"u",{version:1,logo:null,banner:null}),{status:403});tx.merchantRegistration.findUnique=async()=>({status:"APPROVED",version:2});await assert.rejects(B.save(tx,"u",{version:1,logo:null,banner:null}),{status:409});});
