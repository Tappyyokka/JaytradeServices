
import { useEffect, useCallback, useRef, useState } from "react";
import {
  FileText,
  Clock,
  CheckCircle2,
  XCircle,
  RefreshCw,
  UserRound,
  Phone,
  Building2,
  BriefcaseBusiness,
  ChevronDown,
  Search,
  ChevronRight,
} from "lucide-react";

import {
  PiClipboardTextDuotone,
  PiFileTextDuotone as PiFileCheckDuotone,
} from "react-icons/pi";
import { PiFileTextDuotone } from "react-icons/pi";
import { serviceCatalog } from "./serviceCatalog";

import "./CustomerApplications.css";
import { RegisterApplication, RegistrationDetails, RegistrationReceipt } from "./ApplicationRegistration";
import { applicationRegistrationPath, registrationProgress, registrationRequest, registrationSteps as APPLICATION_STEPS } from "../wallet/registrationDemo";
import { formatPaise } from "../wallet/walletData";
import ServiceCategoryHeader from "./ServiceCategoryHeader";
import "./FinancialServices.css";
import { customerMoneyServiceRequest, serviceProcessingRequest } from "../wallet/serviceProcessing";
import ServiceProgress from "./ServiceProgress";
import CompanyBills from "./CompanyBills";
import FinalServiceBill from "./FinalServiceBill";
import API_BASE_URL from "../config/api";
import RegistrationPaymentStatus from "../components/RegistrationPaymentStatus";
import { EmptyState, LoadingSkeleton } from "../components/common/Feedback";
import CustomerRegisteredServiceDocuments from "./CustomerRegisteredServiceDocuments";

const API_URL = `${API_BASE_URL}/api/my-applications`;
const STATUS_API_URL = `${API_BASE_URL}/api/applications`;

function getResolvedStatus(application, jaytradeData, registration) {
  const progress = registrationProgress(application, jaytradeData, registration);
  const lifecycle = jaytradeData?.registration;
  if (registration || (lifecycle?.paid === true && lifecycle.stage === "completed" && lifecycle.registered_at)) return "Registration completed";
  return progress.rejected ? "Rejected" : APPLICATION_STEPS[Math.min(progress.currentStep, APPLICATION_STEPS.length - 1)];
}

function CustomerApplications({ onBack, onBrowseServices,onOpenAnnouncements,
onOpenApplicationStatus, initialFilter = "all", targetId, targetBillId, onPay, onAddMoney, onViewPaymentAcknowledgement, onOpenWallet }) {
  const [registrations, setRegistrations] = useState([]);
  const [customerMoneyPayments, setCustomerMoneyPayments] = useState([]);
  const [servicesByPayment, setServicesByPayment] = useState({});
  const [paymentStatusAvailable, setPaymentStatusAvailable] = useState(false);
  const [serviceProcessingAvailable, setServiceProcessingAvailable] = useState(false);
  const [billDeliveryAvailable, setBillDeliveryAvailable] = useState(false);
  const [syncNotice, setSyncNotice] = useState("");
  const [syncing, setSyncing] = useState(null);

  async function retrySync(id) {
    if (syncing) return;
    setSyncing(id);
    try {
      const { registration } = await registrationRequest(applicationRegistrationPath(id) + "/sync", {});
      setRegistrations((current) => current.map((entry) => entry.applicationId === id ? registration : entry));
      setSyncNotice(registration.syncedAt ? "Registration synchronized with Jaytrade." : "Registration is paid. Jaytrade synchronization is still pending.");
    } catch (failure) { setSyncNotice(failure.message); }
    finally { setSyncing(null); }
  }
  const [applications, setApplications] = useState([]);
  const [jaytradeStatuses, setJaytradeStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshingStatuses, setRefreshingStatuses] = useState(false);
  const [searchQuery, setSearchQuery] = useState(targetId ?? "");
  const [statusFilter, setStatusFilter] = useState(
  initialFilter === "completed" ? "registered" : "applied"
);
  const [sortOrder, setSortOrder] = useState("newest");
  const [lastUpdated, setLastUpdated] = useState(null);

  const refreshRequest = useRef(null);
  const tabSelected = useRef(false);
  const fetchJaytradeStatuses = useCallback(async (applicationList, signal) => {
  setRefreshingStatuses(true);

  try {
    const syncedApplications = applicationList.filter(
      (application) => application.leadSyncStatus === "SYNCED"
    );

    const statusResults = await Promise.all(
      syncedApplications.map(async (application) => {
        try {
          const response = await fetch(
            `${STATUS_API_URL}/${encodeURIComponent(
              application.applicationId
            )}/jaytrade-status`,
            {
              credentials: "include", signal,
            }
          );

          const result = await response.json();

          if (!response.ok || !result.success) {
            const message = response.status === 404 ? "The linked Jaytrade enquiry is missing."
              : response.status === 409 ? "The application link needs reconciliation."
              : "Could not retrieve the latest status.";
            return { applicationId: application.applicationId, data: {
              success: false, message, status: response.status,
            } };
          }

          return {
            applicationId: application.applicationId,
            data: result,
          };
        } catch {
          if (signal.aborted) return { applicationId: application.applicationId, data: null };

          return {
            applicationId: application.applicationId,
            data: {
              success: false,
              message: "Could not retrieve the latest status.",
            },
          };
        }
      })
    );

    const updatedStatuses = {};

    statusResults.forEach(({ applicationId, data }) => {
      updatedStatuses[applicationId] = data;
    });

    if (!signal.aborted) setJaytradeStatuses((previous) => Object.fromEntries(
      Object.entries(updatedStatuses).map(([id, value]) => [id,
        !value?.success && ![401, 403, 404, 409].includes(value?.status) && previous[id]?.success
          ? { ...previous[id], stale: true, message: value?.message }
          : value]),
    ));
  } finally {
    if (!signal.aborted) setRefreshingStatuses(false);
  }
}, []);

const fetchApplications = useCallback(async () => {
  refreshRequest.current?.abort();
  const controller = new AbortController();
  refreshRequest.current = controller;
  const { signal } = controller;
  try {
    const response = await fetch(API_URL, {
      credentials: "include", signal,
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(result.message || "Unable to load applications.");
    }

    if (signal.aborted) return;
    const applicationList = result.applications || [];

    setApplications(applicationList);
    const payments = result.registrationPayments ?? [];
    setCustomerMoneyPayments(payments);
    setPaymentStatusAvailable(result.paymentStatusAvailable === true);
    setError("");

    await Promise.all([
      fetchJaytradeStatuses(applicationList, signal),
      Promise.all(payments.map(async ({ applicationId, paymentReference }) => {
        try {
          const data = await customerMoneyServiceRequest(applicationId, paymentReference, { signal });
          return [paymentReference, { data }];
        } catch (failure) {
          return [paymentReference, { unavailable: failure.status !== 404,
            revoked: [401, 403, 404].includes(failure.status) }];
        }
      })).then((entries) => {
        if (signal.aborted) return;
        setServicesByPayment((previous) => Object.fromEntries(entries.map(([reference, entry]) => [
          reference, entry.unavailable && !entry.revoked
            ? { ...entry, data: previous[reference]?.data }
            : entry,
        ])));
        if (targetId && !tabSelected.current && payments.some(({ applicationId, paymentReference }) =>
          applicationId === targetId && entries.some(([ref, entry]) => ref === paymentReference && entry.data))) {
          setStatusFilter("registered");
        }
      }),
      serviceProcessingRequest("/receipts", { signal }).then((payload) => {
        if (!signal.aborted) {
          setServiceProcessingAvailable(true);
          setBillDeliveryAvailable(payload.billDeliveryAvailable === true);
        }
        return payload;
      }).then(({ registrations }) => {
        if (!signal.aborted) setRegistrations(registrations);
      }).catch((failure) => {
        if (!signal.aborted && failure.status !== 404) setSyncNotice(failure.message);
      }),
    ]);
    if (!signal.aborted) setLastUpdated(new Date());
  } catch (err) {
    if (!signal.aborted) setError(err.message || "Could not load your applications.");
  } finally {
    if (refreshRequest.current === controller) refreshRequest.current = null;
    if (!signal.aborted) setLoading(false);
  }
}, [fetchJaytradeStatuses, targetId]);

useEffect(() => {
  const timeoutId = window.setTimeout(() => {
    fetchApplications();
  }, 0);

  const refreshVisible = () => {
    if (document.visibilityState === "visible" && !refreshRequest.current) void fetchApplications();
  };
  const intervalId = window.setInterval(refreshVisible, 60_000);
  document.addEventListener("visibilitychange", refreshVisible);
  return () => {
    window.clearTimeout(timeoutId);
    window.clearInterval(intervalId);
    document.removeEventListener("visibilitychange", refreshVisible);
    refreshRequest.current?.abort();
  };
}, [fetchApplications]);

const handleRefresh = () => {
  setLoading(true);
  setError("");
  fetchApplications();
};

  const formatDate = (date) => {
    if (!date) return "—";

    return new Date(date).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const formatRequestedLoanAmount = (paise) => {
    if (paise == null || !/^[1-9][0-9]*$/.test(String(paise))) return "Not provided";
    try {
      const rupees = BigInt(paise) / 100n;
      return `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(rupees))}`;
    } catch {
      return "Not provided";
    }
  };

  const getStatusIcon = (status) => {
    const normalizedStatus = String(status || "").toLowerCase();

    if (normalizedStatus.includes("approv") || normalizedStatus.includes("complete")) {
      return <CheckCircle2 size={19} />;
    }

    if (normalizedStatus.includes("reject")) {
      return <XCircle size={19} />;
    }

    return <Clock size={19} />;
  };

  const getJaytradeStatus = (application) => {
    if (application.leadSyncStatus !== "SYNCED") {
      return null;
    }

    return jaytradeStatuses[application.applicationId];
  };


  const registeredIds = new Set(
  [...registrations.map((entry) => entry.applicationId),
    ...customerMoneyPayments.filter(({ applicationId, paymentReference }) =>
      servicesByPayment[paymentReference]?.data?.applicationId === applicationId).map(({ applicationId }) => applicationId)]
);

const appliedCount = applications.filter(
  (application) =>
    !registeredIds.has(application.applicationId)
).length;

const registeredCount = applications.filter(
  (application) =>
    registeredIds.has(application.applicationId)
).length;

  const filteredApplications = [...applications]
    .filter((application) => {
      const searchText = [
        application.service,
        application.applicationId,
        application.fullName,
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch = searchText.includes(searchQuery.trim().toLowerCase());
      const isRegistered = registeredIds.has(
  application.applicationId
);

const matchesStatus =
  statusFilter === "registered"
    ? isRegistered
    : !isRegistered;

      return matchesSearch && matchesStatus;
    })
    .sort((first, second) => {
      const firstDate = new Date(first.submittedAt || 0).getTime();
      const secondDate = new Date(second.submittedAt || 0).getTime();

      return sortOrder === "oldest" ? firstDate - secondDate : secondDate - firstDate;
    });

  const clearFilters = () => {
    setSearchQuery("");
    setSortOrder("newest");
  };

  const getLastUpdatedText = () => {
    if (!lastUpdated) return "";

    return `Updated at ${lastUpdated.toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    })}`;
  };

  return (
  <main className="customer-applications-page applications-redesign">

    <div className="financial-category-page applications-header">
      <ServiceCategoryHeader
        onBack={onBack}
        onOpenAnnouncements={onOpenAnnouncements}
        onOpenApplicationStatus={onOpenApplicationStatus}
      />
    </div>

    <div className="customer-applications-container">

        <section className="customer-applications-list">

          <div className="customer-applications-toolbar">
  <div>
    <h1>My Applications</h1>

    <p className="applications-subtitle">
      Track and manage your services.
    </p>
  </div>

  <button
    type="button"
    onClick={handleRefresh}
    disabled={loading}
    aria-label="Refresh applications"
    title="Refresh applications"
  >
    <RefreshCw
      size={21}
      className={loading ? "is-refreshing" : ""}
    />
  </button>
</div>

          <p className="customer-applications-updated" aria-live="polite">
            {loading ? "Refreshing applications and tracking updates…" : getLastUpdatedText()}
          </p>

          <div className="applications-type-tabs">

  <button
    type="button"
    className={`applications-type-tab ${
      statusFilter === "applied" ? "is-active" : ""
    }`}
    onClick={() => { tabSelected.current = true; setStatusFilter("applied"); }}
    aria-pressed={statusFilter === "applied"}
  >
    <div className="applications-tab-top">
      <PiClipboardTextDuotone size={30} />
      <strong>{loading ? "—" : appliedCount}</strong>
    </div>

    <span>Applied</span>
    <small>Track your applications</small>
  </button>

  <button
    type="button"
    className={`applications-type-tab ${
      statusFilter === "registered" ? "is-active" : ""
    }`}
    onClick={() => { tabSelected.current = true; setStatusFilter("registered"); }}
    aria-pressed={statusFilter === "registered"}
  >
    <div className="applications-tab-top">
      <PiFileCheckDuotone size={30} />
      <strong>{loading ? "—" : registeredCount}</strong>
    </div>

    <span>Registered</span>
    <small>Track service progress</small>
  </button>

</div>

          {!loading && !error && applications.length > 0 && (
            <div className="customer-applications-controls">
              <label className="customer-applications-search">
                <Search size={17} />
                <span className="sr-only">Search applications</span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search service or application ID"
                />
              </label>


              <label className="customer-applications-sort">
                Sort by
                <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            </div>
          )}

          {loading ? (
            <div className="customer-applications-loading" aria-busy="true">
              <LoadingSkeleton lines={4} />
            </div>
          ) : error ? (
            <div className="customer-applications-empty">
              <p>{error}</p>
              <button onClick={handleRefresh}>Try Again</button>
            </div>
          ) : applications.length === 0 ? (
            <EmptyState
              icon={<FileText size={29} />}
              title="No applications yet"
              description="Start with a service and your submitted applications will appear here."
              actionLabel="Explore services"
              onAction={onBrowseServices}
            />
          ) : filteredApplications.length === 0 ? (
  <EmptyState
    icon={
      statusFilter === "registered"
        ? <PiFileCheckDuotone size={40} />
        : <PiClipboardTextDuotone size={40} />
    }
    title={
      searchQuery.trim()
        ? "No matching applications"
        : statusFilter === "registered"
          ? serviceProcessingAvailable
            ? "No registered applications"
            : "Registration details unavailable"
          : "No pending applications"
    }
    description={
      searchQuery.trim()
        ? "Try a different search term."
        : statusFilter === "registered"
          ? serviceProcessingAvailable
            ? "Your registered services will appear here after registration."
            : "Refresh to retrieve your registration details."
          : "Explore our services to submit a new application."
    }
    actionLabel={
      searchQuery.trim()
        ? "Clear search"
        : statusFilter === "registered"
          ? "Refresh"
          : "Explore services"
    }
    onAction={
      searchQuery.trim()
        ? clearFilters
        : statusFilter === "registered"
          ? handleRefresh
          : onBrowseServices
    }
  />
          ) : (
            <div className="customer-applications-cards">
              {syncNotice && <p role="status">{syncNotice}</p>}
              

              {filteredApplications.map((application) => {
                const jaytrade = getJaytradeStatus(application);
const jaytradeData = jaytrade?.jaytrade;
const registration = registrations.find((entry) => entry.applicationId === application.applicationId);
const customerMoneyPayment = customerMoneyPayments.find((entry) => entry.applicationId === application.applicationId);
const serviceResult = servicesByPayment[customerMoneyPayment?.paymentReference];
const registeredService = serviceResult?.data?.applicationId === application.applicationId ? serviceResult.data : null;
const assignedExecutive = registeredService?.assignedExecutive;
const employee = registeredService ? assignedExecutive && {
  name: assignedExecutive.name, designation: assignedExecutive.designation,
  department: assignedExecutive.department, phone: assignedExecutive.business_phone,
} : jaytradeData?.assigned_employee;
const serviceProgress = registeredService?.customerProgress;
const offer = jaytradeData?.registration;
const progress = registrationProgress(application, jaytradeData, registration);
const customerStatus = jaytradeData?.customer_status;
const registrationLifecycle = customerMoneyPayment ? (
  registeredService
    ? { state: "COMPLETED", registeredAt: registeredService.registeredAt }
    : !serviceResult || serviceResult.unavailable ? { state: "UNAVAILABLE" } : { state: "NOT_COMPLETED" }
) : null;
const trackingUnavailable = application.leadSyncStatus === "SYNCED" && !jaytrade?.success && !registration;
const resolvedStatus = registeredService
  ? serviceProgress?.currentStageLabel ?? "Registration completed"
  : customerMoneyPayment?.currentPaymentStatus?.message ?? (trackingUnavailable
    ? "Tracking unavailable" : getResolvedStatus(application, jaytradeData, registration));
const registrationCompleted = registrationLifecycle?.state === "COMPLETED";
const trackingSteps = customerMoneyPayment
  ? [...APPLICATION_STEPS.slice(0, -1), registrationCompleted ? "Registration Completed" : "Registration payment"]
  : APPLICATION_STEPS;
const displayStep = registrationCompleted ? trackingSteps.length - 1 : progress.currentStep;
const stepComplete = (index) => registrationCompleted || index < progress.currentStep || (index === 4 && Boolean(registration));
const stepCurrent = (index) => !stepComplete(index) && index === progress.currentStep;
const serviceImage = serviceCatalog
  .flatMap((category) => category.services)
  .find((service) => service.name === application.service)
  ?.image;

                return (
                  <article
                    className="customer-application-card"
                    key={application.applicationId}
                  >
                    <div className="customer-application-card-top">

  <div className="customer-application-identity">

    <div className="customer-application-icon">
      {serviceImage ? (
        <img src={serviceImage} alt="" />
      ) : (
        <PiFileTextDuotone
          size={27}
          aria-hidden="true"
        />
      )}
    </div>

    <div className="customer-application-title">
      <h3>{application.service}</h3>

      <p className="customer-application-id">
        {application.applicationId}
      </p>
    </div>

  </div>

  <span
    className={`customer-application-status status-${resolvedStatus
      .toLowerCase()
      .replaceAll(" ", "-")}`}
  >
    {getStatusIcon(resolvedStatus)}
    {resolvedStatus}
  </span>

</div>

                    <div className="customer-application-meta">
                      <span>{registeredService ? "Registered" : "Submitted"}</span>
                      <strong>{formatDate(registeredService?.registeredAt ?? application.submittedAt)}</strong>
                    </div>

                    <div className="customer-application-meta">
                      <span>Requested Loan Amount</span>
                      <strong>{formatRequestedLoanAmount(application.requestedLoanAmountPaise)}</strong>
                    </div>

{progress.rejected && !registrationCompleted && (
  <p className="application-progress-note">
    This application was rejected.
  </p>
)}

                    

                    {registeredService ? <section className="customer-jaytrade-tracking application-journey application-journey-horizontal">
                      <div className="customer-jaytrade-heading"><Building2 size={18} aria-hidden="true" /><h4>Service journey</h4></div>
                      {serviceResult.unavailable && <p role="status">Showing the last verified service progress.</p>}
                      {serviceProgress?.status !== "available" && <p>Service milestones are unavailable.</p>}
                      {serviceProgress?.serviceStatus && <p>{({
                        NOT_STARTED: "Processing has not started", IN_PROGRESS: "Processing in progress",
                        ON_HOLD: "Processing on hold", AWAITING_CUSTOMER: "Awaiting your response",
                        REJECTED: "Processing stopped", COMPLETED: "Processing finished",
                      })[serviceProgress.serviceStatus] ?? "Progress requires review"}</p>}
                      {serviceProgress?.stages?.length > 0 && <div className="application-progress registered-service-journey"
                        style={{ "--stage-count": serviceProgress.stages.length }}>
                        {serviceProgress.stages.map((stage, index) => <div key={stage.id}
                          aria-current={stage.state === "current" ? "step" : undefined}
                          className={`application-progress-step ${stage.state === "completed" ? "is-complete" : stage.state === "current" ? "is-current" : ""}`}>
                          <div className="application-progress-marker">{stage.state === "completed" ? <CheckCircle2 size={15} aria-hidden="true" /> : index + 1}</div>
                          <div className="application-journey-step-copy"><strong>{stage.label}</strong>
                            <small>{stage.state === "completed" ? stage.completedAt ? formatDate(stage.completedAt) : "Completed"
                              : stage.state === "current" ? "Current stage" : "Upcoming"}</small></div>
                        </div>)}
                      </div>}
                      {serviceProgress?.requiredActions?.some((item) => item.action === "UPLOAD_OR_RESUBMIT") &&
                        <p>Upload or resubmit your required documents below.</p>}
                      {serviceProgress?.updates?.length > 0 && <details className="application-payment-metadata">
                        <summary>Service updates <ChevronDown size={16} aria-hidden="true" /></summary>
                        <ul>{serviceProgress.updates.map((update, index) => <li key={update.id ?? index}>
                          {update.message} · {formatDate(update.timestamp)}
                        </li>)}</ul>
                      </details>}
                    </section> : trackingUnavailable ? <p role="status">Application tracking is temporarily unavailable.</p> :
                    <div className="customer-jaytrade-tracking application-journey application-journey-horizontal">
                        <div className="customer-jaytrade-heading">
                          <Building2 size={18} aria-hidden="true" />
                          <h4>Application journey</h4>
                        </div>
                        <div className={`application-progress ${progress.rejected && !registrationCompleted ? "is-rejected" : ""}`}
                          aria-label={`Application progress: ${registrationCompleted ? "Registration Completed" : progress.rejected ? "Rejected" : trackingSteps[displayStep]}`}>
                          {trackingSteps.map((step, index) => {
                            const isComplete = stepComplete(index);
                            const isCurrent = stepCurrent(index);
                            return <div className={["application-progress-step", isComplete ? "is-complete" : "", isCurrent ? "is-current" : ""].filter(Boolean).join(" ")} key={step}>
                              <div className="application-progress-marker">
                                {isComplete ? <CheckCircle2 size={15} aria-hidden="true" /> : index + 1}
                              </div>
                              <div className="application-journey-step-copy">
                                <strong>{step}</strong>
                                <small>{isComplete ? "Completed" : isCurrent ? (progress.rejected ? "Rejected" : "Current stage") : "Upcoming"}</small>
                              </div>
                            </div>;
                          })}
                        </div>
                      </div>}

                    {registration ? <section className="registration-card" aria-label="Completed demo registration">
                      <strong>Registration completed · Demo</strong>
                      <RegistrationDetails id={registration.applicationId} offer={registration} />
                      <p>Registered on {formatDate(registration.acceptedAt)}</p>
                      <p>Payment reference {registration.reference}</p>
                      {!registration.syncedAt && <p>Payment confirmed. Jaytrade synchronization is pending.</p>}
                      <RegistrationReceipt record={registration} />
                      {!registration.syncedAt && !serviceProcessingAvailable && <button type="button" disabled={Boolean(syncing)} onClick={() => retrySync(application.applicationId)}>Retry Jaytrade sync</button>}
                    </section> : customerMoneyPayment ? <>
                      <details className={`application-payment-summary application-payment-disclosure ${registrationCompleted ? "is-registration-completed" : ""}`} aria-label="Registration payment details">
                        <summary className="application-payment-disclosure-heading">
                          <span className="application-payment-symbol">
                            {registrationCompleted ? <CheckCircle2 size={24} aria-hidden="true" /> : <FileText size={22} aria-hidden="true" />}
                          </span>
                          <span className="application-payment-disclosure-copy">
                            <strong>{registrationCompleted ? "Registration completed" : customerMoneyPayment.currentPaymentStatus?.message ?? "Current payment status unavailable"}</strong>
                            <span className="application-payment-disclosure-amount">{formatPaise(customerMoneyPayment.amountPaise)}</span>
                            {registrationLifecycle?.state === "UNAVAILABLE" && (
                              <small>Registration status could not be refreshed.</small>
                            )}
                          </span>
                          <ChevronDown className="application-payment-disclosure-chevron" size={18} aria-hidden="true" />
                        </summary>
                        <div className="application-payment-disclosure-body">
                          <div className="application-payment-status-copy">
                            <RegistrationPaymentStatus paymentStatus={customerMoneyPayment.currentPaymentStatus} registrationLifecycle={registrationLifecycle} />
                          </div>
                        <details className="application-payment-metadata">
                          <summary>Payment details <ChevronDown size={16} aria-hidden="true" /></summary>
                          <RegistrationDetails id={customerMoneyPayment.applicationId} offer={customerMoneyPayment} />
                          <dl className="registration-details">
                            <div><dt>Payment reference</dt><dd>{customerMoneyPayment.paymentReference}</dd></div>
                            <div><dt>Recorded on</dt><dd>{formatDate(customerMoneyPayment.createdAt)}</dd></div>
                            <div><dt>Balance after payment</dt><dd>{formatPaise(customerMoneyPayment.balanceAfterPaise)}</dd></div>
                          </dl>
                        </details>
                        {typeof customerMoneyPayment.paymentReference === "string" && customerMoneyPayment.paymentReference &&
                          <button className="application-payment-ack" type="button" onClick={() => onViewPaymentAcknowledgement?.(customerMoneyPayment.paymentReference)}>
                            <FileText size={18} aria-hidden="true" />
                            <span>Payment acknowledgement</span>
                            <ChevronRight size={17} aria-hidden="true" />
                          </button>}
                        </div>
                      </details>
                      {registrationCompleted && <div className="application-service-documents">
                        <CustomerRegisteredServiceDocuments
                          key={`${customerMoneyPayment.applicationId}:${customerMoneyPayment.paymentReference}`}
                          applicationId={customerMoneyPayment.applicationId}
                          paymentReference={customerMoneyPayment.paymentReference}
                          result={registeredService}
                          error={serviceResult.unavailable ? "Showing the last verified document requests." : ""}
                          refresh={fetchApplications}
                        />
                        {serviceProgress?.serviceStatus === "COMPLETED" && <FinalServiceBill key={customerMoneyPayment.paymentReference}
                          applicationId={customerMoneyPayment.applicationId}
                          paymentReference={customerMoneyPayment.paymentReference}
                          onOpenWallet={onOpenWallet} />}
                      </div>}
                    </> : offer?.eligible === true && !progress.rejected && (
                      offer.customer_money_payment_available === true && paymentStatusAvailable ? (
                        <RegisterApplication id={application.applicationId} offer={offer} onPay={onPay} onAddMoney={onAddMoney} />
                      ) : (
                        <section className="registration-card" aria-label="Registration details">
                          <strong>Register My Application</strong>
                          {Number.isInteger(offer.amount_paise) && <p>Registration charge {formatPaise(offer.amount_paise)}</p>}
                          <p>Registration payment is available only in guarded synthetic development.</p>
                        </section>
                      )
                    )}                    {registration && serviceProcessingAvailable && <ServiceProgress applicationId={application.applicationId} />}
                    {registration && billDeliveryAvailable && <CompanyBills applicationId={application.applicationId}
                      targetBillId={targetId === application.applicationId ? targetBillId : null} />}
                    {jaytrade?.stale && <p role="status">Showing the last verified application details.</p>}
                    <div className="customer-jaytrade-tracking application-journey application-executive-details">
                        {application.leadSyncStatus !== "SYNCED" ? (
                          <p className="customer-jaytrade-message">Your application is waiting to be transferred to Jaytrade.</p>
                        ) : refreshingStatuses && !jaytrade && !registeredService ? (
                          <p className="customer-jaytrade-message" role="status">Fetching the latest application status…</p>
                        ) : jaytrade?.success === false && !registeredService ? (
                          <p className="customer-jaytrade-message" role="alert">{jaytrade.message || "Unable to retrieve status."}</p>
                        ) : !jaytrade?.synced ? (
                          <p className="customer-jaytrade-message">Your application has not yet been transferred to Jaytrade.</p>
                        ) : (
                          <>
                            <div className="customer-jaytrade-employee application-executive-card">
                              {employee ? <>
                                <div className="application-executive-label">Your assigned executive</div>
                                <div className="application-executive-profile">
                                  <span className="application-executive-avatar"><UserRound size={22} aria-hidden="true" /></span>
                                  <div>
                                    <strong>{employee.name || "Assigned employee"}</strong>
                                    <small>{[employee.designation, registeredService ? employee.department : jaytradeData?.department].filter(Boolean).join(" · ") || "Department not specified"}</small>
                                  </div>
                                </div>
                                {(employee.phone || employee.email) && <div className="application-executive-contact">
                                  {employee.phone && <a href={`tel:${employee.phone}`}><Phone size={15} aria-hidden="true" /> {employee.phone}</a>}
                                  {employee.email && <a href={`mailto:${employee.email}`}><span>Email:</span> {employee.email}</a>}
                                </div>}
                                {!progress.rejected && <p className="application-executive-note">{registrationCompleted
                                  ? "Your registration is complete. Your executive will assist you with the next steps."
                                  : customerStatus === "Customer Follow-up"
                                    ? "Your application is being handled by our team."
                                    : "Your assigned executive will assist you with your application."}</p>}
                              </> : <div className="customer-jaytrade-waiting">
                                <BriefcaseBusiness size={20} aria-hidden="true" />
                                <div><strong>Waiting for employee assignment</strong><p>Your application has reached the department. An employee will be assigned to handle your request.</p></div>
                              </div>}
                            </div>
                          </>
                        )}
                        {!registeredService && <details className="application-journey-extra">
                          <summary>Additional tracking details <ChevronDown size={16} aria-hidden="true" /></summary>
                          <div className="customer-application-meta"><span>Applicant</span><strong>{application.fullName}</strong></div>
                          <div className="customer-application-sync"><span>Jaytrade transfer</span><strong>{application.leadSyncStatus === "SYNCED" ? "Transferred successfully" : "Awaiting transfer"}</strong></div>
                          {jaytrade?.synced && jaytrade?.success !== false && <>
                            <div className="customer-jaytrade-detail"><span>Internal status</span><strong>{jaytradeData?.status || "Processing"}</strong></div>
                            <div className="customer-jaytrade-detail"><span>Department</span><strong>{jaytradeData?.department || "Not assigned yet"}</strong></div>
                          </>}
                        </details>}
                      </div>

                  </article>
                );
              })}

            </div>
          )}

        </section>
      </div>

    </main>
  );
}

export default CustomerApplications;
