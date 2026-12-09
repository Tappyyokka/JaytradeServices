import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Clock3, RefreshCw } from "lucide-react";
import { formatPaise } from "../wallet/walletData";
import { registrationPaymentPath, registrationPaymentRequest } from "../wallet/customerMoneyRegistration";
import RegistrationPaymentStatus from "../components/RegistrationPaymentStatus";
import "./ApplicationRegistration.css";

export function RegistrationDetails({ id, offer }) {
  return <dl className="registration-details">{[
    ["Application ID", id],
    ["Service", offer.service],
    ["Assigned department", offer.department],
    ["Assigned staff", offer.staff],
    ["Registration charge", formatPaise(offer.amountPaise ?? offer.amount_paise)],
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function RegistrationReceipt({ record }) {
  function download() {
    const contents = [
      "INDIPAY APPLICATION REGISTRATION — DEMONSTRATION RECEIPT",
      "Application: " + record.applicationId,
      "Service: " + record.service,
      "Amount paid (demo): " + formatPaise(record.amountPaise),
      "Transaction: " + record.reference,
      "Terms: " + record.termsVersion,
      "Registration timestamp: " + new Date(record.acceptedAt).toLocaleString("en-IN"),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([contents], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = record.reference + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <details>
    <summary>View registration receipt</summary>
    <RegistrationDetails id={record.applicationId} offer={record} />
    <p>Payment reference {record.reference}</p>
    <p>{new Date(record.acceptedAt).toLocaleString("en-IN")}</p>
    <button type="button" onClick={download}>Download demo receipt</button>
  </details>;
}

export function RegisterApplication({ id, offer, onPay, onAddMoney }) {
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const path = registrationPaymentPath(id) + "/quote";

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    registrationPaymentRequest(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setQuote(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [open, attempt, path]);

  const shortfall = quote?.offer ? Math.max(0, quote.offer.amountPaise - quote.balancePaise) : 0;
  return <details className="registration-card" onToggle={(event) => {
    const opened = event.currentTarget.open;
    if (opened) { setQuote(null); setError(""); }
    setOpen(opened);
  }}>
    <summary>Register My Application</summary>
    <p className="registration-eyebrow">Guarded synthetic Customer Money payment</p>
    <RegistrationDetails id={id} offer={quote?.offer ?? offer} />
    {!quote && !error && <p role="status">Checking the approved offer and Customer Money balance…</p>}
    {error && <div><p role="alert">{error}</p><button type="button" onClick={() => {
      setError(""); setQuote(null); setAttempt((count) => count + 1);
    }}>Retry</button></div>}
    {quote?.payment && <div className="registration-payment-pending" role="status">
      <RegistrationPaymentStatus paymentStatus={quote.currentPaymentStatus} />
      <p>Reference {quote.payment.paymentReference}. The application is not yet registered.</p>
    </div>}
    {quote?.offer && !quote.payment && !error && <>
      <dl className="registration-details">
        <div><dt>Available Customer Money</dt><dd>{formatPaise(quote.balancePaise)}</dd></div>
        <div><dt>Balance after payment</dt><dd>{shortfall ? "—" : formatPaise(quote.balancePaise - quote.offer.amountPaise)}</dd></div>
      </dl>
      <p>Pending funding requests, rewards, promotional credits, legacy credits and Superstore balances are excluded.</p>
      {shortfall > 0 ? <div role="status">
        <strong>Insufficient Customer Money</strong>
        <p>Additional amount required {formatPaise(shortfall)}</p>
        <button type="button" onClick={() => onAddMoney(id, shortfall)}>Add Money</button>
      </div> : quote.currentPaymentStatus?.paymentActionsPermitted && <button type="button" className="registration-primary" onClick={() => onPay(id)}>Review payment</button>}
      <small>Offer expires {new Date(quote.expiresAt).toLocaleTimeString("en-IN")} · Payment does not confirm registration.</small>
    </>}
  </details>;
}

export default function ApplicationRegistrationPayment({ id, onBack, onComplete, onAcknowledgement, onAddMoney }) {
  const [quote, setQuote] = useState(null);
  const [paid, setPaid] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const lifecycle = useRef(null);
  const path = registrationPaymentPath(id);
  const idempotencyKey = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    registrationPaymentRequest(path + "/quote", { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.payment?.paymentReference && onAcknowledgement) {
        onAcknowledgement?.(result.payment.paymentReference);
        return;
      }
      setQuote(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [path, onAcknowledgement]);

  async function refreshQuote() {
    const signal = lifecycle.current?.signal;
    setError("");
    setQuote(null);
    try {
      const result = await registrationPaymentRequest(path + "/quote", { signal });
      if (signal?.aborted) return;
      setQuote(result);
      if (result.payment) setPaid(result.payment);
    } catch (failure) { if (!signal?.aborted) setError(failure.message); }
  }

  async function pay() {
    if (!accepted || !quote?.offerToken || !quote.currentPaymentStatus?.paymentActionsPermitted || pending.current) return;
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      setError("This registration offer expired. Refresh the details before confirming.");
      await refreshQuote();
      return;
    }
    idempotencyKey.current ??= globalThis.crypto?.randomUUID?.() ?? `regpay-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pending.current = true;
    const signal = lifecycle.current?.signal;
    setBusy(true);
    setError("");
    try {
      const result = await registrationPaymentRequest(path, {
        body: { confirmed: accepted, offerToken: quote.offerToken }, idempotencyKey: idempotencyKey.current, signal,
      });
      if (signal?.aborted) return;
      if (!result.payment?.paymentReference || result.registrationConfirmed !== false) throw new Error("Payment confirmation is unavailable.");
      if (onAcknowledgement) onAcknowledgement(result.payment.paymentReference);
      else setPaid(result.payment);
    } catch (failure) {
      if (signal?.aborted) return;
      setError(failure.message);
      if (failure.status === 409) {
        try {
          const latest = await registrationPaymentRequest(path + "/quote", { signal });
          if (signal?.aborted) return;
          setQuote(latest);
          if (latest.payment?.paymentReference) onAcknowledgement?.(latest.payment.paymentReference);
        } catch { /* Preserve the payment error. */ }
      }
    } finally { pending.current = false; if (!signal?.aborted) setBusy(false); }
  }

  if (paid) return <main className="registration-success" role="status">
    <Clock3 size={52} aria-hidden="true" /><h1>Payment recorded</h1>
    <p>Application {paid.applicationId}</p><p>{paid.service}</p>
    <p>Customer Money debit {formatPaise(paid.amountPaise)} · reference {paid.paymentReference}</p>
    <p>Balance after payment {formatPaise(paid.balanceAfterPaise)}</p>
    <RegistrationPaymentStatus paymentStatus={quote?.currentPaymentStatus} />
    <button type="button" onClick={onComplete}>Return to My Applications</button>
  </main>;

  const shortfall = quote?.offer ? Math.max(0, quote.offer.amountPaise - quote.balancePaise) : 0;
  return <main className="registration-screen">
    <button type="button" onClick={onBack} disabled={busy}><ArrowLeft size={16} /> My Applications</button>
    <h1>Application Payment</h1>
    <p className="registration-eyebrow">Guarded synthetic development · No real funds</p>
    {error && <p role="alert">{error}</p>}
    {!quote && !error && <p role="status">Checking the approved fee and Customer Money balance…</p>}
    {quote?.payment && <section className="registration-card registration-payment-pending" role="status">
      <RegistrationPaymentStatus paymentStatus={quote.currentPaymentStatus} />
      <RegistrationDetails id={id} offer={quote.payment} />
      <p>Reference {quote.payment.paymentReference}</p>
      <p>Balance after payment {formatPaise(quote.payment.balanceAfterPaise)}</p>
      <p>This application is not yet registered.</p>
    </section>}
    {quote?.offer && <section className="registration-card">
      <RegistrationDetails id={id} offer={quote.offer} />
      <dl className="registration-details">
        <div><dt>Available Customer Money</dt><dd>{formatPaise(quote.balancePaise)}</dd></div>
        <div><dt>Total payable</dt><dd>{formatPaise(quote.offer.amountPaise)}</dd></div>
        <div><dt>Balance after payment</dt><dd>{shortfall ? "—" : formatPaise(quote.balancePaise - quote.offer.amountPaise)}</dd></div>
      </dl>
      <p className="registration-payment-note">Only verified Customer Money funds can be used. Pending funding, reward, promotional, legacy and Superstore balances are excluded.</p>
      {shortfall > 0 ? <>
        <p role="status"><strong>Insufficient Customer Money.</strong> Additional amount required {formatPaise(shortfall)}.</p>
        <button type="button" onClick={() => onAddMoney(id, shortfall)}>Add Money</button>
        <p>Pending funding requests are not spendable. Return here after funding is approved to refresh your balance.</p>
      </> : <>
        <label className="registration-check"><input type="checkbox" checked={accepted} disabled={busy}
          onChange={(event) => setAccepted(event.target.checked)} /> I confirm this synthetic Customer Money debit and understand it does not confirm registration in Jaytrade.</label>
        <button type="button" className="registration-primary" disabled={!accepted || busy || !quote.currentPaymentStatus?.paymentActionsPermitted} onClick={pay}>
          {busy ? <><RefreshCw size={16} className="registration-spinning" /> Recording payment…</> : "Confirm Customer Money payment"}
        </button>
        {busy && <p role="status">Recording the payment and ledger entry atomically…</p>}
      </>}
      {quote.expiresAt && <small>Offer valid until {new Date(quote.expiresAt).toLocaleString("en-IN")}.</small>}
    </section>}
    {error && <button type="button" onClick={refreshQuote}>Refresh approved offer</button>}
  </main>;
}
