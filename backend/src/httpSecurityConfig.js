const LOCAL_DEVELOPMENT_ORIGIN = "http://localhost:5173";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isProductionEnvironment(env = process.env) {
    return env.NODE_ENV === "production" || Boolean(env.RENDER);
}

function allowedOriginsFromEnvironment(env = process.env) {
    const origins = [];
    if (!isProductionEnvironment(env)) origins.push(LOCAL_DEVELOPMENT_ORIGIN);
    const frontendUrl = typeof env.FRONTEND_URL === "string" ? env.FRONTEND_URL.trim() : "";
    if (frontendUrl) origins.push(frontendUrl.replace(/\/+$/, ""));
    return new Set(origins);
}

function sessionCookieOptionsFromEnvironment(env = process.env) {
    const isProduction = isProductionEnvironment(env);
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        maxAge: SESSION_TTL_MS,
        path: "/",
    };
}

module.exports = { allowedOriginsFromEnvironment, sessionCookieOptionsFromEnvironment };
