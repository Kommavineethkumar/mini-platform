/**
 * Repairs for the slips smaller models make when they call a tool: a name that differs from an offered one only in
 * case, punctuation or a missing version, and an argument of the wrong JSON type whose meaning is not in doubt
 * (`"20"` for a number, `"true"` for a boolean, one value where a list is expected, JSON text where an object is).
 *
 * Nothing here guesses. A name is repaired only when exactly one offered tool fits, and the caller keeps a repaired
 * argument only when the whole input then fits the tool's schema, so a call that was valid is never changed and a call
 * that stays invalid is still refused with its error.
 */

const VERSION_TAIL = /v\d+$/;

function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = row;
  }
  return prev[b.length] ?? limit + 1;
}

export interface NameRepair {
  /** The one offered tool the name stands for, when there is exactly one. */
  name?: string;
  /** Offered tools that look like the name, nearest first, when none is certain. */
  suggestions: string[];
}

/** Match a tool name the model made up against the names on offer. */
export function repairToolName(name: string, offered: readonly string[]): NameRepair {
  const key = nameKey(name);
  if (!key) return { suggestions: [] };
  const same = offered.filter((o) => nameKey(o) === key);
  if (same.length === 1) return { name: same[0], suggestions: [] };
  if (same.length > 1) return { suggestions: same.slice(0, 3) };
  // `files_read` for `files__read__v1`: the version left off, when only one version is on offer.
  const bare = key.replace(VERSION_TAIL, "");
  const versions = bare ? offered.filter((o) => nameKey(o).replace(VERSION_TAIL, "") === bare) : [];
  if (versions.length === 1) return { name: versions[0], suggestions: [] };
  if (versions.length > 1) return { suggestions: versions.slice(0, 3) };
  const limit = Math.max(1, Math.floor(key.length / 4));
  const near = offered
    .map((o) => {
      const k = nameKey(o).replace(VERSION_TAIL, "");
      const d = k.includes(bare) || bare.includes(k) ? 0 : distance(k, bare, limit);
      return { o, d };
    })
    .filter((x) => x.d <= limit)
    .sort((a, b) => a.d - b.d || a.o.localeCompare(b.o));
  return { suggestions: near.slice(0, 3).map((x) => x.o) };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The value with its unambiguous type slips put right for `schema`. Values that already fit, and values whose
 * intended meaning is unclear, come back unchanged; the caller validates the result.
 */
export function coerceArguments(value: unknown, schema: unknown): unknown {
  if (!isRecord(schema)) return value;
  if (Array.isArray(schema.enum) && typeof value === "string") {
    if (schema.enum.includes(value)) return value;
    const lower = value.trim().toLowerCase();
    const hits = schema.enum.filter((e) => typeof e === "string" && e.toLowerCase() === lower);
    return hits.length === 1 ? hits[0] : value;
  }
  switch (schema.type) {
    case "object": {
      let v = value;
      if (typeof v === "string") {
        const parsed = parseJson(v);
        if (isRecord(parsed)) v = parsed;
      }
      if (!isRecord(v)) return value;
      const props = isRecord(schema.properties) ? schema.properties : {};
      const required = Array.isArray(schema.required) ? schema.required : [];
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const p = props[k];
        // `null` for an optional field means "not given".
        if (x === null && isRecord(p) && p.type !== undefined && p.type !== "null" && !required.includes(k)) continue;
        out[k] = k in props ? coerceArguments(x, p) : x;
      }
      return out;
    }
    case "array": {
      let v = value;
      if (typeof v === "string") {
        const parsed = v.trim().startsWith("[") ? parseJson(v) : undefined;
        if (Array.isArray(parsed)) v = parsed;
      }
      if (!Array.isArray(v)) return v === null || v === undefined ? value : [coerceArguments(v, schema.items)];
      return v.map((x) => coerceArguments(x, schema.items));
    }
    case "number":
    case "integer": {
      if (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value.trim())) return value;
      const n = Number(value.trim());
      return Number.isFinite(n) && (schema.type === "number" || Number.isInteger(n)) ? n : value;
    }
    case "boolean": {
      if (typeof value !== "string") return value;
      const t = value.trim().toLowerCase();
      return t === "true" ? true : t === "false" ? false : value;
    }
    case "string":
      return typeof value === "number" || typeof value === "boolean" ? String(value) : value;
    default:
      return value;
  }
}
