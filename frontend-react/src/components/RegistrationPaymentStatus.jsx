import { formatPaise } from "../wallet/walletData";

export default function RegistrationPaymentStatus({ paymentStatus, registrationLifecycle }) {
  if (registrationLifecycle?.state === "COMPLETED") {
    return <div role="status">
      <strong>Registration completed</strong>
      {registrationLifecycle.registeredAt && <p>Registered {new Date(registrationLifecycle.registeredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>}
      <p>Payment confirmed</p>
    </div>;
  }
  return (
    <div role="status">
      <strong>{paymentStatus?.message ?? "Current payment status unavailable"}</strong>
      {paymentStatus?.registrationActivationPending && registrationLifecycle?.state === "UNAVAILABLE"
        ? <p>Payment is confirmed. Registration status could not be refreshed.</p>
        : paymentStatus?.registrationActivationPending && <p>Awaiting registration completion</p>}
      {paymentStatus?.state === "COMPENSATED" && (
        <p>{formatPaise(paymentStatus.compensationAmountPaise)} · Reference {paymentStatus.compensationReference}</p>
      )}
    </div>
  );
}
