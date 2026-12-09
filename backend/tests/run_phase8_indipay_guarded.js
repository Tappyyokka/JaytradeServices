"use strict";

// Guard before Prisma generation/migration. This runner refuses all DBs except
// the dedicated local Phase 2 Indipay database.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const EXPECTED_DATABASE = "indipay_registration_phase2";
const EXPECTED_USER = "indipay_phase2_app";
const MIGRATION = "20261202120000_application_documents";
const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env.phase2.local");

function refuse(message) { throw new Error(`Phase 8 guard refused: ${message}`); }

async function verifyIdentity() {
    const settings = parse(fs.readFileSync(envPath));
    const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
    if (!connectionString) refuse("isolated database URL is missing.");
    const url = new URL(connectionString);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!url.protocol.startsWith("postgres") || !["localhost", "127.0.0.1", "::1"].includes(host)
        || (url.port && url.port !== "5432") || url.pathname !== `/${EXPECTED_DATABASE}`
        || decodeURIComponent(url.username) !== EXPECTED_USER
        || process.env.NODE_ENV === "production" || process.env.RENDER) {
        refuse("configured target is not the approved isolated local database.");
    }

    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const result = await client.query("SELECT current_database(), inet_server_addr()::text, inet_server_port(), current_user, session_user");
        const row = result.rows[0];
        const address = row.inet_server_addr?.split("/")[0];
        if (row.current_database !== EXPECTED_DATABASE || !address || !net.isIP(address)
            || !["127.0.0.1", "::1"].includes(address) || row.inet_server_port !== 5432
            || row.current_user !== EXPECTED_USER || row.session_user !== EXPECTED_USER) {
            refuse("connected PostgreSQL identity is not the approved isolated local database.");
        }
        console.log(`Guard passed: current_database()=${row.current_database}; loopback PostgreSQL:${row.inet_server_port}.`);
        return { connectionString, client };
    } catch (error) {
        await client.end();
        throw error;
    }
}

function runCommand(args, connectionString, extraEnv = {}) {
    const result = spawnSync(process.execPath, args, {
        cwd: root,
        stdio: "inherit",
        env: {
            ...process.env,
            DATABASE_URL: connectionString,
            NODE_ENV: "development",
            JWT_SECRET: parse(fs.readFileSync(envPath)).JWT_SECRET,
            INDIPAY_REGISTRATION_DEMO: "0",
            INDIPAY_REGISTRATION_DEMO_ISOLATION: parse(fs.readFileSync(envPath)).INDIPAY_REGISTRATION_DEMO_ISOLATION,
            INDIPAY_DURABLE_DELIVERY: "1",
            INDIPAY_DOCUMENTS_API_KEY: "synthetic-phase8-test-service-key",
            INDIPAY_DOCUMENT_STORAGE: "local",
            ...extraEnv,
        },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
}

function prisma(args, connectionString) {
    const cli = path.join(root, "node_modules", "prisma", "build", "index.js");
    runCommand([cli, ...args], connectionString);
}

async function main() {
    const action = process.argv[2] || "migrate";
    const { connectionString, client } = await verifyIdentity();
    let clientOpen = true;
    try {
        if (action === "test") {
            const applied = await client.query(
                'SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = $1 ORDER BY started_at DESC LIMIT 1',
                [MIGRATION],
            );
            if (!applied.rowCount || !applied.rows[0].finished_at) refuse("Phase 8 migration must be applied before tests.");
            // Phase 8 owns the private-application-document tests. Later
            // Customer Money suites have their own Phase 9 runner and gated
            // synthetic configuration; discovering every *.test.js here
            // mixed the phases and produced misleading failures.
            const tests = ["applicationDocuments.test.js", "applicationDocuments.integration.test.js"]
                .map((name) => path.join("tests", name));
            console.log(`Running the ${tests.length} guarded Phase 8 document test files serially.`);
            await client.end();
            clientOpen = false;
            runCommand(["--test", "--test-concurrency=1", ...tests], connectionString);
            return;
        }
        if (action === "status") {
            const fixtures = await client.query(`
                SELECT
                  (SELECT count(*) FROM "User"
                    WHERE email LIKE 'p8-%@example.invalid')::int AS users,
                  (SELECT count(*) FROM "Application"
                    WHERE "applicationId" LIKE 'IND-P8-%'
                       OR email LIKE 'p8-owner-%@example.invalid'
                       OR email LIKE 'p8-json-%@example.invalid')::int AS applications
            `);
            const remaining = fixtures.rows[0];
            console.log(`Synthetic Phase 8 cleanup: ${remaining.users} customer users, ${remaining.applications} applications remain.`);
            if (remaining.users || remaining.applications) {
                const rows = await client.query(`
                    SELECT a."applicationId", a.email, a."userId",
                           (SELECT count(*) FROM "ApplicationDocument" d WHERE d."applicationId" = a."applicationId")::int AS documents,
                           (SELECT count(*) FROM "ApplicationDelivery" q WHERE q."applicationId" = a."applicationId")::int AS deliveries,
                           (SELECT count(*) FROM "ApplicationDocumentAudit" u WHERE u."applicationId" = a."applicationId")::int AS audit_rows
                      FROM "Application" a
                     WHERE "applicationId" LIKE 'IND-P8-%'
                        OR a.email LIKE 'p8-owner-%@example.invalid'
                        OR a.email LIKE 'p8-json-%@example.invalid'
                     ORDER BY "applicationId"
                `);
                console.log("Remaining synthetic application identifiers:", rows.rows);
                const references = await client.query(`
                    SELECT conrelid::regclass::text AS referencing_table, conname,
                           CASE confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT'
                             WHEN 'a' THEN 'NO ACTION' WHEN 'n' THEN 'SET NULL' ELSE confdeltype::text END AS on_delete
                      FROM pg_constraint
                     WHERE contype = 'f' AND confrelid = '"Application"'::regclass
                `);
                console.log("Foreign keys referencing Application:", references.rows);
                refuse("synthetic integration fixtures were not fully cleaned up.");
            }
            const state = await client.query(`
                SELECT count(*) FILTER (WHERE finished_at IS NOT NULL)::int AS applied,
                       count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS unfinished
                  FROM "_prisma_migrations"
            `);
            console.log(`Isolated migration ledger: ${state.rows[0].applied} finished, ${state.rows[0].unfinished} unfinished.`);
            await client.end();
            clientOpen = false;
            const cli = path.join(root, "node_modules", "prisma", "build", "index.js");
            runCommand([cli, "migrate", "status", "--config", "prisma7.config.ts"], connectionString);
            runCommand([cli, "migrate", "diff", "--from-schema", "prisma/schema.prisma",
                "--to-config-datasource", "--exit-code", "--config", "prisma7.config.ts"], connectionString);
            console.log("Schema drift check passed: Prisma schema matches the isolated Indipay database.");
            return;
        }
        if (action !== "migrate") refuse("supported actions are migrate, status, and test.");
        prisma(["generate", "--schema", "prisma/schema.prisma"], connectionString);
        prisma(["migrate", "deploy", "--config", "prisma7.config.ts"], connectionString);
        const result = await client.query(
            'SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = $1 ORDER BY started_at DESC LIMIT 1',
            [MIGRATION],
        );
        if (!result.rowCount || !result.rows[0].finished_at) refuse("Phase 8 migration did not finish on the isolated database.");
        console.log(`Verified isolated migration ${MIGRATION}.`);
    } finally {
        if (clientOpen) await client.end();
    }
}

main().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
});
