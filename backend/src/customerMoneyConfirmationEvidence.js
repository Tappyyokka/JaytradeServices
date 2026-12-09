"use strict";

const crypto = require("node:crypto");
const { configuredSecret } = require("./serviceRequestAuth");

const EVIDENCE_DOMAIN = "indipay-customer-money-confirmation-evidence-v1";

function evidenceMaterial({ outboxId, paymentReference, payloadDigest, evidence }) {
    if (typeof outboxId !== "string" || !outboxId ||
        typeof paymentReference !== "string" || !paymentReference ||
        !/^[0-9a-f]{64}$/.test(payloadDigest || "") ||
        !evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
        throw new TypeError("Customer Money confirmation evidence binding is invalid.");
    }
    return `${EVIDENCE_DOMAIN}\n${canonicalJson({ outboxId, paymentReference, payloadDigest, evidence })}`;
}

function canonicalJson(value) {
    return require("./customerMoneyRegistration").canonicalJson(value);
}

function createDecisionEvidenceMac(binding, env = process.env) {
    return crypto.createHmac("sha256", configuredSecret(env))
        .update(evidenceMaterial(binding), "utf8")
        .digest("hex");
}

function verifyDecisionEvidenceMac(binding, suppliedMac, env = process.env) {
    if (typeof suppliedMac !== "string" || !/^[0-9a-f]{64}$/.test(suppliedMac)) return false;
    try {
        const expected = Buffer.from(createDecisionEvidenceMac(binding, env), "hex");
        const actual = Buffer.from(suppliedMac, "hex");
        return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch {
        return false;
    }
}

module.exports = { EVIDENCE_DOMAIN, createDecisionEvidenceMac, evidenceMaterial, verifyDecisionEvidenceMac };
