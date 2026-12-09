// Operator-only guarded normal-local migration. Default invocation is read-only.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Client } = require("pg");
const { parse } = require("dotenv");

const ROOT = path.resolve(__dirname, "..");
const DATABASE = "indipay";
const ROLE = "postgres";
const PORT = 5432;
const TARGET = "20261207120000_requested_loan_amount";
const MIGRATIONS = path.join(ROOT, "prisma", "migrations");

function refuse(message) { throw new Error(`Requested-loan migration guard refused: ${message}`); }
function configUrl(value) {
    let url;
    try { url = new URL(value); } catch { refuse("DATABASE_URL is missing or malformed."); }
    if (!url.protocol.startsWith("postgres") || !["localhost", "127.0.0.1", "::1"].includes(url.hostname)
        || Number(url.port || PORT) !== PORT || url.pathname !== `/${DATABASE}` || decodeURIComponent(url.username) !== ROLE) {
        refuse("expected the case-sensitive indipay database on loopback port 5432 as postgres.");
    }
    return url;
}
function migrationNames() {
    return fs.readdirSync(MIGRATIONS, { withFileTypes: true })
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}
async function inspect(url) {
    const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const identity = await client.query("SELECT current_database() AS database, current_user, session_user, host(inet_server_addr()) AS address, inet_server_port() AS port");
        const row = identity.rows[0];
        if (row.database !== DATABASE || row.current_user !== ROLE || row.session_user !== ROLE
            || !["127.0.0.1", "::1"].includes(row.address) || Number(row.port) !== PORT) {
            refuse("connected database identity, loopback address, port, or role mismatch.");
        }
        const table = await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present");
        if (!table.rows[0].present) refuse("Prisma migration history is missing.");
        const result = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at');
        const applied = new Set(result.rows.filter((item) => item.finished_at && !item.rolled_back_at).map((item) => item.migration_name));
        const pending = migrationNames().filter((name) => !applied.has(name));
        const unresolved = result.rows.filter((item) => !item.finished_at && !item.rolled_back_at);
        const count = applied.size;
        if (unresolved.length || pending.some((name) => name !== TARGET) || !pending.length && !applied.has(TARGET)) {
            refuse("migration history is not the exact authorized additive target state.");
        }
        if (applied.has(TARGET) && pending.length) refuse("unexpected migrations remain pending after target.");
        if (count !== (applied.has(TARGET) ? 31 : 30)) refuse(`expected 30 baseline or 31 completed migrations, found ${count}.`);
        if (applied.has(TARGET)) {
            const schema = await client.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='Application' AND column_name='requestedLoanAmountPaise'`);
            const constraint = await client.query(`SELECT 1 FROM pg_constraint WHERE conname='Application_requestedLoanAmountPaise_range_check' AND conrelid='public."Application"'::regclass`);
            if (schema.rowCount !== 1 || schema.rows[0].data_type !== "bigint" || constraint.rowCount !== 1) refuse("applied column or range constraint verification failed.");
        }
        return { row, applied, pending, count };
    } finally { await client.end(); }
}

async function main() {
    const apply = process.argv.includes("--apply");
    if (process.argv.slice(2).some((arg) => arg !== "--apply")) refuse("only --apply is supported.");
    const env = parse(fs.readFileSync(path.join(ROOT, ".env")));
    const url = configUrl(env.DATABASE_URL);
    const before = await inspect(url);
    console.log(`Configured and connected target verified: indipay at ${before.row.address}:${PORT}, current/session role postgres/postgres.`);
    console.log(`Applied migrations: ${before.count}; target: ${TARGET}; pending: ${before.pending.length ? before.pending.join(", ") : "none"}.`);
    if (before.applied.has(TARGET)) { console.log("Requested-loan amount migration is already applied; no changes made."); return; }
    if (!apply) { console.log("Read-only verification complete. No migration was run. Re-run with --apply to apply the single authorized additive migration."); return; }

    const envForChild = { ...process.env, DATABASE_URL: url.href, NODE_ENV: "development" };
    const prisma = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");
    const result = spawnSync(prisma, ["migrate", "deploy", "--schema", path.join(ROOT, "prisma", "schema.prisma")], {
        cwd: ROOT, env: envForChild, encoding: "utf8", shell: process.platform === "win32",
    });
    if (result.status !== 0) refuse(`Prisma migrate deploy failed with exit code ${result.status}.`);
    const after = await inspect(url);
    if (!after.applied.has(TARGET) || after.count !== 31 || after.pending.length) refuse("post-migration identity/history/schema verification failed.");
    console.log(`Applied and verified ${TARGET} on isolated selection guard target indipay at ${after.row.address}:${PORT}.`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
