const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("dotenv");
const env = parse(fs.readFileSync(path.join(__dirname, "../.env.phase2.local")));
const url = new URL(env.INDIPAY_DEMO_DATABASE_URL);

if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/indipay_registration_phase2" || url.username !== "indipay_phase2_app") {
    throw new Error("Unexpected isolated database target.");
}
process.env.DATABASE_URL = url.href;
process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION = env.INDIPAY_REGISTRATION_DEMO_ISOLATION;

const prisma = require("../src/config/prisma");
const { registrationDemoIsolationMatches } = require("../src/registrationDemoIsolation");

(async () => {
    if (!(await registrationDemoIsolationMatches(prisma))) throw new Error("Isolation attestation failed.");
    const [identity] = await prisma.$queryRaw`SELECT current_database() AS name, session_user AS role`;
    const migrations = await prisma.$queryRaw`SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at DESC LIMIT 2`;
    console.log(JSON.stringify({ database: identity.name, role: identity.role,
        migrations: migrations.map((row) => ({ name: row.migration_name, applied: Boolean(row.finished_at) })) }));
})().catch((error) => {
    console.error("Isolated database inspection failed:", error.code || error.message);
    process.exitCode = 1;
}).finally(() => prisma.$disconnect());
