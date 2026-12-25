import defaultTaxonomy from "./taxonomy.json" with { type: "json" };
import { createGitHubClient, hasGitHubAuth } from "./github.js";
import { validateSubmission } from "./validate.js";

const MAX_BODY_BYTES = 32768;

const memoryBuckets = new Map();

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function clientIP(request) {
  const cfIP = request.headers.get("CF-Connecting-IP");
  if (cfIP) return cfIP.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) {
    const first = xff.split(",")[0].trim();
    if (first) return first;
  }
  return "unknown";
}

async function checkRateLimit(env, ip, nowMs) {
  const perHour = Math.max(1, parseInt(env.RATE_LIMIT_PER_HOUR || "5", 10) || 5);
  const perDay = Math.max(1, parseInt(env.RATE_LIMIT_PER_DAY || "15", 10) || 15);
  const hourAgo = nowMs - 3600_000;
  const dayAgo = nowMs - 86_400_000;

  const kv = env.RATE_LIMIT_KV;
  const key = `rl:${ip}`;
  let timestamps = [];

  if (kv) {
    const raw = await kv.get(key);
    if (raw) {
      try {
        timestamps = JSON.parse(raw);
      } catch {
        timestamps = [];
      }
    }
  } else {
    timestamps = memoryBuckets.get(key) ?? [];
  }

  const recentDay = timestamps.filter((t) => typeof t === "number" && t > dayAgo);
  const recentHour = recentDay.filter((t) => t > hourAgo);

  if (recentHour.length >= perHour) {
    const oldest = Math.min(...recentHour);
    const retryAfter = Math.max(1, Math.ceil((oldest + 3600_000 - nowMs) / 1000));
    return { allowed: false, retryAfter };
  }
  if (recentDay.length >= perDay) {
    const oldest = Math.min(...recentDay);
    const retryAfter = Math.max(1, Math.ceil((oldest + 86_400_000 - nowMs) / 1000));
    return { allowed: false, retryAfter };
  }

  recentDay.push(nowMs);
  if (kv) {
    await kv.put(key, JSON.stringify(recentDay), { expirationTtl: 86_400 });
  } else {
    memoryBuckets.set(key, recentDay);
  }
  return { allowed: true, retryAfter: 0 };
}

export function resetMemoryRateLimits() {
  memoryBuckets.clear();
}

export function createHandler(deps = {}) {
  const taxonomyData = deps.taxonomy ?? defaultTaxonomy;
  const nowFn = deps.now ?? (() => new Date());
  const githubFactory = deps.githubFactory ?? createGitHubClient;
  const hasAuthFn = deps.hasGitHubAuth ?? hasGitHubAuth;

  return async function handle(request, env = {}) {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse(405, { error: "method not allowed" }, { Allow: "GET, HEAD" });
      }
      return jsonResponse(200, {
        status: "ok",
        taxonomy_version: taxonomyData.version,
        accepting_submissions: Boolean(hasAuthFn(env)),
      });
    }

    if (url.pathname === "/v1/contributions") {
      if (request.method !== "POST") {
        return jsonResponse(405, { error: "method not allowed" }, { Allow: "POST" });
      }

      const contentType = request.headers.get("Content-Type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return jsonResponse(415, { error: "Content-Type must be application/json" });
      }

      if (env.INTAKE_AUTH_TOKEN) {
        const authHeader = request.headers.get("Authorization") || "";
        const expected = `Bearer ${env.INTAKE_AUTH_TOKEN}`;
        if (!timingSafeEqual(authHeader, expected)) {
          return jsonResponse(401, { error: "unauthorized" });
        }
      }

      const declaredLen = request.headers.get("Content-Length");
      if (declaredLen && parseInt(declaredLen, 10) > MAX_BODY_BYTES) {
        return jsonResponse(413, { error: "request body exceeds 32768 bytes" });
      }

      let rawBytes;
      try {
        rawBytes = new Uint8Array(await request.arrayBuffer());
      } catch {
        return jsonResponse(400, { error: "failed to read request body" });
      }
      if (rawBytes.byteLength > MAX_BODY_BYTES) {
        return jsonResponse(413, { error: "request body exceeds 32768 bytes" });
      }

      let payload;
      try {
        payload = JSON.parse(new TextDecoder().decode(rawBytes));
      } catch {
        return jsonResponse(400, { error: "invalid JSON body" });
      }

      const now = nowFn();
      const validation = await validateSubmission(payload, taxonomyData, now);
      if (!validation.ok) {
        return jsonResponse(400, { error: validation.error, details: validation.details });
      }

      if (!hasAuthFn(env)) {
        return jsonResponse(503, { error: "intake submissions are currently disabled" });
      }

      const rl = await checkRateLimit(env, clientIP(request), now.getTime());
      if (!rl.allowed) {
        return jsonResponse(
          429,
          { error: "rate limit exceeded" },
          { "Retry-After": String(rl.retryAfter) },
        );
      }

      const gh = githubFactory(env);
      try {
        if (validation.value.taxonomy_only) {
          const result = await gh.submitTaxonomyProposalIssue(validation.value);
          return jsonResponse(201, result);
        }
        const result = await gh.submitContributionPR(validation.value, validation.value.submitted_at);
        return jsonResponse(201, result);
      } catch (err) {
        if (err?.code === "QUEUE_FULL") {
          return jsonResponse(503, { error: "submission queue is temporarily full" });
        }
        return jsonResponse(502, { error: "upstream repository error" });
      }
    }

    return jsonResponse(404, { error: "not found" });
  };
}

const defaultHandler = createHandler();

export default {
  fetch(request, env) {
    return defaultHandler(request, env);
  },
};
