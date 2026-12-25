#!/usr/bin/env node
// Idempotently reconcile the Cloudflare Pages project, apex DNS record, and
// custom domain for the static site. Invoked by site/scripts/deploy.sh:
//   node pages-setup.mjs <project> <domain>
// Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_BASE.
const [project, domain] = process.argv.slice(2);
const base = process.env.CLOUDFLARE_API_BASE.replace(/\/+$/, "");
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const headers = {
  Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
  "Content-Type": "application/json",
};
const projectUrl = `${base}/accounts/${account}/pages/projects/${project}`;

class ApiError extends Error {
  constructor(label, status, body) {
    super(`${label} failed: HTTP ${status} ${body}`);
    this.status = status;
  }
}

async function api(label, url, { method = "GET", body } = {}) {
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok || !data || data.success === false) throw new ApiError(label, res.status, text);
  return data.result;
}

async function ensureProject() {
  let current;
  try {
    current = await api("Pages project lookup", projectUrl);
  } catch (err) {
    if (err.status !== 404) throw err;
    console.error(`deploy: creating Pages project ${project}`);
    return api("Pages project create", `${base}/accounts/${account}/pages/projects`, {
      method: "POST",
      body: { name: project, production_branch: "main" },
    });
  }
  if (current.production_branch === "main") return current;
  console.error(`deploy: setting ${project} production_branch to main`);
  return api("Pages project update", projectUrl, { method: "PATCH", body: { production_branch: "main" } });
}

// Returns null when DNS is managed outside this token's reach (HTTP 403).
async function lookupApexRecords() {
  try {
    const zones = await api("zone lookup", `${base}/zones?name=${domain}`);
    const zone = (zones || [])[0];
    if (!zone) return null;
    const records = await api("DNS lookup", `${base}/zones/${zone.id}/dns_records?name=${domain}&per_page=100`);
    return { zone, records: (records || []).filter((r) => ["A", "AAAA", "CNAME"].includes(r.type)) };
  } catch (err) {
    if (err.status === 403) return null;
    throw err;
  }
}

async function ensureApexDns(target) {
  const found = await lookupApexRecords();
  if (!found) {
    console.error(`deploy: zone DNS for ${domain} not visible to this token; assuming it is managed externally`);
    return;
  }
  const { zone, records } = found;
  const sameTarget = (r) => r.type === "CNAME" && r.content.replace(/\.$/, "").toLowerCase() === target;
  if (records.length > 0 && records.every(sameTarget)) {
    console.error(`deploy: apex CNAME ${domain} -> ${target} already present`);
    return;
  }
  if (records.length > 0) {
    const list = records.map((r) => `${r.type} ${r.name} -> ${r.content} (id ${r.id})`).join("; ");
    throw new Error(`refusing to overwrite conflicting apex DNS records for ${domain}: ${list}`);
  }
  console.error(`deploy: creating proxied apex CNAME ${domain} -> ${target}`);
  await api("DNS record create", `${base}/zones/${zone.id}/dns_records`, {
    method: "POST",
    body: { type: "CNAME", name: domain, content: target, proxied: true, ttl: 1 },
  });
}

async function ensureCustomDomain() {
  const domains = await api("Pages domain list", `${projectUrl}/domains`);
  if ((domains || []).some((d) => d.name === domain)) return;
  console.error(`deploy: attaching custom domain ${domain} to ${project}`);
  await api("Pages domain create", `${projectUrl}/domains`, { method: "POST", body: { name: domain } });
}

(async () => {
  const info = await ensureProject();
  const subdomain = (info && info.subdomain) || `${project}.pages.dev`;
  await ensureApexDns(subdomain.toLowerCase());
  await ensureCustomDomain();
})().catch((err) => {
  console.error(`deploy: ${err.message}`);
  process.exit(1);
});
