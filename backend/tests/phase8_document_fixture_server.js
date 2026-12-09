"use strict";

// Tiny synthetic Indipay fixture server used by the guarded Jaytrade
// cross-application test. It verifies database identity before app imports.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { randomInt, randomUUID } = require("node:crypto");
const { parse } = require("dotenv");
const { Client } = require("pg");

const EXPECTED_DATABASE = "indipay_registration_phase2";
const MIGRATION = "20261202120000_application_documents";
const envPath = path.resolve(__dirname, "../.env.phase2.local");
const settings = parse(fs.readFileSync(envPath));
const connectionString = settings.INDIPAY_DEMO_DATABASE_URL;
let prisma;
let storage;
let server;
let applicationId;
let storageKey;
let shuttingDown = false;

function pdfFixture() {
    const prefix = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n", "latin1");
    const xrefOffset = prefix.length;
    return Buffer.concat([prefix, Buffer.from(`xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1")]);
}

async function verifyIdentity() {
    if (!connectionString || !process.env.PHASE8_TEST_DOCUMENTS_KEY || !process.env.INDIPAY_PRIVATE_DOCUMENTS_DIR) {
        throw new Error("Missing guarded fixture configuration.");
    }
    const url = new URL(connectionString);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!url.protocol.startsWith("postgres") || !["localhost", "127.0.0.1", "::1"].includes(host)
        || (url.port && url.port !== "5432") || url.pathname !== `/${EXPECTED_DATABASE}`
        || decodeURIComponent(url.username) !== "indipay_phase2_app") {
        throw new Error("Indipay fixture URL is not the isolated local target.");
    }
    const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const identity = (await client.query("SELECT current_database(), inet_server_addr()::text, inet_server_port()")).rows[0];
        const address = identity.inet_server_addr?.split("/")[0];
        if (identity.current_database !== EXPECTED_DATABASE || !address || !net.isIP(address)
            || !["127.0.0.1", "::1"].includes(address) || identity.inet_server_port !== 5432) {
            throw new Error("Connected Indipay fixture identity mismatch.");
        }
        const migration = await client.query('SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = $1', [MIGRATION]);
        if (!migration.rowCount || !migration.rows[0].finished_at) throw new Error("Required Phase 8 migration is not applied.");
    } finally { await client.end(); }
}

async function cleanup() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (server) await new Promise((resolve) => server.close(resolve));
    if (applicationId && prisma) {
        await prisma.applicationDocumentAudit.deleteMany({ where: { applicationId } }).catch(() => {});
        await prisma.application.deleteMany({ where: { applicationId } }).then((result) => {
            if (result.count !== 1) console.error(`Fixture application cleanup count: ${result.count}`);
        }).catch((error) => console.error(`Fixture application cleanup failed: ${error.code || error.name}`));
    }
    if (storageKey && storage) await storage.remove(storageKey).catch(() => {});
    if (prisma) await prisma.$disconnect().catch(() => {});
}

async function main() {
    await verifyIdentity();
    Object.assign(process.env, {
        NODE_ENV: "development",
        DATABASE_URL: connectionString,
        JWT_SECRET: settings.JWT_SECRET,
        INDIPAY_DOCUMENTS_API_KEY: process.env.PHASE8_TEST_DOCUMENTS_KEY,
        INDIPAY_DOCUMENT_STORAGE: "local",
        INDIPAY_DURABLE_DELIVERY: "1",
    });
    delete process.env.INDIPAY_DOCUMENT_SCANNER;

    prisma = require("../src/config/prisma");
    storage = require("../src/privateApplicationDocumentStorage").getDocumentStorage();
    const app = require("../server");
    applicationId = `IND-P8-${randomUUID()}`;
    storageKey = randomUUID();
    const bytes = pdfFixture();
    await storage.put(storageKey, bytes);
    await prisma.application.create({ data: {
        applicationId, userId: null,
        fullName: "Synthetic Phase 8 integration customer",
        mobile: String(randomInt(1000000000, 9999999999)),
        email: `p8-integration-${randomUUID()}@example.invalid`,
        service: "Synthetic cross-application document test",
        address: "Synthetic address", district: "Synthetic district",
        state: "Synthetic state", pincode: "123456",
        documents: { create: [{
            storageKey, originalFilename: "synthetic-proof.pdf", verifiedMimeType: "application/pdf",
            fileSize: BigInt(bytes.length), securityStatus: "CLEAN",
        }] },
    } });
    const document = await prisma.applicationDocument.findFirst({ where: { applicationId }, select: { id: true } });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    process.stdout.write(`PHASE8_READY ${JSON.stringify({
        port: server.address().port, applicationId, documentId: document.id,
        size: bytes.length, contentHex: bytes.toString("hex"),
    })}\n`);
}

process.once("SIGTERM", () => cleanup().finally(() => process.exit(0)));
process.once("SIGINT", () => cleanup().finally(() => process.exit(0)));
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
    if (chunk.split(/\r?\n/).includes("STOP")) cleanup().finally(() => process.exit(0));
});
main().catch(async (error) => {
    console.error(error.message || error);
    process.stdout.write("PHASE8_ERROR\n");
    await cleanup();
    process.exit(1);
});
