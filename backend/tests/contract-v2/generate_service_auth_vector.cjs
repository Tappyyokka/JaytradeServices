const fs = require('node:fs');
const path = require('node:path');
const { signServiceRequest, signingText } = require('../../src/serviceRequestAuth');
const file = path.join(__dirname, 'service-auth-vectors.json');
const vector = JSON.parse(fs.readFileSync(file, 'utf8'));
vector.payloadDigest = JSON.parse(fs.readFileSync(path.join(__dirname, 'canonical-vectors.json'), 'utf8')).vectors[0].sha256;
vector.headers = signServiceRequest({
  method: vector.method, endpoint: vector.endpoint, contractVersion: vector.contractVersion,
  payloadDigest: vector.payloadDigest, now: Number(vector.timestamp) * 1000, nonce: vector.nonce,
  env: { INDIPAY_CONFIRMATION_HMAC_SECRET: vector.secret },
});
vector.signingRepresentation = signingText({
  service: 'indipay', audience: 'jaytrade', method: vector.method, endpoint: vector.endpoint,
  timestamp: vector.timestamp, nonce: vector.nonce, contractVersion: vector.contractVersion,
  payloadDigest: vector.payloadDigest,
});
fs.writeFileSync(file, JSON.stringify(vector, null, 2) + '\n');
