# OpenWarnings Contribution Intake Worker

Stateless, zero-dependency Cloudflare Worker that accepts validated CC0-1.0 content-warning submissions (`POST /v1/contributions`) and opens pull requests on `jduncan-rva/openwarnings` (or `taxonomy-proposal` issues when a submission contains only unmapped label suggestions).

## Endpoints

- `GET /healthz` — Returns `{ status, taxonomy_version, accepting_submissions }`.
- `POST /v1/contributions` — Validates the submission against the bundled `src/taxonomy.json`, enforces body size (`32 KiB`), rate limits, and open intake PR cap, and opens a GitHub PR/Issue.

## Setup & Deployment

### 1. Create a Minimal-Permission GitHub App

Create a GitHub App scoped solely to `jduncan-rva/openwarnings` with these repository permissions:
- **Contents:** Read & write
- **Pull requests:** Read & write
- **Issues:** Read & write

Install it on `jduncan-rva/openwarnings`, note the **App ID** and **Installation ID**, and convert the downloaded private key to PKCS#8 PEM:

```sh
openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt -in app-key.pem -out app-key-pkcs8.pem
```

*(Alternatively, set a fine-grained PAT in `GITHUB_TOKEN` with the same permissions.)*

### 2. Optional: Create KV Namespace for Cross-Isolate Rate Limiting

```sh
npx wrangler kv namespace create RATE_LIMIT_KV
```

Uncomment the `[[kv_namespaces]]` block in `wrangler.toml` and insert the returned ID.

### 3. Configure Secrets & Deploy

```sh
cd worker
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_INSTALLATION_ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY < app-key-pkcs8.pem

# Optional: require a shared Bearer token
# npx wrangler secret put INTAKE_AUTH_TOKEN

npx wrangler deploy
```

Attach a custom domain in Cloudflare (e.g. `https://contribute.openwarnings.org`), then verify:

```sh
curl https://contribute.openwarnings.org/healthz
```

### 4. Advertise the Endpoint in Releases

Pass `--contribute-url` when running `openwarnings pack` so downstream apps (like OnShelf) discover the endpoint from `manifest.json`:

```sh
go run ./cmd/openwarnings pack --works dist/works.jsonl --out dist --contribute-url https://contribute.openwarnings.org
```

## Local Tests

```sh
node --test worker/test/*.test.js
```
