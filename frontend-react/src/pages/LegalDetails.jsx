import ServiceCategoryHeader from "./ServiceCategoryHeader";
import { ArrowRight } from "lucide-react";
import {
  PiRocketLaunchDuotone,
  PiChartLineUpDuotone,
} from "react-icons/pi";

import {
  LegalStoryboard,
} from "./LegalServices";

import "./Home.css";
import "./ServiceDetail.css";
import "./LegalDetails.css";

function LegalDetails({
  service,
  onBack,
  onApplyNow,
  onOpenAnnouncements,
  onOpenApplicationStatus,
}) {
  return (
    <div className="indipay-home indipay-service-detail-page financial-category-page legal-service-detail-page">

      <ServiceCategoryHeader
        onBack={onBack}
        onOpenAnnouncements={onOpenAnnouncements}
        onOpenApplicationStatus={onOpenApplicationStatus}
      />

      {!service?.name ? (
        <main className="finance-container">
          <h1>Service not found</h1>

          <button
            type="button"
            className="service-detail-secondary"
            onClick={onBack}
          >
            Back to Legal Services
          </button>
        </main>
      ) : (
        <main className="finance-container legal-purpose-container">

          <div className="finance-page-heading">
            <h1>{service.name}</h1>
          </div>

          <LegalStoryboard services={[service]} />

          <section
            className="legal-purpose-section"
            aria-label="Choose your business requirement"
          >
            <div className="legal-purpose-heading">
              <h2>How can we help you?</h2>
              <p>Choose the option that suits your business.</p>
            </div>

            <div className="legal-purpose-grid">

              <button
                type="button"
                className="legal-purpose-card start-business"
                onClick={() => onApplyNow?.(service)}
              >
                <span className="legal-purpose-icon">
                  <PiRocketLaunchDuotone
                    size={38}
                    aria-hidden="true"
                  />
                </span>

                <span className="legal-purpose-copy">
                  <strong>Start a Business</strong>

                  <small>
                    Take the first step towards your
                    new business.
                  </small>
                </span>

                <ArrowRight
                  className="legal-purpose-arrow"
                  size={22}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className="legal-purpose-card develop-business"
                onClick={() => onApplyNow?.(service)}
              >
                <span className="legal-purpose-icon">
                  <PiChartLineUpDuotone
                    size={38}
                    aria-hidden="true"
                  />
                </span>

                <span className="legal-purpose-copy">
                  <strong>Develop a Business</strong>

                  <small>
                    Grow and strengthen your
                    existing business.
                  </small>
                </span>

                <ArrowRight
                  className="legal-purpose-arrow"
                  size={22}
                  aria-hidden="true"
                />
              </button>

            </div>
          </section>

        </main>
      )}

    </div>
  );
}

export default LegalDetails;
