#!/usr/bin/env bash
# Validate the static site and package its publishable assets into
# dist/openwarnings-site.tar.gz (the Wedgwood `site-bundle` build output).
#
# Only files under site/ are packaged; tooling and local state are excluded:
# test/, scripts/, node_modules/, .git/, .cache/, dist/unmapped_report.json.
#
# Overrides (used by site/test/deploy-pipeline.test.mjs):
#   SITE_DIR         directory to package (default: <repo>/site)
#   SITE_BUNDLE_OUT  archive path        (default: <repo>/dist/openwarnings-site.tar.gz)
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
site_dir="${SITE_DIR:-${root}/site}"
out="${SITE_BUNDLE_OUT:-${root}/dist/openwarnings-site.tar.gz}"

node "${root}/site/scripts/validate.mjs"

for required in index.html docs/index.html; do
  if [[ ! -f "${site_dir}/${required}" ]]; then
    echo "build: ${site_dir}/${required} is missing" >&2
    exit 1
  fi
done

mkdir -p "$(dirname "$out")"
tmp_out="${out}.tmp.$$"
trap 'rm -f "$tmp_out"' EXIT

# Root-only exclusions are anchored; tooling/state dirs are excluded at any depth.
tar -C "$site_dir" \
  --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 \
  --anchored \
  --exclude=./test --exclude=./scripts --exclude=./dist/unmapped_report.json \
  --no-anchored \
  --exclude=node_modules --exclude=.git --exclude=.cache \
  -czf "$tmp_out" .

forbidden="$(tar -tzf "$tmp_out" | grep -E '^\./(test|scripts)(/|$)|(^|/)(node_modules|\.git|\.cache)(/|$)|^\./dist/unmapped_report\.json$' || true)"
if [[ -n "$forbidden" ]]; then
  echo "build: archive contains non-publishable entries:" >&2
  printf '%s\n' "$forbidden" >&2
  exit 1
fi

mv "$tmp_out" "$out"
echo "build: wrote ${out} ($(tar -tzf "$out" | grep -vc '/$') files)"
