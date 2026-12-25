const MEDIA_TYPES = new Set([
  "book",
  "audiobook",
  "movie",
  "tv_series",
  "tv_episode",
  "game",
  "podcast",
]);

const MEDIA_DIR_NAMES = {
  book: "books",
  audiobook: "audiobooks",
  movie: "movies",
  game: "games",
  podcast: "podcasts",
};

const SEVERITIES = new Set(["unknown", "minor", "moderate", "graphic"]);

const IDENTIFIER_NAMESPACES = new Set([
  "openlibrary_work",
  "isbn13",
  "isbn10",
  "wikidata",
  "asin",
]);

const OL_WORK_RE = /^OL[0-9]+W$/;
const WIKIDATA_RE = /^Q[0-9]+$/;

const textEncoder = new TextEncoder();

export function normalizeText(s) {
  const lowered = String(s ?? "").toLowerCase();
  let out = "";
  for (const ch of lowered) {
    if (
      "'’\":;,.!?()[]-–—/&_ {}".includes(ch)
    ) {
      out += " ";
    } else if (/[\p{L}\p{N}\s]/u.test(ch)) {
      out += ch;
    } else {
      out += " ";
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

export function normalizeTitle(title) {
  const t = normalizeText(title);
  for (const prefix of ["the ", "an ", "a "]) {
    if (t.startsWith(prefix) && t.length > prefix.length) {
      return t.slice(prefix.length).trim();
    }
  }
  return t;
}

export function matchKey(title, primaryCreator) {
  return `${normalizeTitle(title)}::${normalizeText(primaryCreator ?? "")}`;
}

export function isValidISBN10(s) {
  if (s.length !== 10) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    let val;
    if (ch >= "0" && ch <= "9") {
      val = ch.charCodeAt(0) - 48;
    } else if (i === 9 && ch === "X") {
      val = 10;
    } else {
      return false;
    }
    sum += val * (10 - i);
  }
  return sum % 11 === 0;
}

export function isValidISBN13(s) {
  if (s.length !== 13) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    const ch = s[i];
    if (ch < "0" || ch > "9") return false;
    const weight = i % 2 === 1 ? 3 : 1;
    sum += (ch.charCodeAt(0) - 48) * weight;
  }
  return sum % 10 === 0;
}

export function isbn10To13(i10) {
  const body = `978${i10.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const weight = i % 2 === 1 ? 3 : 1;
    sum += (body.charCodeAt(i) - 48) * weight;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export function isbn13To10(i13) {
  const body = i13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += (body.charCodeAt(i) - 48) * (10 - i);
  }
  const rem = (11 - (sum % 11)) % 11;
  return `${body}${rem === 10 ? "X" : String(rem)}`;
}

function cleanISBN(raw) {
  return String(raw ?? "")
    .trim()
    .replaceAll("-", "")
    .replaceAll(" ", "")
    .toUpperCase();
}

function sanitizeControlChars(s) {
  return String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function utf8ByteLength(s) {
  return textEncoder.encode(s).length;
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function deriveWorkID(mediaType, identifiers, mk) {
  if (identifiers.openlibrary_work?.length > 0) {
    return `ow:${mediaType}:ol:${identifiers.openlibrary_work[0]}`;
  }
  if (identifiers.wikidata?.length > 0) {
    return `ow:${mediaType}:wd:${identifiers.wikidata[0]}`;
  }
  if (identifiers.isbn13?.length > 0) {
    return `ow:${mediaType}:isbn13:${identifiers.isbn13[0]}`;
  }
  const hex = await sha256Hex(`${mediaType}\0${mk}`);
  return `ow:${mediaType}:mk:${hex.slice(0, 16)}`;
}

function slugifyASCII(s, maxLen = 40) {
  const ascii = String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length <= maxLen) return ascii;
  return ascii.slice(0, maxLen).replace(/-+$/g, "");
}

export async function buildContributionSlug(title, primaryCreator, workID) {
  const t = slugifyASCII(normalizeTitle(title), 36) || "work";
  const c = slugifyASCII(primaryCreator, 20);
  const hash = (await sha256Hex(workID)).slice(0, 8);
  return c ? `${t}-${c}-${hash}` : `${t}-${hash}`;
}

export function buildTaxonomyMap(taxonomyData) {
  const map = new Map();
  for (const entry of taxonomyData?.warnings ?? []) {
    map.set(entry.id, entry);
  }
  return map;
}

function resolveCanonicalID(id, taxMap) {
  let current = id;
  for (let hop = 0; hop < 5; hop++) {
    const entry = taxMap.get(current);
    if (!entry) return null;
    if (!entry.deprecated) return entry.id;
    if (!entry.replaced_by) return null;
    current = entry.replaced_by;
  }
  return null;
}

function pushUniqueSorted(arr) {
  return Array.from(new Set(arr)).sort();
}

export async function validateSubmission(payload, taxonomyData, now = new Date()) {
  const details = [];

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "invalid request body", details: ["body must be a JSON object"] };
  }

  if (payload.cc0_confirmed !== true) {
    details.push("cc0_confirmed must be true");
  }
  if (payload.original_observation !== true) {
    details.push("original_observation must be true");
  }

  const mediaType = typeof payload.media_type === "string" ? payload.media_type.trim() : "";
  if (!MEDIA_TYPES.has(mediaType)) {
    details.push(`invalid media_type: ${mediaType || "(missing)"}`);
  }

  const title = typeof payload.title === "string" ? sanitizeControlChars(payload.title).trim() : "";
  if (!title) {
    details.push("title is required");
  } else if (title.length > 300) {
    details.push("title must be at most 300 characters");
  }

  const creators = [];
  if (payload.creators !== undefined) {
    if (!Array.isArray(payload.creators)) {
      details.push("creators must be an array");
    } else if (payload.creators.length > 20) {
      details.push("creators must contain at most 20 items");
    } else {
      for (let i = 0; i < payload.creators.length; i++) {
        const cr = payload.creators[i];
        if (!cr || typeof cr !== "object" || Array.isArray(cr)) {
          details.push(`creators[${i}] must be an object`);
          continue;
        }
        const name = typeof cr.name === "string" ? sanitizeControlChars(cr.name).trim() : "";
        const role = typeof cr.role === "string" ? sanitizeControlChars(cr.role).trim() : "";
        if (!name || name.length > 200) {
          details.push(`creators[${i}].name must be 1..200 characters`);
        }
        if (!role || role.length > 50) {
          details.push(`creators[${i}].role must be 1..50 characters`);
        }
        if (name && role && name.length <= 200 && role.length <= 50) {
          creators.push({ name, role });
        }
      }
    }
  }

  let releaseYear = 0;
  if (payload.release_year !== undefined && payload.release_year !== null && payload.release_year !== 0) {
    if (!Number.isInteger(payload.release_year) || payload.release_year < 1000 || payload.release_year > 2100) {
      details.push("release_year must be an integer between 1000 and 2100");
    } else {
      releaseYear = payload.release_year;
    }
  }

  const identifiers = {};
  if (payload.identifiers !== undefined && payload.identifiers !== null) {
    if (typeof payload.identifiers !== "object" || Array.isArray(payload.identifiers)) {
      details.push("identifiers must be an object");
    } else {
      const isbn13Set = new Set();
      const isbn10Set = new Set();
      for (const [rawNS, rawVals] of Object.entries(payload.identifiers)) {
        const ns = rawNS.trim().toLowerCase();
        if (!IDENTIFIER_NAMESPACES.has(ns)) {
          details.push(`unsupported identifier namespace: ${ns}`);
          continue;
        }
        const vals =
          typeof rawVals === "string"
            ? [rawVals]
            : Array.isArray(rawVals)
              ? rawVals
              : null;
        if (vals === null) {
          details.push(`identifiers.${ns} must be a string or array`);
          continue;
        }
        if (vals.length > 20) {
          details.push(`identifiers.${ns} must contain at most 20 items`);
          continue;
        }
        const cleaned = [];
        for (const v of vals) {
          if (typeof v !== "string") {
            details.push(`identifiers.${ns} values must be strings`);
            continue;
          }
          const trimmed = sanitizeControlChars(v).trim();
          if (!trimmed) continue;

          if (ns === "isbn13") {
            const norm = cleanISBN(trimmed);
            if (!isValidISBN13(norm)) {
              details.push(`invalid isbn13: ${trimmed}`);
              continue;
            }
            isbn13Set.add(norm);
            if (norm.startsWith("978")) {
              isbn10Set.add(isbn13To10(norm));
            }
          } else if (ns === "isbn10") {
            const norm = cleanISBN(trimmed);
            if (!isValidISBN10(norm)) {
              details.push(`invalid isbn10: ${trimmed}`);
              continue;
            }
            isbn10Set.add(norm);
            isbn13Set.add(isbn10To13(norm));
          } else if (ns === "openlibrary_work") {
            const norm = trimmed.replace(/^\/works\//i, "").toUpperCase();
            if (!OL_WORK_RE.test(norm)) {
              details.push(`invalid openlibrary_work: ${trimmed}`);
              continue;
            }
            cleaned.push(norm);
          } else if (ns === "wikidata") {
            const norm = trimmed.toUpperCase();
            if (!WIKIDATA_RE.test(norm)) {
              details.push(`invalid wikidata id: ${trimmed}`);
              continue;
            }
            cleaned.push(norm);
          } else {
            if (trimmed.length > 64) {
              details.push(`identifiers.${ns} value too long`);
              continue;
            }
            cleaned.push(trimmed);
          }
        }
        if (ns !== "isbn13" && ns !== "isbn10" && cleaned.length > 0) {
          identifiers[ns] = pushUniqueSorted(cleaned);
        }
      }
      if (isbn13Set.size > 0) {
        identifiers.isbn13 = pushUniqueSorted(Array.from(isbn13Set));
      }
      if (isbn10Set.size > 0) {
        identifiers.isbn10 = pushUniqueSorted(Array.from(isbn10Set));
      }
    }
  }

  const verifiedNone = payload.verified_none === true;
  if (payload.verified_none !== undefined && typeof payload.verified_none !== "boolean") {
    details.push("verified_none must be a boolean");
  }

  const taxMap = buildTaxonomyMap(taxonomyData);
  const warnings = [];
  const seenWarningIDs = new Set();
  const updatedAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");

  if (payload.warnings !== undefined && payload.warnings !== null) {
    if (!Array.isArray(payload.warnings)) {
      details.push("warnings must be an array");
    } else if (payload.warnings.length > 50) {
      details.push("warnings must contain at most 50 items");
    } else {
      for (let i = 0; i < payload.warnings.length; i++) {
        const w = payload.warnings[i];
        if (!w || typeof w !== "object" || Array.isArray(w)) {
          details.push(`warnings[${i}] must be an object`);
          continue;
        }
        const rawID = typeof w.id === "string" ? w.id.trim().toLowerCase() : "";
        const canonicalID = resolveCanonicalID(rawID, taxMap);
        if (!canonicalID) {
          details.push(`unknown warning id: ${rawID || "(missing)"}`);
          continue;
        }
        if (seenWarningIDs.has(canonicalID)) {
          details.push(`duplicate warning id: ${canonicalID}`);
          continue;
        }
        seenWarningIDs.add(canonicalID);

        let severity = "unknown";
        if (w.severity !== undefined && w.severity !== null && w.severity !== "") {
          if (typeof w.severity !== "string" || !SEVERITIES.has(w.severity.trim().toLowerCase())) {
            details.push(`invalid severity on ${canonicalID}: ${String(w.severity)}`);
            continue;
          }
          severity = w.severity.trim().toLowerCase();
        }

        if (w.spoiler !== undefined && typeof w.spoiler !== "boolean") {
          details.push(`spoiler must be boolean on ${canonicalID}`);
          continue;
        }
        const spoiler = w.spoiler === true;

        const scope =
          typeof w.scope === "string" ? sanitizeControlChars(w.scope).trim() : "";
        if (w.scope !== undefined && w.scope !== null && typeof w.scope !== "string") {
          details.push(`scope must be string on ${canonicalID}`);
          continue;
        }
        if (scope.length > 64) {
          details.push(`scope exceeds 64 characters on ${canonicalID}`);
          continue;
        }

        const note =
          typeof w.note === "string" ? sanitizeControlChars(w.note).trim() : "";
        if (w.note !== undefined && w.note !== null && typeof w.note !== "string") {
          details.push(`note must be string on ${canonicalID}`);
          continue;
        }
        if (utf8ByteLength(note) > 240) {
          details.push(`note exceeds 240 bytes on ${canonicalID}`);
          continue;
        }

        warnings.push({
          id: canonicalID,
          severity,
          spoiler,
          scope,
          updated_at: updatedAt,
          note,
        });
      }
    }
  }

  const unmappedLabels = [];
  const seenUnmapped = new Set();
  if (payload.unmapped_labels !== undefined && payload.unmapped_labels !== null) {
    if (!Array.isArray(payload.unmapped_labels)) {
      details.push("unmapped_labels must be an array");
    } else if (payload.unmapped_labels.length > 20) {
      details.push("unmapped_labels must contain at most 20 items");
    } else {
      for (let i = 0; i < payload.unmapped_labels.length; i++) {
        const raw = payload.unmapped_labels[i];
        if (typeof raw !== "string") {
          details.push(`unmapped_labels[${i}] must be a string`);
          continue;
        }
        const label = sanitizeControlChars(raw).trim();
        if (!label) continue;
        if (label.length > 100) {
          details.push(`unmapped_labels[${i}] exceeds 100 characters`);
          continue;
        }
        const key = label.toLowerCase();
        if (!seenUnmapped.has(key)) {
          seenUnmapped.add(key);
          unmappedLabels.push(label);
        }
      }
    }
  }

  if (verifiedNone && (warnings.length > 0 || unmappedLabels.length > 0)) {
    details.push("verified_none cannot be true when warnings or unmapped_labels are present");
  }
  if (!verifiedNone && warnings.length === 0 && unmappedLabels.length === 0) {
    details.push("at least one warning, unmapped_label, or verified_none=true is required");
  }

  let client = "";
  if (payload.client !== undefined && payload.client !== null) {
    if (typeof payload.client !== "string") {
      details.push("client must be a string");
    } else {
      client = sanitizeControlChars(payload.client).trim().slice(0, 64);
    }
  }

  if (details.length > 0) {
    return { ok: false, error: "validation failed", details };
  }

  const primaryCreator = creators[0]?.name ?? "";
  const mk = matchKey(title, primaryCreator);
  const workID = await deriveWorkID(mediaType, identifiers, mk);
  const slug = await buildContributionSlug(title, primaryCreator, workID);
  const mediaDir = MEDIA_DIR_NAMES[mediaType] ?? mediaType;
  const filePath = `contributions/${mediaDir}/${slug}.yaml`;

  return {
    ok: true,
    value: {
      media_type: mediaType,
      title,
      creators,
      release_year: releaseYear,
      identifiers,
      verified_none: verifiedNone,
      warnings,
      unmapped_labels: unmappedLabels,
      client,
      match_key: mk,
      work_id: workID,
      slug,
      file_path: filePath,
      submitted_at: updatedAt,
      taxonomy_only: !verifiedNone && warnings.length === 0 && unmappedLabels.length > 0,
    },
  };
}
