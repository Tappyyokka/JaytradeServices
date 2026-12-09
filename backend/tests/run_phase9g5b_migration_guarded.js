"use strict";

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("dotenv");
const { Client } = require("pg");

const DATABASE = "indipay_registration_phase2";
const ROLE = "indipay_phase2_app";
const MIGRATION = "20261204130000_customer_money_registration_payment_compensation";
const ROOT = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT, ".env.phase2.local");
const MIGRATIONS_PATH = path.join(ROOT, "prisma", "migrations");

function refuse(message) { throw new Error(`Phase 9G.5B migration guard refused: ${message}`); }

function targetConfiguration() {
    if (process.env.NODE_ENV === "production" || process.env.RENDER) refuse("production process environment is active.");
    const settings = parse(fs.readFileSync(ENV_PATH));
    const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
    if (!connectionString) refuse("isolated database URL is missing.");
    const url = new URL(connectionString);
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!url.protocol.startsWith("postgres") || url.pathname !== `/${DATABASE}` ||
        decodeURIComponent(url.username) !== ROLE || !["localhost", "127.0.0.1", "::1"].includes(host) ||
        (url.port && url.port !== "5432") || !/^[a-f0-9]{64}$/.test(settings.INDIPAY_REGISTRATION_DEMO_ISOLATION || "")) {
        refuse("configured target is not the approved isolated loopback database; credentials remain masked.");
    }
    return { settings, connectionString };
}

async function verifyConnected(target, expectedCount = null) {
    const client = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS database_name,
            inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
            current_user AS current_role, session_user AS session_role`);
        const address = (identity.server_address || "").split("/")[0].replace(/^::ffff:/, "");
        if (identity.database_name !== DATABASE || identity.current_role !== ROLE || identity.session_role !== ROLE ||
            !address || !net.isIP(address) || !["127.0.0.1", "::1"].includes(address) || identity.server_port !== 5432) {
            refuse("connected database identity, role, loopback address, or port does not match the approved isolated target.");
        }
        const guard = await client.query(`SELECT count(*)::int AS count FROM indipay_demo_guard.isolation
            WHERE purpose='indipay-registration' AND token=$1 AND database_name=current_database() AND login_role=session_user`,
        [target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION]);
        if (guard.rows[0].count !== 1) refuse("isolated synthetic and fixture-cleanup guard does not match this database session.");
        const directories = fs.readdirSync(MIGRATIONS_PATH, { withFileTypes: true })
            .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        if (directories.length !== 29 || directories.at(-1) !== MIGRATION) {
            refuse(`expected exactly 29 migration directories with ${MIGRATION} last.`);
        }
        const applied = await client.query(`SELECT migration_name FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
        const appliedNames = applied.rows.map((row) => row.migration_name);
        const currentCount = appliedNames.length;
        if (![28, 29].includes(currentCount) || (expectedCount != null && currentCount !== expectedCount)) {
            refuse(`expected the guarded isolated schema at 28 or 29 migrations, found ${currentCount}.`);
        }
        const expectedApplied = currentCount === 28 ? directories.filter((name) => name !== MIGRATION) : directories;
        if (
            expectedApplied.some((name) => !appliedNames.includes(name)) ||
            appliedNames.some((name) => !expectedApplied.includes(name))) {
            refuse(`expected exactly ${expectedCount} fully applied isolated migrations.`);
        }
        const attempts = await client.query(`SELECT finished_at, rolled_back_at, logs FROM "_prisma_migrations"
            WHERE migration_name=$1 ORDER BY started_at`, [MIGRATION]);
        const unresolved = attempts.rows.filter((row) => !row.finished_at && !row.rolled_back_at);
        if ((currentCount === 28 && unresolved.length > 1) || (currentCount === 29 && unresolved.length !== 0)) {
            refuse("the compensation migration history has an unexpected state; inspect it before retrying.");
        }
        if (currentCount === 28 && unresolved.length === 1 &&
            !(/constraint "CustomerMoneyRegistrationPaymentCompensation_originalDebitLedge" for relation .* already exists/i.test(unresolved[0].logs || "") ||
              /function "CMRegOutbox_initial_state_guard" already exists with same argument types/i.test(unresolved[0].logs || "") ||
              /type "CustomerMoneyRegistrationPaymentCompensationAuditAction" already exists/i.test(unresolved[0].logs || ""))) {
            refuse("the isolated compensation migration failed for an unrecognized reason; refusing automatic recovery.");
        }
        console.log(`Guard passed: configured=${DATABASE}, connected=${identity.database_name}, ${address}:5432, roles=${ROLE}/${ROLE}; ${currentCount} applied migrations, cleanup token authorized; credentials masked.`);
        return { client, identity, failedAttempt: unresolved[0] || null, migrationApplied: currentCount === 29 };
    } catch (error) {
        await client.end().catch(() => {});
        throw error;
    }
}

async function financialSnapshot(client) {
    const { rows: [row] } = await client.query(`SELECT
        (SELECT count(*)::text FROM "CustomerMoneyAccount") AS accounts,
        (SELECT coalesce(sum("balancePaise"), 0)::text FROM "CustomerMoneyAccount") AS stored_balance_paise,
        (SELECT count(*)::text FROM "CustomerMoneyLedgerEntry") AS ledger_entries,
        (SELECT coalesce(sum(CASE WHEN "direction" = 'CREDIT' THEN "amountPaise" ELSE -"amountPaise" END), 0)::text
           FROM "CustomerMoneyLedgerEntry" WHERE "fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS') AS ledger_net_paise,
        (SELECT count(*)::text FROM "CustomerMoneyRegistrationPayment") AS registration_payments,
        (SELECT count(*)::text FROM "CustomerMoneyRegistrationConfirmationOutbox") AS confirmation_outbox`);
    return row;
}

async function verifySchema(client) {
    const { rows: [row] } = await client.query(`SELECT
        to_regclass('"CustomerMoneyRegistrationPaymentCompensation"') IS NOT NULL AS compensation_table,
        to_regclass('"CustomerMoneyRegistrationPaymentCompensationAudit"') IS NOT NULL AS audit_table,
        EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='"CustomerMoneyRegistrationConfirmationOutbox"'::regclass
            AND attname='decisionEvidenceMac' AND NOT attisdropped AND atttypmod=68) AS evidence_mac_column,
        EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
            WHERE t.typname='CustomerMoneyTransactionType' AND e.enumlabel='REGISTRATION_PAYMENT_COMPENSATION') AS ledger_classification,
        to_regtype('"CustomerMoneyRegistrationPaymentCompensationAuditAction"') IS NOT NULL AS audit_action_type,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='CustomerMoneyRegistrationPaymentCompensation_immutable'
            AND NOT tgisinternal) AS compensation_immutable_trigger,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='CustomerMoneyRegistrationPaymentCompensationAudit_immutable'
            AND NOT tgisinternal) AS audit_immutable_trigger,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='CustomerMoneyRegistrationCompensation_requires_record'
            AND NOT tgisinternal) AS deferred_ledger_binding_trigger,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='CMRegOutbox_initial_state_guard'
            AND NOT tgisinternal) AS outbox_initial_state_trigger`);
    if (Object.values(row).some((value) => value !== true)) refuse("post-migration compensation schema, immutability, or outbox evidence guards are incomplete.");
}

async function recoverKnownFailedAttempt(target, before) {
    if (!before.failedAttempt) return before;
    const { rows: [state] } = await before.client.query(`SELECT
        to_regclass('"CustomerMoneyRegistrationPaymentCompensation"') IS NOT NULL AS compensation_table,
        to_regclass('"CustomerMoneyRegistrationPaymentCompensationAudit"') IS NOT NULL AS audit_table,
        EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='"CustomerMoneyRegistrationConfirmationOutbox"'::regclass
            AND attname='decisionEvidenceMac' AND NOT attisdropped) AS evidence_mac_column,
        EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
            WHERE t.typname='CustomerMoneyTransactionType' AND e.enumlabel='REGISTRATION_PAYMENT_COMPENSATION') AS ledger_classification,
        to_regtype('"CustomerMoneyRegistrationPaymentCompensationAuditAction"') IS NOT NULL AS audit_action_type,
        EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='CMRegOutbox_initial_state_guard' AND NOT tgisinternal) AS initial_state_trigger,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CMRegOutbox_decision_evidence_mac_check') AS mac_check,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CustomerMoneyLedgerEntry_direction_matches_type') AS ledger_direction_check,
        position('decisionEvidenceMac' IN pg_get_functiondef('"CMRegOutbox_delivery_evidence_immutable"()'::regprocedure)) > 0 AS outbox_function_changed`);
    const knownPartialState = state.compensation_table === false && state.audit_table === false &&
        state.evidence_mac_column === true && state.ledger_classification === true && state.initial_state_trigger === true &&
        state.audit_action_type === true && state.mac_check === true && state.ledger_direction_check === true &&
        state.outbox_function_changed === true;
    if (!knownPartialState) {
        console.log(`Failed-migration schema markers: ${JSON.stringify(state)}.`);
        await before.client.end();
        refuse("the failed migration left partial schema changes; refusing to resolve it automatically.");
    }
    await before.client.end();
    prisma(["migrate", "resolve", "--rolled-back", MIGRATION], target);
    const verified = await verifyConnected(target, 28);
    if (verified.failedAttempt) refuse("the failed migration attempt remains unresolved after guarded rollback resolution.");
    console.log("Recovered the known rolled-back isolated migration attempt after confirming no partial schema changes.");
    return verified;
}

function prisma(args, target) {
    const cli = path.join(ROOT, "node_modules", "prisma", "build", "index.js");
    const result = spawnSync(process.execPath, [cli, ...args, "--config", "prisma7.config.ts"], {
        cwd: ROOT,
        stdio: "inherit",
        env: {
            ...process.env,
            DATABASE_URL: target.connectionString,
            NODE_ENV: "development",
            MANUAL_FINANCIAL_TEST_MODE: "0",
            INDIPAY_REGISTRATION_DEMO: "0",
            INDIPAY_REGISTRATION_DEMO_ISOLATION: target.settings.INDIPAY_REGISTRATION_DEMO_ISOLATION,
        },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Prisma command exited with status ${result.status}.`);
}

async function main() {
    const target = targetConfiguration();
    let before = await verifyConnected(target);
    if (before.migrationApplied) {
        await verifySchema(before.client);
        await financialSnapshot(before.client);
        await before.client.end();
        prisma(["validate", "--schema", "prisma/schema.prisma"], target);
        prisma(["generate", "--schema", "prisma/schema.prisma"], target);
        const current = await verifyConnected(target, 29);
        await current.client.end();
        prisma(["migrate", "status"], target);
        const driftCheck = await verifyConnected(target, 29);
        await driftCheck.client.end();
        prisma(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"], target);
        console.log(`Verified ${MIGRATION} only on ${DATABASE}; schema status and drift checks passed.`);
        return;
    }
    before = await recoverKnownFailedAttempt(target, before);
    const beforeFinancialSnapshot = await financialSnapshot(before.client);
    await before.client.end();

    prisma(["validate", "--schema", "prisma/schema.prisma"], target);
    prisma(["generate", "--schema", "prisma/schema.prisma"], target);
    prisma(["migrate", "deploy"], target);

    const after = await verifyConnected(target, 29);
    await verifySchema(after.client);
    const afterFinancialSnapshot = await financialSnapshot(after.client);
    if (JSON.stringify(beforeFinancialSnapshot) !== JSON.stringify(afterFinancialSnapshot)) {
        refuse("financial account, ledger, registration-payment, or outbox values changed during the additive migration.");
    }
    const applied = await after.client.query(`SELECT count(*)::int AS count FROM "_prisma_migrations"
        WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL`, [MIGRATION]);
    if (applied.rows[0].count !== 1) refuse("the compensation migration did not finish successfully.");
    await after.client.end();

    const beforeStatus = await verifyConnected(target, 29);
    await beforeStatus.client.end();
    prisma(["migrate", "status"], target);
    const beforeDiff = await verifyConnected(target, 29);
    await beforeDiff.client.end();
    prisma(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"], target);
    console.log(`Applied and verified ${MIGRATION} only on ${DATABASE}; schema status and drift checks passed.`);
}

main().catch((error) => {
    console.error(error.message || "Phase 9G.5B migration failed; credentials masked.");
    process.exitCode = 1;
});
