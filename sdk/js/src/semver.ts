// Version and range grammar of the link protocol (same answers as crates/mini-contract). Kept free of imports so the Vite plugin
// (sdk/js/src/vite.ts, loaded by Node itself from every app's vite.config.ts) can use it without a bundler resolving extensionless paths.

// ---------------------------------------------------------------- versions and ranges (same answers as crates/mini-contract)

interface Ver { major: number; minor: number; patch: number; pre: string[] }
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseVersion(v: string): Ver | null {
  const m = VERSION.exec(v);
  return m ? { major: +m[1]!, minor: +m[2]!, patch: +m[3]!, pre: m[4] ? m[4].split(".") : [] } : null;
}
const cmpId = (a: string, b: string) => {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  if (na && nb) return Math.sign(+a - +b);
  if (na) return -1;
  if (nb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};
/** Semver precedence. Negative when a < b. */
export function compareVersions(a: Ver, b: Ver): number {
  for (const k of ["major", "minor", "patch"] as const) if (a[k] !== b[k]) return Math.sign(a[k] - b[k]);
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === undefined) return -1;
    if (b.pre[i] === undefined) return 1;
    const c = cmpId(a.pre[i]!, b.pre[i]!);
    if (c) return c;
  }
  return 0;
}
export const isVersion = (v: unknown): v is string => typeof v === "string" && parseVersion(v) !== null;

type Cmp = { op: "^" | "~" | "=" | ">=" | "<=" | ">" | "<"; v: Ver } | { op: "*" };
function parseComparator(c: string): Cmp | null {
  if (c === "*") return { op: "*" };
  const op = (["^", "~", ">=", "<=", ">", "<", "="] as const).find((o) => c.startsWith(o));
  if (!op) return null;
  const rest = c.slice(op.length);
  if (rest.includes("+")) return null; // no build metadata in a range
  const v = parseVersion(rest);
  return v ? { op, v } : null;
}
/** `*`, or 1 to 4 space separated comparators (`^ ~ = >= <= > <`), each with a full x.y.z version. */
export function validRange(range: string): boolean {
  const parts = range.split(/\s+/).filter(Boolean);
  return parts.length >= 1 && parts.length <= 4 && (parts.length === 1 || !parts.includes("*")) && parts.every((p) => parseComparator(p) !== null) && range === range.trim();
}
const ver = (major: number, minor: number, patch: number): Ver => ({ major, minor, patch, pre: [] });
function holds(c: Cmp, v: Ver): boolean {
  if (c.op === "*") return true;
  const b = c.v, d = compareVersions(v, b);
  switch (c.op) {
    case "=": return d === 0;
    case ">=": return d >= 0;
    case ">": return d > 0;
    case "<=": return d <= 0;
    case "<": return d < 0;
    case "~": return d >= 0 && compareVersions(v, ver(b.major, b.minor + 1, 0)) < 0;
    case "^": {
      const hi = b.major > 0 ? ver(b.major + 1, 0, 0) : b.minor > 0 ? ver(0, b.minor + 1, 0) : ver(0, 0, b.patch + 1);
      return d >= 0 && compareVersions(v, hi) < 0;
    }
  }
}
/** Does `version` satisfy `range`? Invalid input never matches. A pre-release matches only a comparator naming a pre-release of the same x.y.z. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  if (!v || !validRange(range)) return false;
  const cs = range.split(/\s+/).map((p) => parseComparator(p)!);
  if (v.pre.length && !cs.some((c) => c.op !== "*" && c.v.pre.length && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch)) return false;
  return cs.every((c) => holds(c, v));
}
