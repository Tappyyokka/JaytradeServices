// Guarded isolated migration and verification entry point for requested loan amounts.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const ROOT = path.resolve(__dirname, "..");
const DATABASE = "indipay_registration_phase2";
const ROLE = "indipay_phase2_app";
const TARGET = "20261207120000_requested_loan_amount";
const TARGET_DIR = path.join(ROOT, "prisma", "migrations", TARGET);
const envPath = path.join(ROOT, ".env.phase2.local");

function refuse(message) { throw new Error(`Requested-loan isolated guard refused: ${message}`); }
function configured() {
    const settings = parse(fs.readFileSync(envPath));
    const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
    let url;
    try { url = new URL(connectionString); } catch { refuse("isolated URL is missing or malformed."); }
    if (!url.protocol.startsWith("postgres") || !["localhost", "127.0.0.1", "::1"].includes(url.hostname)
        || Number(url.port || 5432) !== 5432 || url.pathname !== `/${DATABASE}` || decodeURIComponent(url.username) !== ROLE
        || process.env.NODE_ENV === "production" || process.env.RENDER) refuse("configuration is not the isolated loopback database and approved role.");
    return { settings, connectionString: url.href };
}
async function inspect(connectionString) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query("SELECT current_database() AS database, current_user, session_user, inet_server_addr()::text AS address, inet_server_port() AS port");
        const address = (identity.address || "").split("/")[0].replace(/^::ffff:/, "");
        if (identity.database !== DATABASE || identity.current_user !== ROLE || identity.session_user !== ROLE
            || !net.isIP(address) || !["127.0.0.1", "::1"].includes(address) || identity.port !== 5432) refuse("actual connected database identity or loopback address mismatch.");
        const { rows: [count] } = await client.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
        const appliedNames = await client.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
        const applied = await client.query('SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" WHERE migration_name=$1 ORDER BY started_at DESC LIMIT 1', [TARGET]);
        const { rows: [column] } = await client.query("SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='Application' AND column_name='requestedLoanAmountPaise'");
        const { rows: [constraint] } = await client.query("SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='Application_requestedLoanAmountPaise_range_check' AND conrelid=(SELECT oid FROM pg_class WHERE relname='Application' AND relnamespace='public'::regnamespace)) AS present");
        const exists = Boolean(applied.rowCount && applied.rows[0].finished_at && !applied.rows[0].rolled_back_at);
        const appliedSet = new Set(appliedNames.rows.map((row) => row.migration_name));
        const pending = fs.readdirSync(path.join(ROOT, "prisma", "migrations"), { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && !appliedSet.has(entry.name)).map((entry) => entry.name);
        if (pending.some((name) => name !== TARGET) || (!exists && (pending.length !== 1 || pending[0] !== TARGET))) {
            refuse("migration sources do not contain exactly the authorized pending target.");
        }
        if (count.count !== (exists ? 31 : 30)) refuse(`expected 30 baseline or 31 completed migrations, found ${count.count}.`);
        if (exists && (column.data_type !== "bigint" || !constraint.present)) refuse("target migration SQL objects are missing or have unexpected types.");
        if (!exists && (column?.data_type || constraint.present)) refuse("target schema exists without a completed target migration.");
        const unresolved = await client.query('SELECT 1 FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL LIMIT 1');
        if (unresolved.rowCount) refuse("an unresolved migration attempt exists.");
        return { identity, count: count.count, applied: exists };
    } finally { await client.end(); }
}
function prisma(args, databaseUrl, settings) {
    const executable = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");
    const result = spawnSync(executable, [...args, "--schema", "prisma/schema.prisma", "--config", "prisma7.config.ts"], {
        cwd: ROOT, env: { ...process.env, ...settings, DATABASE_URL: databaseUrl }, encoding: "utf8", shell: process.platform === "win32",
    });
    if (result.status !== 0) refuse(`Prisma ${args.join(" ")} failed (exit ${result.status}).`);
    return result.stdout;
}
async function main() {
    const apply = process.argv.includes("--apply");
    if (process.argv.slice(2).some((arg) => arg !== "--apply")) refuse("only --apply is supported.");
    const target = configured();
    if (!fs.existsSync(path.join(TARGET_DIR, "migration.sql"))) refuse("authorized migration file is missing.");
    let state = await inspect(target.connectionString);
    console.log(`Guard passed before application imports: ${DATABASE}, ${state.identity.address}:5432, current/session role ${ROLE}/${ROLE}; migrations=${state.count}.`);
    if (state.applied) {
        console.log("Requested-loan migration already applied; verifying schema and generated client.");
    } else if (!apply) {
        console.log(`Read-only verification passed. Pending migration: ${TARGET}. No migration was run.`);
        return;
    } else {
        prisma(["migrate", "deploy"], target.connectionString, target.settings);
        state = await inspect(target.connectionString);
        if (!state.applied || state.count !== 31) refuse("post-migration identity or revision verification failed.");
        console.log(`Applied and reverified ${TARGET} on ${DATABASE}; migration count=${state.count}.`);
    }
    prisma(["validate"], target.connectionString, target.settings);
    prisma(["generate"], target.connectionString, target.settings);
    const tests = spawnSync(process.execPath, ["--test", "tests/requestedLoanAmount.test.js"], {
        cwd: ROOT, env: { ...process.env, ...target.settings, DATABASE_URL: target.connectionString }, encoding: "utf8",
    });
    if (tests.status !== 0) refuse("targeted requested-loan tests failed.");
    process.stdout.write(tests.stdout);
    console.log("Schema validation, Prisma Client generation and requested-loan unit tests passed.");
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
