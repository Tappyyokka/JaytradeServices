"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const migration = "20261204140000_customer_money_registration_recovery";
const manual = process.argv.includes("--normal-local");
const apply = process.argv.includes("--apply");
const database = manual ? "indipay" : "indipay_registration_phase2";
const role = manual ? "postgres" : "indipay_phase2_app";
const loopback = ["localhost", "127.0.0.1", "::1"];

function refuse(message) {
    throw new Error(message);
}

async function inspect(config, connectionString) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS db,
            inet_server_addr()::text AS address, inet_server_port() AS port,
            current_user AS role, session_user AS session_role`);
        if (identity.db !== database || identity.role !== role || identity.session_role !== role ||
            identity.port !== 5432 || !loopback.slice(1).includes(identity.address?.split("/")[0])) {
            refuse("Connected database identity mismatch.");
        }
        if (!manual) {
            const guard = await client.query(`SELECT 1 FROM indipay_demo_guard.isolation
                WHERE purpose='indipay-registration' AND token=$1 AND database_name=current_database()
                  AND login_role=session_user`, [config.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
            if (guard.rowCount !== 1) refuse("Isolated guard mismatch.");
        }
        const directories = fs.readdirSync(path.join(root, "prisma", "migrations"), { withFileTypes: true })
            .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        const { rows: history } = await client.query(`SELECT migration_name, finished_at, rolled_back_at
            FROM "_prisma_migrations" ORDER BY migration_name`);
        const names = history.filter((row) => row.finished_at && !row.rolled_back_at).map((row) => row.migration_name);
        if (directories.length !== 30 || directories.at(-1) !== migration ||
            ![29, 30].includes(names.length) || names.some((name, index) => name !== directories[index]) ||
            history.some((row) => !row.finished_at && !row.rolled_back_at)) {
            refuse("Unexpected Prisma migration history.");
        }
        const { rows: [schema] } = await client.query(`SELECT
            to_regclass('"CustomerMoneyRegistrationRecovery"') IS NOT NULL AS present`);
        const applied = names.length === 30;
        if (applied !== schema.present) refuse("Recovery table and migration history disagree.");
        console.log(`Verified ${database} at ${identity.address}:5432 as ${role}/${role}, ${names.length} migrations.`);
        const { rows: [snapshot] } = await client.query(`SELECT
            (SELECT count(*)::text FROM "CustomerMoneyAccount") AS accounts,
            (SELECT coalesce(sum("balancePaise"),0)::text FROM "CustomerMoneyAccount") AS balance,
            (SELECT count(*)::text FROM "CustomerMoneyLedgerEntry") AS ledger,
            (SELECT count(*)::text FROM "CustomerMoneyRegistrationPayment") AS payments,
            (SELECT count(*)::text FROM "CustomerMoneyRegistrationConfirmationOutbox") AS outbox,
            (SELECT count(*)::text FROM "CustomerMoneyRegistrationPaymentCompensation") AS compensations`);
        return { applied, snapshot };
    } finally { await client.end(); }
}

function prisma(connectionString, ...args) {
    const result = spawnSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"),
        ...args, "--config", "prisma7.config.ts"], {
        cwd: root, stdio: "inherit",
        env: { ...process.env, DATABASE_URL: connectionString, NODE_ENV: "development",
            MANUAL_FINANCIAL_TEST_MODE: "0", INDIPAY_REGISTRATION_PAYMENT_RECOVERY_ENABLED: "0" },
    });
    if (result.status !== 0) refuse("Prisma command failed.");
}

async function main() {
    if (process.env.NODE_ENV === "production" || process.env.RENDER) refuse("Production environment refused.");
    const config = parse(fs.readFileSync(path.join(root, manual ? ".env" : ".env.phase2.local")));
    const connectionString = manual ? config.DATABASE_URL : config.INDIPAY_DEMO_DATABASE_URL;
    let url;
    try { url = new URL(connectionString); } catch { refuse("Database URL missing or malformed."); }
    if (!["postgres:", "postgresql:"].includes(url.protocol) ||
        !loopback.includes(url.hostname.replace(/^\[|\]$/g, "").toLowerCase()) ||
        (url.port && url.port !== "5432") || url.pathname !== `/${database}` ||
        decodeURIComponent(url.username) !== role) refuse("Configured database identity mismatch.");
    const before = await inspect(config, connectionString);
    if (!apply && !before.applied) {
        console.log(`Pending ${migration}.`);
        return;
    }
    if (apply && !before.applied) {
        prisma(connectionString, "migrate", "deploy");
        const after = await inspect(config, connectionString);
        if (!after.applied || JSON.stringify(before.snapshot) !== JSON.stringify(after.snapshot)) {
            refuse("Post-migration schema or financial snapshot differs from expectations.");
        }
    }
    if (apply) prisma(connectionString, "generate");
    await inspect(config, connectionString);
    prisma(connectionString, "migrate", "status");
    await inspect(config, connectionString);
    prisma(connectionString, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
}

main().catch(() => {
    console.error("Guarded recovery migration check failed. Check target identity, migration history and Prisma output.");
    process.exitCode = 1;
});
