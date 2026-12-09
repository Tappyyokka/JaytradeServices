
import { useRef, useState } from "react";
import {
  ArrowRight,
  AlertCircle,
  FileText,
  UploadCloud,
  CheckCircle2,
  X,
} from "lucide-react";

import { serviceOptions } from "../data/serviceOptions";
import "./ApplicationForm.css";
import ServiceCategoryHeader from "./ServiceCategoryHeader";
import { serviceCatalog } from "./serviceCatalog";
import {
  PiFileTextDuotone,
} from "react-icons/pi";
import "./FinancialServices.css";
import "./ApplicationFormRefresh.css";
import API_BASE_URL from "../config/api";

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png"]);
const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);
const SUBMISSION_TOKEN_STORAGE_KEY = "indipay.application.submission-token";

function newSubmissionToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function rotateSubmissionToken() {
  const token = newSubmissionToken();
  try {
    globalThis.sessionStorage?.setItem(SUBMISSION_TOKEN_STORAGE_KEY, token);
  } catch {
    // Storage can be unavailable in restricted browsing contexts; the
    // in-memory idempotency token still protects retries in this page.
  }
  return token;
}

function initialSubmissionToken() {
  try {
    const saved = globalThis.sessionStorage?.getItem(SUBMISSION_TOKEN_STORAGE_KEY);
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved || "")) {
      return saved;
    }
  } catch {
    // Continue with a fresh in-memory token.
  }
  return rotateSubmissionToken();
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ApplicationForm({
  initialService, onApplicationSubmitted, onBack, customer,
  onOpenAnnouncements, onOpenApplicationStatus, initialAmount, onLoanAmountChange,
}) {

    const [requestedAmount, setRequestedAmount] = useState(
    initialAmount ? String(initialAmount) : ""
  );

  const [termsAccepted, setTermsAccepted] = useState(false);

  const maximumAmount = 100_000_000;

  const [formData, setFormData] = useState({
    fullName: customer?.name || "",
    mobile: customer?.phone || "",
    email: customer?.email || "",
    service: initialService || "",
    address: "",
    district: "",
    state: "",
    pincode: "",
    remarks: "",
});

    const isFinancialService = serviceCatalog
    .find((category) => category.id === "financial-services")
    ?.services.some(
      (service) => service.name === formData.service
    );

  const validFundingAmount =
    /^[1-9][0-9]{0,8}$/.test(requestedAmount) &&
    Number.isSafeInteger(Number(requestedAmount)) &&
    Number(requestedAmount) >= 1 &&
    Number(requestedAmount) <= maximumAmount;

  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionToken = useRef(initialSubmissionToken());

  const handleChange = (event) => {
    const { name, value } = event.target;
    if (!isSubmitting) submissionToken.current = rotateSubmissionToken();
    if (name === "service") {
      setRequestedAmount("");
      setTermsAccepted(false);
      onLoanAmountChange?.("", value);
    }

    setFormData((previous) => ({
      ...previous,
      [name]: value,
    }));
  };

  
  
const handleSubmit = async (event) => {
    event.preventDefault();

if (isSubmitting) return;

if (isFinancialService && !validFundingAmount) {
  setMessage("Please enter a valid requested loan amount.");
  setMessageType("error");
  return;
}

if (isFinancialService && !termsAccepted) {
  setMessage("Please review and accept the Terms and Conditions.");
  setMessageType("error");
  return;
}

setMessage(files.length ? `Uploading ${files.length} document${files.length === 1 ? "" : "s"} and submitting your application…` : "Submitting your application…");
setMessageType("info");
    setIsSubmitting(true);
    let submitted = false;

    try {
        const body = new FormData();
        Object.entries(formData).forEach(([name, value]) => body.append(name, value));
        if (isFinancialService) {
          body.append("applicationFlowVersion", "requested-loan-v1");
          body.append("requestedLoanAmountRupees", requestedAmount);
        }
        files.forEach((file) => body.append("files", file, file.name));
        const response = await fetch(
    `${API_BASE_URL}/api/applications`,
    {
        method: "POST",
        headers: { "Idempotency-Key": submissionToken.current },
        credentials: "include",
        body,
    }
);

        const result = await response.json().catch(() => ({}));

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || "Application submission failed."
            );
        }

        submitted = true;
        try {
          globalThis.sessionStorage?.removeItem(SUBMISSION_TOKEN_STORAGE_KEY);
        } catch {
          // The server-side idempotency constraint remains authoritative.
        }
        onApplicationSubmitted?.(result.applicationId);

    } catch (error) {
        setMessage(
            error.message || "Unable to submit your application. Please try again."
        );
        setMessageType("error");
    } finally {
        if (!submitted) {
          setIsSubmitting(false);
        }
    }
};



  const selectedServiceImage = serviceCatalog
    .flatMap((category) => category.services)
    .find((service) => service.name === formData.service)?.image;

  return (
    <div className="indipay-home indipay-application-page application-form-redesign application-form-v2">
      <div className="financial-category-page application-form-header">
        <ServiceCategoryHeader
          onBack={onBack}
          onOpenAnnouncements={onOpenAnnouncements}
          onOpenApplicationStatus={onOpenApplicationStatus}
        />
      </div>

      <main className="indipay-application-container">

        <div className="indipay-application-heading">
          <span>NEW APPLICATION</span>
          <h1>Apply for a service</h1>
          <p>
            Fill in your details to get your application started. Fields marked * are required.
          </p>
        </div>

        <form
          className="indipay-application-form"
          onSubmit={handleSubmit}
          aria-busy={isSubmitting}
        >
          <fieldset disabled={isSubmitting} className="indipay-application-fieldset">

          <div className="application-service-choice">
            <div className="application-selected-icon">
              {selectedServiceImage ? (
                <img src={selectedServiceImage} alt="" />
              ) : <PiFileTextDuotone size={28} aria-hidden="true" />}
            </div>
            <label className="application-service-control">
              <span>Applying for *</span>
              <select
                name="service"
                value={formData.service}
                onChange={handleChange}
                required
              >
                <option value="" disabled>
                  Choose a service
                </option>

                {serviceOptions.map((service) => (
                  <option key={service} value={service}>
                    {service}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isFinancialService && (
  <div className="application-funding-card">

    <div className="application-funding-heading">
      <span>FINANCIAL SERVICES</span>
      <h3>Requested funding amount</h3>
    </div>

    <label htmlFor="application-funding-amount">
      Loan amount (₹) *
    </label>

    <div className="application-funding-input">
      <span aria-hidden="true">₹</span>

      <input
        id="application-funding-amount"
        type="text"
        inputMode="numeric"
        value={requestedAmount}
        placeholder="Enter requested amount"
        required
        aria-invalid={!validFundingAmount}
        onChange={(event) => {
          const value = event.target.value;
          setRequestedAmount(value);
          onLoanAmountChange?.(value, formData.service);

          submissionToken.current = rotateSubmissionToken();
          setTermsAccepted(false);
        }}
      />
    </div>

    {validFundingAmount && (
      <strong className="application-funding-readout">
        ₹{Number(requestedAmount).toLocaleString("en-IN")}
      </strong>
    )}

    <p>
      This is your requested loan amount, not a
      registration fee or payment amount.
    </p>

  </div>
)}

          {/* PERSONAL INFORMATION */}
          <div className="indipay-application-section">
            <h3><span className="application-section-number">01</span>Personal Information</h3>

            <div className="indipay-application-grid">

              <label>
                Full Name *
                <input
                  type="text"
                  name="fullName"
                  value={formData.fullName}
                  onChange={handleChange}
                  placeholder="Enter your full name"
                  required
                />
              </label>

              <label>
                Mobile Number *
                <input
                  type="tel"
                  name="mobile"
                  value={formData.mobile}
                  onChange={handleChange}
                  placeholder="Enter your mobile number"
                  pattern="[0-9]{10}"
                  maxLength="10"
                  required
                />
              </label>

              <label>
                Email Address *
                <input
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  placeholder="Enter your email address"
                  required
                />
              </label>

            </div>
          </div>

          {/* ADDRESS */}
          <div className="indipay-application-section">
            <h3><span className="application-section-number">02</span>Address Information</h3>

            <label>
              Full Address *
              <textarea
                name="address"
                value={formData.address}
                onChange={handleChange}
                placeholder="Enter your complete address"
                rows="3"
                required
              />
            </label>

            <div className="indipay-application-grid">

              <label>
                District *
                <input
                  type="text"
                  name="district"
                  value={formData.district}
                  onChange={handleChange}
                  placeholder="Enter district"
                  required
                />
              </label>

              <label>
                State *
                <input
                  type="text"
                  name="state"
                  value={formData.state}
                  onChange={handleChange}
                  placeholder="Enter state"
                  required
                />
              </label>

              <label>
                PIN Code *
                <input
                  type="text"
                  name="pincode"
                  value={formData.pincode}
                  onChange={handleChange}
                  placeholder="6-digit PIN code"
                  pattern="[0-9]{6}"
                  maxLength="6"
                  required
                />
              </label>

            </div>
          </div>

          {/* DOCUMENT UPLOAD */}
          <div className="indipay-application-section">
            <h3><span className="application-section-number">03</span>Upload Documents</h3>

            <label className="indipay-application-upload">
              <UploadCloud size={28} />
              <span className="application-upload-copy"><strong>Add supporting documents</strong><span>PDF, JPG or PNG · Optional</span></span>
              <span className="application-upload-action">Browse</span>

              <input
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={(event) => {
                  const selected = Array.from(event.target.files || []);
                  event.target.value = "";
                  const errors = [];
                  const valid = [];
                  for (const file of selected) {
                    const extension = file.name.split(".").pop()?.toLowerCase();
                    if (!ALLOWED_EXTENSIONS.has(extension) || (file.type && !ALLOWED_MIME_TYPES.has(file.type))) {
                      errors.push(`${file.name}: choose a PDF, JPG or PNG file.`);
                    } else if (file.size <= 0) {
                      errors.push(`${file.name}: the file is empty.`);
                    } else if (file.size > MAX_FILE_BYTES) {
                      errors.push(`${file.name}: each file must be 10 MB or smaller.`);
                    } else {
                      valid.push(file);
                    }
                  }
                  const next = [...files, ...valid];
                  if (next.length > MAX_FILES) errors.push("Choose no more than 5 documents.");
                  let bounded = next.slice(0, MAX_FILES);
                  if (bounded.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
                    errors.push("The combined document size must be 25 MB or smaller.");
                    bounded = files;
                  }
                  if (errors.length) {
                    setMessage(errors.join(" "));
                    setMessageType("error");
                    if (bounded !== files) submissionToken.current = rotateSubmissionToken();
                  } else {
                    setMessage("");
                    setMessageType("info");
                    submissionToken.current = rotateSubmissionToken();
                  }
                  setFiles(bounded);
                }}
              />
            </label>

            <p className="indipay-application-upload-help">
              PDF, JPG or PNG · up to 5 files · 10 MB each · 25 MB total. Documents are optional.
            </p>

            {files.length > 0 && (
              <div className="indipay-application-files">
                {files.map((file, index) => (
                  <div key={`${file.name}-${file.lastModified}-${index}`}>
                    <FileText size={16} />
                    <span>{file.name} · {formatFileSize(file.size)}</span>
                    <button type="button" aria-label={`Remove ${file.name}`} onClick={() => {
                      setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
                      setMessage("");
                      setMessageType("info");
                      submissionToken.current = rotateSubmissionToken();
                    }}><X size={15} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ADDITIONAL INFORMATION */}
          <div className="indipay-application-section">
            <h3><span className="application-section-number">04</span>Additional Information</h3>

            <label>
              Remarks
              <textarea
                name="remarks"
                value={formData.remarks}
                onChange={handleChange}
                placeholder="Tell us more about your requirements (optional)"
                rows="4"
              />
            </label>
          </div>

          {message && (
            <div className={`indipay-application-message is-${messageType}`} role={messageType === "error" ? "alert" : "status"} aria-live="polite">
              {messageType === "error" ? <AlertCircle size={19} /> : messageType === "success" ? <CheckCircle2 size={19} /> : null}
              {message}
            </div>
          )}

          {isFinancialService && (
  <div className="application-funding-consent">

    <h3>Review your application</h3>

    <p>
      Service: {formData.service}
    </p>

    <p>
      Requested amount: ₹
      {Number(requestedAmount || 0).toLocaleString("en-IN")}
    </p>

    <details>
      <summary>Terms and Conditions</summary>
      <p>
        This is a preliminary application review, not a loan approval, offer,
        commitment, disbursement, or final lending terms. Any applicable terms
        will be provided separately by the authorized provider.
      </p>
    </details>

    <label className="application-consent-checkbox">
      <input
        type="checkbox"
        checked={termsAccepted}
        required
        onChange={(event) =>
          setTermsAccepted(event.target.checked)
        }
      />

      <span>
        I have reviewed the preliminary application information above.
      </span>
    </label>

  </div>
)}

          <div className="indipay-application-submit">
            <button
  type="submit"
  disabled={
    isSubmitting ||
    (isFinancialService &&
      (!validFundingAmount || !termsAccepted))
  }
>
              {isSubmitting ? "Submitting…" : "Submit Application"}
              <ArrowRight size={18} />
            </button>

            <p>
              Your information will be handled securely.
            </p>
          </div>
          </fieldset>

        </form>
      </main>
    </div>
  );
}

export default ApplicationForm;
