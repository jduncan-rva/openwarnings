function quote(value) {
  return JSON.stringify(String(value ?? ""));
}

const IDENTIFIER_ORDER = ["openlibrary_work", "isbn13", "isbn10", "wikidata", "asin"];

export function serializeContributionYAML(c) {
  const lines = [];
  lines.push(`media_type: ${quote(c.media_type)}`);
  lines.push(`title: ${quote(c.title)}`);

  if (c.creators && c.creators.length > 0) {
    lines.push("creators:");
    for (const cr of c.creators) {
      lines.push(`  - name: ${quote(cr.name)}`);
      lines.push(`    role: ${quote(cr.role)}`);
    }
  }

  if (c.release_year && c.release_year > 0) {
    lines.push(`release_year: ${c.release_year}`);
  }

  const idKeys = Object.keys(c.identifiers ?? {}).sort((a, b) => {
    const ia = IDENTIFIER_ORDER.indexOf(a);
    const ib = IDENTIFIER_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  if (idKeys.length > 0) {
    lines.push("identifiers:");
    for (const ns of idKeys) {
      const vals = c.identifiers[ns];
      if (!vals || vals.length === 0) continue;
      lines.push(`  ${ns}:`);
      for (const v of vals) {
        lines.push(`    - ${quote(v)}`);
      }
    }
  }

  if (c.verified_none) {
    lines.push("verified_none: true");
  }

  if (c.warnings && c.warnings.length > 0) {
    lines.push("warnings:");
    for (const w of c.warnings) {
      lines.push(`  - id: ${quote(w.id)}`);
      lines.push(`    severity: ${quote(w.severity || "unknown")}`);
      if (w.spoiler) {
        lines.push("    spoiler: true");
      }
      if (w.scope) {
        lines.push(`    scope: ${quote(w.scope)}`);
      }
      if (w.updated_at) {
        lines.push(`    updated_at: ${quote(w.updated_at)}`);
      }
      if (w.note) {
        lines.push(`    note: ${quote(w.note)}`);
      }
    }
  } else {
    lines.push("warnings: []");
  }

  return lines.join("\n") + "\n";
}

function unquoteScalar(raw) {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replaceAll("''", "'");
  }
  return s;
}

// Parses YAML files produced by serializeContributionYAML (and standard
// simple contributions/*.yaml files) so incoming submissions merge cleanly.
export function parseContributionYAML(text) {
  const result = {
    media_type: "",
    title: "",
    creators: [],
    release_year: 0,
    identifiers: {},
    verified_none: false,
    warnings: [],
  };

  let section = "";
  let activeNS = "";
  let currentCreator = null;
  let currentWarning = null;

  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0) {
      currentCreator = null;
      currentWarning = null;
      activeNS = "";
      const colon = trimmed.indexOf(":");
      if (colon === -1) continue;
      const key = trimmed.slice(0, colon).trim();
      const val = trimmed.slice(colon + 1).trim();
      section = key;
      if (key === "media_type") result.media_type = unquoteScalar(val);
      else if (key === "title") result.title = unquoteScalar(val);
      else if (key === "release_year") result.release_year = parseInt(unquoteScalar(val), 10) || 0;
      else if (key === "verified_none") result.verified_none = unquoteScalar(val) === "true";
      else if (key === "warnings" && val === "[]") result.warnings = [];
      continue;
    }

    if (section === "creators") {
      if (trimmed.startsWith("- ")) {
        currentCreator = { name: "", role: "" };
        result.creators.push(currentCreator);
        const rest = trimmed.slice(2);
        const colon = rest.indexOf(":");
        if (colon !== -1) {
          const k = rest.slice(0, colon).trim();
          currentCreator[k] = unquoteScalar(rest.slice(colon + 1));
        }
      } else if (currentCreator) {
        const colon = trimmed.indexOf(":");
        if (colon !== -1) {
          const k = trimmed.slice(0, colon).trim();
          currentCreator[k] = unquoteScalar(trimmed.slice(colon + 1));
        }
      }
      continue;
    }

    if (section === "identifiers") {
      if (trimmed.startsWith("- ")) {
        if (activeNS) {
          if (!result.identifiers[activeNS]) result.identifiers[activeNS] = [];
          result.identifiers[activeNS].push(unquoteScalar(trimmed.slice(2)));
        }
      } else {
        const colon = trimmed.indexOf(":");
        if (colon !== -1) {
          activeNS = trimmed.slice(0, colon).trim().toLowerCase();
          if (!result.identifiers[activeNS]) result.identifiers[activeNS] = [];
        }
      }
      continue;
    }

    if (section === "warnings") {
      if (trimmed.startsWith("- ")) {
        currentWarning = {
          id: "",
          severity: "unknown",
          spoiler: false,
          scope: "",
          updated_at: "",
          note: "",
        };
        result.warnings.push(currentWarning);
        const rest = trimmed.slice(2);
        const colon = rest.indexOf(":");
        if (colon !== -1) {
          assignWarningField(currentWarning, rest.slice(0, colon).trim(), rest.slice(colon + 1));
        }
      } else if (currentWarning) {
        const colon = trimmed.indexOf(":");
        if (colon !== -1) {
          assignWarningField(currentWarning, trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1));
        }
      }
    }
  }

  return result;
}

function assignWarningField(target, key, rawVal) {
  const val = unquoteScalar(rawVal);
  if (key === "id") target.id = val;
  else if (key === "severity") target.severity = val || "unknown";
  else if (key === "spoiler") target.spoiler = val === "true";
  else if (key === "scope") target.scope = val;
  else if (key === "updated_at") target.updated_at = val;
  else if (key === "note") target.note = val;
}

export function mergeContribution(existingYAML, incoming, nowISO = incoming.submitted_at) {
  const existing = parseContributionYAML(existingYAML);

  const mergedIdentifiers = {};
  for (const [ns, vals] of Object.entries(existing.identifiers)) {
    mergedIdentifiers[ns] = Array.from(new Set(vals)).sort();
  }
  for (const [ns, vals] of Object.entries(incoming.identifiers ?? {})) {
    const prev = mergedIdentifiers[ns] ?? [];
    mergedIdentifiers[ns] = Array.from(new Set([...prev, ...vals])).sort();
  }

  const warningsByID = new Map();
  for (const w of existing.warnings) {
    if (w.id) warningsByID.set(w.id, { ...w });
  }
  for (const w of incoming.warnings ?? []) {
    warningsByID.set(w.id, {
      id: w.id,
      severity: w.severity || "unknown",
      spoiler: Boolean(w.spoiler),
      scope: w.scope || "",
      updated_at: w.updated_at || nowISO,
      note: w.note || "",
    });
  }

  const mergedWarnings = Array.from(warningsByID.values()).sort((a, b) => a.id.localeCompare(b.id));
  const verifiedNone = mergedWarnings.length === 0 ? Boolean(incoming.verified_none || existing.verified_none) : false;

  return serializeContributionYAML({
    media_type: existing.media_type || incoming.media_type,
    title: existing.title || incoming.title,
    creators: existing.creators.length > 0 ? existing.creators : incoming.creators,
    release_year: existing.release_year || incoming.release_year,
    identifiers: mergedIdentifiers,
    verified_none: verifiedNone,
    warnings: mergedWarnings,
  });
}
