"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { parse } = require("dotenv");
const bcrypt = require("bcryptjs");
const { configuredTarget } = require("../src/resale/localGate");
const { initializePrismaEnvironment, assertPrismaIdentity } = require("../src/resale/operatorDatabase");
const { target, inspect } = require("../tests/run_s6_migration_guarded");
const C = require("./resale-demo-catalogue");

const ENV_FILE = path.resolve(__dirname, "..", ".env");
const args = new Set(process.argv.slice(2));
const allowedArgs = new Set(["--normal-local", "--apply"]);
const APPLY = args.has("--apply");

function assertArguments() {
    if ([...args].some(arg => !allowedArgs.has(arg)) || !args.has("--normal-local")) {
        throw new Error("Use --normal-local for read-only inspection, and add --apply only for an explicitly requested manual seed.");
    }
}

function guardedEnvironment() {
    const fileEnv = parse(fs.readFileSync(ENV_FILE));
    const env = { ...fileEnv, ...process.env };
    if (env.NODE_ENV !== "development" || env.RESALE_LOCAL_ENABLED !== "1") {
        throw new Error("Normal-local development and RESALE_LOCAL_ENABLED=1 are required.");
    }
    for (const marker of ["RENDER", "VERCEL", "FLY_APP_NAME", "AWS_EXECUTION_ENV", "K_SERVICE"]) {
        if (env[marker]) throw new Error("A production/cloud runtime marker is present.");
    }
    const settings = target(true);
    if (settings.connectionString !== fileEnv.DATABASE_URL) {
        throw new Error("Environment file and guarded database connection disagree.");
    }
    if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== settings.connectionString) {
        throw new Error("Process DATABASE_URL conflicts with the guarded environment file target.");
    }
    const configured = configuredTarget({ ...env, DATABASE_URL: settings.connectionString });
    if (!configured || configured.db !== "indipay" || configured.role !== "postgres") {
        throw new Error("Configured connection is not the allowed loopback indipay/postgres target.");
    }
    if (settings.database !== configured.db || settings.role !== configured.role) {
        throw new Error("Guarded runner and application target disagree.");
    }
    initializePrismaEnvironment(settings, {
        fileDatabaseUrl: fileEnv.DATABASE_URL,
        environmentDatabaseUrl: process.env.DATABASE_URL,
    });
    return settings;
}

function sameDate(left, right) { return new Date(left).getTime() === new Date(right).getTime(); }
function sameSeller(row, seller) {
    return row.id === seller.id && row.email === seller.email && row.name === seller.name &&
        row.role === "CUSTOMER" && row.adminRole == null && row.isActive === true &&
        row.phone == null && row.accountId == null && row.referralCode == null && row.referredById == null;
}
function sameListing(row, product, moderatorId, expectedImages) {
    const data = C.expectedListingData(product);
    if (!row || row.id !== product.id || row.sellerId !== product.sellerId) return false;
    for (const [key, expected] of Object.entries(data)) {
        if (key === "publishedAt" ? !sameDate(row[key], expected) : row[key] !== expected) return false;
    }
    if (!sameDate(row.createdAt, new Date(product.publishedAt.getTime() - 120_000)) ||
        !sameDate(row.updatedAt, product.publishedAt)) return false;
    const images = [...row.images].sort((a,b) => a.position - b.position);
    if (images.length !== expectedImages.length || images.some((image, index) =>
        image.id !== C.deterministicUuid(`image:${product.key}:${index + 1}`) ||
        image.position !== index || image.mimeType !== "image/png" ||
        image.sha256 !== expectedImages[index].sha256 ||
        !Buffer.from(image.content).equals(expectedImages[index].content))) return false;
    const events = [...row.moderation].sort((a,b) => a.version - b.version);
    const expectedEvents = C.fixtureEvents(product, moderatorId);
    return events.length === expectedEvents.length && events.every((event, index) => {
        const expected = expectedEvents[index];
        return event.id === C.deterministicUuid(`event:${product.key}:${expected.version}`) &&
            event.version === expected.version && event.actorId === expected.actorId &&
            event.action === expected.action && event.reason === expected.reason &&
            sameDate(event.createdAt, expected.createdAt);
    });
}

async function preflight(db, products, moderatorId) {
    const expectedImageIds = products.flatMap(product => product.images.map((_, index) => C.deterministicUuid(`image:${product.key}:${index + 1}`)));
    const expectedEventIds = products.flatMap(product => [1,2,3].map(version => C.deterministicUuid(`event:${product.key}:${version}`)));
    const [userRows, listingRows, moderators, imageRows, eventRows, legacyCredits, demoRegistrations, adminAudits, documentAudits] = await Promise.all([
        db.user.findMany({ where: { OR: [
            { id: { in: C.sellers.map(s => s.id) } },
            { email: { in: C.sellers.map(s => s.email) } },
        ] }, include: { _count: { select: {
            authSessions: true, applications: true, resaleListings: true, resaleEvents: true,
            customerMoneyLedgerActions: true, customerMoneyFundingRequests: true,
            reviewedCustomerMoneyFundingRequests: true, customerMoneyFundingNotifications: true,
            customerMoneyRegistrationPayments: true, customerMoneyRegistrationPaymentAudits: true,
            customerMoneyRegistrationPaymentCompensations: true,
            customerMoneyRegistrationPaymentCompensationAudits: true,
            customerMoneyFinalServicePaymentExercises: true, customerMoneyFinalServicePaymentAudits: true,
            marketplaceOrders: true, marketplaceAddresses: true, marketplaceCheckouts: true,
            marketplaceFollows: true, marketplaceProductStates: true,
            marketplaceReviews: true, marketplaceReviewReports: true,
            referrals: true,
        } }, marketplaceStore: true, marketplaceWallet: true, customerMoneyAccount: true } }),
        db.resaleListing.findMany({ where: { id: { in: C.products.map(p => p.id) } }, include: { images: true, moderation: true } }),
        db.user.findMany({ where: { id: moderatorId, role: "ADMIN", adminRole: { in: ["SUPER", "MARKETPLACE"] }, isActive: true }, select: { id: true } }),
        db.resaleListingImage.findMany({ where: { id: { in: expectedImageIds } }, select: { id: true, listingId: true } }),
        db.resaleModerationEvent.findMany({ where: { id: { in: expectedEventIds } }, select: { id: true, listingId: true } }),
        db.applicationDemoCredit.count({ where: { userId: { in: C.sellers.map(s => s.id) } } }),
        db.applicationDemoRegistration.count({ where: { userId: { in: C.sellers.map(s => s.id) } } }),
        db.adminAudit.count({ where: { actorId: { in: C.sellers.map(s => s.id) } } }),
        db.applicationDocumentAudit.count({ where: { actorUserId: { in: C.sellers.map(s => s.id) } } }),
    ]);
    const userById = new Map(userRows.map(row => [row.id, row]));
    const listingById = new Map(listingRows.map(row => [row.id, row]));
    const conflicts = [];
    for (const seller of C.sellers) {
        const idMatch = userById.get(seller.id);
        const emailMatch = userRows.find(row => row.email === seller.email);
        if ((idMatch && !sameSeller(idMatch, seller)) || (emailMatch && emailMatch.id !== seller.id)) {
            conflicts.push(`seller identity conflict: ${seller.key}`);
        } else if (idMatch) {
            const counts = Object.values(idMatch._count).reduce((sum, count) => sum + count, 0);
            const expectedListingCount = listingRows.filter(row => row.sellerId === seller.id).length;
            const expectedEventCount = listingRows.reduce((sum, row) => sum + row.moderation.filter(event => event.actorId === seller.id).length, 0);
            const totalSeedListings = products.filter(product => product.sellerId === seller.id).length;
            if (expectedListingCount !== totalSeedListings || counts !== expectedListingCount + expectedEventCount ||
                idMatch.marketplaceStore || idMatch.marketplaceWallet || idMatch.customerMoneyAccount) {
                conflicts.push(`seller has login, financial, application, storefront, or unrelated activity: ${seller.key}`);
            }
        }
    }
    for (const product of products) {
        const row = listingById.get(product.id);
        if (row && !sameListing(row, product, moderatorId, product.images)) conflicts.push(`listing ID or ownership conflict: ${product.key}`);
    }
    const expectedImageListing = new Map(products.flatMap(product => product.images.map((_, index) => [C.deterministicUuid(`image:${product.key}:${index + 1}`), product.id])));
    const expectedEventListing = new Map(products.flatMap(product => [1,2,3].map(version => [C.deterministicUuid(`event:${product.key}:${version}`), product.id])));
    for (const row of imageRows) if (row.listingId !== expectedImageListing.get(row.id)) conflicts.push("deterministic image ID belongs to another listing");
    for (const row of eventRows) if (row.listingId !== expectedEventListing.get(row.id)) conflicts.push("deterministic moderation event ID belongs to another listing");
    if (legacyCredits || demoRegistrations || adminAudits || documentAudits) conflicts.push("seller IDs are referenced by legacy credit, registration, or audit records");
    if (moderators.length !== 1) conflicts.push("authorized active Marketplace/Super moderator is unavailable");
    return { userRows, listingRows, conflicts };
}

async function writeSeed(db, products, moderatorId) {
    await db.$transaction(async tx => {
        const check = await preflight(tx, products, moderatorId);
        if (check.conflicts.length) throw new Error(`Seed stopped: ${check.conflicts.join("; ")}`);
        const presentUsers = new Set(check.userRows.map(row => row.id));
        for (const seller of C.sellers) {
            if (presentUsers.has(seller.id)) continue;
            const passwordHash = await bcrypt.hash(randomBytes(48).toString("hex"), 12);
            await tx.user.create({ data: {
                id: seller.id, name: seller.name, email: seller.email, password: passwordHash,
                role: "CUSTOMER", isActive: true, createdAt: new Date("2026-11-28T12:00:00.000Z"),
                updatedAt: new Date("2026-11-28T12:00:00.000Z"),
            } });
        }
        const presentListings = new Set(check.listingRows.map(row => row.id));
        for (const product of products) {
            if (presentListings.has(product.id)) continue;
            const publishedAt = product.publishedAt;
            await tx.resaleListing.create({ data: {
                id: product.id, sellerId: product.sellerId, ...C.expectedListingData(product),
                createdAt: new Date(publishedAt.getTime() - 120_000), updatedAt: publishedAt,
            } });
            for (let index = 0; index < product.images.length; index++) {
                const image = product.images[index];
                await tx.resaleListingImage.create({ data: {
                    id: C.deterministicUuid(`image:${product.key}:${index + 1}`), listingId: product.id,
                    position: index, mimeType: image.mimeType, content: image.content,
                    size: image.size, sha256: image.sha256,
                } });
            }
            for (const event of C.fixtureEvents(product, moderatorId)) {
                await tx.resaleModerationEvent.create({ data: {
                    id: C.deterministicUuid(`event:${product.key}:${event.version}`),
                    listingId: product.id, ...event,
                } });
            }
        }
    }, { isolationLevel: "Serializable", timeout: 60000 });
}

async function main() {
    assertArguments();
    if (process.env.NODE_ENV === "production" || process.env.RENDER || process.env.VERCEL || process.env.FLY_APP_NAME) {
        throw new Error("Production/cloud runtime refused.");
    }
    const settings = guardedEnvironment();
    // Identity and migration history are checked before importing Prisma.
    const before = await inspect(settings);
    if (!["20261208140000_resale_listing_foundation", "20261208160000_marketplace_shopping_state", "20261208180000_merchant_registration_foundation", "20261209100000_merchant_store_branding"].includes(before.revision)) throw new Error("The S6 migration is not current; no migration will be run here.");
    const products = C.catalogue();
    const missing = products.flatMap(p => p.images.filter(i => i.missing).map(i => i.filename));
    const invalid = products.flatMap(p => p.images.filter(i => i.error).map(i => `${i.filename}: ${i.error}`));
    if (products.length !== 15 || products.some(p => p.images.length !== 3)) throw new Error("Unexpected demo inventory.");
    const prisma = require("../src/config/prisma");
    try {
        await assertPrismaIdentity(prisma, settings);
        const mods = await prisma.user.findMany({ where: { role: "ADMIN", adminRole: { in: ["SUPER", "MARKETPLACE"] }, isActive: true }, select: { id: true }, orderBy: { id: "asc" }, take: 1 });
        const moderatorId = mods[0]?.id ?? C.deterministicUuid("missing-moderator");
        const seededApproval = await prisma.resaleModerationEvent.findFirst({
            where: { listingId: { in: C.products.map(p => p.id) }, version: 3, action: "APPROVE", reason: C.FIXTURE_REASON },
            select: { actorId: true }, orderBy: { listingId: "asc" },
        });
        const stableModeratorId = seededApproval?.actorId ?? moderatorId;
        const state = await preflight(prisma, products, stableModeratorId);
        const existingSellerCount = state.userRows.filter(row => C.sellers.some(s => s.id === row.id && row.email === s.email)).length;
        const existingListingCount = state.listingRows.length;
        const existingImageCount = state.listingRows.reduce((sum, row) => sum + row.images.length, 0);
        const assetProblems = missing.length + invalid.length;
        const conflicts = state.conflicts;
        const ready = !assetProblems && !conflicts.length && mods.length === 1;
        console.log(`Verified target: ${settings.database}, loopback PostgreSQL:5432, ${settings.role}/${settings.role}.`);
        console.log(`S6 migration: ${before.revision}; read-only preflight.`);
        console.log(`Existing deterministic demo sellers: ${existingSellerCount}/${C.sellers.length}.`);
        console.log(`Existing deterministic demo listings: ${existingListingCount}/${products.length}; images: ${existingImageCount}.`);
        console.log(`Planned sellers: ${C.sellers.length}; listings: ${products.length}; images: ${products.reduce((n,p) => n + p.images.length, 0)}.`);
        console.log(`Missing image assets: ${missing.length}; invalid image assets: ${invalid.length}.`);
        for (const file of missing) console.log(`Missing asset: ${path.relative(C.ROOT, file)}`);
        for (const file of invalid) console.log(`Invalid asset: ${file}`);
        console.log(`Potential ID/ownership conflicts: ${conflicts.length}.`);
        for (const conflict of conflicts) console.log(`Conflict: ${conflict}`);
        console.log(`Safe to proceed: ${ready ? "yes" : "no"}.`);
        if (APPLY) {
            if (!ready) throw new Error("Apply refused because preflight has conflicts or invalid/missing assets.");
            await writeSeed(prisma, products, stableModeratorId);
            const [count, imageCount] = await Promise.all([
                prisma.resaleListing.count({ where: { id: { in: C.products.map(p => p.id) }, status: "PUBLISHED" } }),
                prisma.resaleListingImage.count({ where: { listingId: { in: C.products.map(p => p.id) } } }),
            ]);
            if (count !== 15 || imageCount !== 45) throw new Error("Post-seed catalogue verification failed.");
            console.log("Seed applied atomically and verified. No migration or financial table was touched.");
        } else if (ready) {
            console.log("Read-only mode: no records were changed. Add --apply only when manually authorizing the seed.");
        }
    } finally {
        await prisma.$disconnect();
    }
}

if (require.main === module) main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });

module.exports = { sameSeller, sameListing, preflight, writeSeed, guardedEnvironment, assertArguments };
