const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const MAX_DOCUMENTS = 5;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MIME_BY_EXTENSION = Object.freeze({
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
});

class DocumentInputError extends Error {
    constructor(message, status = 422) {
        super(message);
        this.name = "DocumentInputError";
        this.status = status;
    }
}

function fail(message, status) {
    throw new DocumentInputError(message, status);
}

async function readBoundedRequest(req) {
    const declared = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(declared) && declared > MAX_TOTAL_BYTES) {
        fail("The total upload exceeds 25 MB.", 413);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_TOTAL_BYTES) fail("The total upload exceeds 25 MB.", 413);
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}

function parseDisposition(value) {
    if (!value || !/^form-data(?:;|$)/i.test(value)) fail("Malformed upload form.");
    const name = /(?:^|;)\s*name="([^"\r\n]*)"/i.exec(value)?.[1];
    const filenameMatch = /(?:^|;)\s*filename="([^"\r\n]*)"/i.exec(value);
    if (!name) fail("Malformed upload form.");
    return { name, filename: filenameMatch?.[1] ?? null };
}

function parseMultipart(buffer, contentType, options = {}) {
    const boundaryMatch = /^multipart\/form-data\s*;\s*boundary=(?:"([A-Za-z0-9'()+_,./:=?-]{1,70})"|([A-Za-z0-9'()+_,./:=?-]{1,70}))\s*$/i.exec(contentType || "");
    const boundary = boundaryMatch?.[1] || boundaryMatch?.[2];
    if (!boundary) fail("Malformed multipart upload.");

    const first = Buffer.from(`--${boundary}\r\n`);
    const separator = Buffer.from(`\r\n--${boundary}`);
    if (!buffer.subarray(0, first.length).equals(first)) fail("Malformed multipart upload.");
    const fields = Object.create(null);
    const files = [];
    const allowedFields = new Set(options.allowedFields ?? ["fullName", "mobile", "email", "service", "address", "district", "state", "pincode", "remarks", "requestedLoanAmountRupees", "applicationFlowVersion"]);
    const allowedFiles = new Set(options.allowedFiles ?? ["files", "documents"]);
    const maxFiles = options.maxFiles ?? MAX_DOCUMENTS;
    let cursor = first.length;

    while (cursor < buffer.length) {
        const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), cursor);
        if (headerEnd < 0 || headerEnd - cursor > 8192) fail("Malformed upload headers.");
        const headerText = buffer.subarray(cursor, headerEnd).toString("latin1");
        const headers = Object.create(null);
        for (const line of headerText.split("\r\n")) {
            const colon = line.indexOf(":");
            if (colon < 1) fail("Malformed upload headers.");
            const key = line.slice(0, colon).trim().toLowerCase();
            if (Object.hasOwn(headers, key)) fail("Malformed upload headers.");
            headers[key] = line.slice(colon + 1).trim();
        }
        const disposition = parseDisposition(headers["content-disposition"]);
        const dataStart = headerEnd + 4;
        const next = buffer.indexOf(separator, dataStart);
        if (next < 0) fail("Malformed multipart upload.");
        const content = buffer.subarray(dataStart, next);
        cursor = next + separator.length;

        if (buffer.subarray(cursor, cursor + 2).toString("ascii") === "--") {
            cursor += 2;
            if (buffer.subarray(cursor, cursor + 2).toString("ascii") === "\r\n") cursor += 2;
            if (cursor !== buffer.length) fail("Malformed multipart upload.");
        } else {
            if (buffer.subarray(cursor, cursor + 2).toString("ascii") !== "\r\n") fail("Malformed multipart upload.");
            cursor += 2;
        }

        if (disposition.filename !== null) {
            if (!allowedFiles.has(disposition.name)) fail("Unexpected upload field.");
            if (!disposition.filename && content.length === 0) continue;
            const type = headers["content-type"] || "application/octet-stream";
            if (type.includes("\r") || type.includes("\n")) fail("Malformed upload headers.");
            files.push({ originalFilename: disposition.filename, declaredMimeType: type.split(";")[0].trim().toLowerCase(), content });
        } else {
            if (!allowedFields.has(disposition.name) || Object.hasOwn(fields, disposition.name)) {
                fail("Unexpected or duplicate application field.");
            }
            if (content.length > 4096) fail("Application field is too long.");
            fields[disposition.name] = content.toString("utf8");
        }
        if (files.length > maxFiles) fail(`Upload up to ${maxFiles} document${maxFiles === 1 ? "" : "s"}.`, 413);
    }
    if (cursor !== buffer.length) fail("Malformed multipart upload.");
    return { fields, files };
}

async function parseApplicationSubmission(req) {
    const type = (req.headers["content-type"] || "").toLowerCase();
    if (type.startsWith("multipart/form-data")) {
        return parseMultipart(await readBoundedRequest(req), req.headers["content-type"]);
    }
    if (type.startsWith("application/json")) {
        const value = req.body;
        if (!value || typeof value !== "object" || Array.isArray(value)) fail("Check the required application details.", 400);
        return { fields: value, files: [] };
    }
    fail("Submit application details as JSON or multipart form data.", 415);
}

async function parseFundingSubmission(req) {
    const type = (req.headers["content-type"] || "").toLowerCase();
    if (!type.startsWith("multipart/form-data")) fail("Submit the funding request with its private proof as multipart form data.", 415);
    return parseMultipart(await readBoundedRequest(req), req.headers["content-type"], {
        allowedFields: ["amountPaise", "paymentMethod", "customerTransactionReference", "paymentInstructionVersion"],
        allowedFiles: ["proof"], maxFiles: 1,
    });
}

function safeOriginalFilename(value) {
    if (typeof value !== "string" || !value || value.length > 255 || /[\/\\\x00-\x1f\x7f]/u.test(value) || value === "." || value === "..") {
        fail("Use a simple filename without path separators.");
    }
    const normalized = value.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "");
    const sanitized = normalized.replace(/[^\p{L}\p{N}._() -]/gu, "_").replace(/\s+/gu, " ").trim().replace(/^\.+/u, "");
    if (!sanitized || sanitized.length > 255 || sanitized === "." || sanitized === "..") fail("Choose a valid document filename.");
    return sanitized;
}

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function validatePng(content) {
    if (content.length < 45 || !content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
    let offset = 8;
    let seenHeader = false;
    let seenData = false;
    let seenEnd = false;
    while (offset + 12 <= content.length) {
        const length = content.readUInt32BE(offset);
        if (length > MAX_DOCUMENT_BYTES || offset + 12 + length > content.length) return false;
        const type = content.toString("ascii", offset + 4, offset + 8);
        const dataStart = offset + 8;
        const dataEnd = dataStart + length;
        const expectedCrc = content.readUInt32BE(dataEnd);
        if (crc32(content.subarray(offset + 4, dataEnd)) !== expectedCrc) return false;
        if (!seenHeader) {
            if (type !== "IHDR" || length !== 13) return false;
            const width = content.readUInt32BE(dataStart);
            const height = content.readUInt32BE(dataStart + 4);
            const bitDepth = content[dataStart + 8];
            const colorType = content[dataStart + 9];
            const validDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
            if (!width || !height || width * height > 16_000_000 || !validDepths[colorType]?.includes(bitDepth) || content[dataStart + 10] !== 0 || content[dataStart + 11] !== 0 || content[dataStart + 12] > 1) return false;
            seenHeader = true;
        } else if (type === "IHDR") return false;
        if (type === "IDAT") seenData = true;
        if (type === "IEND") {
            if (length !== 0 || !seenData || dataEnd + 4 !== content.length) return false;
            seenEnd = true;
            break;
        }
        offset = dataEnd + 4;
    }
    return seenHeader && seenData && seenEnd;
}

function validateJpeg(content) {
    if (content.length < 16 || content[0] !== 0xff || content[1] !== 0xd8 || content.at(-2) !== 0xff || content.at(-1) !== 0xd9) return false;
    const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let offset = 2;
    let frame = false;
    while (offset < content.length - 2) {
        if (content[offset] !== 0xff) return false;
        while (content[offset] === 0xff) offset++;
        const marker = content[offset++];
        if (marker === 0xd9) return frame && offset === content.length;
        if (marker === 0xda) return frame && content.includes(Buffer.from([0xff, 0xd9]), offset);
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (offset + 2 > content.length) return false;
        const length = content.readUInt16BE(offset);
        if (length < 2 || offset + length > content.length) return false;
        if (frameMarkers.has(marker)) {
            if (length < 8) return false;
            const height = content.readUInt16BE(offset + 3);
            const width = content.readUInt16BE(offset + 5);
            if (!width || !height || width * height > 16_000_000) return false;
            frame = true;
        }
        offset += length;
    }
    return false;
}

function validatePdf(content) {
    const head = content.subarray(0, 16).toString("latin1");
    if (!/^%PDF-[12]\.[0-9](?:\r\n|\r|\n)/.test(head)) return false;
    const tail = content.subarray(Math.max(0, content.length - 4096)).toString("latin1");
    const trailer = /startxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(tail);
    if (!trailer) return false;
    const offset = Number(trailer[1]);
    if (offset < 8 || offset >= content.length) return false;
    const reference = content.subarray(offset, Math.min(content.length, offset + 4096)).toString("latin1");
    return /^xref\s/.test(reference) || (/^\d+\s+\d+\s+obj\b/.test(reference) && /\/Type\s*\/XRef\b/.test(reference));
}

function validateDocument(upload) {
    const originalFilename = safeOriginalFilename(upload.originalFilename);
    const extension = originalFilename.toLowerCase().split(".").at(-1);
    const expectedMimeType = MIME_BY_EXTENSION[extension];
    if (!expectedMimeType || upload.declaredMimeType !== expectedMimeType) fail("Only matching PDF, JPG, JPEG and PNG documents are accepted.");
    if (!Buffer.isBuffer(upload.content) || upload.content.length === 0) fail("The selected document is empty.");
    if (upload.content.length > MAX_DOCUMENT_BYTES) fail("Each document must be 10 MB or smaller.", 413);
    const valid = expectedMimeType === "application/pdf" ? validatePdf(upload.content)
        : expectedMimeType === "image/png" ? validatePng(upload.content) : validateJpeg(upload.content);
    if (!valid) fail("The document content does not match a valid PDF, JPEG or PNG file.");
    return { originalFilename, verifiedMimeType: expectedMimeType, fileSize: upload.content.length,
        sha256: crypto.createHash("sha256").update(upload.content).digest("hex"), content: upload.content };
}

function validateDocuments(uploads) {
    if (!Array.isArray(uploads) || uploads.length > MAX_DOCUMENTS) fail("Upload up to 5 documents.", 413);
    let total = 0;
    const documents = uploads.map(validateDocument);
    for (const document of documents) total += document.fileSize;
    if (total > MAX_TOTAL_BYTES) fail("The total upload exceeds 25 MB.", 413);
    return documents;
}

function fingerprintSubmission(fields, documents, secret) {
    // Preserve the exact historical digest shape when no amount was supplied.
    // New submissions bind the canonical decimal amount to their token.
    const fingerprintFields = { ...fields };
    const content = JSON.stringify({ fields: fingerprintFields, documents: documents.map(({ originalFilename, verifiedMimeType, fileSize, sha256 }) => ({ originalFilename, verifiedMimeType, fileSize, sha256 })) });
    return crypto.createHmac("sha256", secret).update("indipay-application-submission-v1\0").update(content).digest("hex");
}

function scanDocument(content, env = process.env) {
    const executable = env.INDIPAY_DOCUMENT_SCANNER?.trim();
    if (!executable) return Promise.resolve("QUARANTINED");
    return new Promise((resolve) => {
        let settled = false;
        const finish = (status) => { if (!settled) { settled = true; clearTimeout(timer); resolve(status); } };
        let child;
        try { child = spawn(executable, ["--no-summary", "-"], { shell: false, stdio: ["pipe", "ignore", "ignore"] }); }
        catch { return finish("QUARANTINED"); }
        const timer = setTimeout(() => { child.kill(); finish("QUARANTINED"); }, 60_000);
        child.once("error", () => finish("QUARANTINED"));
        child.once("close", (code) => finish(code === 0 ? "CLEAN" : code === 1 ? "INFECTED" : "QUARANTINED"));
        child.stdin.once("error", () => finish("QUARANTINED"));
        child.stdin.end(content);
    });
}

module.exports = {
    MAX_DOCUMENTS, MAX_DOCUMENT_BYTES, MAX_TOTAL_BYTES, DocumentInputError,
    parseApplicationSubmission, parseFundingSubmission, parseMultipart, readBoundedRequest, safeOriginalFilename, validateDocument,
    validateDocuments, fingerprintSubmission, scanDocument, crc32,
};
