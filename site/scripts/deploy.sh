#!/usr/bin/env bash
# Deploy the openwarnings.cc static site to Cloudflare Pages using the
# Wedgwood `onshelf-cloudflare` secret (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID).
#
# CD mode (WEDGWOOD_RELEASE_OUTPUTS or WEDGWOOD_RELEASE_ID set): download the
# verified `site-bundle` release output, check its SHA-256, and deploy exactly
# that archive. Otherwise (local/manual run) package site/ with build.sh.
#
# Idempotently ensures the Pages project (production_branch main), the apex
# custom domain, and an apex CNAME to <project>.pages.dev, then verifies
# https://openwarnings.cc/ and /docs/ return HTTP 200.
set -euo pipefail

WRANGLER_VERSION="4.177.0"
PROJECT_NAME="openwarnings"
DOMAIN="openwarnings.cc"
BUNDLE_OUTPUT="site-bundle"
CLOUDFLARE_API_BASE="${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}"

script_dir="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "${script_dir}/../.." && pwd)"
secrets_dir="${WEDGWOOD_SECRETS_DIR:-/run/secrets}"
cf_secret="${secrets_dir}/onshelf-cloudflare"

die() {
  echo "deploy: $*" >&2
  exit 1
}

[[ -s "$cf_secret" ]] || die "secret file $cf_secret is missing or empty"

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
  [[ -n "$value" ]] || die "$key missing or empty in $file"
  printf '%s' "$value"
}

CLOUDFLARE_API_TOKEN="$(read_key "$cf_secret" CLOUDFLARE_API_TOKEN)"
CLOUDFLARE_ACCOUNT_ID="$(read_key "$cf_secret" CLOUDFLARE_ACCOUNT_ID)"
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_BASE

work_dir="$(mktemp -d)"
XDG_CONFIG_HOME="${work_dir}/xdg"
mkdir -p "$XDG_CONFIG_HOME"
export XDG_CONFIG_HOME
trap 'rm -rf "$work_dir"' EXIT

archive="${work_dir}/openwarnings-site.tar.gz"
site_dir="${work_dir}/site"

# --- Obtain the site bundle -------------------------------------------------

# Downloads the release's site-bundle into $archive and verifies its SHA-256.
download_bundle() {
  local meta download_url expected_sha actual_sha
  [[ -n "${WEDGWOOD_API_URL:-}" ]] || die "CD mode requires WEDGWOOD_API_URL"
  [[ -n "${WEDGWOOD_POD_TOKEN:-}" ]] || die "CD mode requires WEDGWOOD_POD_TOKEN"

  # Prints "<download_url>\t<sha256>" or fails naming the invalid field.
  meta="$(node -e '
const [outputs, name, apiUrl] = process.argv.slice(1);
const fail = (msg) => { console.error(`deploy: ${msg}`); process.exit(1); };
let parsed;
try { parsed = JSON.parse(outputs || ""); } catch { fail("WEDGWOOD_RELEASE_OUTPUTS is not valid JSON"); }
const ref = parsed && parsed[name];
if (!ref || typeof ref !== "object") fail(`WEDGWOOD_RELEASE_OUTPUTS has no ${name} output`);
const { download_path: dl, sha256 } = ref;
if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) fail(`${name} sha256 is missing or invalid`);
if (typeof dl !== "string" || dl === "") fail(`${name} download_path is missing`);
const base = apiUrl.replace(/\/+$/, "");
let url;
if (/^https?:\/\//i.test(dl)) {
  if (!dl.startsWith(`${base}/`)) fail(`${name} download_path is not on WEDGWOOD_API_URL`);
  url = dl;
} else {
  url = `${base}/${dl.replace(/^\/+/, "")}`;
}
console.log(`${url}\t${sha256.toLowerCase()}`);
' "${WEDGWOOD_RELEASE_OUTPUTS:-}" "$BUNDLE_OUTPUT" "$WEDGWOOD_API_URL")"
  download_url="${meta%%$'\t'*}"
  expected_sha="${meta#*$'\t'}"

  curl -sS --fail-with-body -L -m 120 \
    -H "Authorization: Bearer ${WEDGWOOD_POD_TOKEN}" \
    -o "$archive" "$download_url" || die "failed to download ${BUNDLE_OUTPUT} from ${download_url}"
  actual_sha="$(sha256sum "$archive" | cut -d' ' -f1)"
  if [[ "$actual_sha" != "$expected_sha" ]]; then
    die "${BUNDLE_OUTPUT} SHA-256 mismatch: expected ${expected_sha}, got ${actual_sha}"
  fi
  echo "deploy: downloaded ${BUNDLE_OUTPUT} (sha256 ${actual_sha})"
}

obtain_bundle() {
  if [[ -n "${WEDGWOOD_RELEASE_OUTPUTS:-}" || -n "${WEDGWOOD_RELEASE_ID:-}" ]]; then
    download_bundle
    return
  fi
  echo "deploy: no Wedgwood release outputs; packaging site/ locally"
  SITE_BUNDLE_OUT="$archive" "${root}/site/scripts/build.sh"
}

extract_bundle() {
  local required forbidden
  mkdir -p "$site_dir"
  tar -xzf "$archive" -C "$site_dir" --no-same-owner || die "failed to extract ${BUNDLE_OUTPUT}"
  for required in index.html docs/index.html; do
    [[ -f "${site_dir}/${required}" ]] || die "${BUNDLE_OUTPUT} is missing ${required}"
  done
  for forbidden in test scripts; do
    [[ ! -e "${site_dir}/${forbidden}" ]] || die "${BUNDLE_OUTPUT} must not contain ${forbidden}/"
  done
  echo "deploy: verified ${BUNDLE_OUTPUT} contents"
}

# --- Ensure Pages project, apex DNS, and custom domain ----------------------


ensure_pages() {
  node "${script_dir}/pages-setup.mjs" "$PROJECT_NAME" "$DOMAIN"
}

# --- Verify live HTTPS ------------------------------------------------------

# Resolve via DNS-over-HTTPS; local resolvers may negatively cache a freshly
# created apex record for the zone's SOA minimum TTL.
doh_ip() {
  curl -fsS -m 10 -H 'accept: application/dns-json' \
    "https://cloudflare-dns.com/dns-query?name=${DOMAIN}&type=$1" 2>/dev/null |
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

status_of() {
  curl -sS -m 10 -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || true
}

fetch_ok() {
  local url="https://${DOMAIN}$1" ip
  [[ "$(status_of "$url")" == "200" ]] && return 0
  for ip in "$(doh_ip A 1)" "$(doh_ip AAAA 28)"; do
    [[ -z "$ip" ]] && continue
    [[ "$ip" == *:* ]] && ip="[${ip}]"
    [[ "$(status_of --resolve "${DOMAIN}:443:${ip}" "$url")" == "200" ]] && return 0
  done
  return 1
}

# Allow time for Pages propagation and initial TLS certificate provisioning.
verify_route() {
  local route="$1" attempts=36 attempt
  for attempt in $(seq 1 "$attempts"); do
    if fetch_ok "$route"; then
      echo "deploy: verified https://${DOMAIN}${route} -> HTTP 200"
      return 0
    fi
    echo "deploy: attempt ${attempt}/${attempts} waiting for https://${DOMAIN}${route}..." >&2
    sleep 10
  done
  die "failed to verify https://${DOMAIN}${route}"
}

# --- Main -------------------------------------------------------------------

obtain_bundle
extract_bundle
ensure_pages
npx --yes "wrangler@${WRANGLER_VERSION}" pages deploy "$site_dir" \
  --project-name "$PROJECT_NAME" --branch main --commit-dirty=true
verify_route /
verify_route /docs/
