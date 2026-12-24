// `requires` (manifest, optional; CONTRACT § 2 "Requires"): which of its own capabilities an app cannot do its job without, for
// example a terminal app and `host.pty`. It grants nothing. One reading for every end: the build check (`checkManifest` in
// sdk/js/src/vite.ts) refuses a bad list, the Library says before an install that this computer lacks one, and an app can say it
// with `missingHere` (./missing). No imports here: Node loads this file by itself for the build check.

type Raw = { requires?: unknown; capabilities?: unknown } | null | undefined;

const declared = (m: Raw): Set<string> =>
  new Set((Array.isArray(m?.capabilities) ? m.capabilities : []).flatMap((c: unknown) => (c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string" ? [(c as { id: string }).id] : [])));

/** The capabilities this manifest says it cannot work without: declared ones only, once each. A malformed list reads as none. */
export function requiresOf(m: unknown): string[] {
  const raw = (m as Raw)?.requires;
  if (!Array.isArray(raw)) return [];
  const own = declared(m as Raw);
  return [...new Set(raw.filter((x): x is string => typeof x === "string" && own.has(x)))];
}

/** What is wrong with a manifest's `requires`, or null when it is left out or good (the same refusals as mini-contract). */
export function requiresProblem(m: unknown): string | null {
  if (!m || typeof m !== "object" || !Object.hasOwn(m, "requires")) return null;
  const raw = (m as { requires?: unknown }).requires;
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) return "requires must be a list of capability ids";
  const own = declared(m as Raw);
  const stranger = raw.find((x: string) => !own.has(x));
  if (stranger !== undefined) return `requires names ${stranger}, which is not one of this app's capabilities: add it to capabilities, or take it out of requires`;
  const twice = raw.find((x: string, i: number) => raw.indexOf(x) !== i);
  return twice === undefined ? null : `requires lists ${twice} twice`;
}
