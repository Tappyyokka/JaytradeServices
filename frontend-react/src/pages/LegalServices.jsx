import ServiceCategoryHeader from "./ServiceCategoryHeader";
import { serviceCatalog } from "./serviceCatalog";
import { Storyboard } from "./ServiceDetail";
import "./FinancialServices.css";
import "./LegalServices.css";

const legalCategory = serviceCatalog.find(
  (category) => category.id === "legal-services"
);

/* Add actual legal storyboard images here later. */

const legalStoryboards = {};

export function LegalStoryboard({ services }) {
  const artwork = services.flatMap(
    (service) => legalStoryboards[service.name] || []
  );

  const fallbackSlides = services
    .filter((service) => service.image)
    .map((service) => ({
      image: service.image,
      alt: service.name,
    }));

  const uniqueFallbackSlides = Array.from(
    new Map(
      fallbackSlides.map((slide) => [slide.image, slide])
    ).values()
  );

  const slides = artwork.length
    ? artwork
    : uniqueFallbackSlides;

  if (!slides.length) return null;

  return (
    <div
      className={`finance-banner legal-banner${
        artwork.length ? "" : " legal-visual-fallback"
      }`}
    >
      <Storyboard
        key={slides.map((slide) => slide.image).join("|")}
        slides={slides}
      />
    </div>
  );
}

export default function LegalServices({
  serviceOverrides = {},
  onBack,
  onSelectLegalService,
  onOpenAnnouncements,
  onOpenApplicationStatus,
}) {
  const services = legalCategory.services.filter(
    (service) =>
      serviceOverrides[service.name.toLowerCase()]?.available !== false
  );

  const featuredNames = [
    "GST Registration",
    "MSME",
    "ITR – Income Tax Filing",
    "ISO Certificate",
  ];

  const featured = services.filter((service) =>
    featuredNames.includes(service.name)
  );

  return (
    <div className="indipay-home indipay-service-detail-page financial-category-page legal-category-page">

      <ServiceCategoryHeader
        onBack={onBack}
        onOpenAnnouncements={onOpenAnnouncements}
        onOpenApplicationStatus={onOpenApplicationStatus}
      />

      <main className="finance-container">

        <div className="finance-page-heading">
          <h1>Legal Services</h1>
          <p>
            Explore registration, documentation and
            business compliance services.
          </p>
        </div>

        <LegalStoryboard
          services={featured.length ? featured : services.slice(0, 4)}
        />

        <section className="finance-services-section">
          <div className="finance-section-heading">
            <h2>Our Services</h2>
            <span>{services.length} services</span>
          </div>

          <div className="finance-services-grid">
            {services.map((service) => (
              <button
                type="button"
                key={service.name}
                className="finance-service-card"
                onClick={() => onSelectLegalService(service)}
              >
                <span className="legal-catalogue-image">
                  <img
                    src={service.image}
                    alt=""
                    loading="lazy"
                    onError={(event) => {
                      event.currentTarget.style.visibility = "hidden";
                    }}
                  />
                </span>

                <strong>{service.name}</strong>
              </button>
            ))}
          </div>

          {services.length === 0 && (
            <p>No legal services are currently available.</p>
          )}
        </section>

      </main>
    </div>
  );
}