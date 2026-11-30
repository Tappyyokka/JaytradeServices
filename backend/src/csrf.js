const jwt = require("jsonwebtoken");
const prisma = require("./config/prisma");

const unsafe = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const COOKIE = "indipay_token";
function issuePreauth() {
    return jwt.sign({ purpose: "csrf-preauth" }, process.env.JWT_SECRET, { expiresIn: "10m", algorithm: "HS256" });
}
function issueSessionToken(sid) {
    return jwt.sign({ purpose: "csrf", sid }, process.env.JWT_SECRET, { expiresIn: "7d", algorithm: "HS256" });
}
async function protectMutation(req, res, next, allowedOrigins) {
    if (!unsafe.has(req.method) || !req.originalUrl.startsWith("/api/")) return next();
    const origin = req.get("Origin");
    if (!origin || !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
        return res.status(403).json({ success: false, message: "Request origin is not allowed." });
    }
    const supplied = req.get("X-CSRF-Token");
    const token = req.cookies?.[COOKIE];
    try {
        if (!token) {
            const claims = jwt.verify(supplied || "", process.env.JWT_SECRET, { algorithms: ["HS256"] });
            if (claims.purpose !== "csrf-preauth") throw new Error("invalid pre-auth token");
            return next();
        }
        const auth = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        const csrf = jwt.verify(supplied || "", process.env.JWT_SECRET, { algorithms: ["HS256"] });
        if (csrf.purpose !== "csrf" || csrf.sid !== auth.sid) throw new Error("mismatched token");
        const session = await prisma.authSession.findUnique({ where: { id: auth.sid }, select: { userId: true, expiresAt: true, revokedAt: true } });
        if (!session || session.userId !== auth.userId) {
            return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
        }
        // Idempotent logout may clear the stale cookie again; it cannot authorize any
        // other mutation after revocation or expiry.
        const repeatLogout = req.originalUrl.split("?")[0] === "/api/auth/logout";
        if ((session.revokedAt || session.expiresAt <= new Date()) && !repeatLogout) {
            return res.status(401).json({ success: false, message: "Your session has expired. Please log in again." });
        }
        return next();
    } catch (error) {
        if (error.code) {
            console.error("CSRF session check failed:", error.code);
            return res.status(503).json({ success: false, message: "Security check temporarily unavailable." });
        }
        return res.status(403).json({ success: false, message: "Security token is missing or invalid. Refresh and try again." });
    }
}

module.exports = { issuePreauth, issueSessionToken, protectMutation };
