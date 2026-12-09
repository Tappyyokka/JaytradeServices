import API_BASE_URL from "./api";

export default async function marketplaceRequest(path, method = "GET", body) {
  if (!API_BASE_URL) {
    throw new Error("Superstore API is not configured. Set VITE_API_URL to the backend URL and rebuild the frontend.");
  }
  let shoppingCsrf;
  if (path.startsWith("/shopping-state/") && !["GET", "HEAD"].includes(method.toUpperCase())) {
    const tokenResponse = await fetch(`${API_BASE_URL}/api/auth/csrf`, { credentials: "include", cache: "no-store" });
    if (!tokenResponse.ok) throw Object.assign(new Error("Refresh your session and try again."), { status: tokenResponse.status });
    shoppingCsrf = (await tokenResponse.json()).csrfToken;
    if (typeof shoppingCsrf !== "string" || !shoppingCsrf) throw new Error("Shopping security token unavailable.");
  }
  const response = await fetch(`${API_BASE_URL}/api/marketplace${path}`, {
    method,
    credentials: "include",
    headers: {
      "X-Indipay-Marketplace": "1",
      ...(shoppingCsrf ? { "X-CSRF-Token": shoppingCsrf } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    if (response.status === 404) {
      throw new Error("The running backend does not expose this Superstore endpoint. Restart or deploy the latest backend.");
    }
    throw new Error(`Superstore API returned an unexpected response (HTTP ${response.status}). Check that VITE_API_URL points to the backend.`);
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || "Superstore request failed."), { status: response.status, code: result.code });
  return result;
}
