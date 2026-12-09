import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, FileText, FolderOpen, RefreshCw, UploadCloud } from "lucide-react";
import { customerMoneyServiceRequest } from "../wallet/serviceProcessing";
import "./CustomerRegisteredServiceDocuments.css";

const statusLabels = {
  requested: "Requested",
  uploaded: "Submitted for review",
  under_review: "Under review",
  verified: "Verified",
  rejected: "Rejected",
  resubmission_required: "Resubmission required",
};

function dateTime(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function DocumentStatus({ status }) {
  const tone = status === "verified" ? "verified" :
    ["rejected", "resubmission_required"].includes(status) ? "attention" :
    ["requested", "uploaded", "under_review"].includes(status) ? "pending" : "neutral";
  const Icon = tone === "verified" ? CheckCircle2 : tone === "attention" ? AlertCircle : Clock3;
  return <span className={`registered-document-status is-${tone}`}>
    <Icon size={14} aria-hidden="true" />{statusLabels[status] ?? "Status unavailable"}
  </span>;
}

export default function CustomerRegisteredServiceDocuments({ applicationId, paymentReference, result, error, refresh }) {
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState("");
  const [notice, setNotice] = useState("");
  const uploadRequest = useRef(null);
  useEffect(() => () => uploadRequest.current?.abort(), []);

  async function submit(event, document) {
    event.preventDefault();
    if (uploadRequest.current) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("document");
    if (!file?.size || file.size > 4 * 1024 * 1024 ||
        !["application/pdf", "image/png", "image/jpeg"].includes(file.type)) {
      setNotice("Choose a valid PDF, PNG or JPEG up to 4 MB.");
      return;
    }
    setUploading(document.id);
    setNotice("");
    const controller = new AbortController();
    uploadRequest.current = controller;
    try {
      await customerMoneyServiceRequest(applicationId, paymentReference, {
        file, documentId: document.id, submissionVersion: document.submissionVersion, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      form.reset();
      setNotice("Document submitted for employee review.");
      await refresh();
    } catch (failure) {
      if (!controller.signal.aborted) setNotice(failure.status === 401
        ? "Your session expired. Sign in again, then reopen this application."
        : failure.message);
    } finally {
      uploadRequest.current = null;
      if (!controller.signal.aborted) setUploading("");
    }
  }

  async function refreshDocuments() {
    setNotice("");
    setLoading(true);
    try { await refresh(); }
    finally { setLoading(false); }
  }

  return <section className="registered-documents" aria-label="Registered service documents" aria-busy={loading}>
    <header className="registered-documents-heading">
      <span className="registered-documents-heading-icon"><FileText size={20} aria-hidden="true" /></span>
      <div className="registered-documents-heading-copy">
        <h3>Service documents</h3>
        <p>Manage your requested documents.</p>
      </div>
      <button type="button" className="registered-documents-refresh" aria-label="Refresh document requests" title="Refresh" disabled={loading || Boolean(uploading)} onClick={refreshDocuments}>
        <RefreshCw size={18} className={loading ? "is-spinning" : ""} aria-hidden="true" />
      </button>
    </header>
    {loading && <div className="registered-documents-state" role="status">
      <RefreshCw size={24} className="is-spinning" aria-hidden="true" />
      <p>Loading document requests…</p>
    </div>}
    {error && <div className="registered-documents-state is-error" role="alert">
      <AlertCircle size={28} aria-hidden="true" />
      <strong>Documents unavailable</strong>
      <p className="registered-documents-error">{error}</p>
    </div>}
    {result && <>
      <p className="registered-documents-service">{result.service} · {result.applicationId}</p>
      {result.documents.length === 0 ? <div className="registered-documents-state is-empty">
        <FolderOpen size={32} aria-hidden="true" />
        <strong>No documents requested yet</strong>
        <p>No documents have been requested for this service yet. Your executive’s requests will appear here.</p>
      </div> : <>
        <div className="registered-documents-count"><span>{result.documents.length} document{result.documents.length === 1 ? "" : "s"} requested</span><strong>{result.documents.filter((item) => item.status === "verified").length} verified</strong></div>
        <div className="registered-documents-list">
          {result.documents.map((document) => <article className="registered-document-request" key={document.id}>
            <div className="registered-document-title">
              <span className="registered-document-file-icon"><FileText size={19} aria-hidden="true" /></span>
              <div className="registered-document-title-copy">
                <h4>{document.label}</h4>
                <span className="registered-document-requirement">{document.required ? "Required" : "Optional"}</span>
              </div>
            </div>
            <DocumentStatus status={document.status} />
            {(dateTime(document.uploadedAt) || dateTime(document.reviewedAt)) && <dl className="registered-document-dates">
              {dateTime(document.uploadedAt) && <div><dt>Submitted</dt><dd>{dateTime(document.uploadedAt)}</dd></div>}
              {dateTime(document.reviewedAt) && <div><dt>Reviewed</dt><dd>{dateTime(document.reviewedAt)}</dd></div>}
            </dl>}
            {document.reason && <div className="registered-document-reason"><AlertCircle size={16} aria-hidden="true" /><p>{document.reason}</p></div>}
            {!error && document.canUpload && <form className="registered-document-upload" onSubmit={(event) => submit(event, document)}>
              <label>
                <span><UploadCloud size={17} aria-hidden="true" /> Choose a file</span>
                <input type="file" name="document" accept="application/pdf,image/png,image/jpeg" required disabled={Boolean(uploading)} />
                <small>PDF, PNG or JPEG · Up to 4 MB</small>
              </label>
              <button type="submit" disabled={Boolean(uploading)}>
                {uploading === document.id ? "Submitting…" : document.status === "requested" ? "Submit document" : "Resubmit document"}
              </button>
            </form>}
          </article>)}
        </div>
        <p className="registered-documents-note">Uploaded documents are reviewed by your executive before verification.</p>
      </>}
    </>}
    {notice && <p className="registered-documents-notice" role="status">{notice}</p>}
  </section>;
}
