const test = require("node:test");
const assert = require("node:assert/strict");

const { allowedOriginsFromEnvironment, sessionCookieOptionsFromEnvironment } = require("../src/httpSecurityConfig");

test("production CORS origins do not include the local development frontend", () => {
    const origins = allowedOriginsFromEnvironment({
        NODE_ENV: "production",
        FRONTEND_URL: "https://indipay.example.test/",
    });

    assert.deepEqual([...origins], ["https://indipay.example.test"]);
    assert.equal(origins.has("http://localhost:5173"), false);
});

test("Render production marker also excludes development origins", () => {
    const origins = allowedOriginsFromEnvironment({
        RENDER: "true",
        FRONTEND_URL: "https://indipay.example.test",
    });
    const cookie = sessionCookieOptionsFromEnvironment({ RENDER: "true" });

    assert.equal(origins.has("http://localhost:5173"), false);
    assert.equal(cookie.secure, true);
    assert.equal(cookie.sameSite, "none");
});

test("development CORS retains the local frontend and configured frontend origin", () => {
    const origins = allowedOriginsFromEnvironment({
        NODE_ENV: "development",
        FRONTEND_URL: "http://localhost:4173/",
    });

    assert.equal(origins.has("http://localhost:5173"), true);
    assert.equal(origins.has("http://localhost:4173"), true);
});

test("production session cookies are HTTP-only, secure, and cross-site compatible", () => {
    assert.deepEqual(sessionCookieOptionsFromEnvironment({ NODE_ENV: "production" }), {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: "/",
    });
});

test("local session cookies remain compatible with the HTTP development server", () => {
    const options = sessionCookieOptionsFromEnvironment({ NODE_ENV: "development" });
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, false);
    assert.equal(options.sameSite, "lax");
});
