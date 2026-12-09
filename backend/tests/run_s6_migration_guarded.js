
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { parse } = require("dotenv");
const { Client } = require("pg");

const ROOT = path.resolve(__dirname, "..");

const REVISION =
    "20261208140000_resale_listing_foundation";

const PARENT =
    "20261208120000_customer_money_synthetic_final_refund";

const GRANDPARENT =
    "20261207190000_customer_money_final_service_payment_exercise";

const REFUND_SHA256 =
    "9397b87dae8e1a00d90644a1eeebcc9e0a3dbe7d1ea2114288fdd058dfe056e2";

const MIGRATION_SHA256 =
    "ec493cfbf9e0bbfaa99d32b9c4f5690e74b9c689896529011dc23deb0a7f8f7c";

const SHOPPING = "20261208160000_marketplace_shopping_state";
const SHOPPING_SHA256 = "972849ff2db88cc2a5429f9e4e52b7cfffc047d2e5231dc974f4864f149eeedc";

const MERCHANT = "20261208180000_merchant_registration_foundation";
const MERCHANT_SHA256 = "9d72402e68d268d42753bb3f08ea3ac092be3b98efaae05a8c4c563e8ea13f97";

const BRANDING = "20261209100000_merchant_store_branding";
const BRANDING_SHA256 = "9dddfe4c3357fdd22603437ad84c505b77a1d895a7a0cfa40580e1bbf02cf69b";

const LOOPBACK = new Set(["127.0.0.1", "::1"]);

function target(normal) {
    const settings = parse(
        fs.readFileSync(
            path.join(
                ROOT,
                normal ? ".env" : ".env.phase2.local"
            )
        )
    );

    const database = normal
        ? "indipay"
        : "indipay_registration_phase2";

    const role = normal
        ? "postgres"
        : "indipay_phase2_app";

    const connectionString =
        settings[
            normal
                ? "DATABASE_URL"
                : "INDIPAY_DEMO_DATABASE_URL"
        ];

    const token =
        settings.INDIPAY_REGISTRATION_DEMO_ISOLATION;

    let url;

    try {
        url = new URL(connectionString);
    } catch {
        throw new Error("Invalid configured database URL.");
    }

    if (
        !["postgres:", "postgresql:"].includes(url.protocol) ||
        url.pathname !== "/" + database ||
        decodeURIComponent(url.username) !== role ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        (url.port && url.port !== "5432") ||
        [...url.searchParams.keys()].some(
            k => !["sslmode", "application_name", "schema"].includes(k)
        ) ||
        url.searchParams.getAll("schema").some(
            schema => schema !== "public"
        ) ||
        (!normal && !/^[a-f0-9]{64}$/.test(token || ""))
    ) {
        throw new Error(
            "Configured connection does not match the guarded target."
        );
    }

    return {
        normal,
        database,
        role,
        connectionString,
        token
    };
}

async function inspect(settings) {
    const client = new Client({
        connectionString: settings.connectionString,
        connectionTimeoutMillis: 5000
    });

    await client.connect();

    try {
        const { rows: [i] } = await client.query(`
            SELECT
                current_database() AS db,
                current_user AS role,
                session_user AS session_role,
                host(inet_server_addr()) AS address,
                inet_server_port() AS port
        `);

        if (
            i.db !== settings.database ||
            i.role !== settings.role ||
            i.session_role !== i.role ||
            i.port !== 5432 ||
            !LOOPBACK.has(i.address)
        ) {
            throw new Error(
                "Connected database identity mismatch."
            );
        }

        if (!settings.normal) {
            const { rows: [g] } = await client.query(`
                SELECT
                    pg_get_userbyid(s.nspowner) AS schema_owner,
                    pg_get_userbyid(t.relowner) AS table_owner,
                    has_schema_privilege(
                        current_user, s.oid, 'USAGE'
                    ) AS usage,
                    has_schema_privilege(
                        current_user, s.oid, 'CREATE'
                    ) AS create,
                    has_table_privilege(
                        current_user, t.oid, 'SELECT'
                    ) AS read,
                    has_table_privilege(
                        current_user,
                        t.oid,
                        'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER'
                    ) AS write,
                    (
                        SELECT count(*)::int
                        FROM indipay_demo_guard.isolation
                        WHERE purpose = 'indipay-registration'
                        AND database_name = current_database()
                        AND login_role = session_user
                        AND token = $1
                    ) AS matches
                FROM pg_namespace s
                JOIN pg_class t ON t.relnamespace = s.oid
                WHERE s.nspname = 'indipay_demo_guard'
                AND t.relname = 'isolation'
            `, [settings.token]);

            if (
                !g ||
                g.schema_owner !== "postgres" ||
                g.table_owner !== "postgres" ||
                !g.usage ||
                g.create ||
                !g.read ||
                g.write ||
                g.matches !== 1
            ) {
                throw new Error(
                    "Administrator-owned Indipay cleanup guard failed verification."
                );
            }
        }

        const dirs = fs.readdirSync(
            path.join(ROOT, "prisma", "migrations"),
            { withFileTypes: true }
        )
            .filter(d => d.isDirectory())
            .map(d => d.name)
            .sort();

        if (
            ![34, 35, 36, 37].includes(dirs.length) ||
            (dirs.length >= 35 && dirs[34] !== SHOPPING) ||
            (dirs.length >= 36 && dirs[35] !== MERCHANT) ||
            (dirs.length === 37 && dirs[36] !== BRANDING) ||
            dirs[31] !== GRANDPARENT ||
            dirs[32] !== PARENT ||
            dirs[33] !== REVISION
        ) {
            throw new Error(
                "Unexpected migration directory chain."
            );
        }

        const sql = fs.readFileSync(
            path.join(
                ROOT,
                "prisma",
                "migrations",
                REVISION,
                "migration.sql"
            ),
            "utf8"
        ).replace(/\r\n/g, "\n");

        if (
            createHash("sha256")
                .update(sql)
                .digest("hex") !== MIGRATION_SHA256
        ) {
            throw new Error(
                "S6 migration contents changed; review before proceeding."
            );
        }

        const refundSql = fs.readFileSync(
            path.join(
                ROOT,
                "prisma",
                "migrations",
                PARENT,
                "migration.sql"
            ),
            "utf8"
        ).replace(/\r\n/g, "\n");

        if (
            createHash("sha256")
                .update(refundSql)
                .digest("hex") !== REFUND_SHA256
        ) {
            throw new Error(
                "Refund migration contents changed; review before proceeding."
            );
        }

        if (dirs.length >= 35) {
            const shoppingSql = fs.readFileSync(path.join(ROOT, "prisma", "migrations", SHOPPING, "migration.sql"), "utf8").replace(/\r\n/g, "\n");
            if (createHash("sha256").update(shoppingSql).digest("hex") !== SHOPPING_SHA256) throw new Error("S6.2 migration contents changed.");
        }

        if (dirs.length >= 36) {
            const merchantSql = fs.readFileSync(path.join(ROOT, "prisma", "migrations", MERCHANT, "migration.sql"), "utf8").replace(/\r\n/g, "\n");
            if (createHash("sha256").update(merchantSql).digest("hex") !== MERCHANT_SHA256) throw new Error("S6.3 migration contents changed.");
        }
        if (dirs.length === 37) {
            const brandingSql = fs.readFileSync(path.join(ROOT, "prisma", "migrations", BRANDING, "migration.sql"), "utf8").replace(/\r\n/g, "\n");
            if (createHash("sha256").update(brandingSql).digest("hex") !== BRANDING_SHA256) throw new Error("S6.3B migration contents changed.");
        }
        const { rows } = await client.query(`
            SELECT
                migration_name,
                finished_at,
                rolled_back_at
            FROM "_prisma_migrations"
            ORDER BY migration_name
        `);

        const applied = rows
            .filter(
                row => row.finished_at && !row.rolled_back_at
            )
            .map(row => row.migration_name);

        const allowedCounts = settings.normal
            ? [32, 33, 34, 35, 36, 37]
            : [33, 34, 35, 36, 37];

        if (
            !allowedCounts.includes(applied.length) || applied.length > dirs.length ||
            applied.some(
                (name, index) => name !== dirs[index]
            ) ||
            rows.some(
                row => !row.finished_at && !row.rolled_back_at
            )
        ) {
            throw new Error("Unexpected migration history.");
        }

        const { rows: [schema] } = await client.query(`
            SELECT
                to_regclass(
                    '"CustomerMoneyFinalServiceRefund"'
                ) IS NOT NULL AS refund,

                to_regclass(
                    '"ResaleListing"'
                ) IS NOT NULL AS listing,

                to_regclass(
                    '"ResaleListingImage"'
                ) IS NOT NULL AS image,

                to_regclass(
                    '"ResaleModerationEvent"'
                ) IS NOT NULL AS event,
                to_regclass('"MarketplaceCartItem"') IS NOT NULL AS cart,
                to_regclass('"ResaleShoppingState"') IS NOT NULL AS shopping,
                to_regclass('"MerchantRegistration"') IS NOT NULL AS merchant,
                to_regclass('"MerchantStoreBranding"') IS NOT NULL AS branding
        `);

        if (
            schema.refund !== (applied.length >= 33) ||
            schema.branding !== (applied.length >= 37) ||
            schema.merchant !== (applied.length >= 36) ||
            [schema.cart, schema.shopping].some(v => v !== (applied.length >= 35)) ||
            [schema.listing, schema.image, schema.event].some(
                v => v !== (applied.length >= 34)
            )
        ) {
            throw new Error(
                "Resale schema disagrees with migration history."
            );
        }

        const { rows: [financial] } = await client.query(`
            SELECT
                (
                    SELECT count(*)::text
                    FROM "CustomerMoneyAccount"
                ) AS accounts,

                (
                    SELECT coalesce(sum("balancePaise"), 0)::text
                    FROM "CustomerMoneyAccount"
                ) AS balance,

                (
                    SELECT count(*)::text
                    FROM "CustomerMoneyLedgerEntry"
                ) AS ledger,

                (
                    SELECT count(*)::text
                    FROM "CustomerMoneyRegistrationPayment"
                ) AS registrations,

                (
                    SELECT count(*)::text
                    FROM "CustomerMoneyFinalServicePaymentExercise"
                ) AS payments,

                ${
                    schema.refund
                        ? '(SELECT count(*)::text FROM "CustomerMoneyFinalServiceRefund")'
                        : "'0'::text"
                } AS refunds,

                (
                    SELECT count(*)::text
                    FROM "MarketplaceWallet"
                ) AS legacy_wallets,

                (
                    SELECT coalesce(sum("balancePaise"), 0)::text
                    FROM "MarketplaceWallet"
                ) AS legacy_balance,

                (
                    SELECT count(*)::text
                    FROM "MarketplaceLedgerEntry"
                ) AS legacy_ledger,

                (
                    SELECT coalesce(sum("amountPaise"), 0)::text
                    FROM "MarketplaceLedgerEntry"
                ) AS legacy_net,

                (
                    SELECT count(*)::text
                    FROM "MarketplaceOrder"
                ) AS legacy_orders
        `);

        console.log(
            `Verified ${i.db}, ${i.address}:5432, ` +
            `${i.role}/${i.session_role}, ` +
            `${applied.length} migrations.`
        );

        return {
            revision: applied.at(-1),
            financial
        };

    } finally {
        await client.end();
    }
}

function prisma(settings, ...args) {
    const result = spawnSync(
        process.execPath,
        [
            path.join(
                ROOT,
                "node_modules",
                "prisma",
                "build",
                "index.js"
            ),
            ...args,
            "--config",
            "prisma7.config.ts"
        ],
        {
            cwd: ROOT,
            stdio: "inherit",
            env: {
                ...process.env,
                DATABASE_URL: settings.connectionString,
                NODE_ENV: "development",
                MANUAL_FINANCIAL_TEST_MODE: "0",
                INDIPAY_SYNTHETIC_FINANCE_DECISION: ""
            }
        }
    );

    if (result.status !== 0) {
        throw new Error("Prisma command failed.");
    }
}

async function main() {
    const args = process.argv.slice(2);

    if (
        args.some(
            a => !["--normal-local", "--apply"].includes(a)
        )
    ) {
        throw new Error("Unsupported arguments.");
    }

    if (
        process.env.NODE_ENV === "production" ||
        process.env.RENDER
    ) {
        throw new Error("Production runtime refused.");
    }

    const settings = target(
        args.includes("--normal-local")
    );

    const before = await inspect(settings);
    if (fs.existsSync(path.join(ROOT, "prisma", "migrations", SHOPPING))) throw new Error("Use run_s6_2_migration_guarded.js for the S6.2 migration chain.");

    if (!args.includes("--apply")) {
        console.log(
            before.revision === REVISION
                ? "Read-only verification. Already applied."
                : `Read-only verification. Pending ${
                    before.revision === GRANDPARENT
                        ? PARENT + ", "
                        : ""
                }${REVISION}.`
        );

        return;
    }

    if (
        [GRANDPARENT, PARENT].includes(before.revision)
    ) {
        prisma(settings, "migrate", "deploy");
    }

    const after = await inspect(settings);

    if (
        after.revision !== REVISION ||
        JSON.stringify(after.financial) !==
            JSON.stringify(before.financial)
    ) {
        throw new Error(
            "Post-migration historical evidence or revision check failed."
        );
    }

    prisma(settings, "generate");

    await inspect(settings);

    prisma(settings, "migrate", "status");

    await inspect(settings);

    prisma(
        settings,
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--exit-code"
    );

    console.log(
        "Verified refund/Resale migration chain, " +
        "historical financial counts and Prisma drift."
    );
}

if (require.main === module) {
    main().catch(error => {
        console.error(error.code || error.message);
        process.exitCode = 1;
    });
}

module.exports = {
    inspect,
    target, prisma, SHOPPING, MERCHANT, BRANDING
};
