"use strict";

// Manual-only runner. It is never invoked by automated tests. Default mode is read-only;
// applying requires an explicit --apply flag and the exact loopback normal-local target.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const DATABASE = "indipay";
const ROLE = "postgres";
const MIGRATION = "20261204130000_customer_money_registration_payment_compensation";
const LAST_PRIOR_MIGRATION = "20261204120000_customer_money_manual_verification_audit";
const ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_PATH = path.join(ROOT, "prisma", "migrations");
const SETTINGS = parse(fs.readFileSync(path.join(ROOT, ".env")));

function refuse(message) { throw new Error(`Normal-local migration guard refused: ${message}`); }

function configuredTarget() {
    if (process.env.NODE_ENV === "production" || process.env.RENDER) refuse("production process environment is active.");
    const connectionString = SETTINGS.DATABASE_URL;
    if (!connectionString) refuse("normal-local DATABASE_URL is missing.");
    const url = new URL(connectionString);
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!url.protocol.startsWith("postgres") || url.pathname !== `/${DATABASE}` ||
        decodeURIComponent(url.username) !== ROLE || !["localhost", "127.0.0.1", "::1"].includes(host) ||
        (url.port && url.port !== "5432")) {
        refuse("configured target is not loopback normal-local Indipay on port 5432 as postgres; credentials remain masked.");
    }
    return connectionString;
}

async function inspect(connectionString) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS database_name,
            inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
            current_user AS current_role, session_user AS session_role`);
        const address = (identity.server_address || "").split("/")[0].replace(/^::ffff:/, "");
        if (identity.database_name !== DATABASE || identity.current_role !== ROLE || identity.session_role !== ROLE ||
            !address || !net.isIP(address) || !["127.0.0.1", "::1"].includes(address) || identity.server_port !== 5432) {
            refuse("actual connected database identity, role, loopback address or port does not match normal-local Indipay.");
        }
        const applied = await client.query(`SELECT migration_name FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
        const directories = fs.readdirSync(MIGRATIONS_PATH, { withFileTypes: true })
            .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        if (directories.length !== 29 || directories.at(-1) !== MIGRATION) {
            refuse(`expected exactly 29 migration directories ending with ${MIGRATION}.`);
        }
        const lastPrior = applied.rows.some((row) => row.migration_name === LAST_PRIOR_MIGRATION);
        const current = applied.rows.some((row) => row.migration_name === MIGRATION);
        const expected = current ? directories : directories.filter((name) => name !== MIGRATION);
        if (!lastPrior || applied.rows.length !== (current ? 29 : 28) ||
            expected.some((name) => !applied.rows.some((row) => row.migration_name === name)) ||
            applied.rows.some((row) => !expected.includes(row.migration_name))) {
            refuse("normal-local migration history is not the expected 28-prior or 29-current state; inspect before applying.");
        }
        console.log(`Normal-local identity verified: ${identity.database_name}, ${address}:5432, roles=${ROLE}/${ROLE}; ${applied.rows.length} applied migrations; credentials masked.`);
        return { client, current };
    } catch (error) {
        await client.end().catch(() => {});
        throw error;
    }
}

function apply(connectionString) {
    const cli = path.join(ROOT, "node_modules", "prisma", "build", "index.js");
    const result = spawnSync(process.execPath, [cli, "migrate", "deploy", "--config", "prisma7.config.ts"], {
        cwd: ROOT,
        stdio: "inherit",
        env: { ...process.env, DATABASE_URL: connectionString, NODE_ENV: "development",
            MANUAL_FINANCIAL_TEST_MODE: "0", INDIPAY_REGISTRATION_DEMO: "0", CUSTOMER_MONEY_REGISTRATION_LIVE: "0" },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Prisma migration command exited with status ${result.status}.`);
}

async function main() {
    const connectionString = configuredTarget();
    const before = await inspect(connectionString);
    if (process.argv.includes("--apply")) {
        if (before.current) {
            console.log(`${MIGRATION} is already applied; no changes made.`);
            await before.client.end();
            return;
        }
        await before.client.end();
        apply(connectionString);
        const after = await inspect(connectionString);
        if (!after.current) refuse(`${MIGRATION} was not recorded as applied.`);
        await after.client.end();
        console.log(`Applied and verified ${MIGRATION} on normal-local ${DATABASE}; no fixture or financial records were changed by this migration.`);
        return;
    }
    await before.client.end();
    console.log(before.current
        ? `Normal-local Indipay already has ${MIGRATION}.`
        : `Pending manual migration: ${MIGRATION}. Review its SQL, then rerun with --apply to apply only pending Prisma migrations after the guard verifies this exact normal-local target.`);
}

main().catch((error) => {
    console.error(error.message || "Normal-local migration check failed; credentials masked.");
    process.exitCode = 1;
});
