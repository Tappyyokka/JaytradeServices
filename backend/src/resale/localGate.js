"use strict";
const allowed = new Map([["indipay", "postgres"], ["indipay_registration_phase2", "indipay_phase2_app"]]);
function configuredTarget(env, flag = "RESALE_LOCAL_ENABLED") {
    if (env[flag] !== "1" || env.NODE_ENV !== "development" || env.RENDER || env.VERCEL || env.FLY_APP_NAME) return null;
    try {
        const u = new URL(env.DATABASE_URL);
        const db = u.pathname.slice(1), role = allowed.get(db);
        if (!role || !["postgres:", "postgresql:"].includes(u.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) || (u.port && u.port !== "5432") || decodeURIComponent(u.username) !== role || [...u.searchParams.keys()].some(k => !["sslmode", "schema", "application_name"].includes(k)) || u.searchParams.getAll("schema").some(s => s !== "public")) return null;
        return { db, role };
    } catch { return null; }
}
function identityMatches(target, row) { return Boolean(target && row && row.db === target.db && row.role === target.role && row.session_role === target.role && ["::1", "127.0.0.1"].includes(row.address) && row.port === 5432); }
module.exports = { configuredTarget, identityMatches };
