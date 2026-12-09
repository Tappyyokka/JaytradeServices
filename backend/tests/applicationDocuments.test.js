const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const {
    MAX_DOCUMENT_BYTES, DocumentInputError, parseMultipart, safeOriginalFilename,
    validateDocument, validateDocuments, fingerprintSubmission, scanDocument,
} = require("../src/applicationDocuments");
const { LocalDocumentStorage, createDocumentStorage, s3Configuration, signedRequest } = require("../src/privateApplicationDocumentStorage");

function validPdf() {
    const prefix = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n", "latin1");
    const xrefOffset = prefix.length;
    const xref = Buffer.from(`xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1");
    return Buffer.concat([prefix, xref]);
}

function pngChunk(type, data) {
    const name = Buffer.from(type, "ascii");
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(require("../src/applicationDocuments").crc32(Buffer.concat([name, data])));
    return Buffer.concat([size, name, data, checksum]);
}

function validPng() {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4);
    header[8] = 8; header[9] = 6;
    return Buffer.concat([
        Buffer.from([137,80,78,71,13,10,26,10]),
        pngChunk("IHDR", header),
        pngChunk("IDAT", zlib.deflateSync(Buffer.from([0, 255, 20, 10, 255]))),
        pngChunk("IEND", Buffer.alloc(0)),
    ]);
}

function validJpeg() {
    return Buffer.from("ffd8ffc0000b080001000101011100ffda0008010100003f0000ffd9", "hex");
}

function multipart(fields, files, boundary = "browser-test-boundary") {
    const chunks = [];
    for (const [name, value] of Object.entries(fields)) {
        chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    }
    for (const file of files) {
        chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
        chunks.push(file.content, Buffer.from("\r\n"));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return Buffer.concat(chunks);
}

test("valid PDF, JPEG and PNG structure and MIME are checked", () => {
    assert.equal(validateDocument({ originalFilename: "application.pdf", declaredMimeType: "application/pdf", content: validPdf() }).verifiedMimeType, "application/pdf");
    assert.equal(validateDocument({ originalFilename: "front.jpg", declaredMimeType: "image/jpeg", content: validJpeg() }).verifiedMimeType, "image/jpeg");
    assert.equal(validateDocument({ originalFilename: "identity.png", declaredMimeType: "image/png", content: validPng() }).verifiedMimeType, "image/png");
    assert.throws(() => validateDocument({ originalFilename: "fake.pdf", declaredMimeType: "application/pdf", content: Buffer.from("<html>not pdf</html>") }), DocumentInputError);
    assert.throws(() => validateDocument({ originalFilename: "spoof.jpg", declaredMimeType: "image/jpeg", content: validPdf() }), DocumentInputError);
    assert.throws(() => validateDocument({ originalFilename: "spoof.pdf", declaredMimeType: "image/png", content: validPdf() }), DocumentInputError);
});

test("unsafe names, empty files, unsupported extensions and excess sizes are rejected", () => {
    assert.throws(() => safeOriginalFilename("..\\private.pdf"), DocumentInputError);
    assert.throws(() => safeOriginalFilename("../private.pdf"), DocumentInputError);
    assert.throws(() => validateDocument({ originalFilename: "script.svg", declaredMimeType: "image/svg+xml", content: Buffer.from("<svg/>") }), DocumentInputError);
    assert.throws(() => validateDocument({ originalFilename: "empty.pdf", declaredMimeType: "application/pdf", content: Buffer.alloc(0) }), DocumentInputError);
    assert.throws(() => validateDocument({ originalFilename: "large.pdf", declaredMimeType: "application/pdf", content: Buffer.alloc(MAX_DOCUMENT_BYTES + 1) }), (error) => error instanceof DocumentInputError && error.status === 413);
    assert.throws(() => validateDocuments(Array.from({ length: 6 }, () => ({ originalFilename: "a.pdf", declaredMimeType: "application/pdf", content: validPdf() }))), (error) => error instanceof DocumentInputError && error.status === 413);
});

test("bounded multipart parser retains multiple file bytes and rejects unexpected fields", () => {
    const content = validPdf();
    const raw = multipart({ fullName: "Synthetic", mobile: "9876543210" }, [
        { name: "proof.pdf", type: "application/pdf", content },
        { name: "photo.jpg", type: "image/jpeg", content: validJpeg() },
    ]);
    const parsed = parseMultipart(raw, "multipart/form-data; boundary=browser-test-boundary");
    assert.equal(parsed.fields.fullName, "Synthetic");
    assert.equal(parsed.files.length, 2);
    assert.deepEqual(parsed.files[0].content, content);
    assert.throws(() => parseMultipart(multipart({ attacker: "value" }, []), "multipart/form-data; boundary=browser-test-boundary"), DocumentInputError);
    assert.throws(() => parseMultipart(Buffer.from("bad"), "multipart/form-data; boundary=browser-test-boundary"), DocumentInputError);
});

test("retry fingerprint is stable and binds each file's bytes and name", () => {
    const fields = { fullName: "Synthetic customer", service: "Synthetic service" };
    const pdf = validateDocument({ originalFilename: "proof.pdf", declaredMimeType: "application/pdf", content: validPdf() });
    const first = fingerprintSubmission(fields, [pdf], "synthetic-test-secret");
    assert.equal(first, fingerprintSubmission(fields, [pdf], "synthetic-test-secret"));
    const changed = validateDocument({ originalFilename: "other.pdf", declaredMimeType: "application/pdf", content: validPdf() });
    assert.notEqual(first, fingerprintSubmission(fields, [changed], "synthetic-test-secret"));
    assert.equal(first.length, 64);
});

test("without an installed scanner documents remain quarantined", async () => {
    assert.equal(await scanDocument(validPdf(), {}), "QUARANTINED");
});

test("local storage keeps UUID-keyed bytes outside static roots and supports cleanup", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "indipay-private-docs-"));
    const store = new LocalDocumentStorage(root);
    const key = crypto.randomUUID();
    const bytes = validPdf();
    await store.put(key, bytes);
    if (process.platform !== "win32") {
        assert.equal((await fs.stat(root)).mode & 0o777, 0o700);
        assert.equal((await fs.stat(path.join(root, `${key}.blob`))).mode & 0o777, 0o600);
    }
    const opened = await store.open(key);
    const parts = [];
    for await (const chunk of opened.stream) parts.push(chunk);
    assert.deepEqual(Buffer.concat(parts), bytes);
    assert.equal(opened.size, bytes.length);
    await store.remove(key);
    await assert.rejects(store.open(key));
    await fs.rm(root, { recursive: true, force: true });
});

test("local storage refuses a public web root", () => {
    assert.throws(() => createDocumentStorage({
        INDIPAY_PRIVATE_DOCUMENTS_DIR: path.join(process.cwd(), "public", "customer-documents"),
    }), /cannot be stored under a public directory/);
});

test("S3 mode requires credentials and signs a private request without producing a public URL", () => {
    assert.throws(() => s3Configuration({ INDIPAY_DOCUMENT_STORAGE: "s3" }), /requires bucket, region/);
    const config = s3Configuration({ INDIPAY_S3_BUCKET: "private-documents", INDIPAY_S3_REGION: "ap-south-1",
        INDIPAY_S3_ACCESS_KEY_ID: "synthetic-access", INDIPAY_S3_SECRET_ACCESS_KEY: "synthetic-secret" });
    const key = crypto.randomUUID();
    const signed = signedRequest(config, "GET", key, crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex"));
    assert.equal(signed.url.protocol, "https:");
    assert.ok(signed.url.pathname.endsWith(`/private-documents/${key}`));
    assert.match(signed.headers.Authorization, /^AWS4-HMAC-SHA256 /);
    assert.equal(Object.keys(signed.headers).some((name) => name.toLowerCase().includes("public-url")), false);
});
