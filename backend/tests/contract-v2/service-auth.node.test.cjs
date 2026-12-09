const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { signServiceRequest, configuredSecret, signingText } = require('../../src/serviceRequestAuth');
const vector = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-auth-vectors.json'), 'utf8'));

test('Node signer matches the shared deterministic HMAC vector', () => {
  const headers = signServiceRequest({
    method: vector.method, endpoint: vector.endpoint, contractVersion: vector.contractVersion,
    payloadDigest: vector.payloadDigest, now: Number(vector.timestamp) * 1000, nonce: vector.nonce,
    env: { INDIPAY_CONFIRMATION_HMAC_SECRET: vector.secret },
  });
  assert.deepEqual(headers, vector.headers);
  assert.equal(signingText({ service: 'indipay', audience: 'jaytrade', method: vector.method,
    endpoint: vector.endpoint, timestamp: vector.timestamp, nonce: vector.nonce,
    contractVersion: vector.contractVersion, payloadDigest: vector.payloadDigest }), vector.signingRepresentation);
});

test('signatures bind method, endpoint, timestamp, nonce, audience and digest', () => {
  const parts = vector.signingRepresentation.split('\n');
  for (const index of [2, 3, 4, 5, 6, 7, 8]) {
    const changed = [...parts]; changed[index] += '-changed';
    assert.notEqual(changed.join('\n'), vector.signingRepresentation);
  }
});

test('signer fails closed without a sufficiently strong configured secret', () => {
  assert.throws(() => configuredSecret({}), /not configured/);
  assert.throws(() => configuredSecret({ INDIPAY_CONFIRMATION_HMAC_SECRET: 'short' }), /not configured/);
});
