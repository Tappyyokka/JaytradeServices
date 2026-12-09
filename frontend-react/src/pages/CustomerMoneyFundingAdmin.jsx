import { useEffect, useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowLeft, ArrowRight, CheckCircle2, Clock3, FileText, RefreshCw, XCircle } from "lucide-react";
import API from "../config/api";
import { formatPaise } from "../wallet/walletData";

const labels = { PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected" };
async function api(path, options = {}) {
  const response = await fetch(API + "/api/admin-centre/funding-requests" + path, {
    credentials: "include", ...options,
    ...(options.method ? { headers: { "Content-Type": "application/json", "X-Indipay-Admin": "1", ...options.headers } } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Funding request review failed.");
  return data;
}

function PrivateProof({ request }) {
  const [proof, setProof] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => () => { if (proof?.url) URL.revokeObjectURL(proof.url); }, [proof]);
  async function load() {
    setError("");
    try {
      const response = await fetch(`${API}/api/customer-money/funding-requests/${encodeURIComponent(request.id)}/proof?preview=1`, { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Private proof could not be opened.");
      const blob = await response.blob();
      setProof({ url: URL.createObjectURL(blob), type: blob.type, filename: request.proof.filename });
    } catch (failure) { setError(failure.message); }
  }
  return <div className="cmf-admin-proof">
    {!proof && <button type="button" onClick={load}><FileText size={16} /> Open private proof</button>}
    {proof?.type.startsWith("image/") && <img src={proof.url} alt={`Private payment proof ${proof.filename}`} />}
    {proof && !proof.type.startsWith("image/") && <a href={proof.url} target="_blank" rel="noreferrer">Open PDF proof in a new tab</a>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function CustomerMoneyFundingAdmin({ enabled }) {
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [amount, setAmount] = useState("");
  const [verifiedReference, setVerifiedReference] = useState("");
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api(`?status=${status}&page=${page}`, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setError("");
      setResult(data);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [status, page, revision]);

  async function inspect(row) {
    setError(""); setSelected({ loading: true, id: row.id }); setAmount(""); setVerifiedReference(""); setRejecting(false);
    try { setSelected(await api(`/${encodeURIComponent(row.id)}`)); }
    catch (failure) { setSelected(null); setError(failure.message); }
  }

  async function decide(decision, event) {
    event.preventDefault();
    if (!selected || busy) return;
    const form = new FormData(event.currentTarget);
    const remarks = String(form.get("remarks") || "").trim();
    const body = { confirmed: form.has("confirmed"), remarks };
    if (decision === "approve") {
      body.verifiedExternalReference = verifiedReference.trim();
      body.verifiedAmountPaise = Math.round(Number(amount) * 100);
    }
    setBusy(true); setError("");
    try {
      await api(`/${encodeURIComponent(selected.id)}/${decision}`, { method: "POST", body: JSON.stringify(body) });
      setSelected(null); setRevision((current) => current + 1);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const pages = result ? Math.max(1, Math.ceil(result.total / result.size)) : 1;
  return <section className="cmf-admin" aria-label="Customer Money funding requests">
    <div className="cmf-admin-banner"><AlertTriangle size={19} />
      <div><strong>Synthetic verification only</strong><p>No bank or payment provider is connected. The customer reference and uploaded proof are not verification. In manual mode, Finance records synthetic verification from the separate reference and exact amount entered below.</p></div>
    </div>
    {!enabled && <p className="cmf-admin-disabled">Funding submission and approval are disabled outside an authorized synthetic test configuration. Finance can still review and reject pending requests.</p>}
    {error && <p className="cmf-admin-error" role="alert">{error}</p>}
    <div className="cmf-admin-toolbar">
      <label>Status <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        <option value="PENDING">Pending</option><option value="APPROVED">Approved</option>
        <option value="REJECTED">Rejected</option><option value="ALL">All requests</option>
      </select></label>
      <button type="button" onClick={() => setRevision((current) => current + 1)}><RefreshCw size={16} /> Refresh</button>
    </div>
    {!result ? <p role="status">Loading requests…</p> : !result.rows.length ? <p className="cmf-admin-empty">No {status.toLowerCase()} funding requests.</p> :
      <div className="cmf-admin-layout">
        <ul className="cmf-admin-list">{result.rows.map((row) => <li key={row.id}>
          <button type="button" className={selected?.id === row.id ? "selected" : ""} onClick={() => void inspect(row)}>
            <span className="cmf-admin-list-top"><strong>{formatPaise(row.requestedAmountPaise)}</strong><span data-status={row.status}>{labels[row.status]}</span></span>
            <span>{row.customer?.name || "Customer"} · {row.customer?.accountId || "No account ID"}</span>
            <small>Submitted ref: {row.customerTransactionReference}</small>
            <small>{new Date(row.submittedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</small>
          </button>
        </li>)}</ul>
        {selected && !selected.loading && <article className="cmf-admin-detail">
          <div className="cmf-admin-detail-heading"><div><span data-status={selected.status}>{labels[selected.status]}</span>
            <h2>{formatPaise(selected.requestedAmountPaise)}</h2></div><button type="button" onClick={() => setSelected(null)} aria-label="Close request details"><XCircle size={19} /></button></div>
          <dl><div><dt>Customer</dt><dd>{selected.customer?.name} · {selected.customer?.accountId}</dd></div>
            <div><dt>Customer submitted reference</dt><dd>{selected.customerTransactionReference}</dd></div>
            <div><dt>Method / instructions</dt><dd>{selected.paymentMethod} · {selected.paymentInstructionVersion}</dd></div>
            <div><dt>Proof scan</dt><dd>{selected.proof?.securityStatus || "Unavailable"}</dd></div>
            {selected.verifiedExternalReference && <div><dt>Independent settlement reference</dt><dd>{selected.verifiedExternalReference}</dd></div>}
            {selected.reviewRemarks && <div><dt>Finance remarks</dt><dd>{selected.reviewRemarks}</dd></div>}
            {selected.rejectionReason && <div><dt>Rejection reason</dt><dd>{selected.rejectionReason}</dd></div>}
          </dl>
          {selected.proof && <PrivateProof request={selected} />}
          <section className="cmf-admin-timeline"><h3><Clock3 size={17} /> Review timeline</h3>
            {selected.auditEvents?.map((event, index) => <div key={`${event.action}-${index}`}><span>{event.action.replaceAll("_", " ")}</span>
              <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</time></div>)}
          </section>
          {selected.status === "PENDING" && (rejecting ? <form className="cmf-admin-review" onSubmit={(event) => void decide("reject", event)}>
            <h3>Reject funding request</h3>
            <label>Rejection reason<textarea name="remarks" required minLength={3} maxLength={1000} /></label>
            <label className="cmf-admin-confirm"><input type="checkbox" name="confirmed" required /> I confirm this rejection.</label>
            <div className="cmf-admin-actions">
              <button type="submit" className="cmf-admin-reject" disabled={busy}><XCircle size={16} />{busy ? "Reviewing…" : "Confirm rejection"}</button>
              <button type="button" onClick={() => setRejecting(false)} disabled={busy}>Cancel</button>
            </div>
          </form> : <form className="cmf-admin-review" onSubmit={(event) => void decide("approve", event)}>
            <h3>Synthetic settlement verification</h3>
            <p>Enter the settlement reference and exact amount to match the synthetic verification record. The customer reference and uploaded proof are not authoritative. In manual mode, confirmation records synthetic verification evidence.</p>
            <label>Verified external reference<input required minLength={8} maxLength={80} value={verifiedReference} onChange={(event) => setVerifiedReference(event.target.value)} /></label>
            <label>Verified amount in rupees<input required type="number" min="1" max="100000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <label>Finance review remarks<textarea name="remarks" required minLength={3} maxLength={1000} /></label>
            <label className="cmf-admin-confirm"><input type="checkbox" name="confirmed" required /> I reviewed the evidence and confirm this finance action.</label>
            <div className="cmf-admin-actions">
              <button type="submit" disabled={busy || !enabled}><CheckCircle2 size={16} />{busy ? "Reviewing…" : "Approve and credit"}</button>
              <button type="button" className="cmf-admin-reject" onClick={() => setRejecting(true)} disabled={busy}><XCircle size={16} /> Reject</button>
            </div>
          </form>)}
          {selected.status === "APPROVED" && <p className="cmf-admin-approved"><ArrowDownLeft size={17} /> Credit {selected.ledgerReference} posted to genuine Customer Money.</p>}
        </article>}
      </div>}
    {result && pages > 1 && <div className="cmf-admin-pagination"><span>Page {page} of {pages}</span>
      <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}><ArrowLeft size={16} /> Previous</button>
      <button type="button" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>Next <ArrowRight size={16} /></button>
    </div>}
  </section>;
}
