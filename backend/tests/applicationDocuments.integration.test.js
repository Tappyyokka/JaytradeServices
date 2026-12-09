const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { createHmac, randomInt, randomUUID } = require("node:crypto");
const { parse } = require("dotenv");
const { Client } = require("pg");

const envPath = path.join(__dirname, "../.env.phase2.local");
const isolatedEnv = parse(fs.readFileSync(envPath));
const dbUrl = new URL(isolatedEnv.INDIPAY_DEMO_DATABASE_URL || "http://invalid");
if (!net.isIP(dbUrl.hostname.replace(/^\[|\]$/g, "")) && !["localhost"].includes(dbUrl.hostname)) {
    throw new Error("Unsafe Indipay test host.");
}
if (!dbUrl.hostname || dbUrl.pathname !== "/indipay_registration_phase2" || dbUrl.username !== "indipay_phase2_app" ||
    process.env.NODE_ENV === "production" || process.env.RENDER) throw new Error("Unsafe Indipay integration target.");

async function verifyDatabaseBeforeImport() {
    const client = new Client({ connectionString: isolatedEnv.INDIPAY_DEMO_DATABASE_URL, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        const identity = await client.query("SELECT current_database(), current_user, session_user, inet_server_addr()::text, inet_server_port()");
        const row = identity.rows[0];
        const host = row.inet_server_addr?.split("/")[0];
        if (row.current_database !== "indipay_registration_phase2" || row.current_user !== "indipay_phase2_app"
            || row.session_user !== "indipay_phase2_app" || !host || !["127.0.0.1", "::1"].includes(host) || row.inet_server_port !== 5432) {
            throw new Error("Connected Indipay database identity mismatch.");
        }
        const migration = await client.query("SELECT finished_at FROM \"_prisma_migrations\" WHERE migration_name = $1", ["20261207120000_requested_loan_amount"]);
        if (!migration.rowCount || !migration.rows[0].finished_at) throw new Error("Requested-loan migration is not applied to the isolated database.");
        console.log("Guard passed: indipay_registration_phase2 identity and Phase 8 migration verified before app import.");
    } finally { await client.end(); }
}

function pdfFixture() {
    const prefix = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n", "latin1");
    const xrefOffset = prefix.length;
    return Buffer.concat([prefix, Buffer.from(`xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1")]);
}

function fields(name, email) {
    return { fullName: name, mobile: String(randomInt(1000000000, 9999999999)), email,
        service: "Synthetic document application", address: "Synthetic address",
        district: "Synthetic district", state: "Synthetic state", pincode: "123456", remarks: "" };
}

test("authenticated application uploads are idempotent, private and owner scoped", async (t) => {
    await verifyDatabaseBeforeImport();

    Object.assign(process.env, {
        NODE_ENV: "development", DATABASE_URL: isolatedEnv.INDIPAY_DEMO_DATABASE_URL,
        JWT_SECRET: isolatedEnv.JWT_SECRET,
        INDIPAY_REGISTRATION_DEMO_ISOLATION: isolatedEnv.INDIPAY_REGISTRATION_DEMO_ISOLATION,
        INDIPAY_REGISTRATION_DEMO: "0", INDIPAY_DURABLE_DELIVERY: "1",
        INDIPAY_DOCUMENTS_API_KEY: `synthetic-${randomUUID()}`,
    });
    delete process.env.INDIPAY_DOCUMENT_SCANNER;
    const privateRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "indipay-phase8-documents-"));
    process.env.INDIPAY_PRIVATE_DOCUMENTS_DIR = privateRoot;

    const db = require("../src/config/prisma");
    const app = require("../server");
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const origin = "http://localhost:5173";
    const createdUsers = [];
    const createdApplications = [];
    const uploadedKeys = [];

    async function register() {
        const marker = randomUUID();
        const user = { name: "Synthetic document customer", mobile: String(randomInt(1000000000, 9999999999)),
            email: `p8-${marker}@example.invalid`, password: `Synthetic-${randomUUID()}!` };
        const pre = await fetch(`${base}/api/auth/csrf-preauth`, { headers: { Origin: origin } }).then((r) => r.json());
        const response = await fetch(`${base}/api/auth/register`, { method: "POST", headers: {
            Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": pre.csrfToken,
        }, body: JSON.stringify({ fullName: user.name, mobile: user.mobile, email: user.email, password: user.password }) });
        const result = await response.json();
        assert.equal(response.status, 201, result.message);
        createdUsers.push(result.user.id);
        return { id: result.user.id, cookie: response.headers.get("set-cookie").split(";")[0] };
    }

    async function sessionCsrf(user) {
        const response = await fetch(`${base}/api/auth/csrf`, { headers: { Origin: origin, Cookie: user.cookie } });
        assert.equal(response.status, 200);
        return (await response.json()).csrfToken;
    }

    function multipart(formFields, files = []) {
        const body = new FormData();
        for (const [key, value] of Object.entries(formFields)) body.append(key, value);
        for (const file of files) body.append("files", new Blob([file.bytes], { type: file.type }), file.name);
        return body;
    }

    async function submit(user, token, formFields, files, csrf) {
        const response = await fetch(`${base}/api/applications`, { method: "POST", headers: {
            Origin: origin, Cookie: user.cookie, "X-CSRF-Token": csrf, "Idempotency-Key": token,
        }, body: multipart(formFields, files) });
        return { status: response.status, payload: await response.json() };
    }

    try {
        const owner = await register();
        const other = await register();
        const validator = await register();
        const csrf = await sessionCsrf(owner);
        const otherCsrf = await sessionCsrf(other);
        const validatorCsrf = await sessionCsrf(validator);
        const token = randomUUID();
        const applicationFields = fields("Synthetic customer", `p8-owner-${randomUUID()}@example.invalid`);
        const files = [
            { name: "proof.pdf", type: "application/pdf", bytes: pdfFixture() },
            { name: "photo.jpg", type: "image/jpeg", bytes: Buffer.from("ffd8ffc0000b080001000101011100ffda0008010100003f0000ffd9", "hex") },
        ];

        const first = await submit(owner, token, applicationFields, files, csrf);
        assert.equal(first.status, 201, first.payload.message);
        assert.match(first.payload.applicationId, /^IND-[0-9]+$/);
        createdApplications.push(first.payload.applicationId);
        const saved = await db.application.findUnique({ where: { applicationId: first.payload.applicationId } });
        assert.equal(saved.userId, owner.id);
        assert.equal(saved.submissionToken, token);
        assert.equal(saved.leadId, null);
        assert.equal(saved.requestedLoanAmountPaise, null);
        const documents = await db.applicationDocument.findMany({ where: { applicationId: saved.applicationId }, orderBy: { originalFilename: "asc" } });
        assert.equal(documents.length, 2);
        assert.ok(documents.every((item) => item.securityStatus === "QUARANTINED"));
        uploadedKeys.push(...documents.map((item) => item.storageKey));

        const retry = await submit(owner, token, applicationFields, files, csrf);
        assert.equal(retry.status, 201);
        assert.equal(retry.payload.applicationId, first.payload.applicationId);
        assert.equal(retry.payload.duplicate, true);
        assert.equal(await db.application.count({ where: { submissionToken: token } }), 1);
        const changed = await submit(owner, token, { ...applicationFields, remarks: "Changed after submission" }, files, csrf);
        assert.equal(changed.status, 409);

        const loanToken = randomUUID();
        const loanFields = { ...fields("Synthetic loan applicant", `p8-loan-${randomUUID()}@example.invalid`),
            service: "Housing Loan", applicationFlowVersion: "requested-loan-v1", requestedLoanAmountRupees: "1000000" };
        const loanSubmission = await submit(other, loanToken, loanFields, [], otherCsrf);
        assert.equal(loanSubmission.status, 201, loanSubmission.payload.message);
        createdApplications.push(loanSubmission.payload.applicationId);
        const loanRecord = await db.application.findUnique({ where: { applicationId: loanSubmission.payload.applicationId } });
        assert.equal(loanRecord.requestedLoanAmountPaise, 100000000n);
        assert.ok(await db.applicationDelivery.findUnique({ where: { applicationId: loanRecord.applicationId } }));

        const loanRetry = await submit(other, loanToken, loanFields, [], otherCsrf);
        assert.equal(loanRetry.status, 201);
        assert.equal(loanRetry.payload.duplicate, true);
        assert.equal(loanRetry.payload.applicationId, loanSubmission.payload.applicationId);
        assert.equal(await db.application.count({ where: { submissionToken: loanToken } }), 1);
        const changedAmount = await submit(other, loanToken, { ...loanFields, requestedLoanAmountRupees: "2000000" }, [], otherCsrf);
        assert.equal(changedAmount.status, 409);

        const jsonToken = randomUUID();
        const jsonApplication = { ...fields("Synthetic JSON loan applicant", `p8-json-${randomUUID()}@example.invalid`),
            service: "Personal Loan", applicationFlowVersion: "requested-loan-v1", requestedLoanAmountRupees: "1" };
        const jsonResponse = await fetch(`${base}/api/applications`, { method: "POST", headers: {
            Origin: origin, Cookie: other.cookie, "X-CSRF-Token": otherCsrf, "Content-Type": "application/json", "Idempotency-Key": jsonToken,
        }, body: JSON.stringify(jsonApplication) });
        const loanJsonResult = await jsonResponse.json();
        assert.equal(jsonResponse.status, 201, loanJsonResult.message);
        createdApplications.push(loanJsonResult.applicationId);
        const jsonSaved = await db.application.findUnique({ where: { applicationId: loanJsonResult.applicationId } });
        assert.equal(jsonSaved.requestedLoanAmountPaise, 100n);

        for (const invalidAmount of ["0", "-1", "1.5", "1e6", "01", "100000001"]) {
            const invalid = await submit(validator, randomUUID(), { ...loanFields, requestedLoanAmountRupees: invalidAmount }, [], validatorCsrf);
            assert.equal(invalid.status, 400, `amount=${invalidAmount}: ${invalid.payload.message}`);
        }
        const nonLoanAmount = await submit(validator, randomUUID(), { ...loanFields, service: "GST Registration" }, [], validatorCsrf);
        assert.equal(nonLoanAmount.status, 400);
        const missingNewJourneyAmount = await submit(validator, randomUUID(), { ...loanFields, requestedLoanAmountRupees: "" }, [], validatorCsrf);
        assert.equal(missingNewJourneyAmount.status, 400);
        assert.equal(await db.customerMoneyLedgerEntry.count({ where: { userId: validator.id } }), 0);
        assert.equal(await db.customerMoneyRegistrationPayment.count({ where: { userId: validator.id } }), 0);

        const customerApplications = await fetch(`${base}/api/my-applications`, { headers: { Cookie: other.cookie } }).then((r) => r.json());
        const serializedLoan = customerApplications.applications.find((item) => item.applicationId === loanRecord.applicationId);
        assert.equal(serializedLoan.requestedLoanAmountPaise, "100000000");

        const listUrl = `${base}/api/applications/${first.payload.applicationId}/documents`;
        const ownList = await fetch(listUrl, { headers: { Cookie: owner.cookie } });
        assert.equal(ownList.status, 200);
        assert.equal((await ownList.json()).documents.length, 2);
        const deniedListAudits = await db.applicationDocumentAudit.count({ where: {
            applicationId: first.payload.applicationId, actorType: "customer", action: "list_denied",
        } });
        assert.equal((await fetch(listUrl, { headers: { Cookie: other.cookie } })).status, 404);
        assert.equal(await db.applicationDocumentAudit.count({ where: {
            applicationId: first.payload.applicationId, actorType: "customer", action: "list_denied",
        } }), deniedListAudits + 1);
        assert.equal((await fetch(listUrl)).status, 401);
        const deniedDownloadAudits = await db.applicationDocumentAudit.count({ where: {
            applicationId: first.payload.applicationId, actorType: "customer", action: "download_denied",
        } });
        assert.equal((await fetch(`${base}/api/applications/${first.payload.applicationId}/documents/not-a-document-id`, { headers: { Cookie: owner.cookie } })).status, 404);
        assert.equal(await db.applicationDocumentAudit.count({ where: {
            applicationId: first.payload.applicationId, actorType: "customer", action: "download_denied",
        } }), deniedDownloadAudits + 1);
        assert.equal((await fetch(`${base}/api/integrations/jaytrade/applications/${first.payload.applicationId}/documents`)).status, 401);
        const serviceList = await fetch(`${base}/api/integrations/jaytrade/applications/${first.payload.applicationId}/documents`, {
            headers: { "X-Indipay-Documents-Key": process.env.INDIPAY_DOCUMENTS_API_KEY },
        });
        assert.equal(serviceList.status, 200);
        assert.equal((await serviceList.json()).documents.length, 2);
        assert.equal((await fetch(`${base}/api/applications/${first.payload.applicationId}/documents/${documents[0].id}`, { headers: { Cookie: owner.cookie } })).status, 423);

        const missingCsrf = await fetch(`${base}/api/applications`, { method: "POST", headers: {
            Origin: origin, Cookie: owner.cookie, "Idempotency-Key": randomUUID(),
        }, body: multipart(applicationFields) });
        assert.equal(missingCsrf.status, 403);

        const unsupported = await submit(owner, randomUUID(), applicationFields,
            [{ name: "script.html", type: "text/html", bytes: Buffer.from("<script>alert(1)</script>") }], csrf);
        assert.equal(unsupported.status, 422);
        assert.equal(unsupported.payload.success, false);

        const spoofedMime = await submit(owner, randomUUID(), applicationFields,
            [{ name: "spoof.pdf", type: "application/pdf", bytes: Buffer.from("ffd8ffc0000b080001000101011100ffda0008010100003f0000ffd9", "hex") }], csrf);
        assert.equal(spoofedMime.status, 422);
        const malformedPdf = await submit(owner, randomUUID(), applicationFields,
            [{ name: "broken.pdf", type: "application/pdf", bytes: Buffer.from("%PDF-1.7\nmalformed") }], csrf);
        assert.equal(malformedPdf.status, 422);
        const tooMany = await submit(owner, randomUUID(), applicationFields,
            Array.from({ length: 6 }, (_, index) => ({ name: `proof-${index}.pdf`, type: "application/pdf", bytes: pdfFixture() })), csrf);
        assert.equal(tooMany.status, 413);
        const tooLarge = await submit(owner, randomUUID(), applicationFields,
            [{ name: "large.pdf", type: "application/pdf", bytes: Buffer.alloc(10 * 1024 * 1024 + 1, 0x41) }], csrf);
        assert.equal(tooLarge.status, 413);

        const storage = require("../src/privateApplicationDocumentStorage").getDocumentStorage();
        const existingStoredObjects = (await fsp.readdir(privateRoot)).sort();
        const originalPut = storage.put.bind(storage);
        let putCount = 0;
        storage.put = async (key, content) => {
            putCount++;
            if (putCount === 2) throw new Error("Synthetic second-object storage failure.");
            return originalPut(key, content);
        };
        const partialToken = randomUUID();
        try {
            const partialFailure = await submit(owner, partialToken, applicationFields, files, csrf);
            assert.equal(partialFailure.status, 500);
        } finally {
            storage.put = originalPut;
        }
        assert.equal(await db.application.count({ where: { submissionToken: partialToken } }), 0);
        assert.deepEqual((await fsp.readdir(privateRoot)).sort(), existingStoredObjects);

        const jsonKey = randomUUID();
        const noDocuments = await fetch(`${base}/api/applications`, { method: "POST", headers: {
            Origin: origin, Cookie: owner.cookie, "X-CSRF-Token": csrf, "Idempotency-Key": jsonKey, "Content-Type": "application/json",
        }, body: JSON.stringify(fields("Synthetic no-document customer", `p8-json-${randomUUID()}@example.invalid`)) });
        const jsonResult = await noDocuments.json();
        assert.equal(noDocuments.status, 201, jsonResult.message);
        assert.match(jsonResult.applicationId, /^IND-[0-9]+$/);
        createdApplications.push(jsonResult.applicationId);
        assert.equal(await db.applicationDocument.count({ where: { applicationId: jsonResult.applicationId } }), 0);

        await db.user.update({ where: { id: owner.id }, data: { isActive: false } });
        assert.equal((await fetch(listUrl, { headers: { Cookie: owner.cookie } })).status, 401);
    } finally {
        await new Promise((resolve) => server.close(resolve));
        try {
            const affected = await db.application.findMany({ where: {
                OR: [
                    ...(createdApplications.length ? [{ applicationId: { in: createdApplications } }] : []),
                    ...(createdUsers.length ? [{ userId: { in: createdUsers } }] : []),
                ],
            }, select: { applicationId: true } }).catch(() => []);
            const applicationIds = [...new Set([...createdApplications, ...affected.map((item) => item.applicationId)])];
            if (applicationIds.length) {
                const documents = await db.applicationDocument.findMany({
                    where: { applicationId: { in: applicationIds } }, select: { storageKey: true },
                }).catch(() => []);
                const storage = require("../src/privateApplicationDocumentStorage").getDocumentStorage();
                await Promise.allSettled([
                    ...documents.map((item) => storage.remove(item.storageKey)),
                    ...uploadedKeys.map((key) => storage.remove(key)),
                ]);
                await db.applicationDelivery.deleteMany({ where: { applicationId: { in: applicationIds } } });
                await db.application.deleteMany({ where: { applicationId: { in: applicationIds } } });
            }
            await db.applicationDocumentAudit.deleteMany({ where: { OR: [
                ...(applicationIds.length ? [{ applicationId: { in: applicationIds } }] : []),
                ...(createdUsers.length ? [{ actorUserId: { in: createdUsers } }] : []),
            ] } });
            if (createdUsers.length) {
                const secret = process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET || "";
                const namespace = createHmac("sha256", secret)
                    .update(`${10}:${15 * 60 * 1000}`).digest("hex").slice(0, 16);
                const rateLimitKeys = createdUsers.map((userId) => createHmac("sha256", secret)
                    .update(`${namespace}:${userId}`).digest("hex"));
                await db.rateLimitCounter.deleteMany({ where: { key: { in: rateLimitKeys } } });
            }
            if (createdUsers.length) await db.user.deleteMany({ where: { id: { in: createdUsers } } });
        } finally {
            await db.$disconnect().catch(() => {});
            await fsp.rm(privateRoot, { recursive: true, force: true });
        }
    }
});
