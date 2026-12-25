'use strict';
// Things that are written down twice must stay the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TYPES, SIZES } = require('../scripts/estimator');

test('the plan skill lists exactly the types and sizes the script accepts', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'skills', 'plan', 'SKILL.md'), 'utf8');
  const labels = [...text.matchAll(/^\| `(\w+)`/gm)].map((m) => m[1]);
  assert.deepEqual(labels, [...TYPES, ...SIZES]);
});

test('the manifests and the changelog agree on the version', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { version } = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(JSON.parse(read('package.json')).version, version);
  assert.equal(/^## (\S+)/m.exec(read('CHANGELOG.md'))[1], version);
});
