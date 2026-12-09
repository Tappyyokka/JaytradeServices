"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { parse } = require("dotenv");
const { configuredTarget } = require("../src/resale/localGate");
const { initializePrismaEnvironment, assertPrismaIdentity } = require("../src/resale/operatorDatabase");
const { target, inspect } = require("../tests/run_s6_migration_guarded");
const C = require("./resale-demo-catalogue");
const { sameSeller, sameListing } = require("./seed-resale-demo");

const args = new Set(process.argv.slice(2));
const allowedArgs = new Set(["--normal-local", "--apply"]);
const APPLY = args.has("--apply");
function assertArguments() {
    if ([...args].some(arg => !allowedArgs.has(arg)) || !args.has("--normal-local")) {
        throw new Error("Use --normal-local for read-only inspection, and add --apply only for explicitly authorized manual cleanup.");
    }
}
function guardedEnvironment() {
    const fileEnv = parse(fs.readFileSync(path.resolve(__dirname, "..", ".env")));
    const env = { ...fileEnv, ...process.env };
    if (env.NODE_ENV !== "development" || env.RESALE_LOCAL_ENABLED !== "1" ||
        ["RENDER", "VERCEL", "FLY_APP_NAME", "AWS_EXECUTION_ENV", "K_SERVICE"].some(key => env[key])) {
        throw new Error("Normal-local development configuration is unavailable or a production/cloud marker is present.");
    }
    const settings = target(true);
    if (settings.connectionString !== fileEnv.DATABASE_URL) {
        throw new Error("Environment file and guarded database connection disagree.");
    }
    if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== settings.connectionString) {
        throw new Error("Process DATABASE_URL conflicts with the guarded environment file target.");
    }
    const configured = configuredTarget({ ...env, DATABASE_URL: settings.connectionString });
    if (!configured || configured.db !== "indipay" || configured.role !== "postgres" ||
        settings.database !== configured.db || settings.role !== configured.role) {
        throw new Error("Configured target is not the allowed loopback indipay/postgres database.");
    }
    initializePrismaEnvironment(settings, {
        fileDatabaseUrl: fileEnv.DATABASE_URL,
        environmentDatabaseUrl: process.env.DATABASE_URL,
    });
    return settings;
}
function quoteIdentifier(value) { return `"${String(value).replaceAll('"', '""')}"`; }

async function dependencyConflicts(settings, sellerIds) {
    await inspect(settings);
    const client = new Client({ connectionString: settings.connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`SELECT current_database() AS db,current_user AS role,session_user AS session_role,host(inet_server_addr()) AS address,inet_server_port() AS port`);
        if (identity.db !== settings.database || identity.role !== settings.role || identity.session_role !== settings.role ||
            !["127.0.0.1", "::1"].includes(identity.address) || identity.port !== 5432 ||
            ![["indipay", "postgres"], ["indipay_registration_phase2", "indipay_phase2_app"]].some(([db, role]) => db === identity.db && role === identity.role)) {
            throw new Error("Connected target changed or is not the authorized local database.");
        }
        const { rows } = await client.query(`
            SELECT child_ns.nspname AS schema_name,child.relname AS table_name,child_att.attname AS column_name
            FROM pg_constraint fk
            JOIN pg_class child ON child.oid=fk.conrelid
            JOIN pg_namespace child_ns ON child_ns.oid=child.relnamespace
            JOIN LATERAL unnest(fk.conkey) WITH ORDINALITY child_key(attnum,position) ON true
            JOIN LATERAL unnest(fk.confkey) WITH ORDINALITY parent_key(attnum,position) ON parent_key.position=child_key.position
            JOIN pg_attribute child_att ON child_att.attrelid=child.oid AND child_att.attnum=child_key.attnum
            JOIN pg_attribute parent_att ON parent_att.attrelid=fk.confrelid AND parent_att.attnum=parent_key.attnum
            WHERE fk.contype='f' AND fk.confrelid='"User"'::regclass AND parent_att.attname='id'
              AND child_ns.nspname='public' AND child_att.atttypid='text'::regtype
            ORDER BY child_ns.nspname,child.relname,child_att.attname
        `);
        const conflicts = [];
        for (const row of rows) {
            if (["ResaleListing", "ResaleModerationEvent"].includes(row.table_name)) continue;
            const table = `${quoteIdentifier(row.schema_name)}.${quoteIdentifier(row.table_name)}`;
            const column = quoteIdentifier(row.column_name);
            const result = await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE ${column}=ANY($1::text[])`, [sellerIds]);
            if (result.rows[0].count) conflicts.push(`${row.table_name}.${row.column_name} has ${result.rows[0].count} unrelated reference(s)`);
        }
        for (const [table, column] of [
            ["ApplicationDemoCredit", "userId"], ["ApplicationDemoRegistration", "userId"],
            ["AdminAudit", "actorId"], ["ApplicationDocumentAudit", "actorUserId"],
        ]) {
            const result = await client.query(`SELECT count(*)::int AS count FROM ${quoteIdentifier("public")}.${quoteIdentifier(table)} WHERE ${quoteIdentifier(column)}=ANY($1::text[])`, [sellerIds]);
            if (result.rows[0].count) conflicts.push(`${table}.userId has ${result.rows[0].count} reference(s)`);
        }
        return conflicts;
    } finally { await client.end(); }
}

async function inspectFixtures(db, settings) {
    const products = C.catalogue();
    const missing = products.flatMap(p => p.images.filter(i => i.missing || i.error).map(i => i.filename));
    const [users, listings] = await Promise.all([
        db.user.findMany({ where: { OR: [
            { id: { in: C.sellers.map(s => s.id) } },
            { email: { in: C.sellers.map(s => s.email) } },
        ] }, include: { _count: { select: { authSessions: true, applications: true, resaleListings: true } } } }),
        db.resaleListing.findMany({ where: { id: { in: C.products.map(p => p.id) } }, include: { images: true, moderation: { orderBy: { version: "asc" } } } }),
    ]);
    const userById = new Map(users.map(user => [user.id, user]));
    const listingById = new Map(listings.map(listing => [listing.id, listing]));
    const conflicts = [];
    const moderatorIds = listings.map(listing => listing.moderation.find(event => event.version === 3)?.actorId).filter(Boolean);
    const moderators = moderatorIds.length ? await db.user.findMany({ where: { id: { in: [...new Set(moderatorIds)] }, role: "ADMIN", adminRole: { in: ["SUPER", "MARKETPLACE"] }, isActive: true }, select: { id: true } }) : [];
    const eligibleModerators = new Set(moderators.map(user => user.id));
    for (const seller of C.sellers) {
        const idRow = userById.get(seller.id);
        const emailRow = users.find(user => user.email === seller.email);
        if ((idRow && !sameSeller(idRow, seller)) || (emailRow && emailRow.id !== seller.id)) conflicts.push(`seller identity changed: ${seller.key}`);
        if (idRow && (idRow._count.authSessions || idRow._count.applications || idRow._count.resaleListings > C.products.filter(p => p.sellerId === seller.id).length)) {
            conflicts.push(`seller has a session, application, or unrelated listing: ${seller.key}`);
        }
    }
    for (const product of products) {
        const listing = listingById.get(product.id);
        if (!listing) continue;
        const moderatorId = listing.moderation.find(event => event.version === 3)?.actorId;
        if (!moderatorId || !eligibleModerators.has(moderatorId) || !sameListing(listing, product, moderatorId, product.images)) conflicts.push(`listing or moderation history changed: ${product.key}`);
    }
    const dependencies = await dependencyConflicts(settings, C.sellers.map(s => s.id));
    conflicts.push(...dependencies);
    const { revision } = await inspect(settings);
    if (["20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(revision)) {
        const count = await db.resaleShoppingState.count({ where: { listingId: { in: C.products.map(p => p.id) } } });
        if (count) conflicts.push(`Demo listings have ${count} customer shopping-state reference(s); cleanup refused.`);
    }
    return { products, users, listings, conflicts, missing, settings };
}

async function cleanup(db, state) {
    if (state.conflicts.length || state.missing.length) throw new Error("Cleanup refused because ownership, dependencies, or fixture assets could not be verified.");
    const listingIds = C.products.map(product => product.id);
    const sellerIds = C.sellers.map(seller => seller.id);
    const eventIds = C.products.flatMap(product => [1,2,3].map(version => C.deterministicUuid(`event:${product.key}:${version}`)));
    const imageIds = C.products.flatMap(product => [1,2,3].map(position => C.deterministicUuid(`image:${product.key}:${position}`)));
    await db.$transaction(async tx => {
        const changed = await inspectFixtures(tx, state.settings);
        if (changed.conflicts.length || changed.missing.length) throw new Error("Cleanup preconditions changed; transaction aborted.");
        await tx.resaleModerationEvent.deleteMany({ where: { id: { in: eventIds }, listingId: { in: listingIds }, reason: C.FIXTURE_REASON } });
        await tx.resaleListingImage.deleteMany({ where: { id: { in: imageIds }, listingId: { in: listingIds } } });
        await tx.resaleListing.deleteMany({ where: { id: { in: listingIds }, sellerId: { in: sellerIds }, status: "PUBLISHED", version: 3 } });
        await tx.user.deleteMany({ where: { id: { in: sellerIds }, email: { in: C.sellers.map(s => s.email) }, role: "CUSTOMER", adminRole: null } });
    }, { isolationLevel: "Serializable", timeout: 60000 });
    const [remainingListings, remainingImages, remainingEvents, remainingSellers] = await Promise.all([
        db.resaleListing.count({ where: { id: { in: listingIds } } }),
        db.resaleListingImage.count({ where: { listingId: { in: listingIds } } }),
        db.resaleModerationEvent.count({ where: { listingId: { in: listingIds } } }),
        db.user.count({ where: { id: { in: sellerIds } } }),
    ]);
    if (remainingListings || remainingImages || remainingEvents || remainingSellers) throw new Error("Post-cleanup verification found remaining fixture records.");
}

async function main() {
    assertArguments();
    if (process.env.NODE_ENV === "production" || process.env.RENDER || process.env.VERCEL || process.env.FLY_APP_NAME) throw new Error("Production/cloud runtime refused.");
    const settings = guardedEnvironment();
    const before = await inspect(settings);
    if (!["20261208140000_resale_listing_foundation", "20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(before.revision)) throw new Error("The S6 migration is not current.");
    const prisma = require("../src/config/prisma");
    try {
        await assertPrismaIdentity(prisma, settings);
        const state = await inspectFixtures(prisma, settings);
        state.settings = settings;
        console.log(`Verified target: ${settings.database}, loopback PostgreSQL:5432, ${settings.role}/${settings.role}.`);
        console.log(`Matching deterministic demo sellers: ${state.users.filter(user => C.sellers.some(s => s.id === user.id && s.email === user.email)).length}/${C.sellers.length}.`);
        console.log(`Matching deterministic demo listings: ${state.listings.length}/${C.products.length}; attached images: ${state.listings.reduce((n,row) => n + row.images.length,0)}.`);
        console.log(`Ownership/dependency conflicts: ${state.conflicts.length}; missing or invalid fixture assets: ${state.missing.length}.`);
        for (const conflict of state.conflicts) console.log(`Conflict: ${conflict}`);
        console.log(`Safe to proceed: ${state.conflicts.length === 0 && state.missing.length === 0 ? "yes" : "no"}.`);
        if (APPLY) {
            await cleanup(prisma, state);
            console.log("Exact S6.1 fixture cleanup completed and verified.");
        } else {
            console.log("Read-only mode: no records were changed. Add --apply only when manually authorizing cleanup.");
        }
    } finally { await prisma.$disconnect(); }
}

if (require.main === module) main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });

module.exports = { assertArguments, guardedEnvironment, dependencyConflicts, inspectFixtures, cleanup };
