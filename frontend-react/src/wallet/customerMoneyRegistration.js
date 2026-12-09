import API_BASE_URL from "../config/api";

export const registrationPaymentPath = (applicationId) =>
  `${API_BASE_URL}/api/customer-money/registration-payments/${encodeURIComponent(applicationId)}`;

export async function registrationPaymentRequest(path, { body, signal, idempotencyKey } = {}) {
  const response = await fetch(path, {
    credentials: "include",
    signal,
    ...(body !== undefined ? {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message ?? "Registration payment is unavailable."), { status: response.status });
  return data;
}
