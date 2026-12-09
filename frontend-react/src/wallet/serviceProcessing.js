import API_BASE_URL from "../config/api";

export async function serviceProcessingRequest(path, { signal, file, submissionVersion, json } = {}) {
  const response = await fetch(API_BASE_URL + "/api/service-processing" + path, {
    credentials: "include",
    signal,
    ...(json && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }),
    ...(file && {
      method: "POST",
      headers: {
        "Content-Type": file.type,
        "X-Indipay-Service-Document": "1",
        "X-Document-Name": encodeURIComponent(file.name),
        "X-Document-Version": String(submissionVersion),
      },
      body: file,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(
    new Error(data.message ?? "Service processing is currently unavailable."), { status: response.status },
  );
  return data;
}

export async function customerMoneyServiceRequest(applicationId, paymentReference, {
  signal, file, documentId, submissionVersion,
} = {}) {
  const base = API_BASE_URL + "/api/service-processing/customer-money/" +
    encodeURIComponent(applicationId) + "/" + encodeURIComponent(paymentReference);
  const path = documentId ? base + "/documents/" + encodeURIComponent(documentId) : base;
  const response = await fetch(path, {
    credentials: "include",
    signal,
    ...(file && {
      method: "POST",
      headers: {
        "Content-Type": file.type,
        "X-Indipay-Service-Document": "1",
        "X-Document-Name": encodeURIComponent(file.name),
        "X-Document-Version": String(submissionVersion),
      },
      body: file,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(
    new Error(data.message ?? (response.status === 401
      ? "Your session has expired. Sign in and reopen this application."
      : "Service documents are temporarily unavailable.")), { status: response.status },
  );
  if (data.applicationId !== applicationId || !Array.isArray(data.documents)) {
    throw new Error("Service document information could not be verified.");
  }
  return data;
}
