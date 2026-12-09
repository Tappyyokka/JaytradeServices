const fs = require('node:fs');
const crypto = require('node:crypto');
const { canonicalJson } = require('../../src/customerMoneyRegistration');
const file = __dirname + '/canonical-vectors.json';
const suite = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const vector of suite.vectors) {
  vector.canonicalJson = canonicalJson(vector.payload);
  vector.utf8Hex = Buffer.from(vector.canonicalJson, 'utf8').toString('hex');
  vector.sha256 = crypto.createHash('sha256').update(Buffer.from(vector.utf8Hex, 'hex')).digest('hex');
}
fs.writeFileSync(file, JSON.stringify(suite, null, 2) + '\n');
