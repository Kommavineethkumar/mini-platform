// The addresses of a source: which site it is, what the asker may fill in, and what the site's own rules for programs say. Pure.
import { carriesSignIn } from "@mini/types/pageAddress";
import { watchUrl } from "../../watch/core/page";
import { DATA_LIMITS, type Input, type Way } from "./types";
import { human } from "./json";

const SLOT = /\{([a-z][a-z0-9_]{0,31})\}/g;
export const slotsOf = (url: string): string[] => [...new Set([...url.matchAll(SLOT)].map((m) => m[1] as string))];

/** An address with a source's inputs in it. A value goes into one step of the path or one value of the query and can be nothing else there. */
export function filled(url: string, values: Readonly<Record<string, string>>): string {
  return url.replace(SLOT, (_, id: string) => encodeURIComponent(values[id] ?? "").replace(/%20/g, url.indexOf(`{${id}}`) > url.indexOf("?") && url.includes("?") ? "+" : "%20"));
}
/** May Mini ask for this address at all? With its slots filled by the examples. */
export function mayAsk(url: unknown, inputs: readonly Input[] = []): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;
  const ids = new Set(inputs.map((i) => i.id));
  if (!slotsOf(url).every((s) => ids.has(s))) return false;
  // A slot never stands in the name of the site.
  const host = /^https?:\/\/([^/?#]*)/i.exec(url)?.[1] ?? "{";
  if (/[{}@]/.test(host)) return false;
  const whole = filled(url, Object.fromEntries(inputs.map((i) => [i.id, i.example || "x"])));
  return watchUrl(whole) !== null && !carriesSignIn(whole) && !KEYED.test(whole);
}
/** A key a site gave to somebody, by the names `carriesSignIn` leaves alone. Whose it is nobody can tell, so an address with one is not kept. */
const KEYED = /[?&](?:api-?key|app-?id|app-?key|client-?key|subscription-?key|x-?api\w*)=/i;
export const hostOf = (url: string): string => { try { return new URL(filled(url, {})).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** What was given for the inputs, checked: a text for each, the example where nothing was given. Throws the sentence to say. */
export function inputsOf(given: unknown, inputs: readonly Input[]): Record<string, string> {
  if (given !== undefined && given !== null && (typeof given !== "object" || Array.isArray(given))) throw new Error("input must be an object with a value for each of the source's inputs.");
  const g = (given ?? {}) as Record<string, unknown>, extra = Object.keys(g).find((k) => !inputs.some((i) => i.id === k));
  if (extra !== undefined) throw new Error(inputs.length ? `This data has no input “${extra.slice(0, 40)}”. It takes ${inputs.map((i) => i.id).join(", ")}.` : "This data takes no input.");
  return Object.fromEntries(inputs.map((i) => {
    const v = g[i.id];
    if (v === undefined || v === null) return [i.id, i.example];
    const s = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim() : null;
    if (s === null || !s || s.length > DATA_LIMITS.inputText) throw new Error(`${i.id} must be text of 1 to ${DATA_LIMITS.inputText} characters.`);
    if (i.choices && !i.choices.includes(s)) throw new Error(`${i.id} must be one of ${i.choices.slice(0, 12).join(", ")}.`);
    return [i.id, s];
  }));
}
export const inputKey = (values: Readonly<Record<string, string>>): string => Object.keys(values).sort().map((k) => `${k}=${values[k]?.toLowerCase()}`).join("&");

/** Values that say which page of a list, how it is drawn or where the visitor came from: never offered to be filled in. */
const NOT_ASKED = /^(?:utm_\w+|ref|referrer|source|src|fbclid|gclid|page|p|offset|limit|per_?page|size|sort|order|dir|view|layout|theme|lang|locale|hl|gl|format|v|version|_|cb|ts|t|tab|key|api_?key)$/i;
export interface Slot { name: string; example: string; in: "query" | "path"; key: string }
/** The parts of an address a person may want to change from time to time: the words of a search, a city, a code. */
export function slotsFor(url: string): Slot[] {
  try {
    const u = new URL(url), out: Slot[] = [];
    for (const [k, v] of u.searchParams) if (v && v.length <= DATA_LIMITS.inputText && !NOT_ASKED.test(k) && !/^[a-f\d-]{16,}$/i.test(v)) out.push({ name: /^(?:q|query|s|search|k|keywords?|term)$/i.test(k) ? "Search" : human(k), example: v, in: "query", key: k });
    const steps = u.pathname.split("/").filter(Boolean);
    const last = steps[steps.length - 1];
    if (steps.length > 1 && last && last.length <= 40 && /^[\p{L}\d][\p{L}\d ._-]*$/u.test(decodeURIComponent(last)) && !/\.(?:html?|php|aspx?|json|xml|rss)$/i.test(last)) out.push({ name: human(steps[steps.length - 2] ?? "").replace(/ies$/, "y").replace(/s$/, "") || "Page", example: decodeURIComponent(last), in: "path", key: String(steps.length - 1) });
    return out.slice(0, DATA_LIMITS.inputs);
  } catch { return []; }
}
/** An address with a slot where a value stood. An address of the site's data is made from the same value, wherever it has it. */
export function slotted(url: string, example: string, id: string): string {
  const forms = [...new Set([encodeURIComponent(example), encodeURIComponent(example).replace(/%20/g, "+"), example.replace(/ /g, "+"), example])].filter((f) => f.length > 0 && !/[{}]/.test(f)).sort((a, b) => b.length - a.length);
  const m = /^(https?:\/\/[^/?#]*)(.*)$/i.exec(url);
  if (!m) return url;
  let rest = m[2] ?? "";
  for (const f of forms) {
    const at = new RegExp(`(^|[/=&,+])(${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=$|[/&?#,])`, "i");
    if (at.test(rest)) { rest = rest.replace(new RegExp(at.source, "gi"), `$1{${id}}`); break; }
  }
  return `${m[1]}${rest}`;
}
export const withSlot = (w: Way, example: string, id: string): Way => ({ ...w, url: slotted(w.url, example, id) });

// ------------------------------------------------------------------ robots.txt

/**
 * Whether a site asks programs to stay away from an address (RFC 9309): the group for Mini, else the one for all; the longest rule that
 * fits decides, and "allow" wins a tie. A file that cannot be read says nothing.
 */
export function robotsAllow(text: string, url: string, agent = "mini"): boolean {
  const groups: { names: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open: (typeof groups)[number] | null = null, naming = false;
  for (const raw of text.slice(0, 500_000).split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, "")), key = m?.[1]?.toLowerCase(), value = (m?.[2] ?? "").trim();
    if (key === "user-agent") { if (!naming || !open) { open = { names: [], rules: [] }; groups.push(open); } open.names.push(value.toLowerCase()); naming = true; continue; }
    if (key !== "allow" && key !== "disallow") continue;
    naming = false;
    if (open && value) open.rules.push({ allow: key === "allow", path: value });
  }
  const own = groups.filter((g) => g.names.some((n) => n !== "*" && n.length > 2 && agent === n)), use = own.length ? own : groups.filter((g) => g.names.includes("*"));
  let path = "/";
  try { const u = new URL(url); path = u.pathname + u.search; } catch { return false; }
  let best = { n: -1, allow: true };
  for (const r of use.flatMap((g) => g.rules)) {
    const end = r.path.endsWith("$"), body = (end ? r.path.slice(0, -1) : r.path).slice(0, 500);
    if (!fits(path, body, end)) continue;
    if (body.length > best.n || (body.length === best.n && r.allow)) best = { n: body.length, allow: r.allow };
  }
  return best.allow;
}
/** `*` is anything. Done by hand: a rule is a stranger's, and a pattern made from it could take for ever. */
function fits(path: string, rule: string, end: boolean): boolean {
  const parts = rule.split("*");
  if (!path.startsWith(parts[0] ?? "")) return false;
  let at = (parts[0] ?? "").length;
  for (const [i, p] of parts.slice(1).entries()) {
    const last = i === parts.length - 2;
    if (last && end) return path.length - p.length >= at && path.endsWith(p);
    const next = path.indexOf(p, at);
    if (next < 0) return false;
    at = next + p.length;
  }
  return !end || at === path.length;
}
