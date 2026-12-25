#!/usr/bin/env bash
# Deploy the openwarnings-intake Cloudflare Worker and bind
# contribute.openwarnings.cc using Wedgwood secrets:
#   - onshelf-cloudflare (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID)
#   - openwarnings-github-token (GITHUB_TOKEN=... or raw token line)
set -euo pipefail

WRANGLER_VERSION="4.177.0"
CUSTOM_DOMAIN="contribute.openwarnings.cc"
ZONE_NAME="openwarnings.cc"
KV_TITLE="openwarnings-intake-RATE_LIMIT_KV"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secrets_dir="${WEDGWOOD_SECRETS_DIR:-/run/secrets}"
cf_secret="${secrets_dir}/onshelf-cloudflare"
gh_secret="${secrets_dir}/openwarnings-github-token"

if [[ ! -s "$cf_secret" ]]; then
  echo "deploy: secret file $cf_secret is missing or empty" >&2
  exit 1
fi
if [[ ! -s "$gh_secret" ]]; then
  echo "deploy: secret file $gh_secret is missing or empty" >&2
  exit 1
fi

read_key() {
  local file="$1" key="$2" line value=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#export }"
    if [[ "$line" == "$key="* ]]; then
      value="${line#"$key="}"
      value="${value#\"}"; value="${value%\"}"
      value="${value#\'}"; value="${value%\'}"
    fi
  done <"$file"
  if [[ -z "$value" ]]; then
    echo "deploy: $key missing or empty in $file" >&2
    exit 1
  fi
  printf '%s' "$value"
}

read_github_token() {
  local file="$1" line value="" first_nonempty=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" ]] && continue
    [[ -z "$first_nonempty" ]] && first_nonempty="$line"
    line="${line#export }"
    if [[ "$line" == "GITHUB_TOKEN="* ]]; then
      value="${line#"GITHUB_TOKEN="}"
      value="${value#\"}"; value="${value%\"}"
      value="${value#\'}"; value="${value%\'}"
    fi
  done <"$file"
  if [[ -z "$value" ]]; then
    value="$first_nonempty"
  fi
  if [[ -z "$value" ]]; then
    echo "deploy: GITHUB_TOKEN missing or empty in $file" >&2
    exit 1
  fi
  printf '%s' "$value"
}

CLOUDFLARE_API_TOKEN="$(read_key "$cf_secret" CLOUDFLARE_API_TOKEN)"
CLOUDFLARE_ACCOUNT_ID="$(read_key "$cf_secret" CLOUDFLARE_ACCOUNT_ID)"
GITHUB_TOKEN="$(read_github_token "$gh_secret")"
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

work_dir="$(mktemp -d)"
XDG_CONFIG_HOME="${work_dir}/xdg"
mkdir -p "$XDG_CONFIG_HOME"
export XDG_CONFIG_HOME
tmp_config="${root}/worker/.wrangler-deploy.toml"
trap 'rm -rf "$work_dir" "$tmp_config"' EXIT

cd "${root}/worker"

# Find existing KV namespace by title (or create it if absent).
kv_id="$(node -e '
const [account, title] = process.argv.slice(1);
const headers = {
  Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
  "Content-Type": "application/json",
};
const base = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces`;
(async () => {
  const listRes = await fetch(`${base}?per_page=100`, { headers });
  if (!listRes.ok) {
    console.error(`deploy: KV namespace list failed: HTTP ${listRes.status} ${await listRes.text()}`);
    process.exit(1);
  }
  const listData = await listRes.json();
  if (!listData.success) {
    console.error(`deploy: KV namespace list error: ${JSON.stringify(listData.errors)}`);
    process.exit(1);
  }
  const existing = (listData.result || []).find((ns) => ns.title === title);
  if (existing && existing.id) {
    console.log(existing.id);
    return;
  }
  const createRes = await fetch(base, {
    method: "POST",
    headers,
    body: JSON.stringify({ title }),
  });
  if (!createRes.ok) {
    console.error(`deploy: KV namespace create failed: HTTP ${createRes.status} ${await createRes.text()}`);
    process.exit(1);
  }
  const createData = await createRes.json();
  if (!createData.success || !createData.result?.id) {
    console.error(`deploy: KV namespace create error: ${JSON.stringify(createData.errors)}`);
    process.exit(1);
  }
  console.log(createData.result.id);
})().catch((err) => {
  console.error(`deploy: KV setup failed: ${err}`);
  process.exit(1);
});
' "$CLOUDFLARE_ACCOUNT_ID" "$KV_TITLE")"

# Build deploy config with workers_dev disabled, custom domain route, and resolved KV binding.
# Insert top-level keys before [vars] so TOML scoping stays valid.
node -e '
const fs = require("node:fs");
const [src, dst, kvId, domain, zone] = process.argv.slice(1);
const raw = fs.readFileSync(src, "utf8");
const header = [
  "workers_dev = false",
  "",
  "routes = [",
  `  { pattern = "${domain}", zone_name = "${zone}", custom_domain = true }`,
  "]",
  "",
].join("\n");
const out = raw.replace("[vars]", `${header}[vars]`) + `\n[[kv_namespaces]]\nbinding = "RATE_LIMIT_KV"\nid = "${kvId}"\n`;
fs.writeFileSync(dst, out, "utf8");
' "${root}/worker/wrangler.toml" "$tmp_config" "$kv_id" "$CUSTOM_DOMAIN" "$ZONE_NAME"

npx --yes "wrangler@${WRANGLER_VERSION}" deploy --config "$tmp_config"
printf '%s' "$GITHUB_TOKEN" | npx --yes "wrangler@${WRANGLER_VERSION}" secret put GITHUB_TOKEN --config "$tmp_config"

# Resolve via DNS-over-HTTPS; local resolvers may negatively cache a freshly
# created custom-domain record for the zone's SOA minimum TTL.
doh_ip() {
  curl -fsS -m 10 -H 'accept: application/dns-json' \
    "https://cloudflare-dns.com/dns-query?name=${CUSTOM_DOMAIN}&type=$1" 2>/dev/null |
    node -e '
let s = "";
process.stdin.on("data", (d) => (s += d)).on("end", () => {
  try {
    const a = (JSON.parse(s).Answer || []).find((r) => r.type === Number(process.argv[1]));
    if (a) console.log(a.data);
  } catch {}
});
' "$2"
}

fetch_healthz() {
  local url="https://${CUSTOM_DOMAIN}/healthz" ip
  if curl -fsS -m 10 "$url" 2>/dev/null; then
    return 0
  fi
  for ip in "$(doh_ip A 1)" "$(doh_ip AAAA 28)"; do
    [[ -z "$ip" ]] && continue
    [[ "$ip" == *:* ]] && ip="[${ip}]"
    if curl -fsS -m 10 --resolve "${CUSTOM_DOMAIN}:443:${ip}" "$url" 2>/dev/null; then
      return 0
    fi
  done
  return 1
}

# Verify live endpoint (allow time for initial TLS cert provisioning).
ok=0
for attempt in $(seq 1 12); do
  if body="$(fetch_healthz)"; then
    if printf '%s' "$body" | grep -q '"accepting_submissions":true'; then
      echo "deploy: verified https://${CUSTOM_DOMAIN}/healthz -> ${body}"
      ok=1
      break
    fi
    echo "deploy: attempt ${attempt}/12 unexpected /healthz body: ${body}" >&2
  else
    echo "deploy: attempt ${attempt}/12 waiting for https://${CUSTOM_DOMAIN}/healthz..." >&2
  fi
  sleep 5
done

if [[ "$ok" -ne 1 ]]; then
  echo "deploy: failed to verify https://${CUSTOM_DOMAIN}/healthz" >&2
  exit 1
fi
