import { useEffect, useState } from "react";
import API_BASE_URL from "../../config/api";
import marketplaceRequest from "../../config/marketplaceApi";
import "./MerchantRegistrationLocal.css";
const blank={username:"",name:"",description:"",businessName:"",contactEmail:"",contactPhone:"",version:0};
const labels={username:"Store username",name:"Store name",description:"Store description",businessName:"Business name",contactEmail:"Business email",contactPhone:"Business phone"};
const prefix="/merchant-management";
async function call(path,body){
  if(body===undefined)return marketplaceRequest(prefix+path);
  if(!API_BASE_URL)throw new Error("Backend URL unavailable.");
  const csrf=await fetch(`${API_BASE_URL}/api/auth/csrf`,{credentials:"include",cache:"no-store"});
  if(!csrf.ok)throw new Error("Sign in again to continue.");
  const token=(await csrf.json()).csrfToken;
  if(!token)throw new Error("Security token unavailable.");
  const res=await fetch(`${API_BASE_URL}/api/marketplace${prefix}${path}`,{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json","X-Indipay-Marketplace":"1","X-CSRF-Token":token},body:JSON.stringify(body)});
  const data=await res.json();if(!res.ok)throw new Error(data.message||"Request failed.");return data;
}
function formFor(row){return Object.fromEntries(Object.keys(blank).map(k=>[k,row?.[k]??blank[k]]));}
export default function MerchantRegistrationLocal({customer,onLogin,onBack}){
  const admin=customer?.role==="ADMIN", allowed=admin||customer?.role==="CUSTOMER";
  const [row,setRow]=useState(null),[form,setForm]=useState(blank),[status,setStatus]=useState("PENDING"),[rows,setRows]=useState([]),[next,setNext]=useState(null),[revision,setRevision]=useState(0),[reasons,setReasons]=useState({}),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState("");
  useEffect(()=>{if(!allowed)return;let active=true;setLoaded(false);setError("");
    call(admin?`/reviews?status=${status}`:"/mine").then(data=>{if(!active)return;if(admin){setRows(data.registrations);setNext(data.next);setReasons({});}else{setRow(data.registration);setForm(formFor(data.registration));}setLoaded(true);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};
  },[allowed,admin,status,revision,customer?.id]);
  async function submit(e){e.preventDefault();setBusy(true);setError("");try{const data=await call("/mine",form);setRow(data.registration);setForm(formFor(data.registration));}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function decide(r,action){if(!window.confirm(`Confirm ${action.toLowerCase()} for ${r.name}?`))return;setBusy(true);setError("");try{await call(`/reviews/${encodeURIComponent(r.userId)}`,{status:action,version:r.version,reason:reasons[r.userId]||"",confirmed:true});setRevision(v=>v+1);}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function more(){setBusy(true);try{const data=await call(`/reviews?status=${status}&after=${encodeURIComponent(next)}`);setRows(old=>[...old,...data.registrations]);setNext(data.next);}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <section className="mp-local-merchant"><button type="button" onClick={onBack}>Back to Superstore</button><h1>{admin?"Merchant registration reviews":"Merchant registration"}</h1><p>Local development only. Approval does not activate selling, paid subscriptions or checkout.</p>
    {!allowed?<p>{customer?"A customer account is required.":<button type="button" onClick={()=>onLogin?.()}>Sign in</button>}</p>:<><button type="button" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Refresh</button>{error&&<p role="alert">{error}</p>}{!loaded&&!error&&<p role="status">Loading…</p>}
    {loaded&&(admin?<><label>Review status<select disabled={busy} value={status} onChange={e=>setStatus(e.target.value)}>{["PENDING","APPROVED","REJECTED","SUSPENDED"].map(v=><option key={v}>{v}</option>)}</select></label>{!rows.length&&<p>No registrations in this status.</p>}{rows.map(r=><article key={r.userId}><h2>{r.name} · @{r.username}</h2><p>{r.businessName} · {r.status}</p><p>{r.description}</p><p>{r.contactEmail} · {r.contactPhone}</p>{r.reviewReason&&<p>Previous review: {r.reviewReason}</p>}{r.status!=="REJECTED"&&<><label>Review reason<textarea maxLength={1000} value={reasons[r.userId]||""} disabled={busy} onChange={e=>setReasons(old=>({...old,[r.userId]:e.target.value}))}/></label>{(r.status==="PENDING"?["APPROVED","REJECTED"]:r.status==="APPROVED"?["SUSPENDED"]:["APPROVED"]).map(action=><button key={action} type="button" disabled={busy||(reasons[r.userId]||"").trim().length<3} onClick={()=>decide(r,action)}>{action}</button>)}</>}</article>)}{next&&<button type="button" disabled={busy} onClick={more}>Load more</button>}</>:<><h2>{row?.status==="APPROVED"?"Private merchant dashboard":row?`Status: ${row.status}`:"Apply to become a merchant"}</h2>{row?.reviewReason&&<p>Review: {row.reviewReason}</p>}{row&&<p>{row.name} · @{row.username}</p>}{(!row||["APPROVED","REJECTED"].includes(row.status))?<form onSubmit={submit}>{Object.keys(labels).map(k=><label key={k}>{labels[k]}{k==="description"?<textarea required maxLength={1000} value={form[k]} onChange={e=>setForm(old=>({...old,[k]:e.target.value}))}/>:<input required type={k==="contactEmail"?"email":"text"} maxLength={{username:32,name:100,businessName:150,contactEmail:150,contactPhone:10}[k]} value={form[k]} onChange={e=>setForm(old=>({...old,[k]:e.target.value}))}/>}</label>)}<button disabled={busy} type="submit">{row?"Save and submit for review":"Submit registration"}</button>{row?.status==="APPROVED"&&<p>Editing details requires renewed approval.</p>}</form>:<p>{row.status==="SUSPENDED"?"Contact the marketplace administrator.":"Your application is awaiting review."}</p>}</>)} </>}
  </section>;
}
