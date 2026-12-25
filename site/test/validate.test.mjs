import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..');
const VALIDATOR = path.join(REPO_ROOT, 'site', 'scripts', 'validate.mjs');
const FIXTURES = path.join(TEST_DIR, 'fixtures');

function runValidator(fixtureName) {
  const target = path.join(FIXTURES, fixtureName);
  return spawnSync(process.execPath, [VALIDATOR, target], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

function parseFindings(stderr) {
  return stderr
    .split(/\r?\n/)
    .map((line) => line.match(/^([^:]+):(\d+): \[([^\]]+)\] (.+)$/))
    .filter(Boolean)
    .map((m) => ({ file: m[1], line: Number(m[2]), rule: m[3], message: m[4] }));
}

test('clean fixture passes validation with zero findings', () => {
  const res = runValidator('clean');
  assert.equal(res.status, 0, `expected exit 0, stderr:\n${res.stderr}`);
  assert.equal(parseFindings(res.stderr).length, 0);
});

test('reports broken internal links', () => {
  const res = runValidator('broken-link');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  assert.ok(findings.some((f) => f.rule === 'broken-link' && f.message.includes('/missing/')));
  assert.ok(findings.some((f) => f.rule === 'broken-link' && f.message.includes('missing.html')));
});

test('reports broken same-page and cross-page anchors', () => {
  const res = runValidator('broken-anchor');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  assert.ok(findings.some((f) => f.rule === 'broken-anchor' && f.message.includes('#missing-id')));
  assert.ok(findings.some((f) => f.rule === 'broken-anchor' && f.message.includes('#nope')));
});

test('reports missing HTML and CSS assets', () => {
  const res = runValidator('missing-asset');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  for (const ref of ['/assets/missing.js', '/assets/missing.png', '/assets/missing-2x.png', '/assets/missing.woff2']) {
    assert.ok(
      findings.some((f) => f.rule === 'missing-asset' && f.message.includes(ref)),
      `expected missing-asset for ${ref}, got:\n${res.stderr}`
    );
  }
});

test('reports external script, stylesheet, font, @import, and CSS url() references', () => {
  const res = runValidator('external-cdn');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  for (const url of [
    'https://fonts.gstatic.com',
    'https://fonts.googleapis.com/css2?family=Figtree',
    'https://cdn.example.com/lib.js',
    '//cdn.example.com/proto.js',
    'https://cdn.jsdelivr.net/npm/foo/bar.css',
    'https://fonts.gstatic.com/s/figtree.woff2',
  ]) {
    assert.ok(
      findings.some((f) => f.rule === 'external-cdn' && f.message.includes(url)),
      `expected external-cdn for ${url}, got:\n${res.stderr}`
    );
  }
});

test('reports pure black and white colors across HTML, CSS, and SVG', () => {
  const res = runValidator('pure-color');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  assert.ok(findings.some((f) => f.file === 'index.html' && f.rule === 'pure-color' && f.message.includes('#fff')));
  assert.ok(findings.some((f) => f.file === 'index.html' && f.rule === 'pure-color' && f.message.includes('#000')));
  assert.ok(findings.some((f) => f.file === 'assets/bad.svg' && f.rule === 'pure-color' && f.message.includes('white')));
  assert.ok(findings.some((f) => f.file === 'assets/bad.svg' && f.rule === 'pure-color' && f.message.includes('#000000')));

  const cssFindings = findings.filter((f) => f.file === 'assets/style.css' && f.rule === 'pure-color');
  for (const color of ['#000', '#000000', '#fff', '#ffffff', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)', 'black', 'white']) {
    assert.ok(
      cssFindings.some((f) => f.message.includes(color)),
      `expected pure-color finding for ${color} in assets/style.css, got:\n${res.stderr}`
    );
  }
});

test('reports private hostnames, IPs, and filesystem leaks', () => {
  const res = runValidator('private-leak');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  for (const token of [
    'localhost',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.1.2',
    '192.168.1.10',
    'api.internal',
    'nas.local',
    'duncanfamily.cc',
    '/workspace',
    '/home/',
    'file://',
  ]) {
    assert.ok(
      findings.some((f) => f.rule === 'private-leak' && f.message.includes(token)),
      `expected private-leak for ${token}, got:\n${res.stderr}`
    );
  }
});

test('fails when sync-taxonomy.mjs --check fails', () => {
  const res = runValidator('taxonomy-drift');
  assert.equal(res.status, 1);
  const findings = parseFindings(res.stderr);
  assert.ok(
    findings.some((f) => f.rule === 'taxonomy-drift' && f.message.includes('out of sync')),
    `expected taxonomy-drift finding, got:\n${res.stderr}`
  );
});

test('.wedgwood configures site check without altering go/worker checks', () => {
  const config = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.wedgwood'), 'utf8'));
  const checks = new Map(config.ci.checks.map((c) => [c.name, c]));
  assert.ok(checks.has('go'));
  assert.ok(checks.has('worker'));
  const site = checks.get('site');
  assert.ok(site);
  assert.equal(site.image, '@default/wedgwood/stack-node:latest');
  assert.deepEqual(site.paths, ['site/**', 'taxonomy/**', '.wedgwood']);
  assert.equal(site.command, 'node --test site/test/*.test.mjs && node site/scripts/validate.mjs');
});
