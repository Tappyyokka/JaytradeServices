import API_BASE_URL from "../config/api";

const nativeFetch = window.fetch.bind(window);
const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

async function csrfToken(path) {
  const response = await nativeFetch(`${API_BASE_URL}/api/auth/${path}`, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error(`Security token request failed (${response.status}).`);
  const payload = await response.json();
  return payload.csrfToken;
}

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, window.location.href);
  const method = (init.method || (typeof input !== "string" && input.method) || "GET").toUpperCase();
  if (url.origin !== new URL(API_BASE_URL || window.location.origin, window.location.href).origin || !url.pathname.startsWith("/api/") || !unsafeMethods.has(method)) {
    return nativeFetch(input, init);
  }
  const authEndpoint = url.pathname === "/api/auth/login" || url.pathname === "/api/auth/register";
  try {
    const token = await csrfToken(authEndpoint ? "csrf-preauth" : "csrf");
    const headers = new Headers(typeof input !== "string" ? input.headers : undefined);
    new Headers(init.headers || {}).forEach((value, key) => headers.set(key, value));
    headers.set("X-CSRF-Token", token);
    const response = await nativeFetch(input, { ...init, headers, credentials: "include" });
    return response;
  } catch (error) {
    return new Response(JSON.stringify({ success: false, message: error.message || "Security check failed. Refresh and try again." }), {
      status: 503, headers: { "Content-Type": "application/json" },
    });
  }
};
