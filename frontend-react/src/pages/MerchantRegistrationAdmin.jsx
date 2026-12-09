import { useEffect, useState } from "react";
import API from "../config/api";

const statuses = ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"];
const actions = { PENDING: [["APPROVED", "Approve"], ["REJECTED", "Reject"]], APPROVED: [["SUSPENDED", "Suspend"]], SUSPENDED: [["APPROVED", "Reinstate"]] };
async function request(path, body, signal) {
  if (!API) throw new Error("Backend URL unavailable.");
  const headers = { "X-Indipay-Marketplace": "1" };
  if (body) {
    const csrf = await fetch(API + "/api/auth/csrf", { credentials: "include", cache: "no-store", signal });
    if (!csrf.ok) throw new Error("Sign in again to continue.");
    const token = (await csrf.json()).csrfToken;
    if (typeof token !== "string" || !token) throw new Error("Security token unavailable.");
    Object.assign(headers, { "Content-Type": "application/json", "X-CSRF-Token": token });
  }
  const res = await fetch(API + "/api/marketplace/merchant-management" + path, { credentials: "include", cache: "no-store", signal, headers, ...(body ? { method: "PUT", body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Merchant request failed (HTTP ${res.status}).`);
  return data;
}
export default function MerchantRegistrationAdmin() {
  const [status, setStatus] = useState("PENDING");
  const [after, setAfter] = useState("");
  const [history, setHistory] = useState([]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const key = JSON.stringify([status, after, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ status, ...(after ? { after } : {}) });
    request("/reviews?" + query, undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(e => { if (!controller.signal.aborted) setResult({ key, error: e.message }); });
    return () => controller.abort();
  }, [status, after, key]);
  const current = result?.key === key ? result : null;
  function clearSelection() { setSelected(null); setReason(""); setConfirmed(false); setError(""); }
  function refresh() { clearSelection(); setAfter(""); setHistory([]); setRevision(v => v + 1); }
  async function decide(event, target, label) {
    event.preventDefault();
    if (busy || !selected || !confirmed || reason.trim().length < 3) return;
    if (!window.confirm(`${label} ${selected.name}? This does not activate commercial selling.`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await request("/reviews/" + encodeURIComponent(selected.userId), { version: selected.version, status: target, reason: reason.trim(), confirmed: true });
      refresh(); setMessage("Merchant registration updated.");
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="cmf-admin" aria-label="Merchant registration reviews">
    <p className="admin-note">Local development only. Approval does not grant selling privileges, change account roles or activate subscriptions.</p>
    <div className="cmf-admin-toolbar"><label>Status <select value={status} disabled={busy} onChange={e => { setStatus(e.target.value); refresh(); setMessage(""); }}>{statuses.map(s => <option key={s} value={s}>{s}</option>)}</select></label><button type="button" disabled={busy} onClick={refresh}>Refresh</button></div>
    {message && <p role="status" className="admin-feedback">{message}</p>}
    {!current && <p role="status">Loading registrations…</p>}
    {current?.error && <p role="alert" className="admin-feedback">{current.error}</p>}
    {current?.data && <><div className="admin-panel admin-records"><div className="admin-table" tabIndex={0}><table><thead><tr><th>Store</th><th>Business</th><th>Status</th><th>Review</th></tr></thead><tbody>
      {current.data.registrations.map(r => <tr key={r.userId}><td>{r.name}<br/>@{r.username}</td><td>{r.businessName}</td><td><span className="admin-status" data-tone={r.status === "APPROVED" ? "success" : r.status === "PENDING" ? "attention" : "danger"}>{r.status}</span></td><td><button type="button" disabled={busy} onClick={() => { clearSelection(); setSelected(r); }}>View details</button></td></tr>)}
    </tbody></table></div>{!current.data.registrations.length && <p className="admin-empty">No registrations in this status.</p>}
    <div className="admin-pagination"><button type="button" disabled={busy || !history.length} onClick={() => { clearSelection(); setAfter(history.at(-1)); setHistory(h => h.slice(0,-1)); }}>Previous</button><button type="button" disabled={busy || !current.data.next} onClick={() => { clearSelection(); setHistory(h => [...h, after]); setAfter(current.data.next); }}>Next</button></div></div></>}
    {selected && current?.data && <article className="cmf-admin-detail"><div className="cmf-admin-detail-heading"><h2>{selected.name}</h2><button type="button" disabled={busy} onClick={clearSelection}>Close</button></div>
      <dl>{[["Username", selected.username], ["Business name", selected.businessName], ["Business email", selected.contactEmail], ["Business phone", selected.contactPhone], ["Description", selected.description], ["Status", selected.status], ["Previous review", selected.reviewReason], ["Version", selected.version]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "—"}</dd></div>)}</dl>
      {actions[selected.status] && <form className="admin-record-form" onSubmit={e => e.preventDefault()}><label>Review reason<textarea required minLength={3} maxLength={1000} disabled={busy} value={reason} onChange={e => setReason(e.target.value)}/></label><label className="admin-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> I confirm this review decision.</label><div className="admin-actions">{actions[selected.status].map(([target,label]) => <button key={target} type="button" disabled={busy || !confirmed || reason.trim().length < 3} onClick={e => decide(e,target,label)}>{label}</button>)}</div></form>}
      {error && <p role="alert" className="admin-feedback">{error}</p>}
    </article>}
  </section>;
}
