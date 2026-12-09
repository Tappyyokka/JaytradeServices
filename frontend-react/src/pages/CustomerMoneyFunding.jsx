import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ChevronDown, Clock3, FileText, RefreshCw, ShieldCheck, Upload, Wallet, History, X, ArrowUpRight, ArrowRight, QrCode, Smartphone, Landmark } from "lucide-react";
import { SiGooglepay, SiPaytm, SiPhonepe } from "react-icons/si";
import API from "../config/api";
import { formatPaise } from "../wallet/walletData";
import "./CustomerMoneyFunding.css";

const upiApps = [
  { name: "Google Pay", id: "gpay", Icon: SiGooglepay },
  { name: "PhonePe", id: "phonepe", Icon: SiPhonepe },
  { name: "Paytm", id: "paytm", Icon: SiPaytm },
  { name: "BHIM", id: "bhim", Icon: Smartphone },
];

const statusLabel = { PENDING: "Awaiting finance review", APPROVED: "Approved and credited", REJECTED: "Request rejected" };

async function getJson(path, options) {
  const response = await fetch(API + path, { credentials: "include", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Customer Money request failed.");
  return data;
}

export default function CustomerMoneyFunding({ darkMode, onBack, applicationId, additional = 0 }) {
  const [paymentStep, setPaymentStep] = useState(false);
  const [instructions, setInstructions] = useState(null);
  const [requests, setRequests] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [amount, setAmount] = useState(() => Number.isSafeInteger(additional) && additional > 0
    ? (additional / 100).toFixed(2) : "");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [reference, setReference] = useState("");
  const [proof, setProof] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [balance, setBalance] = useState(null);
  const [balanceError, setBalanceError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [proofError, setProofError] = useState("");
  const historyRef = useRef(null);
  const fileRef = useRef(null);
  const submitting = useRef(false);
  const retryKey = useRef(null);

  const loadBalance = useCallback(async (signal) => {
    try {
      const data = await getJson("/api/customer-money", { signal });
      if (!signal?.aborted) {
        if (data.customerMoney?.availablePaise == null) throw new Error("Balance unavailable");
        setBalance(data.customerMoney.availablePaise);
        setBalanceError(false);
      }
    } catch {
      if (!signal?.aborted) { setBalance(null); setBalanceError(true); }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void loadBalance(controller.signal); }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadBalance]);

  function chooseProof(event) {
    const file = event.target.files?.[0] ?? null;
    const allowed = ["application/pdf", "image/jpeg", "image/png"];
    if (file && (!allowed.includes(file.type) || file.size > 10 * 1024 * 1024 || file.size === 0)) {
      setProof(null);
      setProofError("Choose a non-empty PDF, JPG or PNG file up to 10 MB.");
      event.target.value = "";
      return;
    }
    setProofError("");
    setProof(file);
  }

  function removeProof() {
    setProof(null);
    setProofError("");
    if (fileRef.current) fileRef.current.value = "";
  }
  const amountPaise = Math.round(Number(amount) * 100);
  const validAmount = /^\d{1,6}(\.\d{1,2})?$/.test(amount) && amountPaise >= 100 && amountPaise <= 10_000_000;
  const imagePreview = useMemo(() => proof && proof.type.startsWith("image/") ? URL.createObjectURL(proof) : "", [proof]);

  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);

  const loadRequests = useCallback(async (cursor = "", append = false, signal) => {
    const query = new URLSearchParams({ limit: "25", ...(cursor ? { cursor } : {}) });
    const page = await getJson(`/api/customer-money/funding-requests?${query}`, { signal });
    if (signal?.aborted) return;
    setRequests((existing) => append ? [...existing, ...page.requests.filter((row) => !existing.some((item) => item.id === row.id))] : page.requests);
    setNextCursor(page.nextCursor);
  }, []);

  const refresh = useCallback(async (signal) => {
    try {
      const [paymentInstructions] = await Promise.all([
        getJson("/api/customer-money/funding/instructions", { signal }), loadRequests("", false, signal),
      ]);
      if (signal?.aborted) return;
      setInstructions(paymentInstructions);
      setPaymentMethod((current) => paymentInstructions.methods?.some((method) => method.id === current)
        ? current : paymentInstructions.methods?.[0]?.id ?? "");
    } catch (failure) {
      if (!signal?.aborted) setError(failure.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [loadRequests]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) void refresh(controller.signal);
    });
    return () => controller.abort();
  }, [refresh]);

  function changeStep(next) {
    setPaymentStep(next);
    window.scrollTo(0, 0);
  }

  async function submit(event) {
    event.preventDefault();
    if (!paymentStep) {
      if (validAmount && instructions?.enabled && paymentMethod && !busy) changeStep(true);
      return;
    }
    if (submitting.current || !instructions?.enabled || !proof || !validAmount || !paymentMethod || !reference.trim() || !accepted) return;
    submitting.current = true;
    setBusy(true); setError(""); setNotice("");
    const keySignature = [amountPaise, paymentMethod, reference.trim().toUpperCase(), instructions.instructionVersion,
      proof.name, proof.size, proof.lastModified].join("|");
    if (retryKey.current?.signature !== keySignature) {
      retryKey.current = { signature: keySignature, key: crypto.randomUUID() };
    }
    const body = new FormData();
    body.append("amountPaise", String(amountPaise));
    body.append("paymentMethod", paymentMethod);
    body.append("customerTransactionReference", reference.trim());
    body.append("paymentInstructionVersion", instructions.instructionVersion);
    body.append("proof", proof, proof.name);
    try {
      const result = await getJson("/api/customer-money/funding-requests", {
        method: "POST", headers: { "Idempotency-Key": retryKey.current.key }, body,
      });
      retryKey.current = null;
      setNotice(`${result.message || "Request submitted."} Request ID: ${result.request.id}.`);
      setAmount(""); setReference(""); removeProof(); setAccepted(false);
      changeStep(false);
      await Promise.all([loadRequests(), loadBalance()]);
    } catch (failure) { setError(failure.message); }
    finally { submitting.current = false; setBusy(false); }
  }

  const visibleRequests = showAll ? requests : requests.slice(0, 3);
  const canSubmit = instructions?.enabled && validAmount && proof && paymentMethod && reference.trim().length >= 8 && accepted && !busy;

  return <main className={`ip-funding${darkMode ? " dark-mode" : ""}`}>
    <header className="ip-funding-header">
      <button type="button" disabled={busy} onClick={paymentStep ? () => changeStep(false) : onBack} aria-label={paymentStep ? "Back to amount" : applicationId ? "Back to registration payment" : "Back to wallet"}><ArrowLeft size={23} /></button>
      <h1>{paymentStep ? "Payment" : "Add Money"}</h1>
      {paymentStep ? <span className="ip-funding-header-spacer" aria-hidden="true" /> : <button type="button" aria-label="View funding history" onClick={() => historyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}><History size={22} /></button>}
    </header>
    <div className="ip-funding-content">
      <section hidden={paymentStep} className="ip-funding-balance" aria-label="Available Customer Money balance">
        <div className="ip-funding-balance-top"><span>Available balance</span><Wallet size={23} /></div>
        <strong>{balance === null ? "—" : formatPaise(balance)}</strong>
        <div className="ip-funding-balance-bottom"><ShieldCheck size={16} /> Customer Money <button type="button" aria-label="Refresh available balance" onClick={() => void loadBalance()}><RefreshCw size={16}/></button></div>
        {balanceError && <small>Balance unavailable. Tap refresh to try again.</small>}
      </section>
      {applicationId && <div className="ip-funding-context"><ArrowUpRight size={20}/><div><strong>Registration funding</strong><p>{applicationId}</p>{additional > 0 && <p>Amount required: {formatPaise(additional)}</p>}<p>Return to registration after Finance approves your request.</p></div></div>}
      {error && <p className="ip-funding-alert" role="alert">{error}</p>}
      {notice && <p className="ip-funding-success" role="status"><CheckCircle2 size={19}/><span>{notice} Funds become available only after Finance approves the request.</span></p>}
      {loading ? <section className="ip-funding-panel" role="status">Loading payment instructions…</section> : !instructions?.enabled ?
        <section className="ip-funding-panel ip-funding-disabled"><ShieldCheck size={24}/><h2>Funding requests are unavailable</h2><p>{instructions?.message || "The service is not configured for submissions."}</p><p>No payment destination is displayed, and no payment should be made through this page.</p></section> :
        <form className="ip-funding-form" onSubmit={submit}>
          <fieldset hidden={paymentStep} disabled={busy || paymentStep} className="ip-funding-panel ip-funding-amount">
            <legend className="ip-funding-sr">Amount</legend>
            <label htmlFor="funding-amount">Enter amount</label>
            <div className="ip-funding-amount-input"><span>₹</span><input id="funding-amount" type="number" min="1" max="100000" step="0.01" inputMode="decimal" required value={amount} placeholder="0" onChange={(event) => setAmount(event.target.value)}/></div>
            <div className="ip-funding-quick">{[500,1000,3000,5000].map(value => <button type="button" key={value} aria-pressed={Number(amount) === value} onClick={() => setAmount(String(value))}>₹{value.toLocaleString("en-IN")}</button>)}</div>
            <p className="ip-funding-footnote">₹1 minimum · ₹1,00,000 maximum</p>
            <button type="submit" className="ip-funding-submit ip-funding-continue" disabled={!validAmount || !paymentMethod || busy}>Continue to payment <ArrowRight size={19} /></button>
          </fieldset>
          {paymentStep && <section className="ip-funding-panel ip-funding-pay-total">
            <span>Amount payable</span><strong>{formatPaise(amountPaise)}</strong>
          </section>}
          <fieldset hidden={!paymentStep} disabled={busy || !paymentStep} className="ip-funding-panel ip-funding-fields">
            <legend className="ip-funding-sr">Payment method</legend>
            <h2>Payment method</h2>
            <label className="ip-funding-method-select"><Wallet size={21}/><select aria-label="Payment method" required value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>{instructions.methods.map(method => <option key={method.id} value={method.id}>{method.label}</option>)}</select></label>
            <p className="ip-funding-test-notice"><ShieldCheck size={18}/><span>{instructions.notice}</span></p>
            <div className="ip-funding-qr-section">
              <h2>Pay using UPI</h2>
              <p>UPI payment preview</p>
              <div className="ip-funding-qr" role="img" aria-label="Decorative QR placeholder, not a payment code">
                <QrCode size={110} aria-hidden="true" />
                <strong>Payment QR placeholder</strong>
                <small>Not available for real payments</small>
              </div>
              <span className="ip-funding-upi-label">UPI app preview</span>
              <div className="ip-funding-upi-apps">
                {upiApps.map(({ id, name, Icon }) => <div key={id} className="ip-funding-upi-app">
                  <span className={`ip-funding-upi-icon ${id}`}><Icon size={26} aria-hidden="true" /></span><small>{name}</small>
                </div>)}
              </div>
            </div>
            <details className="ip-funding-instructions ip-funding-bank"><summary><Landmark size={18} /> <span>Bank transfer details</span><ChevronDown size={18} /></summary>
              <p className="ip-funding-footnote">No verified bank account is configured. Do not transfer money.</p>
              <dl>{["Account holder", "Account number", "IFSC code", "Bank name"].map(label => <div key={label}><dt>{label}</dt><dd>Not configured</dd></div>)}</dl>
            </details>
            <details className="ip-funding-instructions"><summary>Payment instructions <ChevronDown size={18}/></summary><div className="ip-funding-instruction-body"><small>Instruction version: {instructions.instructionVersion}</small>{instructions.methods.map(method => <article key={method.id} className="ip-funding-method"><strong>{method.label}</strong><span>{method.destinationLabel}</span><p>{method.destination}</p><ul>{method.instructions.map((line,index) => <li key={index}>{line}</li>)}</ul></article>)}</div></details>
          </fieldset>
          <fieldset hidden={!paymentStep} disabled={busy || !paymentStep} className="ip-funding-panel ip-funding-fields">
            <legend className="ip-funding-sr">Payment details</legend>
            <h2>Payment details</h2>
            <label>Transaction reference<input required minLength={8} maxLength={80} autoCapitalize="characters" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Enter transaction reference"/></label>
            <label className="ip-funding-file"><span>Payment proof</span><span className="ip-funding-upload"><Upload size={27}/><strong>{proof ? "Replace payment proof" : "Upload payment proof"}</strong><small>PDF, JPG or PNG · Up to 10 MB</small></span><input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" required onChange={chooseProof}/></label>
            {proofError && <p role="alert" className="ip-funding-alert">{proofError}</p>}
            {proof && <div className="ip-funding-file-note"><FileText size={20}/><div><strong>{proof.name}</strong><small>{(proof.size / 1024).toFixed(1)} KB</small></div><button type="button" onClick={removeProof} aria-label="Remove payment proof"><X size={19}/></button></div>}
            {imagePreview && <img className="ip-funding-preview" src={imagePreview} alt="Selected payment proof preview"/>}
            <label className="ip-funding-confirm"><input type="checkbox" required checked={accepted} onChange={(event) => setAccepted(event.target.checked)}/><span>I understand that this submits a review request. Funds become available only after Finance verifies it.</span></label>
            <button className="ip-funding-submit" disabled={!canSubmit}>{busy ? "Submitting securely…" : validAmount ? `Submit request · ${formatPaise(amountPaise)}` : "Submit for finance review"}</button>
            <p className="ip-funding-footnote">A customer reference or uploaded receipt is not independent settlement verification.</p>
          </fieldset>
        </form>}
      <section hidden={paymentStep} ref={historyRef} className="ip-funding-panel ip-funding-history">
        <div className="ip-funding-panel-heading"><Clock3 size={21}/><h2>Recent requests</h2><button type="button" disabled={busy || loading} onClick={() => { setLoading(true); setError(""); void refresh(); void loadBalance(); }} aria-label="Refresh funding requests"><RefreshCw size={18}/></button></div>
        {!requests.length ? <p>{loading ? "Loading requests…" : "No requests have been submitted."}</p> : <ul>{visibleRequests.map(row => <li key={row.id}>
          <details className="ip-funding-request"><summary><span className="ip-funding-status-icon" data-status={row.status}>{row.status === "APPROVED" ? <CheckCircle2 size={21}/> : row.status === "REJECTED" ? <X size={21}/> : <Clock3 size={21}/>}</span><span className="ip-funding-request-info"><strong>Money request</strong><small>{new Date(row.submittedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</small><span data-status={row.status} className="ip-funding-status-label">{statusLabel[row.status] || row.status}</span></span><strong className="ip-funding-request-amount">{formatPaise(row.requestedAmountPaise)}</strong><ChevronDown className="ip-funding-chevron" size={16}/></summary>
          <div className="ip-funding-request-details"><p>Reference: {row.customerTransactionReference}</p>{row.status === "PENDING" && <p>This amount is not part of your available balance.</p>}{row.status === "APPROVED" && <p>Verified credit posted to Customer Money.</p>}{row.rejectionReason && <p className="ip-funding-rejection">Reason: {row.rejectionReason}</p>}{row.proof && <a href={`${API}/api/customer-money/funding-requests/${encodeURIComponent(row.id)}/proof`} target="_blank" rel="noreferrer">Open submitted proof</a>}</div></details>
        </li>)}</ul>}
        {requests.length > 3 && <button className="ip-funding-more" type="button" onClick={() => setShowAll(value => !value)}>{showAll ? "Show recent requests" : "View all requests"}</button>}
        {nextCursor && (showAll || requests.length <= 3) && <button className="ip-funding-more" type="button" onClick={async () => { try { await loadRequests(nextCursor, true); setShowAll(true); } catch (failure) { setError(failure.message); } }}>Load more requests</button>}
      </section>
    </div>
  </main>;
}
