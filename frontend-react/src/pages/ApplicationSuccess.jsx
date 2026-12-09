import { Check } from "lucide-react";
import "./ApplicationSuccess.css";

export default function ApplicationSuccess({
  referenceNumber,
  onOpenApplications,
  onBackHome,
}) {
  return (
    <main className="indipay-application-success">

      <section className="application-success-content">

        <div className="application-success-circle">
          <Check
            size={64}
            strokeWidth={3}
            aria-hidden="true"
          />
        </div>

        <h1>Application Successful!</h1>

        <p>
          Your application has been submitted successfully.
        </p>

        <div className="application-success-reference">
          <span>Application Reference Number</span>
          <strong>{referenceNumber}</strong>
        </div>

        <div className="application-success-actions">

          <button
            type="button"
            className="application-success-primary"
            onClick={onOpenApplications}
          >
            View My Applications
          </button>

          <button
            type="button"
            className="application-success-secondary"
            onClick={onBackHome}
          >
            Back to Home
          </button>

        </div>

      </section>

    </main>
  );
}