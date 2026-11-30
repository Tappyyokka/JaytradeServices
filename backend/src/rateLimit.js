const { createHmac } = require("node:crypto");
const prisma = require("./config/prisma");

function rateLimit({ limit, windowMs, key = (req) => req.ip }) {
    if (!Number.isInteger(limit) || limit < 1 || !Number.isFinite(windowMs) || windowMs < 1) {
        throw new TypeError("Rate-limit threshold and window must be positive.");
    }
    const namespace = createHmac("sha256", process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET || "")
        .update(`${limit}:${windowMs}`).digest("hex").slice(0, 16);

    return async (req, res, next) => {
        const identity = key(req);
        if (identity == null || identity === "") return next();
        try {
            const digest = createHmac("sha256", process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET || "")
                .update(`${namespace}:${String(identity)}`).digest("hex");
            const now = new Date();
            const end = new Date(now.getTime() + windowMs);
            const [bucket] = await prisma.$queryRaw`
                INSERT INTO "RateLimitCounter" ("key", "count", "windowEndsAt", "updatedAt")
                VALUES (${digest}, 1, ${end}, ${now})
                ON CONFLICT ("key") DO UPDATE SET
                    "count" = CASE WHEN "RateLimitCounter"."windowEndsAt" <= ${now}
                        THEN 1 ELSE "RateLimitCounter"."count" + 1 END,
                    "windowEndsAt" = CASE WHEN "RateLimitCounter"."windowEndsAt" <= ${now}
                        THEN ${end} ELSE "RateLimitCounter"."windowEndsAt" END,
                    "updatedAt" = ${now}
                RETURNING "count", "windowEndsAt"
            `;
            if (bucket.count > limit) {
                res.set("Retry-After", String(Math.max(1, Math.ceil((bucket.windowEndsAt.getTime() - now.getTime()) / 1000))));
                return res.status(429).json({ success: false, message: "Too many requests. Try again shortly." });
            }
            next();
        } catch (error) {
            console.error("Shared rate-limit check failed:", error.code || error.name);
            return res.status(503).json({ success: false, message: "Service temporarily unavailable. Please try again." });
        }
    };
}

module.exports = rateLimit;
