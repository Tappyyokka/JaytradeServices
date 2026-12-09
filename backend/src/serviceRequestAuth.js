"use strict";

const crypto = require("node:crypto");

const AUTH_VERSION = "hmac-sha256-v1";
const HEADER = Object.freeze({
    service: "X-Indipay-Service-Identity",
    audience: "X-Indipay-Service-Audience",
    version: "X-Indipay-Auth-Version",
    timestamp: "X-Indipay-Request-Timestamp",
    nonce: "X-Indipay-Request-Nonce",
    contract: "X-Indipay-Contract-Version",
    digest: "X-Indipay-Payload-Digest",
    signature: "X-Indipay-Signature",
});

function signingText({ service, audience, method, endpoint, timestamp, nonce, contractVersion, payloadDigest }) {
    const fields = [service, audience, method, endpoint, timestamp, nonce, contractVersion, payloadDigest];
    if (fields.some((field) => typeof field !== "string" || !field || /[\r\n]/.test(field))) {
        throw new TypeError("Signed request fields must be nonempty single-line strings.");
    }
    if (!/^[A-Z]{3,10}$/.test(method) || !endpoint.startsWith("/") || endpoint.startsWith("//") ||
        !/^[0-9]{10}$/.test(timestamp) || !/^[A-Za-z0-9_-]{32,128}$/.test(nonce) ||
        !/^[0-9a-f]{64}$/.test(payloadDigest)) throw new TypeError("Invalid signed request field format.");
    return ["indipay-service-auth-v1", ...fields].join("\n");
}

function configuredSecret(env = process.env) {
    const secret = env.INDIPAY_CONFIRMATION_HMAC_SECRET;
    if (typeof secret !== "string" || Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("Confirmation service authentication is not configured.");
    }
    return secret;
}

function signServiceRequest({ method, endpoint, contractVersion, payloadDigest, now = Date.now(), nonce = crypto.randomBytes(24).toString("base64url"), env = process.env }) {
    const timestamp = String(Math.floor(now / 1000));
    const values = { service: "indipay", audience: "jaytrade", method: method.toUpperCase(), endpoint, timestamp, nonce, contractVersion, payloadDigest };
    const signature = crypto.createHmac("sha256", configuredSecret(env)).update(signingText(values), "utf8").digest("hex");
    return {
        [HEADER.service]: values.service,
        [HEADER.audience]: values.audience,
        [HEADER.version]: AUTH_VERSION,
        [HEADER.timestamp]: timestamp,
        [HEADER.nonce]: nonce,
        [HEADER.contract]: contractVersion,
        [HEADER.digest]: payloadDigest,
        [HEADER.signature]: `v1=${signature}`,
    };
}

module.exports = { AUTH_VERSION, HEADER, configuredSecret, signServiceRequest, signingText };
