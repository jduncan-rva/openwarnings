import { mergeContribution, serializeContributionYAML } from "./yaml.js";

const GITHUB_API = "https://api.github.com";
const INTAKE_LABEL = "intake-submission";
const TAXONOMY_LABEL = "taxonomy-proposal";

function base64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64urlJSON(obj) {
  return base64url(new TextEncoder().encode(JSON.stringify(obj)));
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64ToUTF8(b64) {
  const binary = atob(b64.replace(/\s+/g, ""));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function pemToArrayBuffer(pem) {
  const clean = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function signGitHubAppJWT(appID, privateKeyPEM, nowSec = Math.floor(Date.now() / 1000)) {
  const header = base64urlJSON({ alg: "RS256", typ: "JWT" });
  const payload = base64urlJSON({
    iat: nowSec - 60,
    exp: nowSec + 540,
    iss: String(appID),
  });
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPEM),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64url(new Uint8Array(sig))}`;
}

export function hasGitHubAuth(env) {
  const hasApp = Boolean(env?.GITHUB_APP_ID && env?.GITHUB_APP_PRIVATE_KEY && env?.GITHUB_INSTALLATION_ID);
  const hasPAT = Boolean(env?.GITHUB_TOKEN);
  return hasApp || hasPAT;
}

function buildPRBody(sub, isUpdate) {
  const lines = [
    isUpdate
      ? "Automated intake submission updating an existing contribution file."
      : "Automated intake submission adding a new contribution file.",
    "",
    `- **Work ID:** \`${sub.work_id}\``,
    `- **Media Type:** \`${sub.media_type}\``,
    `- **Title:** ${sub.title}`,
  ];
  if (sub.creators.length > 0) {
    lines.push(`- **Creators:** ${sub.creators.map((c) => `${c.name} (${c.role})`).join(", ")}`);
  }
  if (sub.release_year > 0) {
    lines.push(`- **Release Year:** ${sub.release_year}`);
  }
  const idParts = Object.entries(sub.identifiers).map(([ns, vals]) => `\`${ns}\`: ${vals.join(", ")}`);
  if (idParts.length > 0) {
    lines.push(`- **Identifiers:** ${idParts.join(" | ")}`);
  }
  lines.push(`- **Verified None:** ${sub.verified_none ? "yes" : "no"}`);
  if (sub.client) {
    lines.push(`- **Client:** \`${sub.client}\``);
  }
  lines.push(`- **CC0-1.0 & Original Observation Attested:** ${sub.submitted_at}`);
  lines.push("");

  if (sub.warnings.length > 0) {
    lines.push("### Canonical Warnings");
    lines.push("");
    lines.push("| ID | Severity | Spoiler | Note |");
    lines.push("| :--- | :--- | :--- | :--- |");
    for (const w of sub.warnings) {
      const note = (w.note || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      lines.push(`| \`${w.id}\` | \`${w.severity}\` | ${w.spoiler ? "yes" : "no"} | ${note} |`);
    }
    lines.push("");
  }

  if (sub.unmapped_labels.length > 0) {
    lines.push("### Suggested Taxonomy Additions");
    lines.push("");
    for (const label of sub.unmapped_labels) {
      lines.push(`- ${label}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function buildTaxonomyIssueBody(sub) {
  const lines = [
    "Automated intake submission containing unmapped warning label suggestions (no canonical warnings to open a YAML PR yet).",
    "",
    `- **Work ID:** \`${sub.work_id}\``,
    `- **Media Type:** \`${sub.media_type}\``,
    `- **Title:** ${sub.title}`,
  ];
  if (sub.creators.length > 0) {
    lines.push(`- **Creators:** ${sub.creators.map((c) => `${c.name} (${c.role})`).join(", ")}`);
  }
  if (sub.release_year > 0) {
    lines.push(`- **Release Year:** ${sub.release_year}`);
  }
  const idParts = Object.entries(sub.identifiers).map(([ns, vals]) => `\`${ns}\`: ${vals.join(", ")}`);
  if (idParts.length > 0) {
    lines.push(`- **Identifiers:** ${idParts.join(" | ")}`);
  }
  if (sub.client) {
    lines.push(`- **Client:** \`${sub.client}\``);
  }
  lines.push(`- **CC0-1.0 & Original Observation Attested:** ${sub.submitted_at}`);
  lines.push("");
  lines.push("### Suggested Taxonomy Labels");
  lines.push("");
  for (const label of sub.unmapped_labels) {
    lines.push(`- ${label}`);
  }
  return lines.join("\n");
}

export function createGitHubClient(env, fetchImpl = fetch) {
  const owner = env.GITHUB_OWNER || "jduncan-rva";
  const repo = env.GITHUB_REPO || "openwarnings";
  const baseBranch = env.GITHUB_BASE_BRANCH || "main";
  const maxOpenPRs = Math.max(1, parseInt(env.MAX_OPEN_PRS || "50", 10) || 50);

  let cachedToken = null;
  let cachedTokenExp = 0;

  async function getToken() {
    if (env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_INSTALLATION_ID) {
      const nowMs = Date.now();
      if (cachedToken && cachedTokenExp - 60_000 > nowMs) {
        return cachedToken;
      }
      const jwt = await signGitHubAppJWT(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
      const res = await fetchImpl(
        `${GITHUB_API}/app/installations/${encodeURIComponent(env.GITHUB_INSTALLATION_ID)}/access_tokens`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${jwt}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "openwarnings-intake-worker",
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
      );
      if (!res.ok) {
        throw new Error(`github installation token failed with status ${res.status}`);
      }
      const data = await res.json();
      cachedToken = data.token;
      cachedTokenExp = data.expires_at ? Date.parse(data.expires_at) : nowMs + 30 * 60_000;
      return cachedToken;
    }
    if (env.GITHUB_TOKEN) {
      return env.GITHUB_TOKEN;
    }
    throw new Error("github auth not configured");
  }

  async function ghRequest(path, init = {}) {
    const token = await getToken();
    const res = await fetchImpl(`${GITHUB_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "openwarnings-intake-worker",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
    return res;
  }

  async function countOpenIntakePRs() {
    const q = encodeURIComponent(`repo:${owner}/${repo} is:pr is:open label:${INTAKE_LABEL}`);
    const res = await ghRequest(`/search/issues?q=${q}&per_page=1`);
    if (!res.ok) {
      throw new Error(`github search failed with status ${res.status}`);
    }
    const data = await res.json();
    return Number(data.total_count ?? 0);
  }

  async function tryAddLabels(issueNumber, labels) {
    try {
      await ghRequest(`/repos/${owner}/${repo}/issues/${issueNumber}/labels`, {
        method: "POST",
        body: JSON.stringify({ labels }),
      });
    } catch {
      // Best-effort labeling; do not fail a created PR/issue.
    }
  }

  async function submitContributionPR(sub, nowISO = sub.submitted_at) {
    const openCount = await countOpenIntakePRs();
    if (openCount >= maxOpenPRs) {
      const err = new Error("intake PR queue is full");
      err.code = "QUEUE_FULL";
      throw err;
    }

    // 1. Read base branch HEAD SHA.
    const refRes = await ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`);
    if (!refRes.ok) {
      throw new Error(`github ref lookup failed with status ${refRes.status}`);
    }
    const refData = await refRes.json();
    const baseSHA = refData.object.sha;

    // 2. Check if contribution file already exists on base branch.
    let existingSHA = "";
    let yamlContent = serializeContributionYAML(sub);
    const contentRes = await ghRequest(
      `/repos/${owner}/${repo}/contents/${sub.file_path}?ref=${encodeURIComponent(baseBranch)}`,
    );
    if (contentRes.ok) {
      const contentData = await contentRes.json();
      if (contentData.content && contentData.sha) {
        const existingYAML = base64ToUTF8(contentData.content);
        yamlContent = mergeContribution(existingYAML, sub, nowISO);
        existingSHA = contentData.sha;
      }
    } else if (contentRes.status !== 404) {
      throw new Error(`github content lookup failed with status ${contentRes.status}`);
    }

    // 3. Create branch.
    const epoch = Math.floor(Date.parse(nowISO) / 1000) || Math.floor(Date.now() / 1000);
    const branchName = `intake/${sub.slug}-${epoch}`;
    const branchRes = await ghRequest(`/repos/${owner}/${repo}/git/refs`, {
      method: "POST",
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: baseSHA,
      }),
    });
    if (!branchRes.ok) {
      throw new Error(`github branch create failed with status ${branchRes.status}`);
    }

    // 4. Commit YAML file.
    const putBody = {
      message: `${existingSHA ? "Update" : "Add"} content warnings for ${sub.title}`,
      content: utf8ToBase64(yamlContent),
      branch: branchName,
    };
    if (existingSHA) {
      putBody.sha = existingSHA;
    }
    const putRes = await ghRequest(`/repos/${owner}/${repo}/contents/${sub.file_path}`, {
      method: "PUT",
      body: JSON.stringify(putBody),
    });
    if (!putRes.ok) {
      throw new Error(`github file commit failed with status ${putRes.status}`);
    }

    // 5. Open PR.
    const prRes = await ghRequest(`/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: JSON.stringify({
        title: `contribution(${sub.media_type}): ${sub.title}`,
        head: branchName,
        base: baseBranch,
        body: buildPRBody(sub, Boolean(existingSHA)),
      }),
    });
    if (!prRes.ok) {
      throw new Error(`github PR create failed with status ${prRes.status}`);
    }
    const prData = await prRes.json();

    await tryAddLabels(prData.number, [INTAKE_LABEL]);

    return {
      status: "submitted",
      pr_number: prData.number,
      pr_url: prData.html_url,
      work_id: sub.work_id,
      file_path: sub.file_path,
    };
  }

  async function submitTaxonomyProposalIssue(sub) {
    const res = await ghRequest(`/repos/${owner}/${repo}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: `taxonomy proposal: ${sub.unmapped_labels.slice(0, 3).join(", ")}`,
        body: buildTaxonomyIssueBody(sub),
        labels: [TAXONOMY_LABEL, INTAKE_LABEL],
      }),
    });
    if (!res.ok) {
      throw new Error(`github issue create failed with status ${res.status}`);
    }
    const data = await res.json();
    return {
      status: "submitted",
      issue_number: data.number,
      issue_url: data.html_url,
      work_id: sub.work_id,
    };
  }

  return {
    countOpenIntakePRs,
    submitContributionPR,
    submitTaxonomyProposalIssue,
  };
}
