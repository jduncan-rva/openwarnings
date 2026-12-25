import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..');
const BUILD = path.join(REPO_ROOT, 'site', 'scripts', 'build.sh');
const DEPLOY = path.join(REPO_ROOT, 'site', 'scripts', 'deploy.sh');
const ACCOUNT = 'acct123';
const PROJECT_PATH = `/cf/accounts/${ACCOUNT}/pages/projects/openwarnings`;
const CONTRACT_ROUTES = [
  'index.html',
  'docs/index.html',
  ...['readers', 'authors', 'contributors', 'integrators', 'taxonomy', 'maintainers'].map((d) => `docs/${d}/index.html`),
  'data/taxonomy.json',
];

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Environment without the pod's own Wedgwood credentials.
function cleanEnv(extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('WEDGWOOD_')));
  return { ...env, ...extra };
}

// Async so an in-process mock server can answer the script's requests.
function run(script, env) {
  return new Promise((resolve) => {
    const child = spawn('bash', [script], { cwd: REPO_ROOT, env: cleanEnv(env) });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function listArchive(file) {
  const res = spawnSync('tar', ['-tzf', file], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.split('\n').filter(Boolean).map((e) => e.replace(/^\.\//, ''));
}

async function buildBundle(t, env = {}) {
  const out = path.join(tmpDir(t), 'openwarnings-site.tar.gz');
  const res = await run(BUILD, { SITE_BUNDLE_OUT: out, ...env });
  assert.equal(res.code, 0, res.stderr);
  return out;
}

function secretsDir(t) {
  const dir = tmpDir(t);
  fs.writeFileSync(
    path.join(dir, 'onshelf-cloudflare'),
    `export CLOUDFLARE_API_TOKEN="cf-token"\nCLOUDFLARE_ACCOUNT_ID=${ACCOUNT}\n`
  );
  return dir;
}

const ok = (result) => ({ status: 200, body: { success: true, result } });

// Mock serving the Wedgwood artifact download and Cloudflare API.
async function startMock(t, routes) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      requests.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const handler = routes[`${req.method} ${url.pathname}`];
      const out = handler ? handler() : { status: 404, body: { success: false, errors: [{ message: 'not found' }] } };
      res.writeHead(out.status, { 'Content-Type': out.raw ? 'application/octet-stream' : 'application/json' });
      res.end(out.raw ?? JSON.stringify(out.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { base: `http://127.0.0.1:${server.address().port}`, requests };
}

async function deployWithBundle(t, archive, routes, { sha } = {}) {
  const bytes = fs.readFileSync(archive);
  const mock = await startMock(t, { 'GET /api/v1/artifacts/a1/download': () => ({ status: 200, raw: bytes }), ...routes });
  const outputs = {
    'site-bundle': {
      artifact_id: 'a1',
      download_path: '/api/v1/artifacts/a1/download',
      sha256: sha ?? crypto.createHash('sha256').update(bytes).digest('hex'),
    },
  };
  const res = await run(DEPLOY, {
    WEDGWOOD_SECRETS_DIR: secretsDir(t),
    WEDGWOOD_API_URL: mock.base,
    WEDGWOOD_POD_TOKEN: 'pod-token',
    WEDGWOOD_RELEASE_ID: 'rel_1',
    WEDGWOOD_RELEASE_OUTPUTS: JSON.stringify(outputs),
    CLOUDFLARE_API_BASE: `${mock.base}/cf`,
  });
  return { ...res, requests: mock.requests };
}

const existingProject = { [`GET ${PROJECT_PATH}`]: () => ok({ subdomain: 'openwarnings.pages.dev', production_branch: 'main' }) };
const zoneFound = { 'GET /cf/zones': () => ok([{ id: 'z1', name: 'openwarnings.cc' }]) };
// Stops the run before wrangler so tests never reach the network.
const domainListFails = { [`GET ${PROJECT_PATH}/domains`]: () => ({ status: 500, body: { success: false } }) };

test('build.sh and deploy.sh pass bash syntax checks', () => {
  for (const script of [BUILD, DEPLOY]) {
    const res = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
    assert.equal(res.status, 0, `${script}: ${res.stderr}`);
    assert.ok(fs.statSync(script).mode & 0o111, `${script} must be executable`);
  }
});

test('build.sh packages the published routes without tooling', async (t) => {
  const entries = listArchive(await buildBundle(t));
  for (const route of CONTRACT_ROUTES) assert.ok(entries.includes(route), `missing ${route}`);
  assert.ok(!entries.some((e) => /^(test|scripts)(\/|$)/.test(e)), entries.join('\n'));
});

test('build.sh excludes local state and nested tooling dirs', async (t) => {
  const site = tmpDir(t);
  const files = [
    'index.html', 'docs/index.html', 'docs/scripts-guide/index.html',
    'test/a.test.mjs', 'scripts/x.sh', 'node_modules/p/i.js', '.git/HEAD',
    '.cache/c', 'assets/.cache/c', 'dist/unmapped_report.json', 'dist/keep.txt',
  ];
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true });
    fs.writeFileSync(path.join(site, f), 'x');
  }
  const entries = listArchive(await buildBundle(t, { SITE_DIR: site })).filter((e) => e && !e.endsWith('/'));
  assert.deepEqual(entries.sort(), ['dist/keep.txt', 'docs/index.html', 'docs/scripts-guide/index.html', 'index.html']);
});

test('deploy.sh fails closed in CD mode without Wedgwood API credentials', async (t) => {
  const secrets = secretsDir(t);
  let res = await run(DEPLOY, { WEDGWOOD_SECRETS_DIR: secrets, WEDGWOOD_RELEASE_ID: 'rel_1' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /WEDGWOOD_API_URL/);
  res = await run(DEPLOY, { WEDGWOOD_SECRETS_DIR: secrets, WEDGWOOD_RELEASE_OUTPUTS: '{}', WEDGWOOD_API_URL: 'http://127.0.0.1:9' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /WEDGWOOD_POD_TOKEN/);
});

test('deploy.sh rejects missing or invalid site-bundle metadata', async (t) => {
  const base = { WEDGWOOD_SECRETS_DIR: secretsDir(t), WEDGWOOD_API_URL: 'http://127.0.0.1:9', WEDGWOOD_POD_TOKEN: 'x' };
  for (const [outputs, pattern] of [
    ['not json', /not valid JSON/],
    ['{}', /no site-bundle output/],
    [JSON.stringify({ 'site-bundle': { download_path: '/d', sha256: 'abc' } }), /sha256 is missing or invalid/],
    [JSON.stringify({ 'site-bundle': { download_path: 'https://evil.example/d', sha256: 'a'.repeat(64) } }), /not on WEDGWOOD_API_URL/],
  ]) {
    const res = await run(DEPLOY, { ...base, WEDGWOOD_RELEASE_OUTPUTS: outputs });
    assert.notEqual(res.code, 0, outputs);
    assert.match(res.stderr, pattern);
  }
});

test('deploy.sh rejects a bundle whose SHA-256 does not match', async (t) => {
  const res = await deployWithBundle(t, await buildBundle(t), existingProject, { sha: 'b'.repeat(64) });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /SHA-256 mismatch/);
  assert.ok(!res.requests.some((r) => r.path.startsWith('/cf/')), 'must not touch Cloudflare');
});

test('deploy.sh rejects a bundle containing scripts/', async (t) => {
  const site = tmpDir(t);
  for (const f of ['index.html', 'docs/index.html', 'scripts/deploy.sh']) {
    fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true });
    fs.writeFileSync(path.join(site, f), 'x');
  }
  const archive = path.join(tmpDir(t), 'bad.tar.gz');
  assert.equal(spawnSync('tar', ['-C', site, '-czf', archive, '.']).status, 0);
  const res = await deployWithBundle(t, archive, existingProject);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /must not contain scripts\//);
});

test('deploy.sh refuses to overwrite a conflicting apex record', async (t) => {
  const res = await deployWithBundle(t, await buildBundle(t), {
    ...existingProject,
    ...zoneFound,
    'GET /cf/zones/z1/dns_records': () => ok([
      { id: 'r9', type: 'A', name: 'openwarnings.cc', content: '192.0.2.10' },
      { id: 'r8', type: 'TXT', name: 'openwarnings.cc', content: 'v=spf1' },
    ]),
  });
  assert.notEqual(res.code, 0);
  assert.match(res.stdout, /verified site-bundle contents/);
  assert.match(res.stderr, /conflicting apex DNS records.*A openwarnings\.cc -> 192\.0\.2\.10 \(id r9\)/);
  assert.doesNotMatch(res.stderr, /TXT/);
  const download = res.requests.find((r) => r.path === '/api/v1/artifacts/a1/download');
  assert.equal(download.auth, 'Bearer pod-token');
  assert.ok(res.requests.every((r) => r.method === 'GET'), 'must not mutate DNS or domains');
});

test('deploy.sh creates the project and a proxied apex CNAME when absent', async (t) => {
  const res = await deployWithBundle(t, await buildBundle(t), {
    [`POST /cf/accounts/${ACCOUNT}/pages/projects`]: () => ok({ subdomain: 'openwarnings-x1.pages.dev', production_branch: 'main' }),
    ...zoneFound,
    'GET /cf/zones/z1/dns_records': () => ok([]),
    'POST /cf/zones/z1/dns_records': () => ok({ id: 'new' }),
    ...domainListFails,
  });
  assert.notEqual(res.code, 0);
  const posts = res.requests.filter((r) => r.method === 'POST');
  assert.deepEqual(posts.map((r) => r.body), [
    { name: 'openwarnings', production_branch: 'main' },
    { type: 'CNAME', name: 'openwarnings.cc', content: 'openwarnings-x1.pages.dev', proxied: true, ttl: 1 },
  ]);
  assert.equal(res.requests.find((r) => r.path.startsWith('/cf/')).auth, 'Bearer cf-token');
});

test('deploy.sh keeps an existing Pages CNAME and tolerates externally managed DNS', async (t) => {
  const archive = await buildBundle(t);
  let res = await deployWithBundle(t, archive, {
    ...existingProject,
    ...zoneFound,
    'GET /cf/zones/z1/dns_records': () => ok([{ id: 'r1', type: 'CNAME', name: 'openwarnings.cc', content: 'openwarnings.pages.dev' }]),
    ...domainListFails,
  });
  assert.match(res.stderr, /already present/);
  assert.match(res.stderr, /Pages domain list failed/);

  res = await deployWithBundle(t, archive, {
    ...existingProject,
    'GET /cf/zones': () => ({ status: 403, body: { success: false } }),
    ...domainListFails,
  });
  assert.match(res.stderr, /managed externally/);
  assert.match(res.stderr, /Pages domain list failed/);
  assert.ok(res.requests.every((r) => r.method === 'GET'));
});

test('.wedgwood wires site-bundle build and decoupled site environment', () => {
  const config = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.wedgwood'), 'utf8'));
  const paths = ['site/**', 'taxonomy/**', '.wedgwood'];
  assert.deepEqual(config.ci.checks.map((c) => c.name), ['go', 'worker', 'site']);

  const [build] = config.ci.builds;
  assert.equal(build.name, 'site-bundle');
  assert.equal(build.command, './site/scripts/build.sh');
  assert.equal(build.image, '@default/wedgwood/stack-node:latest');
  assert.deepEqual(build.paths, paths);
  assert.deepEqual(build.outputs, { 'site-bundle': { kind: 'file', path: 'dist/openwarnings-site.tar.gz' } });

  const site = config.environments.site;
  assert.equal(site.url, 'https://openwarnings.cc');
  assert.equal(site.kind, 'podman');
  assert.deepEqual(site.triggers, ['ci', 'manual']);
  assert.deepEqual(site.paths, paths);
  assert.deepEqual(site.uses, ['site-bundle']);
  assert.deepEqual(site.bindings, { secrets: ['onshelf-cloudflare'] });
  assert.deepEqual(site.steps, [
    { name: 'deploy', action: 'deploy', secrets: ['onshelf-cloudflare'], command: './site/scripts/deploy.sh' },
  ]);

  const worker = config.environments.worker;
  assert.equal(worker.url, 'https://contribute.openwarnings.cc');
  assert.equal(worker.steps[0].command, './worker/deploy.sh');
});

test('GitHub CI packages the site bundle after validation', () => {
  const ci = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const validate = ci.indexOf('node site/scripts/validate.mjs');
  assert.ok(validate > 0 && ci.indexOf('run: ./site/scripts/build.sh') > validate);
});
