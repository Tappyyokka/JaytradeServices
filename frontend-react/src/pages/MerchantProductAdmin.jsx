import {useState} from "react";
import API from "../config/api";
import MerchantProductDrafts from "./Marketplace/MerchantProductDrafts";
import "./Marketplace/MerchantRegistrationLocal.css";
async function call(path,body){
 if(!API)throw new Error("Backend URL unavailable.");
 const headers={"X-Indipay-Marketplace":"1"};
 if(body!==undefined){const remarks=window.prompt("Reason for this administrative product change (required):");if(!remarks||remarks.trim().length<3)throw new Error("Change cancelled: enter a reason.");const csrf=await fetch(API+"/api/auth/csrf",{credentials:"include",cache:"no-store"});if(!csrf.ok)throw new Error("Sign in again.");const token=(await csrf.json()).csrfToken;if(!token)throw new Error("Security token unavailable.");Object.assign(headers,{"Content-Type":"application/json","X-CSRF-Token":token});body={...body,remarks:remarks.trim()};}
 const res=await fetch(API+"/api/marketplace/merchant-management"+path.replace("/mine/products","/managed-products"),{credentials:"include",cache:"no-store",headers,...(body!==undefined?{method:"PUT",body:JSON.stringify(body)}:{})});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.message||"Product request failed.");return data;
}
export default function MerchantProductAdmin(){const [mode,setMode]=useState("list");return <div className="mp-local-merchant"><MerchantProductDrafts admin call={call} mode={mode} onMode={setMode} onBack={()=>setMode("list")}/></div>;}
