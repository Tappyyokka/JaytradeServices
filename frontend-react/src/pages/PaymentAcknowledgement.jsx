import { useEffect, useState } from "react";
import { ArrowLeft, Check, Clock3, AlertCircle } from "lucide-react";
import { registrationPaymentPath, registrationPaymentRequest } from "../wallet/customerMoneyRegistration";
import { formatPaise } from "../wallet/walletData";
import "./PaymentAcknowledgement.css";
import RegistrationPaymentStatus from "../components/RegistrationPaymentStatus";

export default function PaymentAcknowledgement({ paymentReference, customerId, onBack, onApplications, onLogin }) {
  const [state, setState] = useState({ status: "loading", acknowledgement: null, error: "" });
  const [downloadState, setDownloadState] = useState({ busy: false, error: "" });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (!paymentReference) return () => controller.abort();
    const path = `${registrationPaymentPath(paymentReference)}/acknowledgement`;
    registrationPaymentRequest(path, { signal: controller.signal })
      .then((result) => {
        if (active) setState({ status: "success", acknowledgement: result.acknowledgement,
          currentPaymentStatus: result.currentPaymentStatus, registrationLifecycle: result.registrationLifecycle, error: "" });
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        const message = error.status === 401 ? "Your session has expired. Sign in to view this payment." :
          error.status === 404 ? "This payment acknowledgement could not be found for your account." :
          "We couldn’t load this payment acknowledgement. Check your connection and try again.";
        setState({ status: "error", acknowledgement: null, error: message });
      });
    return () => { active = false; controller.abort(); };
  }, [paymentReference, customerId, revision]);

  const ack = state.acknowledgement;
  async function downloadAcknowledgement() {
    if (downloadState.busy || !ack) return;
    setDownloadState({ busy: true, error: "" });
    let objectUrl;
    try {
      const response = await fetch(`${registrationPaymentPath(paymentReference)}/acknowledgement/pdf`, { credentials: "include" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) throw new Error("Your session has expired. Sign in and try again.");
        throw new Error(data.message || "The acknowledgement PDF could not be downloaded.");
      }
      if (!(response.headers.get("content-type") || "").toLowerCase().startsWith("application/pdf")) throw new Error("The server did not return a PDF acknowledgement.");
      const blob = await response.blob();
      const signature = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
      if (String.fromCharCode(...signature) !== "%PDF-") throw new Error("The downloaded file is not a valid PDF.");
      objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${ack.paymentReference}-acknowledgement.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      objectUrl = null;
    } catch (error) {
      setDownloadState({ busy: false, error: error.message || "Download failed. Please try again." });
      return;
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
    setDownloadState({ busy: false, error: "" });
  }
  if (!paymentReference) return <main className="payment-ack-page"><button className="payment-ack-back" type="button" onClick={onBack}><ArrowLeft size={17} /> Back</button><section className="payment-ack-state" role="alert"><AlertCircle size={22} /><h1>Payment reference missing</h1><p>Open a valid payment acknowledgement link to view its details.</p></section></main>;
  return <main className="payment-ack-page">
    <button className="payment-ack-back" type="button" onClick={onBack}><ArrowLeft size={17} /> Back</button>
    {state.status === "loading" ? <section className="payment-ack-state" aria-live="polite"><span className="payment-ack-spinner" /><h1>Loading acknowledgement</h1><p>Retrieving your recorded payment details.</p></section> : null}
    {state.status === "error" ? <section className="payment-ack-state" role="alert"><AlertCircle size={22} /><h1>Payment details unavailable</h1><p>{state.error}</p><div className="payment-ack-actions">{onLogin && <button type="button" className="payment-ack-primary" onClick={onLogin}>Sign in</button>}<button type="button" className="payment-ack-secondary" onClick={onBack}>Go back</button></div></section> : null}
    {state.status === "success" && ack ? <article className="payment-ack-card">
      <header className="payment-ack-heading"><span className="payment-ack-check"><Check size={18} strokeWidth={2.5} /></span><div><span className="payment-ack-eyebrow">Payment recorded</span><h1>Your payment was recorded</h1><p>This acknowledges the Customer Money debit shown below.</p></div></header>
      <section className="payment-ack-amount"><span>Amount debited</span><strong>{formatPaise(ack.amountPaise)}</strong><small>Customer Money</small></section>
      <dl className="payment-ack-details">
        {[["Service", ack.service], ["Payment reference", ack.paymentReference], ["Application reference", ack.applicationReference], ["Payment method", "Customer Money"], ["Transaction time", new Date(ack.paymentTimestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })], ["Ledger transaction reference", ack.ledgerReference], ["Balance after debit", formatPaise(ack.postPaymentBalancePaise)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="payment-ack-pending"><Clock3 size={18} /><div><h2>Current payment status</h2>
        <RegistrationPaymentStatus paymentStatus={state.currentPaymentStatus} registrationLifecycle={state.registrationLifecycle} />
        <button className="payment-ack-secondary" type="button" onClick={() => setRevision((value) => value + 1)}>Refresh status</button>
      </div></section>
      <p className="payment-ack-synthetic">Synthetic test payment acknowledgement</p>
      <div className="payment-ack-download"><button type="button" className="payment-ack-secondary" onClick={downloadAcknowledgement} disabled={downloadState.busy}>{downloadState.busy ? "Preparing PDF…" : "Download Acknowledgement"}</button>{downloadState.error && <p role="alert">{downloadState.error}{downloadState.error.includes("session has expired") && onLogin ? <> <button type="button" className="payment-ack-login-link" onClick={onLogin}>Sign in</button></> : null}</p>}</div>
      <footer className="payment-ack-actions"><button type="button" className="payment-ack-primary" onClick={onApplications}>View My Applications</button><button type="button" className="payment-ack-secondary" onClick={onBack}>Back</button></footer>
    </article> : null}
  </main>;
}
