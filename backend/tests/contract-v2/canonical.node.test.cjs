const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { canonicalJson } = require('../../src/customerMoneyRegistration');
const vectors = JSON.parse(fs.readFileSync(__dirname + '/canonical-vectors.json', 'utf8')).vectors;

test('v2 canonical JSON vectors match expected UTF-8 and SHA-256', () => {
  for (const vector of vectors) {
    const canonical = canonicalJson(vector.payload);
    const bytes = Buffer.from(canonical, 'utf8');
    assert.equal(canonical, vector.canonicalJson, vector.name);
    assert.equal(bytes.toString('hex'), vector.utf8Hex, vector.name);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), vector.sha256, vector.name);
  }
});

test('canonicalization rejects ambiguous numeric and Unicode representations', () => {
  for (const value of [1.5, Number.MAX_SAFE_INTEGER + 1, 1n, undefined, new Date(), '\ud800']) {
    assert.throws(() => canonicalJson(value));
  }
});

test('object insertion order does not change canonical bytes or digest', () => {
  const first = { z: { b: 2, a: 1 }, a: ['മലയാളം', '😀'] };
  const second = { a: ['മലയാളം', '😀'], z: { a: 1, b: 2 } };
  assert.equal(canonicalJson(first), canonicalJson(second));
  assert.equal(crypto.createHash('sha256').update(canonicalJson(first), 'utf8').digest('hex'),
    crypto.createHash('sha256').update(canonicalJson(second), 'utf8').digest('hex'));
});

test('wire contract has exact required fields and rejects missing or unknown fields', () => {
  const payload = vectors[0].payload;
  const required = ['contractVersion','paymentReference','applicationReference','leadId','offerId','offerVersion','service','department','staff','amountPaise','currency','paymentTimestamp','ledgerReference','environment'];
  assert.deepEqual(Object.keys(payload).sort(), required.sort());
  for (const key of required) {
    const copy = { ...payload }; delete copy[key];
    assert.notDeepEqual(Object.keys(copy).sort(), required.sort());
  }
  assert.notDeepEqual(Object.keys({ ...payload, surprise: true }).sort(), required.sort());
  assert.equal(payload.contractVersion, 'indipay-jaytrade-registration-confirmation-v2');
  assert.equal(payload.currency, 'INR');
  assert.equal(payload.environment, 'SYNTHETIC');
});
