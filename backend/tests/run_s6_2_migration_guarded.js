"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("dotenv");
const { inspect, target, prisma, SHOPPING, MERCHANT, BRANDING } = require("./run_s6_migration_guarded");
async function main() {
    const args = process.argv.slice(2);
    if (new Set(args).size !== args.length || args.some(a => !["--normal-local", "--isolated", "--apply"].includes(a)) || args.includes("--normal-local") === args.includes("--isolated")) throw new Error("Specify exactly one target: --normal-local or --isolated; optionally --apply.");
    const normal = args.includes("--normal-local");
    if (!normal && process.env.S6_ISOLATED_TEST_AUTHORIZED !== "1") throw new Error("Explicit isolated authorization required.");
    const file = parse(fs.readFileSync(path.join(__dirname, "..", normal ? ".env" : ".env.phase2.local")));
    const env = {...file, ...process.env};
    if (["RENDER", "VERCEL", "FLY_APP_NAME", "AWS_EXECUTION_ENV", "K_SERVICE"].some(k => env[k] || file[k]) || [env.NODE_ENV, file.NODE_ENV].includes("production")) throw new Error("Production/cloud runtime refused.");
    const settings = target(normal);
    if (normal && env.NODE_ENV !== "development") throw new Error("Local development configuration required.");
    if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== settings.connectionString) throw new Error("Conflicting process DATABASE_URL.");
    if (!fs.existsSync(path.join(__dirname, "..", "prisma", "migrations", SHOPPING, "migration.sql"))) throw new Error("S6.2 migration missing.");
    const before = await inspect(settings);
    if (fs.existsSync(path.join(__dirname, "..", "prisma", "migrations", MERCHANT))) {
        if (args.includes("--apply")) throw new Error("Use run_s6_3_migration_guarded.js for the current migration chain.");
        if ([MERCHANT, BRANDING].includes(before.revision)) { console.log("Read-only: S6.2 already applied; S6.3 also applied."); return; }
    }
    if (!["20261208140000_resale_listing_foundation", SHOPPING].includes(before.revision)) throw new Error("S6 prerequisite missing.");
    if (!args.includes("--apply")) { console.log(before.revision === SHOPPING ? "Read-only: already applied." : "Read-only: pending " + SHOPPING); return; }
    if (before.revision !== SHOPPING) prisma(settings, "migrate", "deploy");
    const after = await inspect(settings);
    if (after.revision !== SHOPPING || JSON.stringify(after.financial) !== JSON.stringify(before.financial)) throw new Error("Post-migration revision or financial evidence mismatch.");
    prisma(settings, "generate");
    prisma(settings, "migrate", "status");
    prisma(settings, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
    console.log("S6.2 migration and financial counts verified.");
}
main().catch(e => { console.error(e.code || e.message); process.exitCode = 1; });
