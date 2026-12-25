import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import taxonomyData from "../src/taxonomy.json" with { type: "json" };
import { createGitHubClient, signGitHubAppJWT } from "../src/github.js";
import { createHandler, resetMemoryRateLimits } from "../src/index.js";
import { validateSubmission } from "../src/validate.js";
import { mergeContribution, parseContributionYAML, serializeContributionYAML } from "../src/yaml.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

function validPayload(overrides = {}) {
  return {
    media_type: "book",
    title: "The Hobbit",
    creators: [{ name: "J.R.R. Tolkien", role: "author" }],
    release_year: 1937,
    identifiers: {
      isbn10: ["0-547-92822-X"],
      openlibrary_work: ["OL262758W"],
    },
    verified_none: false,
    warnings: [
      {
        id: "violence.combat",
        severity: "moderate",
        spoiler: false,
        note: "Sword fights and battle scenes.",
      },
    ],
    client: "onshelf/test",
    cc0_confirmed: true,
    original_observation: true,
    ...overrides,
  };
}

function postJSON(body, headers = {}) {
  return new Request("https://contribute.openwarnings.org/v1/contributions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("healthz reflects auth state and taxonomy version", async () => {
  const handle = createHandler();
  const resOff = await handle(new Request("https://contribute.openwarnings.org/healthz"), {});
  assert.equal(resOff.status, 200);
  const bodyOff = await resOff.json();
  assert.equal(bodyOff.status, "ok");
  assert.equal(bodyOff.taxonomy_version, taxonomyData.version);
  assert.equal(bodyOff.accepting_submissions, false);

  const resOn = await handle(new Request("https://contribute.openwarnings.org/healthz"), {
    GITHUB_TOKEN: "ghp_test",
  });
  const bodyOn = await resOn.json();
  assert.equal(bodyOn.accepting_submissions, true);
});

test("validateSubmission enforces CC0, original_observation, ISBNs, notes, and conflicts", async () => {
  const now = new Date("2026-12-25T12:00:00Z");

  // Use a real warning ID from taxonomy.json.
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const ok = await validateSubmission(
    validPayload({
      warnings: [{ id: firstWarning, severity: "minor", note: "Brief scene." }],
    }),
    taxonomyData,
    now,
  );
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.value.identifiers.isbn10, ["054792822X"]);
  assert.deepEqual(ok.value.identifiers.isbn13, ["9780547928227"]);
  assert.equal(ok.value.work_id, "ow:book:ol:OL262758W");
  assert.equal(ok.value.match_key, "hobbit::j r r tolkien");
  assert.match(ok.value.file_path, /^contributions\/books\/hobbit-j-r-r-tolkien-[0-9a-f]{8}\.yaml$/);

  // Missing CC0 / original_observation.
  const noCC0 = await validateSubmission(validPayload({ cc0_confirmed: false }), taxonomyData, now);
  assert.equal(noCC0.ok, false);
  assert.ok(noCC0.details.some((d) => d.includes("cc0_confirmed")));

  const noOrig = await validateSubmission(
    validPayload({ original_observation: false }),
    taxonomyData,
    now,
  );
  assert.equal(noOrig.ok, false);
  assert.ok(noOrig.details.some((d) => d.includes("original_observation")));

  // Bad ISBN check digit.
  const badISBN = await validateSubmission(
    validPayload({
      identifiers: { isbn13: ["9780547928220"] },
      warnings: [{ id: firstWarning }],
    }),
    taxonomyData,
    now,
  );
  assert.equal(badISBN.ok, false);
  assert.ok(badISBN.details.some((d) => d.includes("invalid isbn13")));

  // Multibyte note exceeding 240 UTF-8 bytes fails; exactly 240 passes.
  const emoji60 = "⚠️".repeat(40); // each '⚠' is 3 bytes + U+FE0F 3 bytes = 6 bytes -> 240 bytes
  assert.equal(new TextEncoder().encode(emoji60).length, 240);
  const exact240 = await validateSubmission(
    validPayload({ warnings: [{ id: firstWarning, note: emoji60 }] }),
    taxonomyData,
    now,
  );
  assert.equal(exact240.ok, true, JSON.stringify(exact240));

  const over240 = await validateSubmission(
    validPayload({ warnings: [{ id: firstWarning, note: emoji60 + "a" }] }),
    taxonomyData,
    now,
  );
  assert.equal(over240.ok, false);
  assert.ok(over240.details.some((d) => d.includes("240 bytes")));

  // Duplicate warning IDs rejected.
  const dup = await validateSubmission(
    validPayload({ warnings: [{ id: firstWarning }, { id: firstWarning }] }),
    taxonomyData,
    now,
  );
  assert.equal(dup.ok, false);
  assert.ok(dup.details.some((d) => d.includes("duplicate warning id")));

  // verified_none conflict.
  const conflict = await validateSubmission(
    validPayload({ verified_none: true, warnings: [{ id: firstWarning }] }),
    taxonomyData,
    now,
  );
  assert.equal(conflict.ok, false);
  assert.ok(conflict.details.some((d) => d.includes("verified_none")));

  // Deprecated ID resolves to replaced_by.
  const syntheticTaxonomy = {
    version: "0.1.0",
    warnings: [
      { id: "animals.old-slug", deprecated: true, replaced_by: "animals.death" },
      { id: "animals.death", deprecated: false },
    ],
  };
  const resolved = await validateSubmission(
    validPayload({ warnings: [{ id: "animals.old-slug", severity: "graphic" }] }),
    syntheticTaxonomy,
    now,
  );
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  assert.equal(resolved.value.warnings[0].id, "animals.death");
});

test("validateSubmission accepts scalar identifiers and /works/ prefix from OnShelf", async () => {
  const now = new Date("2026-12-25T15:00:00Z");
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const res = await validateSubmission(
    {
      media_type: "book",
      title: "The Hobbit",
      creators: [{ name: "J.R.R. Tolkien", role: "author" }],
      release_year: 1937,
      identifiers: {
        isbn13: "9780547928227",
        isbn10: "054792822X",
        openlibrary_work: "/works/OL262758W",
      },
      warnings: [{ id: firstWarning, severity: "minor", note: "Brief scene." }],
      client: "onshelf/v2026.12.25",
      cc0_confirmed: true,
      original_observation: true,
    },
    taxonomyData,
    now,
  );
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(res.value.identifiers.isbn13, ["9780547928227"]);
  assert.deepEqual(res.value.identifiers.isbn10, ["054792822X"]);
  assert.deepEqual(res.value.identifiers.openlibrary_work, ["OL262758W"]);
  const yaml = serializeContributionYAML(res.value);
  assert.match(yaml, /isbn13:\n    - "9780547928227"/);

  const invalidType = await validateSubmission(
    validPayload({
      identifiers: { isbn13: 12345 },
      warnings: [{ id: firstWarning }],
    }),
    taxonomyData,
    now,
  );
  assert.equal(invalidType.ok, false);
  assert.ok(invalidType.details.some((d) => d.includes("must be a string or array")));
});

test("HTTP guards: 415 content-type, 413 body limit, 401 optional auth token", async () => {
  resetMemoryRateLimits();
  const handle = createHandler({
    githubFactory: () => ({
      submitContributionPR: async () => ({ status: "submitted", pr_number: 1, pr_url: "https://example/1" }),
      submitTaxonomyProposalIssue: async () => ({ status: "submitted", issue_number: 2, issue_url: "https://example/2" }),
    }),
  });

  const wrongCT = await handle(
    new Request("https://contribute.openwarnings.org/v1/contributions", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    }),
    { GITHUB_TOKEN: "t" },
  );
  assert.equal(wrongCT.status, 415);

  const tooBig = await handle(postJSON("x".repeat(32769)), { GITHUB_TOKEN: "t" });
  assert.equal(tooBig.status, 413);

  const unauth = await handle(postJSON(validPayload()), {
    GITHUB_TOKEN: "t",
    INTAKE_AUTH_TOKEN: "secret-token",
  });
  assert.equal(unauth.status, 401);
});

test("rate limiter enforces hourly limit with Retry-After", async () => {
  resetMemoryRateLimits();
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const handle = createHandler({
    now: () => new Date("2026-12-25T12:00:00Z"),
    githubFactory: () => ({
      submitContributionPR: async () => ({ status: "submitted", pr_number: 1, pr_url: "https://example/1" }),
      submitTaxonomyProposalIssue: async () => ({ status: "submitted", issue_number: 2, issue_url: "https://example/2" }),
    }),
  });
  const env = { GITHUB_TOKEN: "t", RATE_LIMIT_PER_HOUR: "2", RATE_LIMIT_PER_DAY: "10" };
  const payload = validPayload({ warnings: [{ id: firstWarning }] });

  assert.equal((await handle(postJSON(payload), env)).status, 201);
  assert.equal((await handle(postJSON(payload), env)).status, 201);
  const blocked = await handle(postJSON(payload), env);
  assert.equal(blocked.status, 429);
  assert.ok(parseInt(blocked.headers.get("Retry-After"), 10) > 0);
});

test("open PR cap returns 503", async () => {
  resetMemoryRateLimits();
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const handle = createHandler({
    githubFactory: () => ({
      submitContributionPR: async () => {
        const err = new Error("full");
        err.code = "QUEUE_FULL";
        throw err;
      },
      submitTaxonomyProposalIssue: async () => ({ status: "submitted" }),
    }),
  });
  const res = await handle(
    postJSON(validPayload({ warnings: [{ id: firstWarning }] })),
    { GITHUB_TOKEN: "t" },
  );
  assert.equal(res.status, 503);
});

test("GitHub client handles new PR, existing file merge, and taxonomy-only issue", async () => {
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const secondWarning = taxonomyData.warnings.find((w) => !w.deprecated && w.id !== firstWarning).id;

  const calls = [];
  const existingYAML = serializeContributionYAML({
    media_type: "book",
    title: "The Hobbit",
    creators: [{ name: "J.R.R. Tolkien", role: "author" }],
    release_year: 1937,
    identifiers: { isbn13: ["9780547928227"] },
    verified_none: false,
    warnings: [
      { id: secondWarning, severity: "minor", spoiler: false, scope: "", updated_at: "2026-12-20T00:00:00Z", note: "Old note" },
    ],
  });

  function makeMockFetch(fileExists) {
    return async (url, init = {}) => {
      calls.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
      if (url.includes("/search/issues")) {
        return new Response(JSON.stringify({ total_count: 3 }), { status: 200 });
      }
      if (url.includes("/git/ref/heads/main")) {
        return new Response(JSON.stringify({ object: { sha: "abc123" } }), { status: 200 });
      }
      if (url.includes("/contents/") && (init.method || "GET") === "GET") {
        if (!fileExists) return new Response("not found", { status: 404 });
        return new Response(
          JSON.stringify({
            sha: "oldsha",
            content: Buffer.from(existingYAML, "utf8").toString("base64"),
          }),
          { status: 200 },
        );
      }
      if (url.includes("/git/refs") && init.method === "POST") {
        return new Response(JSON.stringify({ ref: "refs/heads/intake/test" }), { status: 201 });
      }
      if (url.includes("/contents/") && init.method === "PUT") {
        return new Response(JSON.stringify({ commit: { sha: "newsha" } }), { status: 200 });
      }
      if (url.endsWith("/pulls") && init.method === "POST") {
        return new Response(JSON.stringify({ number: 42, html_url: "https://github.com/jduncan-rva/openwarnings/pull/42" }), { status: 201 });
      }
      if (url.endsWith("/labels") && init.method === "POST") {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/issues") && init.method === "POST") {
        return new Response(JSON.stringify({ number: 99, html_url: "https://github.com/jduncan-rva/openwarnings/issues/99" }), { status: 201 });
      }
      return new Response("unexpected", { status: 500 });
    };
  }

  // Merge existing file path.
  const sub = (
    await validateSubmission(
      validPayload({ warnings: [{ id: firstWarning, severity: "moderate", note: "New note" }] }),
      taxonomyData,
      new Date("2026-12-25T12:00:00Z"),
    )
  ).value;

  const ghMerge = createGitHubClient({ GITHUB_TOKEN: "ghp_test" }, makeMockFetch(true));
  const mergeResult = await ghMerge.submitContributionPR(sub);
  assert.equal(mergeResult.pr_number, 42);
  const putCall = calls.find((c) => c.method === "PUT" && c.url.includes("/contents/"));
  assert.equal(putCall.body.sha, "oldsha");
  const committedYAML = Buffer.from(putCall.body.content, "base64").toString("utf8");
  const parsed = parseContributionYAML(committedYAML);
  assert.equal(parsed.warnings.length, 2);

  // Taxonomy-only submission opens an Issue, not a PR.
  const taxOnly = (
    await validateSubmission(
      validPayload({ warnings: [], unmapped_labels: ["Haunted doll"] }),
      taxonomyData,
      new Date("2026-12-25T12:00:00Z"),
    )
  ).value;
  assert.equal(taxOnly.taxonomy_only, true);
  const issueResult = await ghMerge.submitTaxonomyProposalIssue(taxOnly);
  assert.equal(issueResult.issue_number, 99);
});

test("YAML serialization safely escapes metacharacters and passes openwarnings validate", async (t) => {
  const firstWarning = taxonomyData.warnings.find((w) => !w.deprecated).id;
  const sub = (
    await validateSubmission(
      validPayload({
        title: 'Book: "A & B" #1\nSubtitle',
        creators: [{ name: "O'Connor: Jr.", role: "author" }],
        warnings: [
          {
            id: firstWarning,
            severity: "graphic",
            spoiler: true,
            note: 'Quote: "watch out" — line 1\nline 2 # not a comment',
          },
        ],
      }),
      taxonomyData,
      new Date("2026-12-25T12:00:00Z"),
    )
  ).value;

  const yaml = serializeContributionYAML(sub);
  const merged = mergeContribution(yaml, sub);
  const parsed = parseContributionYAML(merged);
  assert.equal(parsed.title, 'Book: "A & B" #1\nSubtitle');
  assert.equal(parsed.warnings[0].spoiler, true);
  assert.equal(parsed.warnings[0].note, 'Quote: "watch out" — line 1\nline 2 # not a comment');

  // Cross-validate against the real Go CLI validator when Go is available.
  const goCheck = spawnSync("go", ["version"], { stdio: "ignore" });
  if (goCheck.error?.code === "ENOENT") {
    t.diagnostic("go not on PATH; skipping openwarnings CLI cross-validation");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-worker-yaml-"));
  try {
    const bookDir = path.join(tmpDir, "books");
    fs.mkdirSync(bookDir, { recursive: true });
    fs.writeFileSync(path.join(bookDir, "sample.yaml"), yaml, "utf8");
    const out = execFileSync(
      "go",
      [
        "run",
        "./cmd/openwarnings",
        "validate",
        "--taxonomy",
        path.join(repoRoot, "taxonomy", "taxonomy.yaml"),
        "--contributions",
        tmpDir,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.match(out, /ok: taxonomy/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("signGitHubAppJWT generates a verifiable RS256 JWT", async () => {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
  const b64 = Buffer.from(pkcs8).toString("base64").match(/.{1,64}/g).join("\n");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;

  const jwt = await signGitHubAppJWT("123456", pem, 1_700_000_000);
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  assert.equal(payload.iss, "123456");
  assert.equal(payload.iat, 1_700_000_000 - 60);
  assert.equal(payload.exp, 1_700_000_000 + 540);

  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    kp.publicKey,
    Buffer.from(parts[2], "base64url"),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  assert.equal(ok, true);
});
