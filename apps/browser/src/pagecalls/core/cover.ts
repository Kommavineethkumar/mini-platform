// An address as it may be shown or put in a report: what lets someone in is covered, the rest stays, so the call can still be told
// from its neighbours. The judgement is Page checks' own (pagecheck/core/redact.ts). Pure.
import { keepUrl, mustNotKeep } from "../../pagecheck/core/redact";

export interface Covered { /** Path and query, keys covered. */ path: string; /** The whole address, keys covered. */ url: string; /** Something was covered. */ hid: boolean; /** The same with a named blank where something was covered, for Tests: `{{token}}`. */ blanks: string }

const blank = (name: string): string => `{{${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40) || "secret"}}}`;
const plain = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
const odd = (p: string): boolean => p.length >= 16 && /\d/.test(p) && /[a-z]/i.test(p);

export function cover(raw: string): Covered {
  let u: URL;
  try { u = new URL(raw); } catch { return { path: "", url: "", hid: true, blanks: "" }; }
  let hid = !!(u.username || u.password);
  // Page checks keep no address at all when its path lets someone in; here only the part that does so is covered.
  const door = !keepUrl(`https://x.invalid${u.pathname}`);
  const parts = u.pathname.split("/").map((p) => { const s = plain(p), no = mustNotKeep(s) || (door && odd(s)); hid ||= no; return { p, no }; });
  const pairs = u.search.slice(1).split("&").filter(Boolean).map((pair) => {
    const at = pair.indexOf("="), k = at < 0 ? pair : pair.slice(0, at), v = at < 0 ? "" : pair.slice(at + 1);
    let no = false;
    try { no = v !== "" && !new URL(keepUrl(`https://x.invalid/?${pair}`) ?? "https://x.invalid/").search; } catch { no = true; }
    hid ||= no;
    return { pair, k, no };
  });
  const make = (part: string, value: (name: string) => string) => {
    const q = pairs.map((x) => (x.no ? `${x.k}=${value(plain(x.k))}` : x.pair)).join("&");
    return parts.map((x) => (x.no ? part : x.p)).join("/") + (q ? `?${q}` : "");
  };
  const path = make("…", () => "…"), origin = `${u.protocol}//${u.host}`;
  return { path, url: origin + path, hid, blanks: origin + make("{{secret}}", blank) };
}
