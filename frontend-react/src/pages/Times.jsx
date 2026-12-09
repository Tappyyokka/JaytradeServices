import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  ClipboardList,
} from "lucide-react";

import indipayLogo from "../assets/images/logo-transparent2.png";
import "./Times.css";

const packages = [
  {
    shortName: "Grow Up",
    name: "Grow Up Package",
    serviceName: "Growup Package",
    price: "₹15,000",
    features: [
      "Anchoring video promotion",
      "One page story",
      "2 copy magazine",
      "Online portal promotion",
    ],
  },
  {
    shortName: "Standard",
    name: "Standard Package",
    serviceName: "Standard Package",
    price: "₹25,000",
    features: [
      "1 page story",
      "1 week social media promotion",
      "Anchoring video",
      "1 year free financial and legal assistance",
      "1 year subscription",
      "1 year valid reporter code and BA code",
    ],
  },
  {
    shortName: "Premium",
    name: "Premium Package",
    serviceName: "Premium Package",
    price: "₹50,000",
    features: [
      "2 page story",
      "15 days social media promotion",
      "Interview video",
      "2 year subscription",
      "2 year financial and legal assistance",
      "2 year valid reporter code and BA code",
    ],
  },
  {
    shortName: "Corporate",
    name: "Corporate Package",
    serviceName: "Corporate Package",
    price: "₹1,00,000",
    features: [
      "2 page story",
      "1 month social media promotion",
      "Corporate business video coverage",
      "Lifetime subscription",
      "Free lifetime financial and legal assistance",
      "2 year valid reporter code and BA code",
      "100 franchise business plan",
    ],
  },
];

function Times({
  onBack,
  onSelectPackage,
  onOpenAnnouncements,
  onOpenApplicationStatus,
}) {
  const [selectedIndex, setSelectedIndex] = useState(3);

  const selectedPackage = packages[selectedIndex];

  function handleEnquiry() {
    onSelectPackage?.({
      name: selectedPackage.serviceName,
      packageName: selectedPackage.name,
      packageType: "times",
    });
  }

  return (
    <div className="media-swiss-page">

      {/* HEADER */}

      <header className="media-swiss-header">
        <div className="media-swiss-header-left">
          <button
            type="button"
            className="media-swiss-icon-button"
            aria-label="Go back"
            onClick={onBack}
          >
            <ArrowLeft size={21} strokeWidth={1.8} />
          </button>

          <img
            src={indipayLogo}
            className="media-swiss-logo"
            alt="Indipay"
          />
        </div>

        <div className="media-swiss-header-actions">
          <button
            type="button"
            className="media-swiss-icon-button"
            aria-label="My applications"
            onClick={onOpenApplicationStatus}
          >
            <ClipboardList size={20} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            className="media-swiss-icon-button"
            aria-label="Notifications"
            onClick={onOpenAnnouncements}
          >
            <Bell size={20} strokeWidth={1.7} />
          </button>
        </div>
      </header>

      <main className="media-swiss-container">

        {/* MEDIA INTRODUCTION */}

        <section className="media-swiss-intro">
          <div className="media-swiss-partner">
            <span>MEDIA PARTNER</span>

            <h1>
              Jaytrade Times &amp;
              <br />
              Technologies
            </h1>
          </div>

          <div className="media-swiss-tagline">
            <strong>Your Business. Your Story.</strong>
            <span>Your Growth.</span>
          </div>
        </section>

        {/* PACKAGE SELECTOR */}

        <div
          className="media-swiss-selector"
          role="group"
          aria-label="Choose a media package"
        >
          {packages.map((item, index) => (
            <button
              type="button"
              key={item.serviceName}
              className={`media-swiss-option ${
                selectedIndex === index ? "is-selected" : ""
              }`}
              aria-pressed={selectedIndex === index}
              onClick={() => setSelectedIndex(index)}
            >
              <span>{item.shortName}</span>
              <strong>{item.price}</strong>
            </button>
          ))}
        </div>

        {/* SELECTED PACKAGE */}

        <section
          className="media-swiss-details"
          aria-label="Selected package details"
          aria-live="polite"
        >
          <div className="media-swiss-detail-heading">
            <span className="media-swiss-label">
              SELECTED PACKAGE
            </span>

            <strong className="media-swiss-price">
              {selectedPackage.price}
            </strong>

            <h2>{selectedPackage.name}</h2>
          </div>

          {/* BENEFITS */}

          <ol
            className="media-swiss-features"
            key={selectedPackage.serviceName}
          >
            {selectedPackage.features.map((feature, index) => (
              <li key={feature}>
                <span
                  className="media-swiss-feature-number"
                  aria-hidden="true"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>

                <span className="media-swiss-feature-text">
                  {feature}
                </span>

                <Check
                  size={15}
                  strokeWidth={1.6}
                  className="media-swiss-check"
                  aria-hidden="true"
                />
              </li>
            ))}
          </ol>
        </section>

        {/* BOTTOM ENQUIRY ACTION */}

        <div className="media-swiss-bottom-action">
          <button
            type="button"
            className="media-swiss-enquire"
            onClick={handleEnquiry}
          >
            <span className="media-swiss-enquire-label">
              Enquire Now
            </span>

            <strong>{selectedPackage.price}</strong>

            <span
              className="media-swiss-enquire-arrow"
              aria-hidden="true"
            >
              <ArrowRight size={17} strokeWidth={2} />
            </span>
          </button>
        </div>

      </main>
    </div>
  );
}

export default Times;