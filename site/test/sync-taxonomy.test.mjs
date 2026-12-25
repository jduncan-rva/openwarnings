import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_JSON, DEFAULT_YAML, buildTaxonomy, syncTaxonomy } from '../scripts/sync-taxonomy.mjs';

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-taxonomy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const yamlPath = join(dir, 'taxonomy.yaml');
  const jsonPath = join(dir, 'taxonomy.json');
  copyFileSync(DEFAULT_YAML, yamlPath);
  copyFileSync(DEFAULT_JSON, jsonPath);
  return { yamlPath, jsonPath };
}

test('committed taxonomy.json matches taxonomy.yaml with 12 domains and 193 warnings', () => {
  const data = JSON.parse(readFileSync(DEFAULT_JSON, 'utf8'));
  assert.equal(data.domains.length, 12);
  assert.equal(data.warnings.length, 193);
  assert.equal(syncTaxonomy({ check: true }).ok, true);
});

test('preserves parents, aliases, and media_types', () => {
  const { warnings } = JSON.parse(readFileSync(DEFAULT_JSON, 'utf8'));
  const byId = Object.fromEntries(warnings.map((w) => [w.id, w]));
  assert.equal(byId['animals.dog-death'].parent, 'animals.death');
  assert.deepEqual(byId['abuse.general'].aliases, []);
  assert.ok(byId['animals.death'].aliases.includes('pet dies'));
  assert.ok(byId['mental-health.dementia'].aliases.includes("alzheimer's"));
  assert.deepEqual(byId['disasters-phobias.flashing-lights'].media_types, [
    'movie',
    'tv_series',
    'tv_episode',
    'game',
  ]);
});

test('--check fails when the JSON is stale or edited', (t) => {
  const { yamlPath, jsonPath } = sandbox(t);
  writeFileSync(jsonPath, readFileSync(jsonPath, 'utf8').replace('"Animal death"', '"Animal deaths!"'));
  assert.equal(syncTaxonomy({ yamlPath, jsonPath, check: true }).ok, false);
});

test('--check fails when the YAML changed but the JSON was not regenerated', (t) => {
  const { yamlPath, jsonPath } = sandbox(t);
  writeFileSync(yamlPath, readFileSync(yamlPath, 'utf8').replace('label: Animal death', 'label: Animal loss'));
  assert.equal(syncTaxonomy({ yamlPath, jsonPath, check: true }).ok, false);
});

test('regenerating the JSON makes --check pass again', (t) => {
  const { yamlPath, jsonPath } = sandbox(t);
  writeFileSync(jsonPath, '{}\n');
  assert.equal(syncTaxonomy({ yamlPath, jsonPath, check: true }).ok, false);
  syncTaxonomy({ yamlPath, jsonPath });
  assert.equal(syncTaxonomy({ yamlPath, jsonPath, check: true }).ok, true);
});

test('rejects a warning that references an unknown domain', () => {
  const yaml = [
    'version: "0.1.0"',
    'domains:',
    '  - id: animals',
    '    label: Animals',
    '    description: Animal harm.',
    'warnings:',
    '  - id: animals.death',
    '    domain: nope',
    '    label: Animal death',
    '    description: Death of an animal.',
    '',
  ].join('\n');
  assert.throws(() => buildTaxonomy(yaml), /unknown domain nope/);
});
