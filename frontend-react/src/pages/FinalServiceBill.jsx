import { useEffect, useRef, useState } from "react";
import API_BASE_URL from "../config/api";
import { formatPaise } from "../wallet/walletData";
import { serviceProcessingRequest } from "../wallet/serviceProcessing";
import "./CompanyBills.css";
import "./FinalServiceBill.css";

const pending = "Final service billing is under review.";
const money = (value) => typeof value === "string" && /^[0-9]{1,16}$/.test(value)
  ? formatPaise(Number(value)) : "Unavailable";

async function paymentRequest(path, { body, signal, idempotencyKey } = {}) {
  const response = await fetch(API_BASE_URL + path, {
    credentials: "include", signal,
    ...(body !== undefined ? { method: "POST", headers: {
      "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || (response.status === 401
    ? "Your session expired. Sign in and reopen this application." : "Synthetic payment status is unavailable.")), { status: response.status });
  return data;
}

const refundMessages = {
  UNDER_REVIEW: "Synthetic refund requested and under review.",
  APPROVED: "Synthetic refund approved. Customer Money credit is pending.",
  CREDITED: "Synthetic refund credited to Customer Money.",
  DENIED: "The synthetic refund request was declined.",
  RECONCILIATION_REQUIRED: "Synthetic refund status needs reconciliation.",
};

function SyntheticRefundStatus({ reference }) {
  const [refund, setRefund] = useState(null);
  const [check, setCheck] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    paymentRequest("/api/customer-money/final-service-payments/refunds/" + encodeURIComponent(reference),
      { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setRefund(result);
    }).catch(failure => {
      if (!controller.signal.aborted && failure.status !== 404) setRefund({ status: "RECONCILIATION_REQUIRED" });
    });
    return () => controller.abort();
  }, [reference, check]);
  if (!refundMessages[refund?.status]) return null;
  const amount = /^[0-9]{1,16}$/.test(refund.amountPaise || "") ? BigInt(refund.amountPaise) : null;
  return <section className="final-service-bill__receipt" aria-label="Synthetic refund acknowledgement">
    <h5>Synthetic refund</h5>
    <p role="status">{refundMessages[refund.status]}</p>
    {refund.status === "CREDITED" && <>
      <dl>
        <div><dt>Credit reference</dt><dd>{refund.reference}</dd></div>
        <div><dt>Credited amount</dt><dd>{amount === null ? "Unavailable" :
          `₹${(amount / 100n).toLocaleString("en-IN")}.${String(amount % 100n).padStart(2, "0")}`}</dd></div>
        <div><dt>Credited at</dt><dd>{new Date(refund.creditedAt).toLocaleString("en-IN")}</dd></div>
      </dl>
      {!refund.reconciled && <p>Jaytrade reconciliation is pending.</p>}
    </>}
    <button type="button" onClick={() => setCheck(value => value + 1)}>Refresh refund status</button>
  </section>;
}

export default function FinalServiceBill({ applicationId, paymentReference, onOpenWallet }) {
  const [open, setOpen] = useState(false);
  const [bill, setBill] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [exerciseEnabled, setExerciseEnabled] = useState(false);
  const [availablePaise, setAvailablePaise] = useState(null);
  const [quote, setQuote] = useState(null);
  const [payment, setPayment] = useState(null);
  const [paymentError, setPaymentError] = useState("");
  const mutation = useRef(null);
  const idempotency = useRef(null);
  const path = "/customer-money/" + encodeURIComponent(applicationId) + "/" +
    encodeURIComponent(paymentReference) + "/final-billing";
  const paymentPath = "/api/customer-money/final-service-payments/" + encodeURIComponent(applicationId) + "/" +
    encodeURIComponent(paymentReference);

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    serviceProcessingRequest(path, { signal: controller.signal }).then(async ({ bill: result }) => {
      if (controller.signal.aborted) return;
      setBill(result);
      const [moneyResult] = await Promise.allSettled([
        paymentRequest("/api/customer-money", { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      if (moneyResult.status === "fulfilled") {
        setExerciseEnabled(moneyResult.value.finalServicePaymentExerciseAvailable === true);
        const balance = moneyResult.value.customerMoney?.availablePaise;
        setAvailablePaise(Number.isSafeInteger(balance) && balance >= 0 ? balance : null);
      } else {
        setExerciseEnabled(false);
        setAvailablePaise(null);
      }
      if (result?.acceptedAt && result.billId && Number.isSafeInteger(result.version)) {
        try {
          const status = await paymentRequest(`${paymentPath}/status/${encodeURIComponent(result.billId)}/${result.version}`, { signal: controller.signal });
          if (!controller.signal.aborted) setPayment(status.payment);
        } catch (failure) {
          if (!controller.signal.aborted && failure.status !== 404) setPaymentError(failure.message);
        }
      }
    }).catch((failure) => {
      if (!controller.signal.aborted && failure.status !== 404) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [open, path, paymentPath, reload]);

  useEffect(() => () => mutation.current?.abort(), [path]);

  function refresh() {
    setBill(null);
    setPayment(null);
    setQuote(null);
    setError("");
    setPaymentError("");
    setLoading(true);
    setExerciseEnabled(false);
    setAvailablePaise(null);
    setConfirmed(false);
    setPaymentConfirmed(false);
    idempotency.current = null;
    setReload((value) => value + 1);
  }

  async function accept(event) {
    event.preventDefault();
    if (mutation.current || !confirmed || !bill || bill.expired || bill.acceptedAt) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setError("");
    try {
      const { billId, version, digest, totalPaise, currency } = bill;
      const { bill: accepted } = await serviceProcessingRequest(path, {
        signal: controller.signal, json: { billId, version, digest, totalPaise, currency, confirmed: true },
      });
      if (!controller.signal.aborted) setBill(accepted);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function preparePayment() {
    if (saving || mutation.current || !bill?.acceptedAt || !exerciseEnabled || payment) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setPaymentError("");
    try {
      const result = await paymentRequest(`${paymentPath}/authorization`, { signal: controller.signal,
        body: { bill: { billId: bill.billId, version: bill.version, digest: bill.digest,
          currency: bill.currency, totalPaise: bill.totalPaise, service: bill.service, serviceId: String(bill.serviceId),
          applicationId: bill.applicationId, environment: bill.environment, payable: bill.payable } } });
      if (!controller.signal.aborted) {
        setQuote(result.quote);
        setPaymentConfirmed(false);
        idempotency.current = `FINALPAY:${result.quote.quotationId}`;
      }
    } catch (failure) {
      if (!controller.signal.aborted) setPaymentError(failure.message);
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function paySyntheticExercise() {
    if (saving || mutation.current || !quote || !paymentConfirmed || payment || !idempotency.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setPaymentError("");
    try {
      const result = await paymentRequest(paymentPath, { signal: controller.signal,
        idempotencyKey: idempotency.current, body: { quote, confirmed: true } });
      if (!controller.signal.aborted) {
        setPayment({ ...result.payment, amountPaise: quote.amountPaise, service: quote.serviceName,
          billId: quote.billId, billVersion: quote.billVersion, billDigest: quote.billDigest,
          confirmationStatus: "PENDING", postPaymentBalancePaise: null });
        setQuote(null);
        idempotency.current = null;
        try {
          const status = await paymentRequest(`${paymentPath}/status/${encodeURIComponent(quote.billId)}/${quote.billVersion}`);
          if (!controller.signal.aborted) setPayment(status.payment);
        } catch (failure) {
          if (!controller.signal.aborted) setPaymentError(failure.message);
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) setPaymentError(failure.message);
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function refreshPaymentStatus() {
    if (!bill?.billId || !Number.isSafeInteger(bill.version)) return;
    try {
      const result = await paymentRequest(`${paymentPath}/status/${encodeURIComponent(bill.billId)}/${bill.version}`);
      setPayment(result.payment);
      setPaymentError("");
    } catch (failure) { setPaymentError(failure.message); }
  }

  return <details className="registration-card company-bills final-service-bill" onToggle={(event) => {
    const next = event.currentTarget.open;
    if (next && !open) refresh();
    setOpen(next);
  }}>
    <summary>Final service billing</summary>
    {loading && <p role="status">Checking final service billing...</p>}
    {error && <div><p role="alert">{error}</p><button type="button" onClick={refresh}>Reload bill</button></div>}
    {!bill && !loading && !error && <p>{pending}</p>}
    {bill && <article className="company-bill final-service-bill__document">
      <h4>Synthetic test bill · non-payable</h4>
      <p>{bill.service} · {bill.applicationId}</p>
      <p>{bill.billReference} · Version {bill.version}</p>
      <p>Issuer: {bill.issuer}</p>
      <ul>{bill.lines.map((line) => <li key={line.id}>
        <strong>{line.description}</strong>
        <p>{line.quantity} × {money(line.unitPaise)} · Discount {money(line.discountPaise)} · Tax {money(line.taxPaise)}
          {" "}· Statutory charges {money(line.statutoryPaise)} · Line total {money(line.totalPaise)}</p>
      </li>)}</ul>
      <p>Tax amounts are shown separately from the base price.</p>
      <p><strong>Total final service fee: {money(bill.totalPaise)}</strong></p>
      <p>Review deadline: {bill.validUntil}{bill.dueDate && <> · Test due date: {bill.dueDate}</>}</p>
      {bill.refundTerms && <p>Cancellation and refunds: {bill.refundTerms}</p>}
      <p className="final-service-bill__nonpayable">The commercial bill is non-payable. Any separately authorized action below is a synthetic test exercise and does not collect money or create company revenue.</p>
      {bill.acceptedAt ? <p role="status">Synthetic acceptance recorded on {new Date(bill.acceptedAt).toLocaleString("en-IN")}.</p>
        : bill.expired ? <p>Review deadline passed.</p>
          : <form onSubmit={accept}>
            <label><input type="checkbox" checked={confirmed} disabled={saving}
              onChange={(event) => setConfirmed(event.target.checked)} />
              I accept this exact synthetic bill version and the displayed terms for this test.
            </label>
            <button type="submit" disabled={!confirmed || saving || Boolean(error)}>
              {saving ? "Recording acceptance…" : "Accept synthetic bill"}
            </button>
          </form>}
      {bill.acceptedAt && exerciseEnabled && !payment && <section className="final-service-bill__exercise" aria-labelledby="final-service-payment-title">
        <h5 id="final-service-payment-title">Synthetic payment exercise</h5>
        <p>Customer Money balance: {availablePaise === null ? "Unavailable" : formatPaise(availablePaise)}.</p>
        <p>This exercise uses a guarded synthetic balance. It is not a commercial payment.</p>
        {!quote ? <button type="button" onClick={preparePayment} disabled={saving || Boolean(paymentError)}>
          {saving ? "Preparing secure quote…" : "Prepare synthetic payment quote"}
        </button> : <>
          <p>Exact authorized exercise amount: <strong>{money(quote.amountPaise)}</strong></p>
          <p>Bill version {quote.billVersion} · expires {new Date(quote.expiresAt).toLocaleString("en-IN")}.</p>
          {availablePaise !== null && availablePaise < Number(quote.amountPaise) && <p role="status">
            Your current Customer Money balance is below this synthetic exercise amount. You can open the wallet to review available synthetic funding.
            {onOpenWallet && <button type="button" onClick={onOpenWallet}>Open Customer Money wallet</button>}
          </p>}
          <label><input type="checkbox" checked={paymentConfirmed} disabled={saving}
            onChange={(event) => setPaymentConfirmed(event.target.checked)} />
            I understand this records a synthetic Customer Money debit for testing only.
          </label>
          <button type="button" onClick={paySyntheticExercise} disabled={!paymentConfirmed || saving ||
            (availablePaise !== null && availablePaise < Number(quote.amountPaise))}>
            {saving ? "Recording synthetic debit…" : "Confirm synthetic test payment"}
          </button>
        </>}
      </section>}
      {payment && <section className="final-service-bill__receipt" aria-labelledby="final-service-payment-receipt-title">
        <h5 id="final-service-payment-receipt-title">Synthetic payment recorded</h5>
        <dl>
          <div><dt>Payment reference</dt><dd>{payment.paymentReference}</dd></div>
          <div><dt>Application reference</dt><dd>{payment.applicationReference}</dd></div>
          <div><dt>Bill</dt><dd>{payment.billId} · Version {payment.billVersion}</dd></div>
          <div><dt>Service</dt><dd>{payment.service || bill.service}</dd></div>
          <div><dt>Payment method</dt><dd>Customer Money · synthetic test</dd></div>
          <div><dt>Debited</dt><dd>{money(String(payment.amountPaise))}</dd></div>
          {payment.paymentTimestamp && <div><dt>Recorded at</dt><dd>{new Date(payment.paymentTimestamp).toLocaleString("en-IN")}</dd></div>}
          {payment.ledgerReference && <div><dt>Ledger reference</dt><dd>{payment.ledgerReference}</dd></div>}
          {payment.postPaymentBalancePaise !== null && payment.postPaymentBalancePaise !== undefined &&
            <div><dt>Balance after debit</dt><dd>{money(String(payment.postPaymentBalancePaise))}</dd></div>}
        </dl>
        <p role="status">{payment.confirmationStatus === "CONFIRMED_SYNTHETIC_EXERCISE"
          ? "Jaytrade recorded the synthetic test confirmation."
          : payment.confirmationStatus === "RECONCILIATION_REQUIRED"
            ? "Jaytrade confirmation needs reconciliation. The debit remains recorded and will not be repeated."
            : "Jaytrade confirmation is pending. Refresh to reconcile the recorded payment."}</p>
        <p>This is not commercial revenue and does not create a real invoice, registration completion, allocation or payout.</p>
        <button type="button" onClick={refreshPaymentStatus} disabled={saving}>Refresh payment status</button>
        {payment.confirmationStatus === "CONFIRMED_SYNTHETIC_EXERCISE" &&
          <SyntheticRefundStatus key={payment.paymentReference} reference={payment.paymentReference} />}
      </section>}
      {paymentError && <p role="alert" className="final-service-bill__error">{paymentError}</p>}
    </article>}
  </details>;
}
