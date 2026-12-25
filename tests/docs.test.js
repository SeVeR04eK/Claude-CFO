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

test('every image, file and section that the docs link to exists', () => {
  const root = path.join(__dirname, '..');
  for (const doc of ['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md']) {
    const text = fs.readFileSync(path.join(root, doc), 'utf8');
    const sections = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => `#${m[1].toLowerCase().replace(/ /g, '-')}`);
    const targets = [...text.matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)].map((m) => m[1] || m[2]);
    for (const target of targets.filter((t) => !t.startsWith('https://'))) {
      const found = target.startsWith('#') ? sections.includes(target) : fs.existsSync(path.join(root, target));
      assert.ok(found, `${doc} links to ${target}`);
    }
  }
});
