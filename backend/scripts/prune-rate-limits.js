require("dotenv").config();
const prisma = require("../src/config/prisma");

async function main() {
    let removed = 0;
    while (true) {
        const batch = await prisma.$executeRaw`
            DELETE FROM "RateLimitCounter" WHERE "key" IN (
                SELECT "key" FROM "RateLimitCounter"
                WHERE "windowEndsAt" < NOW() - INTERVAL '1 day'
                ORDER BY "windowEndsAt" LIMIT 1000 FOR UPDATE SKIP LOCKED
            )
        `;
        removed += Number(batch);
        if (batch < 1000) break;
    }
    console.log(`Pruned ${removed} expired rate-limit counters.`);
}

main().catch((error) => {
    console.error("Rate-limit cleanup failed:", error.code || error.name);
    process.exitCode = 1;
}).finally(() => prisma.$disconnect());
