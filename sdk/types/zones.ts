// Time zones as people name them: "tokyo", "pst", "Europe/Paris". No DOM and no table of offsets, so the search bar and an app's worker
// read the same words (`@mini/types/zones`). Intl knows the zones; a worker's Intl cannot list them, so a city is also tried by region.

const TZ_ABBR: Record<string, string> = {
  utc: "UTC", gmt: "UTC",
  est: "America/New_York", edt: "America/New_York", et: "America/New_York",
  cst: "America/Chicago", cdt: "America/Chicago", ct: "America/Chicago",
  mst: "America/Denver", mdt: "America/Denver", mt: "America/Denver",
  pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pt: "America/Los_Angeles",
  ist: "Asia/Kolkata", cet: "Europe/Berlin", cest: "Europe/Berlin", bst: "Europe/London",
  jst: "Asia/Tokyo", kst: "Asia/Seoul", hkt: "Asia/Hong_Kong", sgt: "Asia/Singapore",
  aest: "Australia/Sydney", aedt: "Australia/Sydney",
};
const TZ_CITY: Record<string, string> = {
  london: "Europe/London", paris: "Europe/Paris", berlin: "Europe/Berlin", amsterdam: "Europe/Amsterdam", madrid: "Europe/Madrid",
  rome: "Europe/Rome", zurich: "Europe/Zurich", moscow: "Europe/Moscow", dubai: "Asia/Dubai",
  india: "Asia/Kolkata", mumbai: "Asia/Kolkata", delhi: "Asia/Kolkata", "new delhi": "Asia/Kolkata", bangalore: "Asia/Kolkata",
  bengaluru: "Asia/Kolkata", chennai: "Asia/Kolkata", kolkata: "Asia/Kolkata",
  singapore: "Asia/Singapore", "hong kong": "Asia/Hong_Kong", shanghai: "Asia/Shanghai", beijing: "Asia/Shanghai",
  tokyo: "Asia/Tokyo", seoul: "Asia/Seoul", sydney: "Australia/Sydney", melbourne: "Australia/Melbourne", auckland: "Pacific/Auckland",
  "new york": "America/New_York", nyc: "America/New_York", toronto: "America/Toronto", chicago: "America/Chicago", denver: "America/Denver",
  "los angeles": "America/Los_Angeles", la: "America/Los_Angeles", "san francisco": "America/Los_Angeles", sf: "America/Los_Angeles",
  seattle: "America/Los_Angeles", "sao paulo": "America/Sao_Paulo",
};

export interface Zone { zone: string; label: string }
export const titleCase = (s: string) => s.replace(/(^|[\s_-])([a-z])/g, (_m, a: string, b: string) => `${a}${b.toUpperCase()}`);
/** The zone's own name when this runtime knows it ("asia/tokyo" is "Asia/Tokyo"), else null. */
export const canonicalZone = (z: string): string | null => { try { return new Intl.DateTimeFormat("en-US", { timeZone: z }).resolvedOptions().timeZone; } catch { return null; } };
const REGIONS = ["Europe", "America", "Asia", "Africa", "Australia", "Pacific", "Atlantic", "Indian", "America/Argentina"] as const;
let ianaByCity: Map<string, string> | undefined;
function cityZone(key: string): string | undefined {
  if (!ianaByCity) {
    ianaByCity = new Map();
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    for (const z of list) { const city = z.split("/").pop()!.replace(/_/g, " ").toLowerCase(); if (!ianaByCity.has(city)) ianaByCity.set(city, z); }
  }
  const listed = ianaByCity.get(key);
  if (listed) return listed;
  // Not listed here, or listed under the name it had before (Asia/Katmandu, Europe/Kiev): the engine knows a zone by either name.
  const name = titleCase(key).replace(/ /g, "_");
  for (const r of REGIONS) { const z = canonicalZone(`${r}/${name}`); if (z) return z; }
  return undefined;
}

/** A zone from what a person types: an abbreviation ("pst"), a city ("tokyo") or an IANA name ("Europe/Paris"). */
export function resolveZone(name: string): Zone | null {
  const key = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (!key || key.length > 40) return null;
  if (TZ_ABBR[key]) return { zone: TZ_ABBR[key]!, label: key.toUpperCase() };
  if (TZ_CITY[key]) return { zone: TZ_CITY[key]!, label: key.length <= 3 ? key.toUpperCase() : titleCase(key) };
  if (key.includes("/")) { const z = canonicalZone(name.trim().replace(/\s+/g, "_")); return z ? { zone: z, label: z.split("/").pop()!.replace(/_/g, " ") } : null; }
  if (!/^[a-z][a-z .'-]+$/.test(key)) return null;
  const z = cityZone(key);
  return z ? { zone: z, label: titleCase(key) } : null;
}
