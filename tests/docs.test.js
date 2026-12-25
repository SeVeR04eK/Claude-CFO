'use strict';
// The types and sizes Claude reads must match the ones the script accepts.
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
