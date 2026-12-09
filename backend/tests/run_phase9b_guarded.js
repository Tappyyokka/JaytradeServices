"use strict";

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const EXPECTED_DATABASE = "indipay_registration_phase2";
const EXPECTED_ROLE = "indipay_phase2_app";
const PHASE8_MIGRATION = "20261202120000_application_documents";
const PHASE9B_MIGRATION = "20261202130000_customer_money_foundation";
const PHASE9B_NAME_MIGRATION = "20261202131500_customer_money_constraint_name";
const PHASE9CD_MIGRATION = "20261202140000_customer_money_funding_requests";
const PHASE9E_MIGRATION = "20261202150000_customer_money_registration_payments";
const PHASE9G2_MIGRATION = "20261203100000_customer_money_registration_outbox";
const PHASE9G2_CONTRACT_MIGRATION = "20261203103000_customer_money_outbox_contract_version";
const PHASE9G4_DELIVERY_MIGRATION = "20261203110000_customer_money_confirmation_delivery_worker";
const PHASE9G4_EVIDENCE_MIGRATION = "20261203111000_customer_money_confirmation_decision_evidence";
const MANUAL_FUNDING_AUDIT_MIGRATION = "20261204120000_customer_money_manual_verification_audit";
const REGISTRATION_COMPENSATION_MIGRATION = "20261204130000_customer_money_registration_payment_compensation";
const REQUESTED_LOAN_AMOUNT_MIGRATION = "20261207120000_requested_loan_amount";
const FINAL_SERVICE_PAYMENT_EXERCISE_MIGRATION = "20261207190000_customer_money_final_service_payment_exercise";
const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env.phase2.local");

function refuse(message) { throw new Error(`Phase 9B guard refused: ${message}`); }

function isolatedSettings() {
    const settings = parse(fs.readFileSync(envPath));
    const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
    if (!connectionString) refuse("the isolated Indipay URL is missing.");
    const url = new URL(connectionString);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!url.protocol.startsWith("postgres") || !["localhost", "127.0.0.1", "::1"].includes(host)
        || (url.port && url.port !== "5432") || url.pathname !== `/${EXPECTED_DATABASE}`
        || decodeURIComponent(url.username) !== EXPECTED_ROLE
        || process.env.NODE_ENV === "production" || process.env.RENDER) {
        refuse("configured target is not the approved isolated local database; credentials remain masked.");
    }
    return { settings, connectionString, host, port: url.port || "5432" };
}

async function verifyIdentity() {
    const target = isolatedSettings();
    const client = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    const identity = await client.query("SELECT current_database(), current_user, session_user;");
    const network = await client.query("SELECT inet_server_addr()::text AS address, inet_server_port() AS port;");
    const address = network.rows[0].address?.split("/")[0];
    if (identity.rows[0].current_database !== EXPECTED_DATABASE || identity.rows[0].current_user !== EXPECTED_ROLE
        || identity.rows[0].session_user !== EXPECTED_ROLE || !address || !net.isIP(address)
        || !["127.0.0.1", "::1"].includes(address) || network.rows[0].port !== 5432) {
        await client.end();
        refuse("connected database identity is not the approved isolated loopback database.");
    }
    console.log(`Guard passed: configured database=${EXPECTED_DATABASE}, connected=${identity.rows[0].current_database}, PostgreSQL=${address}:5432; credentials masked.`);
    return { ...target, client };
}

async function assertMigration(client, migration) {
    const result = await client.query(
        'SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = $1 AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1',
        [migration],
    );
    if (!result.rowCount || !result.rows[0].finished_at) refuse(`required migration ${migration} is not applied.`);
}

async function cleanupAuthTestFixtures(client, isolationToken) {
    const result = await client.query('SELECT id FROM "User" WHERE email LIKE \'auth-%@example.invalid\'');
    const userIds = result.rows.map((row) => row.id);
    if (!userIds.length) return;
    await client.query("BEGIN");
    try {
        await client.query("SELECT set_config('indipay.test_fixture_cleanup_token', $1, true)", [isolationToken || ""]);
        await client.query('DELETE FROM "ApplicationDelivery" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "Application" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "MarketplaceLedgerEntry" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "MarketplaceWallet" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyAccount" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "AdminAudit" WHERE "actorId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "User" WHERE id = ANY($1::text[])', [userIds]);
        await client.query("COMMIT");
        console.log(`Cleaned ${userIds.length} leftover auth regression users from example.invalid, including dependent synthetic account fixtures.`);
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
}

async function cleanupPhase9EFixtures(client, isolationToken) {
    // The guarded Phase 9G.4/9I.2 cross-application runner uses these additional
    // exact synthetic namespaces. Clean prior interrupted-run fixtures with the
    // same isolated-only token and accounting-aware dependency order.
    const result = await client.query(`SELECT id FROM "User" WHERE
        email LIKE 'p9cd-regpay-%@example.invalid' OR
        email LIKE 'p9cd-phase9g4-customer-%@example.invalid' OR
        email LIKE 'p9cd-phase9g4-finance-%@example.invalid' OR
        email LIKE 'p9cd-recovery-audit-%@example.invalid'`);
    const userIds = result.rows.map((row) => row.id);
    if (!userIds.length) return;
    await client.query("BEGIN");
    try {
        await client.query("SELECT set_config('indipay.test_fixture_cleanup_token', $1, true)", [isolationToken || ""]);
        const verificationIds = await client.query('SELECT "verificationRecordId" FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]) AND "verificationRecordId" IS NOT NULL', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensationAudit" WHERE "compensationId" IN (SELECT id FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentCompensation" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyRegistrationPaymentAudit" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyRegistrationConfirmationOutbox" WHERE "paymentId" IN (SELECT id FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyRegistrationPayment" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyFundingNotification" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyFundingProof" WHERE "requestId" IN (SELECT id FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyFundingAudit" WHERE "requestId" IN (SELECT id FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyFundingRequest" WHERE "userId" = ANY($1::text[])', [userIds]);
        if (verificationIds.rowCount) await client.query('DELETE FROM "CustomerMoneyMockVerificationRecord" WHERE id = ANY($1::text[])', [verificationIds.rows.map((row) => row.verificationRecordId)]);
        await client.query('DELETE FROM "CustomerMoneyLedgerEntry" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "CustomerMoneyAccount" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "ApplicationDemoCredit" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "ApplicationDemoRegistration" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "ApplicationDelivery" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "ApplicationDocumentAudit" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "ApplicationDocument" WHERE "applicationId" IN (SELECT "applicationId" FROM "Application" WHERE "userId" = ANY($1::text[]))', [userIds]);
        await client.query('DELETE FROM "Application" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "MarketplaceLedgerEntry" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "MarketplaceWallet" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "AuthSession" WHERE "userId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "AdminAudit" WHERE "actorId" = ANY($1::text[])', [userIds]);
        await client.query('DELETE FROM "User" WHERE id = ANY($1::text[])', [userIds]);
        await client.query("COMMIT");
        console.log(`Cleaned ${userIds.length} synthetic Phase 9E registration-payment users and dependent accounting fixtures.`);
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
}

function runCommand(args, connectionString, settings, extraEnv = {}) {
    const result = spawnSync(process.execPath, args, {
        cwd: root,
        stdio: "inherit",
        env: {
            ...process.env,
            DATABASE_URL: connectionString,
            NODE_ENV: "development",
            JWT_SECRET: settings.JWT_SECRET,
            INDIPAY_REGISTRATION_DEMO: "0",
            INDIPAY_REGISTRATION_DEMO_ISOLATION: settings.INDIPAY_REGISTRATION_DEMO_ISOLATION,
            INDIPAY_DURABLE_DELIVERY: "1",
            INDIPAY_SUPERSTORE_CHECKOUT_DEMO: "0",
            INDIPAY_MERCHANT_PAYMENT_DEMO: "0",
            ...extraEnv,
        },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
}

function prisma(args, connectionString, settings) {
    const cli = path.join(root, "node_modules", "prisma", "build", "index.js");
    runCommand([cli, ...args], connectionString, settings);
}

async function main() {
    const action = process.argv[2] || "status";
    const target = await verifyIdentity();
    let open = true;
    try {
        if (action === "migrate") {
            await assertMigration(target.client, PHASE8_MIGRATION);
            const priorCount = await target.client.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
            if (priorCount.rows[0].count !== 24) refuse(`expected 24 prior applied migrations, found ${priorCount.rows[0].count}.`);
            console.log(`Verified Phase 8 prerequisite ${PHASE8_MIGRATION}.`);
            await target.client.end();
            open = false;
            prisma(["generate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
            prisma(["migrate", "deploy", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            const check = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
            await check.connect();
            try {
                await assertMigration(check, PHASE8_MIGRATION);
                await assertMigration(check, PHASE9B_MIGRATION);
                await assertMigration(check, PHASE9B_NAME_MIGRATION);
                await assertMigration(check, PHASE9CD_MIGRATION);
                await assertMigration(check, PHASE9E_MIGRATION);
                await assertMigration(check, PHASE9G2_MIGRATION);
                await assertMigration(check, PHASE9G2_CONTRACT_MIGRATION);
                const applied = await check.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
                if (applied.rows[0].count !== 25) refuse(`expected 25 applied migrations after Phase 9G.2, found ${applied.rows[0].count}.`);
                console.log(`Verified isolated migrations ${PHASE8_MIGRATION}, ${PHASE9B_MIGRATION}, ${PHASE9B_NAME_MIGRATION}, ${PHASE9CD_MIGRATION}, ${PHASE9E_MIGRATION}, and ${PHASE9G2_MIGRATION}.`);
            } finally { await check.end(); }
            return;
        }

        if (action === "recover-migration") {
            await assertMigration(target.client, PHASE8_MIGRATION);
            await assertMigration(target.client, PHASE9B_MIGRATION);
            const attempt = await target.client.query(
                'SELECT finished_at, rolled_back_at FROM "_prisma_migrations" WHERE migration_name=$1 ORDER BY started_at DESC LIMIT 1',
                [PHASE9B_NAME_MIGRATION],
            );
            if (!attempt.rowCount || attempt.rows[0].finished_at || attempt.rows[0].rolled_back_at) {
                refuse("the follow-up migration is not in the expected failed, unresolved state.");
            }
            const constraints = await target.client.query(`
                SELECT conname FROM pg_constraint
                 WHERE conrelid = '"CustomerMoneyLedgerEntry"'::regclass AND contype='u'
                 ORDER BY conname
            `);
            const names = constraints.rows.map((row) => row.conname);
            const expected = "CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_type_ke";
            const obsolete = "CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_typ_key";
            if (!names.includes(expected) || names.includes(obsolete)) {
                refuse("isolated schema constraint does not match the follow-up migration's verified precondition.");
            }
            console.log("Verified unresolved failed attempt and exact isolated constraint state; marking only that attempt rolled back.");
            await target.client.end();
            open = false;
            prisma(["migrate", "resolve", "--rolled-back", PHASE9B_NAME_MIGRATION, "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            prisma(["migrate", "deploy", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            const check = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
            await check.connect();
            try {
                await assertMigration(check, PHASE8_MIGRATION);
                await assertMigration(check, PHASE9B_MIGRATION);
                await assertMigration(check, PHASE9B_NAME_MIGRATION);
                const driftStatus = await check.query(`
                    SELECT conname FROM pg_constraint
                     WHERE conrelid = '"CustomerMoneyLedgerEntry"'::regclass AND contype='u'
                     AND conname=$1
                `, [expected]);
                if (!driftStatus.rowCount) refuse("the follow-up migration did not leave the expected source uniqueness constraint.");
                console.log(`Recovered and applied ${PHASE9B_NAME_MIGRATION} on the guarded isolated database.`);
            } finally { await check.end(); }
            return;
        }

        if (action === "migrate-delivery") {
            await assertMigration(target.client, PHASE9G2_MIGRATION);
            await assertMigration(target.client, PHASE9G2_CONTRACT_MIGRATION);
            const prior = await target.client.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
            const alreadyApplied = prior.rows[0].count === 27;
            if (prior.rows[0].count !== 25 && !alreadyApplied) refuse(`expected 25 prior or 27 completed applied migrations for Phase 9G.4, found ${prior.rows[0].count}.`);
            if (alreadyApplied) {
                await assertMigration(target.client, PHASE9G4_DELIVERY_MIGRATION);
                await assertMigration(target.client, PHASE9G4_EVIDENCE_MIGRATION);
            }
            await target.client.end();
            open = false;
            if (!alreadyApplied) {
                prisma(["validate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
                prisma(["generate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
                prisma(["migrate", "deploy", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            }
            const check = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
            await check.connect();
            try {
                const identity = await check.query("SELECT current_database() AS database_name, current_user AS current_role, session_user AS session_role, inet_server_addr()::text AS address, inet_server_port() AS port");
                const row = identity.rows[0];
                const serverAddress = (row.address || "").split("/")[0].replace(/^::ffff:/, "");
                if (row.database_name !== EXPECTED_DATABASE || row.current_role !== EXPECTED_ROLE ||
                    row.session_role !== EXPECTED_ROLE || !serverAddress || !net.isIP(serverAddress) ||
                    !["127.0.0.1", "::1"].includes(serverAddress) || row.port !== 5432) {
                    refuse("post-migration connected database identity changed.");
                }
                await assertMigration(check, PHASE9G4_DELIVERY_MIGRATION);
                await assertMigration(check, PHASE9G4_EVIDENCE_MIGRATION);
                const applied = await check.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
                if (applied.rows[0].count !== 27) refuse(`expected 27 applied migrations after Phase 9G.4, found ${applied.rows[0].count}.`);
                console.log(`Applied and verified guarded Phase 9G.4 migrations ${PHASE9G4_DELIVERY_MIGRATION} and ${PHASE9G4_EVIDENCE_MIGRATION}; count=27.`);
            } finally { await check.end(); }
            return;
        }

        if (action === "migrate-manual-funding-audit") {
            await assertMigration(target.client, PHASE8_MIGRATION);
            await assertMigration(target.client, PHASE9B_MIGRATION);
            await assertMigration(target.client, PHASE9B_NAME_MIGRATION);
            await assertMigration(target.client, PHASE9CD_MIGRATION);
            await assertMigration(target.client, PHASE9E_MIGRATION);
            await assertMigration(target.client, PHASE9G2_MIGRATION);
            await assertMigration(target.client, PHASE9G2_CONTRACT_MIGRATION);
            await assertMigration(target.client, PHASE9G4_DELIVERY_MIGRATION);
            await assertMigration(target.client, PHASE9G4_EVIDENCE_MIGRATION);
            const prior = await target.client.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
            if (prior.rows[0].count === 28) {
                await assertMigration(target.client, MANUAL_FUNDING_AUDIT_MIGRATION);
                console.log(`Guarded isolated database already has ${MANUAL_FUNDING_AUDIT_MIGRATION}; no migration was applied.`);
                return;
            }
            if (prior.rows[0].count !== 27) refuse(`expected 27 migrations before manual funding audit addition, found ${prior.rows[0].count}.`);
            const priorAttempt = await target.client.query(
                'SELECT finished_at, rolled_back_at FROM "_prisma_migrations" WHERE migration_name=$1 ORDER BY started_at DESC LIMIT 1',
                [MANUAL_FUNDING_AUDIT_MIGRATION],
            );
            if (priorAttempt.rowCount) refuse("manual funding audit migration already has an unresolved or unexpected attempt.");
            await target.client.end();
            open = false;
            prisma(["validate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
            prisma(["generate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
            prisma(["migrate", "deploy", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            const check = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
            await check.connect();
            try {
                const identity = await check.query("SELECT current_database() AS database_name, current_user AS current_role, session_user AS session_role, inet_server_addr()::text AS address, inet_server_port() AS port");
                const row = identity.rows[0];
                const address = (row.address || "").split("/")[0].replace(/^::ffff:/, "");
                if (row.database_name !== EXPECTED_DATABASE || row.current_role !== EXPECTED_ROLE || row.session_role !== EXPECTED_ROLE ||
                    !address || !net.isIP(address) || !["127.0.0.1", "::1"].includes(address) || row.port !== 5432) {
                    refuse("connected identity changed while applying manual funding audit migration.");
                }
                await assertMigration(check, MANUAL_FUNDING_AUDIT_MIGRATION);
                const applied = await check.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
                const enumValue = await check.query("SELECT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='CustomerMoneyFundingAuditAction' AND e.enumlabel='SYNTHETIC_VERIFICATION_CREATED') AS present");
                if (applied.rows[0].count !== 28 || !enumValue.rows[0].present) refuse("manual funding audit migration or enum verification failed.");
                console.log(`Applied and verified ${MANUAL_FUNDING_AUDIT_MIGRATION} only on the guarded isolated database; migration count=28.`);
            } finally { await check.end(); }
            return;
        }

        if (action === "test") {
            await assertMigration(target.client, PHASE8_MIGRATION);
            await assertMigration(target.client, PHASE9B_MIGRATION);
            await assertMigration(target.client, PHASE9B_NAME_MIGRATION);
            await assertMigration(target.client, PHASE9CD_MIGRATION);
            await assertMigration(target.client, PHASE9E_MIGRATION);
            await assertMigration(target.client, PHASE9G2_MIGRATION);
            await assertMigration(target.client, PHASE9G2_CONTRACT_MIGRATION);
            await assertMigration(target.client, PHASE9G4_DELIVERY_MIGRATION);
            await assertMigration(target.client, PHASE9G4_EVIDENCE_MIGRATION);
            await assertMigration(target.client, MANUAL_FUNDING_AUDIT_MIGRATION);
            await assertMigration(target.client, REGISTRATION_COMPENSATION_MIGRATION);
            await assertMigration(target.client, "20261204140000_customer_money_registration_recovery");
            await assertMigration(target.client, REQUESTED_LOAN_AMOUNT_MIGRATION);
            await assertMigration(target.client, FINAL_SERVICE_PAYMENT_EXERCISE_MIGRATION);
            const migrationCount = await target.client.query('SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
            const count = migrationCount.rows[0].count;
            if (![32, 33, 34].includes(count)) refuse(`expected 32, 33 or exact S6 successor 34 isolated migrations before guarded regression tests, found ${count}.`);
            if (count >= 33) await assertMigration(target.client, "20261208120000_customer_money_synthetic_final_refund");
            if (count === 34) await assertMigration(target.client, "20261208140000_resale_listing_foundation");
            await cleanupPhase9EFixtures(target.client, target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION);
            await cleanupAuthTestFixtures(target.client, target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION);
            const rows = await target.client.query(`
                SELECT
                  (SELECT count(*) FROM "User" WHERE email LIKE 'p9b-%@example.invalid' OR email LIKE 'p9cd-%@example.invalid')::int AS users,
                  (SELECT count(*) FROM "CustomerMoneyAccount" a JOIN "User" u ON u.id=a."userId"
                    WHERE u.email LIKE 'p9b-%@example.invalid' OR u.email LIKE 'p9cd-%@example.invalid')::int AS accounts
            `);
            if (rows.rows[0].users || rows.rows[0].accounts) refuse("synthetic Phase 9B/9C–9D fixtures remain; inspect before re-running.");
            await target.client.end();
            open = false;
            const tests = [
                "tests/applicationDocuments.integration.test.js",
                "tests/customerMoney.test.js",
                "tests/customerMoney.integration.test.js",
                "tests/customerMoneyFunding.test.js",
                "tests/customerMoneyFunding.integration.test.js",
                "tests/customerMoneyRegistration.test.js",
                "tests/serviceProcessing.integration.test.js",
                "tests/customerMoneyRegistration.integration.test.js",
                "tests/customerMoneyCompensation.test.js",
                "tests/registrationPaymentConfirmationWorker.test.js",
                "tests/registrationPaymentRecovery.test.js",
                "tests/registrationDemo.test.js",
                "tests/requestedLoanAmount.test.js",
                "tests/delivery.test.js",
                "tests/authSessions.integration.test.js",
                "tests/superstoreCheckout.test.js",
            ];
            console.log(`Running focused Phase 9B/9C–9D tests against ${EXPECTED_DATABASE}; synthetic funding only and Superstore checkout remains disabled.`);
            const testNamePattern = process.env.PHASE9_TEST_NAME_PATTERN;
            // These suites share one isolated PostgreSQL database and some assertions
            // compare global queue counts. Keep file-level fixture work deterministic.
            runCommand(["--test", "--test-concurrency=1", ...(testNamePattern ? ["--test-name-pattern", testNamePattern] : []), ...tests], target.connectionString, target.settings, {
                MANUAL_FINANCIAL_TEST_MODE: "0",
                CUSTOMER_MONEY_FUNDING_TEST_MODE: "1", CUSTOMER_MONEY_FUNDING_LIVE: "0",
                CUSTOMER_MONEY_SYNTHETIC_SCAN_RESULT: "CLEAN",
                INDIPAY_CUSTOMER_MONEY_TEST_INSTRUCTIONS_JSON: JSON.stringify({ mode: "SYNTHETIC_TEST", testOnly: true,
                    id: "synthetic-phase9cd", version: "test-v1", sourceScope: "synthetic-phase9cd-account",
                    methods: [{ id: "synthetic-transfer", label: "Synthetic transfer", destinationLabel: "Test only",
                        destination: "No payment account exists. Do not transfer money.",
                        instructions: ["Use synthetic references only; no real transfer of money."] }] }),
            });
            return;
        }

        if (action === "validate") {
            await target.client.end();
            open = false;
            prisma(["validate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
            prisma(["generate", "--schema", "prisma/schema.prisma"], target.connectionString, target.settings);
            console.log("Prisma schema validation and client generation completed after isolated identity verification.");
            return;
        }

        if (action === "status") {
            const fixtures = await target.client.query(`
                SELECT count(*)::int AS users
                  FROM "User"
                 WHERE email LIKE 'p9b-%@example.invalid' OR email LIKE 'p9cd-%@example.invalid' OR email LIKE 'auth-%@example.invalid'
            `);
            const accounting = await target.client.query(`
                WITH ledger AS (
                    SELECT "accountId", "userId",
                           sum(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END) AS ledger_paise
                      FROM "CustomerMoneyLedgerEntry"
                     WHERE "fundingClassification"='VERIFIED_CUSTOMER_FUNDS'
                     GROUP BY "accountId", "userId"
                )
                SELECT count(*)::int AS accounts,
                       coalesce(sum(a."balancePaise"), 0)::text AS stored_paise,
                       count(*) FILTER (WHERE a."balancePaise" <> coalesce(l.ledger_paise, 0))::int AS mismatches,
                       (SELECT count(*)::int FROM "CustomerMoneyLedgerEntry") AS entries,
                       coalesce((SELECT sum(CASE WHEN direction='CREDIT' THEN "amountPaise" ELSE -"amountPaise" END)
                                   FROM "CustomerMoneyLedgerEntry"
                                  WHERE "fundingClassification"='VERIFIED_CUSTOMER_FUNDS'), 0)::text AS ledger_net_paise
                  FROM "CustomerMoneyAccount" a
                  LEFT JOIN ledger l ON l."accountId"=a.id AND l."userId"=a."userId"
            `);
            console.log(`Synthetic fixture cleanup: ${fixtures.rows[0].users} Phase 9B/9C–9D/auth users remain.`);
            console.log(`Read-only Customer Money reconciliation: ${JSON.stringify(accounting.rows[0])}.`);
            const { rows: [recoverySchema] } = await target.client.query(
                `SELECT to_regclass('"CustomerMoneyRegistrationRecovery"') IS NOT NULL AS present`);
            if (recoverySchema.present) {
                const { rows: [recoveryCounts] } = await target.client.query(`SELECT
                    (SELECT count(*)::int FROM "CustomerMoneyRegistrationRecovery") AS recoveries,
                    (SELECT count(*)::int FROM "CustomerMoneyRegistrationPaymentCompensation") AS compensations,
                    (SELECT count(*)::int FROM "CustomerMoneyRegistrationPaymentCompensationAudit") AS compensation_audits`);
                console.log(`Read-only isolated recovery totals: ${JSON.stringify(recoveryCounts)}.`);
            }
            if (fixtures.rows[0].users || Number(accounting.rows[0].mismatches) !== 0) {
                refuse("synthetic fixtures remain or Customer Money account totals do not reconcile.");
            }
            const phase8 = await target.client.query(
                'SELECT count(*)::int AS applied FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
                [PHASE8_MIGRATION],
            );
            const phase9b = await target.client.query(
                'SELECT count(*)::int AS applied FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
                [PHASE9B_MIGRATION],
            );
            const phase9bName = await target.client.query(
                'SELECT count(*)::int AS applied FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
                [PHASE9B_NAME_MIGRATION],
            );
            const phase9cd = await target.client.query(
                'SELECT count(*)::int AS applied FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
                [PHASE9CD_MIGRATION],
            );
            const phase9e = await target.client.query(
                'SELECT count(*)::int AS applied FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
                [PHASE9E_MIGRATION],
            );
            console.log(`Migration prerequisites: Phase 8 ${phase8.rows[0].applied ? "applied" : "missing"}; Phase 9B foundation ${phase9b.rows[0].applied ? "applied" : "pending"}; index-name follow-up ${phase9bName.rows[0].applied ? "applied" : "pending"}; Phase 9C–9D ${phase9cd.rows[0].applied ? "applied" : "pending"}; Phase 9E ${phase9e.rows[0].applied ? "applied" : "pending"}.`);
            await target.client.end();
            open = false;
            prisma(["migrate", "status", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
            if (phase9b.rows[0].applied && phase9bName.rows[0].applied && phase9cd.rows[0].applied && phase9e.rows[0].applied) {
                prisma(["migrate", "diff", "--from-schema", "prisma/schema.prisma", "--to-config-datasource", "--exit-code", "--config", "prisma7.config.ts"], target.connectionString, target.settings);
                console.log("Schema drift check passed for the isolated Indipay database.");
            }
            return;
        }
        if (action === "diagnose-index") {
            const constraints = await target.client.query(`
                SELECT conname, contype FROM pg_constraint
                 WHERE conrelid = '"CustomerMoneyLedgerEntry"'::regclass
                 ORDER BY conname
            `);
            const indexes = await target.client.query(`
                SELECT indexname FROM pg_indexes
                 WHERE schemaname = 'public' AND tablename = 'CustomerMoneyLedgerEntry'
                 ORDER BY indexname
            `);
            const failed = await target.client.query(
                'SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back FROM "_prisma_migrations" WHERE migration_name=$1 ORDER BY started_at DESC LIMIT 1',
                [PHASE9B_NAME_MIGRATION],
            );
            console.log(JSON.stringify({ constraints: constraints.rows, indexes: indexes.rows, attemptedMigration: failed.rows[0] ?? null }, null, 2));
            return;
        }
        if (action === "inspect-ledger-permissions") {
            const roles = await target.client.query(`
                SELECT current_user AS connected_role, current_database() AS connected_database,
                       current_setting('is_superuser') AS is_superuser,
                       has_database_privilege(current_user, current_database(), 'CREATE') AS database_create
            `);
            const roleInventory = await target.client.query(`
                SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin
                  FROM pg_roles
                 WHERE rolname NOT LIKE 'pg_%' AND rolname NOT IN ('postgres')
                 ORDER BY rolname
            `);
            const ownership = await target.client.query(`
                SELECT n.nspname AS schema_name, c.relname AS table_name, pg_get_userbyid(c.relowner) AS owner
                  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                 WHERE n.nspname='public' AND c.relname IN ('CustomerMoneyLedgerEntry','CustomerMoneyAccount')
                 ORDER BY c.relname
            `);
            const grants = await target.client.query(`
                SELECT grantee, privilege_type, is_grantable
                  FROM information_schema.role_table_grants
                 WHERE table_schema='public' AND table_name='CustomerMoneyLedgerEntry'
                 ORDER BY grantee, privilege_type
            `);
            console.log(JSON.stringify({ connection: roles.rows[0], availableRoles: roleInventory.rows, ownership: ownership.rows, ledgerGrants: grants.rows }, null, 2));
            return;
        }
        refuse("supported actions are status, validate, migrate, recover-migration, inspect-ledger-permissions, and test.");
    } finally { if (open) await target.client.end(); }
}

main().catch((error) => {
    console.error(error.message || "Phase 9B runner failed; credentials masked.");
    process.exitCode = 1;
});
