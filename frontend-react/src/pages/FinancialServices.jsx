import { useEffect, useState } from "react";
import {
  Search,
  Building2,
  Landmark,
  ArrowRight,
  ExternalLink,
  Pencil,
} from "lucide-react";

import ServiceCategoryHeader from "./ServiceCategoryHeader";
import FinancialServiceIcon from "./FinancialServiceIcon";
import { serviceCatalog } from "./serviceCatalog";
import { Storyboard } from "./ServiceDetail";
import { serviceStoryboards } from "./serviceStoryboards";
import "./FinancialServices.css";

const financialCategory = serviceCatalog.find(
  (category) => category.id === "financial-services"
);

const featuredStoryboards = [
  "Housing Loan",
  "Personal Loan",
  "Property Loan",
  "Business Loan – Secured",
]
  .map((name) => serviceStoryboards[name]?.[0])
  .filter(Boolean);

const maximumAmount = 100_000_000;

const rupees = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

const quickAmounts = [
  { value: 500000, label: "₹5 Lakh" },
  { value: 1000000, label: "₹10 Lakh" },
  { value: 2500000, label: "₹25 Lakh" },
  { value: 5000000, label: "₹50 Lakh" },
  { value: 10000000, label: "₹1 Crore" },
  { value: 50000000, label: "₹5 Crore" },
];

const banks = [
  { name: "SBI", short: "SBI", url: null },
  { name: "Federal Bank", short: "Federal Bank", url: null },
  { name: "HDFC Bank", short: "HDFC Bank", url: null },
  { name: "Axis Bank", short: "Axis Bank", url: null },
  { name: "Bajaj Finance", short: "Bajaj Finance", url: null },
  { name: "IDFC FIRST Bank", short: "IDFC FIRST", url: null },
  { name: "Canara Bank", short: "Canara Bank", url: null },
  { name: "Punjab National Bank", short: "PNB", url: null },
  { name: "More Banks", short: "More Banks", url: null },
];

export default function FinancialServices({
  serviceOverrides = {},
  onBack,
  onSelectService,
  onOpenAnnouncements,
  onOpenApplicationStatus,
  initialAmount = "",
  initialView = "landing",
  draftId: initialDraftId,
  onDraftChange,
  onViewChange,
}) {
  const [view, setView] = useState(initialView === "services" ? "services" : "landing");
  const [amount, setAmount] = useState(String(initialAmount || ""));
  const [draftId] = useState(() => initialDraftId || globalThis.crypto?.randomUUID?.());

  useEffect(() => {
    if (draftId) onDraftChange?.({ draftId, amount, view });
  }, [draftId, amount, view, onDraftChange]);

  const services = financialCategory.services.filter(
    (service) =>
      serviceOverrides[service.name.toLowerCase()]?.available !== false
  );

  const amountNumber = Number(amount);

  const validAmount =
    /^[1-9][0-9]{0,8}$/.test(amount) &&
    Number.isSafeInteger(amountNumber) &&
    amountNumber >= 1 &&
    amountNumber <= maximumAmount;

  function updateAmount(event) {
    setAmount(event.target.value);
  }

  function changeView(nextView) {
    setView(nextView);
    onViewChange?.(nextView, draftId);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function handleBack() {
    if (view === "services") {
      changeView("landing");
    } else {
      onBack?.();
    }
  }

  function handleApply(event) {
    event.preventDefault();

    if (!validAmount) return;

    changeView("services");
  }

  function handleSelectService(service) {
    if (!validAmount) return;

    onSelectService({
      ...service,
      amount: String(amountNumber),
      draftId,
      returnPage: "financial-services",
    });
  }

  return (
    <div className="indipay-home indipay-service-detail-page financial-category-page">

      <ServiceCategoryHeader
        backLabel={
          view === "services"
            ? "Back to Financial Services"
            : "Back to home"
        }
        onBack={handleBack}
        onOpenAnnouncements={onOpenAnnouncements}
        onOpenApplicationStatus={onOpenApplicationStatus}
      />

      <main className="finance-container">

        <div className="finance-page-heading">
          <h1>Financial Services</h1>
          <p>
            Explore financial solutions for your needs.
          </p>
        </div>

        {view === "landing" && (
          <>
            {featuredStoryboards.length > 0 && (
              <div className="finance-banner">
                <Storyboard
  slides={featuredStoryboards}
  compact
/>
              </div>
            )}

            {/* DIRECT SEARCH */}

            <section className="finance-direct-section">

              <div className="finance-new-heading">
                <span className="finance-heading-icon">
                  <Search size={23} />
                </span>

                <div>
                  <h2>Direct Search</h2>
                  <p>
                    Explore banks and financial institutions.
                  </p>
                </div>
              </div>

              <div className="finance-bank-grid">

                {banks.map((bank) => {
                  const content = (
                    <>
                      <span className="finance-bank-logo">
                        <Landmark size={24} />
                      </span>

                      <strong>{bank.short}</strong>

                      {bank.url ? (
                        <ExternalLink size={13} />
                      ) : (
                        <small>Coming soon</small>
                      )}
                    </>
                  );

                  return bank.url ? (
                    <a
                      key={bank.name}
                      className="finance-bank-card"
                      href={bank.url}
                      target="_blank"
                      rel="noopener noreferrer sponsored"
                      aria-label={`Visit ${bank.name}`}
                    >
                      {content}
                    </a>
                  ) : (
                    <button
                      key={bank.name}
                      type="button"
                      className="finance-bank-card"
                      disabled
                    >
                      {content}
                    </button>
                  );
                })}

              </div>

              <p className="finance-direct-note">
                Direct applications will continue on the
                respective financial institution's website
                once links are available.
              </p>

            </section>

            {/* CORPORATE SERVICES */}

            <section className="finance-corporate-section">

              <div className="finance-new-heading">
                <span className="finance-heading-icon">
                  <Building2 size={23} />
                </span>

                <div>
                  <h2>Corporate Services</h2>
                  <p>
                    Get assistance from our financial services team.
                  </p>
                </div>
              </div>

              <form
                className="finance-funding-card"
                onSubmit={handleApply}
              >

                <h3>How much funding do you need?</h3>

                <label htmlFor="corporate-funding-amount">
                  Requested funding amount
                </label>

                <div className="finance-funding-input">
                  <span aria-hidden="true">₹</span>

                  <input
                    id="corporate-funding-amount"
                    type="text"
                    inputMode="numeric"
                    placeholder="Enter amount"
                    value={amount}
                    onChange={updateAmount}
                    aria-invalid={amount !== "" && !validAmount}
                    aria-describedby="corporate-amount-feedback"
                  />
                </div>

                <p
                  id="corporate-amount-feedback"
                  className="finance-amount-readout"
                  aria-live="polite"
                >
                  {validAmount
                    ? `₹${rupees.format(amountNumber)}`
                    : `Enter an amount between ₹1 and ₹${rupees.format(
                        maximumAmount
                      )}.`}
                </p>

                <div
                  className="finance-quick-amounts"
                  role="group"
                  aria-label="Quick funding amounts"
                >

                  {quickAmounts.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={
                        amountNumber === item.value
                          ? "finance-amount-chip active"
                          : "finance-amount-chip"
                      }
                      aria-pressed={amountNumber === item.value}
                      onClick={() =>
                        setAmount(String(item.value))
                      }
                    >
                      {item.label}
                    </button>
                  ))}

                </div>

                <button
                  type="submit"
                  className="finance-corporate-apply"
                  disabled={!validAmount}
                >
                  Apply Now
                  <ArrowRight size={19} />
                </button>

              </form>

            </section>
          </>
        )}

        {/* EXISTING FINANCIAL SERVICES LIST */}

        {view === "services" && (
          <>

            <section className="finance-selected-amount">

              <div>
                <span>Requested funding amount</span>
                <strong>
                  ₹{rupees.format(amountNumber)}
                </strong>
              </div>

              <button
                type="button"
                onClick={() => changeView("landing")}
                aria-label="Edit requested funding amount"
              >
                <Pencil size={18} />
                Edit
              </button>

            </section>

            <section className="finance-services-section">

              <div className="finance-section-heading">
                <h2>Choose your service</h2>
                <span>{services.length} services</span>
              </div>

              <div className="finance-services-grid">

                {services.map((service) => (
                  <button
                    type="button"
                    className="finance-service-card"
                    key={service.name}
                    onClick={() =>
                      handleSelectService(service)
                    }
                  >

                    <span className="financial-brand-icon">
                      <FinancialServiceIcon
                        name={service.name}
                        size={34}
                      />
                    </span>

                    <strong>{service.name}</strong>

                  </button>
                ))}

              </div>

              {services.length === 0 && (
                <p>
                  No financial services are currently available.
                </p>
              )}

            </section>

          </>
        )}

      </main>
    </div>
  );
}
