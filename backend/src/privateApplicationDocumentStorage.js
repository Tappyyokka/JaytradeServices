const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { Readable } = require("node:stream");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function storageKey(value) {
    if (typeof value !== "string" || !UUID.test(value)) throw new Error("Invalid private document key.");
    return value.toLowerCase();
}

function hmac(key, value, encoding) {
    return crypto.createHmac("sha256", key).update(value, "utf8").digest(encoding);
}

function s3Configuration(env = process.env) {
    const bucket = env.INDIPAY_S3_BUCKET?.trim();
    const region = env.INDIPAY_S3_REGION?.trim();
    const accessKeyId = env.INDIPAY_S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = env.INDIPAY_S3_SECRET_ACCESS_KEY;
    if (!bucket || !region || !accessKeyId || !secretAccessKey) {
        throw new Error("S3 document storage requires bucket, region, access key ID and secret access key configuration.");
    }
    let endpoint;
    if (env.INDIPAY_S3_ENDPOINT?.trim()) {
        endpoint = new URL(env.INDIPAY_S3_ENDPOINT.trim());
        const localEndpoint = ["127.0.0.1", "localhost", "::1"].includes(endpoint.hostname);
        if (endpoint.protocol !== "https:" && !(localEndpoint && process.env.NODE_ENV !== "production")) {
            throw new Error("S3 document endpoints must use HTTPS.");
        }
    } else {
        endpoint = new URL(`https://s3.${region}.amazonaws.com`);
    }
    return { bucket, region, accessKeyId, secretAccessKey,
        sessionToken: env.INDIPAY_S3_SESSION_TOKEN?.trim() || "", endpoint };
}

function signedRequest(config, method, key, payloadHash) {
    const url = new URL(config.endpoint.href);
    const prefix = url.pathname.replace(/\/+$/, "");
    url.pathname = `${prefix}/${encodeURIComponent(config.bucket)}/${encodeURIComponent(storageKey(key))}`;
    url.search = "";
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const date = amzDate.slice(0, 8);
    const tokenHeader = config.sessionToken ? `x-amz-security-token:${config.sessionToken}\n` : "";
    const tokenName = config.sessionToken ? ";x-amz-security-token" : "";
    const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n${tokenHeader}`;
    const signedHeaders = `host;x-amz-content-sha256;x-amz-date${tokenName}`;
    const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const scope = `${date}/${config.region}/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${crypto.createHash("sha256").update(canonicalRequest).digest("hex")}`;
    const dateKey = hmac(`AWS4${config.secretAccessKey}`, date);
    const regionKey = hmac(dateKey, config.region);
    const serviceKey = hmac(regionKey, "s3");
    const signingKey = hmac(serviceKey, "aws4_request");
    const signature = hmac(signingKey, stringToSign, "hex");
    const headers = {
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (config.sessionToken) headers["x-amz-security-token"] = config.sessionToken;
    return { url, headers };
}

class LocalDocumentStorage {
    constructor(root) { this.root = root; }

    async ensureRoot() {
        await fs.promises.mkdir(this.root, { recursive: true, mode: 0o700 });
        const stat = await fs.promises.lstat(this.root);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Private document storage root is invalid.");
        const canonicalRoot = await fs.promises.realpath(this.root);
        const publicRoots = [
            path.resolve(process.cwd(), "public"),
            path.resolve(process.cwd(), "static"),
            path.resolve(process.cwd(), "..", "frontend-react", "public"),
            path.resolve(process.cwd(), "..", "..", "static"),
        ];
        for (const publicRoot of publicRoots) {
            try {
                const canonicalPublicRoot = await fs.promises.realpath(publicRoot);
                if (canonicalRoot === canonicalPublicRoot || canonicalRoot.startsWith(canonicalPublicRoot + path.sep)) {
                    throw new Error("Private document storage root resolves inside a public directory.");
                }
            } catch (error) {
                if (error.code !== "ENOENT") throw error;
            }
        }
        if (process.platform !== "win32") {
            await fs.promises.chmod(this.root, 0o700);
            const secured = await fs.promises.lstat(this.root);
            if ((secured.mode & 0o077) !== 0) throw new Error("Private document storage permissions are too broad.");
        }
    }

    filePath(key) { return path.join(this.root, `${storageKey(key)}.blob`); }

    async put(key, content) {
        await this.ensureRoot();
        const destination = this.filePath(key);
        const handle = await fs.promises.open(destination, "wx", 0o600);
        try { await handle.writeFile(content); }
        catch (error) { await handle.close(); await fs.promises.rm(destination, { force: true }); throw error; }
        await handle.close();
    }

    async open(key) {
        const filename = this.filePath(key);
        const stat = await fs.promises.lstat(filename);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Private document is unavailable.");
        return { stream: fs.createReadStream(filename), size: stat.size };
    }

    async remove(key) {
        await fs.promises.rm(this.filePath(key), { force: true });
    }
}

class S3PrivateDocumentStorage {
    constructor(config) { this.config = config; }

    async request(method, key, content) {
        const payloadHash = crypto.createHash("sha256").update(content || Buffer.alloc(0)).digest("hex");
        const signed = signedRequest(this.config, method, key, payloadHash);
        const response = await fetch(signed.url, {
            method, headers: signed.headers, ...(method === "PUT" ? { body: content } : {}),
            redirect: "error", signal: AbortSignal.timeout(30_000),
        });
        return response;
    }

    async put(key, content) {
        const response = await this.request("PUT", key, content);
        if (!response.ok) throw new Error("Private S3 document upload failed.");
        await response.body?.cancel();
    }

    async open(key) {
        const response = await this.request("GET", key);
        if (!response.ok || !response.body) {
            await response.body?.cancel();
            throw new Error("Private document is unavailable.");
        }
        const size = Number(response.headers.get("content-length"));
        if (!Number.isSafeInteger(size) || size < 1) {
            await response.body.cancel();
            throw new Error("Private document metadata is invalid.");
        }
        return { stream: Readable.fromWeb(response.body), size };
    }

    async remove(key) {
        const response = await this.request("DELETE", key);
        await response.body?.cancel();
        if (!response.ok && response.status !== 404) throw new Error("Private S3 document cleanup failed.");
    }
}

let cachedStorage;
function getDocumentStorage(env = process.env) {
    if (env !== process.env) return createDocumentStorage(env);
    if (!cachedStorage) cachedStorage = createDocumentStorage(env);
    return cachedStorage;
}

function createDocumentStorage(env) {
    if (env.INDIPAY_DOCUMENT_STORAGE === "s3") return new S3PrivateDocumentStorage(s3Configuration(env));
    if (env.INDIPAY_DOCUMENT_STORAGE && env.INDIPAY_DOCUMENT_STORAGE !== "local") {
        throw new Error("INDIPAY_DOCUMENT_STORAGE must be local or s3.");
    }
    const defaultRoot = path.join(os.homedir(), ".indipay-private-documents");
    const root = path.resolve(env.INDIPAY_PRIVATE_DOCUMENTS_DIR || defaultRoot);
    const publicRoots = [
        path.resolve(process.cwd(), "public"),
        path.resolve(process.cwd(), "static"),
        path.resolve(process.cwd(), "..", "frontend-react", "public"),
        path.resolve(process.cwd(), "..", "..", "static"),
    ];
    if (publicRoots.some((publicRoot) => root === publicRoot || root.startsWith(publicRoot + path.sep))) {
        throw new Error("Private documents cannot be stored under a public directory.");
    }
    return new LocalDocumentStorage(root);
}

module.exports = { getDocumentStorage, createDocumentStorage, LocalDocumentStorage,
    S3PrivateDocumentStorage, s3Configuration, signedRequest, storageKey };
