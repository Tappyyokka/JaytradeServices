"use strict";

// Read-only by default. This migration runner is isolated-target only.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const ROOT = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT, ".env.phase2.local");
const DATABASE = "indipay_registration_phase2";
const ROLE = "indipay_phase2_app";
const MIGRATION = "20261207190000_customer_money_final_service_payment_exercise";
const LOOPBACK = new Set(["127.0.0.1", "::1"]);
const APPLY = process.argv.includes("--apply");

function refuse(message) { throw new Error(`Phase 9J.5 migration guard refused: ${message}`); }

function configuredTarget() {
    if (process.env.NODE_ENV === "production" || process.env.RENDER) refuse("production process environment is active.");
    const settings = parse(fs.readFileSync(ENV_FILE));
    const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
    let url;
    try { url = new URL(connectionString); } catch { refuse("isolated database URL is missing or malformed."); }
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!url.protocol.startsWith("postgres") || url.pathname !== `/${DATABASE}` ||
        decodeURIComponent(url.username) !== ROLE || !["localhost", ...LOOPBACK].includes(host) ||
        (url.port && url.port !== "5432") || !/^[a-f0-9]{64}$/.test(settings.INDIPAY_REGISTRATION_DEMO_ISOLATION || "")) {
        refuse("configured URL, role, port, loopback host or cleanup token is not the approved isolated target.");
    }
    return { settings, connectionString };
}

async function inspect(target) {
    const client = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS database_name,
          inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
          current_user AS current_role, session_user AS session_role`);
        const address = (identity.server_address || "").split("/")[0].replace(/^::ffff:/, "");
        if (identity.database_name !== DATABASE || identity.current_role !== ROLE || identity.session_role !== ROLE ||
            identity.server_port !== 5432 || !LOOPBACK.has(address)) refuse("connected database identity mismatch.");
        const guard = await client.query(`SELECT count(*)::int AS count FROM indipay_demo_guard.isolation
          WHERE purpose='indipay-registration' AND database_name=current_database() AND login_role=session_user AND token=$1`,
        [target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
        if (guard.rows[0].count !== 1) refuse("isolated fixture-cleanup authorization did not match.");
        const dirs = fs.readdirSync(path.join(ROOT, "prisma", "migrations"), { withFileTypes: true })
            .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        if (dirs.length !== 32 || dirs.at(-1) !== MIGRATION) refuse("unexpected Prisma migration directory chain.");
        const history = await client.query(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name`);
        const applied = history.rows.filter((row) => row.finished_at && !row.rolled_back_at).map((row) => row.migration_name);
        if (![31, 32].includes(applied.length) || applied.some((name, index) => name !== dirs[index]) ||
            history.rows.some((row) => !row.finished_at && !row.rolled_back_at)) refuse("unexpected or incomplete migration history.");
        const isApplied = applied.length === 32;
        const targetRows = await client.query(`SELECT to_regclass('"CustomerMoneyFinalServicePaymentExercise"') IS NOT NULL AS payments,
          to_regclass('"CustomerMoneyFinalServicePaymentOutbox"') IS NOT NULL AS outbox,
          to_regclass('"CustomerMoneyFinalServicePaymentAudit"') IS NOT NULL AS audit`);
        if (Object.values(targetRows.rows[0]).some((value) => value !== isApplied)) refuse("migration history and schema objects disagree.");
        const { rows: [snapshot] } = await client.query(`SELECT
          (SELECT count(*)::text FROM "CustomerMoneyAccount") AS accounts,
          (SELECT coalesce(sum("balancePaise"),0)::text FROM "CustomerMoneyAccount") AS balance,
          (SELECT count(*)::text FROM "CustomerMoneyLedgerEntry") AS ledger,
          (SELECT count(*)::text FROM "CustomerMoneyRegistrationPayment") AS registrations,
          (SELECT count(*)::text FROM "CustomerMoneyRegistrationConfirmationOutbox") AS registration_outbox`);
        console.log(`Verified ${DATABASE} at ${address}:5432 as ${ROLE}/${ROLE}; cleanup authorization valid; ${applied.length} migrations; credentials masked.`);
        return { isApplied, snapshot };
    } finally { await client.end(); }
}

function prisma(connectionString, ...args) {
    const result = spawnSync(process.execPath, [path.join(ROOT, "node_modules/prisma/build/index.js"),
        ...args, "--config", "prisma7.config.ts"], { cwd: ROOT, stdio: "inherit",
        env: { ...process.env, DATABASE_URL: connectionString, NODE_ENV: "development", MANUAL_FINANCIAL_TEST_MODE: "0",
            INDIPAY_FINAL_SERVICE_PAYMENT_TEST_MODE: "0", CUSTOMER_MONEY_FINAL_SERVICE_PAYMENT_LIVE: "0" } });
    if (result.status !== 0) refuse(`Prisma ${args[0]} command failed.`);
}

async function main() {
    const target = configuredTarget();
    const before = await inspect(target);
    if (before.isApplied) {
        console.log("Phase 9J.5 migration is already applied.");
    } else if (!APPLY) {
        console.log(`Read-only verification complete. Pending ${MIGRATION}; no database changes were made.`);
        return;
    } else {
        const afterToken = target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION;
        prisma(target.connectionString, "migrate", "deploy");
        const after = await inspect(target);
        if (!after.isApplied || JSON.stringify(before.snapshot) !== JSON.stringify(after.snapshot) || afterToken.length !== 64) {
            refuse("post-migration identity, revision, or financial preservation verification failed.");
        }
        prisma(target.connectionString, "generate");
    }
    await inspect(target);
    if (APPLY || before.isApplied) {
        prisma(target.connectionString, "migrate", "status");
        await inspect(target);
        prisma(target.connectionString, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
        console.log("Prisma status and schema drift checks passed.");
    }
}

main().catch((error) => { console.error(error.message || "Phase 9J.5 migration guard failed."); process.exitCode = 1; });
