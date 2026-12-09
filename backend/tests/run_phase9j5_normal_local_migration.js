"use strict";

// Operator-only migration guard. Read-only unless --apply is supplied.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const ROOT = path.resolve(__dirname, "..");
const DATABASE = "indipay";
const ROLE = "postgres";
const PORT = 5432;
const MIGRATION = "20261207190000_customer_money_final_service_payment_exercise";
const APPLY = process.argv.includes("--apply");
const LOOPBACK = new Set(["127.0.0.1", "::1"]);

function refuse(message) { throw new Error(`Phase 9J.5 normal-local migration guard refused: ${message}`); }

function configuredUrl() {
    if (process.env.NODE_ENV === "production" || process.env.RENDER) refuse("production runtime is active.");
    const envPath = path.join(ROOT, ".env");
    if (!fs.existsSync(envPath)) refuse("backend .env is missing.");
    const value = parse(fs.readFileSync(envPath)).DATABASE_URL;
    let url;
    try { url = new URL(value); } catch { refuse("configured database URL is missing or malformed."); }
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!url.protocol.startsWith("postgres") || url.pathname !== `/${DATABASE}` ||
        decodeURIComponent(url.username) !== ROLE || !["localhost", ...LOOPBACK].includes(host) ||
        (url.port && Number(url.port) !== PORT)) refuse("configured URL is not loopback indipay:5432 as postgres.");
    return value;
}

async function inspect(connectionString) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS db,
          inet_server_addr()::text AS address, inet_server_port() AS port,
          current_user AS current_role, session_user AS session_role`);
        const address = (identity.address || "").split("/")[0].replace(/^::ffff:/, "");
        if (identity.db !== DATABASE || identity.current_role !== ROLE || identity.session_role !== ROLE ||
            identity.port !== PORT || !LOOPBACK.has(address)) refuse("connected database identity differs from the exact approved target.");
        const dirs = fs.readdirSync(path.join(ROOT, "prisma", "migrations"), { withFileTypes: true })
            .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        if (dirs.length !== 32 || dirs.at(-1) !== MIGRATION) refuse("migration directory chain is not 31 existing migrations followed by the authorized 9J.5 migration.");
        const history = await client.query(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name`);
        const applied = history.rows.filter((row) => row.finished_at && !row.rolled_back_at).map((row) => row.migration_name);
        if (![31, 32].includes(applied.length) || applied.some((name, index) => name !== dirs[index]) ||
            history.rows.some((row) => !row.finished_at && !row.rolled_back_at)) refuse("current migration history is unexpected or incomplete.");
        const isApplied = applied.length === 32;
        const objects = await client.query(`SELECT to_regclass('"CustomerMoneyFinalServicePaymentExercise"') IS NOT NULL AS payment,
          to_regclass('"CustomerMoneyFinalServicePaymentOutbox"') IS NOT NULL AS outbox,
          to_regclass('"CustomerMoneyFinalServicePaymentAudit"') IS NOT NULL AS audit`);
        if (Object.values(objects.rows[0]).some((value) => value !== isApplied)) refuse("migration history and schema objects disagree.");
        const { rows: [snapshot] } = await client.query(`SELECT
          (SELECT count(*)::text FROM "CustomerMoneyAccount") AS accounts,
          (SELECT coalesce(sum("balancePaise"),0)::text FROM "CustomerMoneyAccount") AS balance,
          (SELECT count(*)::text FROM "CustomerMoneyLedgerEntry") AS ledger,
          (SELECT count(*)::text FROM "CustomerMoneyRegistrationPayment") AS registration_payments`);
        console.log(`Verified configured and connected database ${DATABASE} at ${address}:${PORT}, current/session role postgres/postgres; credentials masked; applied migrations=${applied.length}.`);
        return { isApplied, snapshot };
    } finally { await client.end(); }
}

function prisma(connectionString, ...args) {
    const result = spawnSync(process.execPath, [path.join(ROOT, "node_modules/prisma/build/index.js"),
        ...args, "--config", "prisma7.config.ts"], { cwd: ROOT, stdio: "inherit", env: {
            ...process.env, DATABASE_URL: connectionString, NODE_ENV: "development", MANUAL_FINANCIAL_TEST_MODE: "0",
            INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "0", CUSTOMER_MONEY_FINAL_SERVICE_PAYMENT_LIVE: "0",
        } });
    if (result.status !== 0) refuse(`Prisma ${args[0]} failed.`);
}

async function main() {
    const connectionString = configuredUrl();
    const before = await inspect(connectionString);
    if (before.isApplied) {
        console.log("Phase 9J.5 migration is already applied.");
        prisma(connectionString, "migrate", "status");
        prisma(connectionString, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
        return;
    }
    if (!APPLY) {
        console.log(`Read-only verification complete. Pending ${MIGRATION}; no migration was run. Re-run with --apply only when the operator is ready.`);
        return;
    }
    prisma(connectionString, "migrate", "deploy");
    const after = await inspect(connectionString);
    if (!after.isApplied || JSON.stringify(before.snapshot) !== JSON.stringify(after.snapshot)) refuse("final revision or financial preservation verification failed.");
    prisma(connectionString, "generate");
    prisma(connectionString, "migrate", "status");
    prisma(connectionString, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
    await inspect(connectionString);
    console.log("9J.5 migration, generated client, final revision, financial preservation and schema drift verified.");
}

main().catch((error) => { console.error(error.message || "Phase 9J.5 migration guard failed."); process.exitCode = 1; });
