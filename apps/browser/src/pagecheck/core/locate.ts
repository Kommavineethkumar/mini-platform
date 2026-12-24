// Finding an element again (page checks). A target keeps several ways to find its element, ranked by how well each survives a
// change to the page. This file cleans and ranks them, and decides which element, if any, the page's answers mean. Pure.
import { clean, mustNotKeep } from "./redact";
import type { Facts, Hit, Locator, LocatorKind, NearName, Target } from "./wire";

/** Best first: a name made for tests, then what a person sees, then how the page is built. */
const RANK: readonly LocatorKind[] = ["testid", "role", "label", "row", "placeholder", "id", "text", "css"];
const TEST_ATTR = /^data-(testid|test-id|test|qa|cy|pw)$/;
const LOCATORS_MAX = 9;

const whole = (v: unknown, max: number): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : -1);

function cleanLocator(raw: unknown): Locator | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  const of = whole(r.of, 5000), n = whole(r.n, 5000);
  const value = r.by === "css" ? cleanCss(r.value) : clean(r.value, 160);
  if (!value || of < 1 || n < 0 || n >= of || mustNotKeep(value)) return null;
  const base = { value, of, n };
  const role = clean(r.role, 40);
  switch (r.by) {
    case "testid": return typeof r.attr === "string" && TEST_ATTR.test(r.attr) ? { by: "testid", attr: r.attr, ...base } : null;
    case "role": return role ? { by: "role", role, ...base } : null;
    case "row": { const row = clean(r.row, 80); return role && row && !mustNotKeep(row) ? { by: "row", role, row, ...base } : null; }
    case "text": { const tag = clean(r.tag, 40); return /^[a-z][a-z0-9-]*$/.test(tag) ? { by: "text", tag, ...base } : null; }
    case "label": case "placeholder": case "id": case "css": return { by: r.by, ...base };
    default: return null;
  }
}
/** A path as the page side writes them: tags, ids and `:nth-of-type`, joined by ` > ` and ` >>> `. Anything else is not ours. */
const cleanCss = (v: unknown): string => (typeof v === "string" && v.length <= 600 && /^[\w\-#:()>. \\]+$/.test(v) && !/[{};,]/.test(v) ? v : "");

/** Unique ways first in rank order, then the ones that need "which of many", then the path, which only says where it was. */
export function rankLocators(list: readonly Locator[]): Locator[] {
  const cost = (l: Locator) => (l.by === "css" ? 200 : l.of > 1 ? 100 : 0) + RANK.indexOf(l.by);
  return [...list].sort((a, b) => cost(a) - cost(b));
}

/** A target as the page described it (or a file holds it), checked. Null when nothing in it could find the element again. */
export function cleanTarget(raw: unknown): Target | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.locators)) return null;
  const locators = rankLocators(r.locators.slice(0, 20).map(cleanLocator).filter((l): l is Locator => !!l)).slice(0, LOCATORS_MAX);
  if (!locators.length) return null;
  const name = clean(r.name, 100), type = clean(r.type, 20);
  return { role: clean(r.role, 40), tag: clean(r.tag, 40), ...(type ? { type } : {}), name: mustNotKeep(name) ? "" : name, locators };
}

const KIND: Record<string, string> = {
  button: "button", link: "link", textbox: "field", searchbox: "field", spinbutton: "field", combobox: "field", listbox: "list", checkbox: "tick box", radio: "choice", switch: "switch",
  slider: "slider", tab: "tab", menuitem: "menu item", menuitemcheckbox: "menu item", menuitemradio: "menu item", option: "option", heading: "heading", img: "picture", row: "row", listitem: "item", dialog: "dialog", cell: "cell",
};
/** What to call an element of this kind: "button", "field", or "part of the page" when it is none of them. */
export const kindOf = (t: Pick<Target, "role" | "tag">): string => KIND[t.role] ?? (t.tag === "select" ? "list" : "part of the page");
export const quoted = (s: string, max = 60): string => `“${s.length > max ? `${s.slice(0, max - 1)}…` : s}”`;
/** `“Sign in”`, or `a button` when it has no name. */
export const nameFor = (t: Target): string => (t.name ? quoted(t.name) : `a ${kindOf(t)} with no name`);
/** `a button named “Pay now”`. */
export const longNameFor = (t: Target): string => (t.name ? `${/^[aeiou]/.test(kindOf(t)) ? "an" : "a"} ${kindOf(t)} named ${quoted(t.name)}` : `the ${kindOf(t)}`);

const FOUND_BY: Record<LocatorKind, string> = {
  testid: "its test name", role: "its name", row: "its row", label: "its label", placeholder: "its hint text", id: "its id", text: "its text", css: "its place on the page",
};
export const foundBy = (k: LocatorKind): string => FOUND_BY[k];

export type Match =
  /** `moved`: the best way did not find it and a lower one did. `renamed`: found, but called something else now. */
  | { state: "found"; at: Facts; via: Locator; moved: boolean; renamed: boolean }
  /** Not there, or not told apart from others. `place` is what now sits where it was, when that is something else. */
  | { state: "missing"; place?: Facts }
  | { state: "hidden" }
  | { state: "many"; count: number };

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/**
 * Which element the page's answers mean. `hits[i]` answers `t.locators[i]`. Until `settle` (the page has had time to draw), only
 * the best way counts, so a page that is still loading is not mistaken for one that changed. After it a lower way that finds
 * exactly one element will do, with one exception: a path or an id alone never decides for an element whose name is now another
 * one ("Pay now" where "Delete account" stands), because pressing the wrong thing is worse than a failed check.
 */
export function pickMatch(t: Target, hits: readonly Hit[], settle: boolean): Match {
  const best = hits[0], first = t.locators[0];
  if (best?.at && first) return { state: "found", at: best.at, via: first, moved: false, renamed: false };
  let place: Facts | undefined;
  if (settle) {
    for (const [i, l] of t.locators.entries()) {
      const at = i > 0 ? hits[i]?.at : null;
      if (!at) continue;
      const renamed = !!t.name && !same(at.name, t.name);
      const other = l.by === "css" ? at.role !== t.role || at.tag !== t.tag : at.role !== t.role;
      const placed = l.by === "css" || (l.of > 1 && l.by !== "row");
      if (renamed && placed) { if (!place && !other) place = at; continue; }
      if (other && (placed || l.by === "id")) continue;
      return { state: "found", at, via: l, moved: true, renamed };
    }
  }
  if (place) return { state: "missing", place };
  // What a person sees decides the words; where it was on the page only when nothing else is known.
  const known = t.locators.flatMap((l, i) => { const h = hits[i]; return h ? [{ h, l }] : []; });
  const named = known.some((x) => x.l.by !== "css") ? known.filter((x) => x.l.by !== "css") : known;
  const many = named.find((x) => x.h.seen > 1 && x.h.seen !== x.l.of);
  if (many) return { state: "many", count: many.h.seen };
  if (named.some((x) => x.h.all > 0 && x.h.seen === 0)) return { state: "hidden" };
  return { state: "missing" };
}

// ------------------------------------------------------------------ what was there instead

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>(), t = ` ${s.toLowerCase()} `;
  for (let i = 0; i < t.length - 1; i++) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) ?? 0) + 1);
  return out;
}
/** How alike two names are, 0 to 1: letter pairs shared, and whole words shared count a little more. */
export function likeness(a: string, b: string): number {
  if (!a || !b) return 0;
  const x = bigrams(a), y = bigrams(b);
  let both = 0, total = 0;
  for (const [k, n] of x) { both += Math.min(n, y.get(k) ?? 0); total += n; }
  for (const n of y.values()) total += n;
  const wa = words(a), wb = words(b);
  const shared = [...wa].filter((w) => wb.has(w)).length / Math.max(1, Math.min(wa.size, wb.size));
  return Math.min(1, (2 * both) / total * 0.7 + shared * 0.3);
}
/** The names on the page nearest to the one that was not found, at most `max`, the likeliest first. */
export function nearest(t: Target, all: readonly NearName[], max = 3): NearName[] {
  return all.map((x) => ({ x, s: likeness(t.name, x.name) + (x.role === t.role ? 0.1 : 0) })).filter((r) => r.s >= 0.35).sort((a, b) => b.s - a.s).slice(0, max).map((r) => ({ role: clean(r.x.role, 40), name: clean(r.x.name, 100) })).filter((r) => r.name && !mustNotKeep(r.name));
}
/** "There is a button “Pay £20”." Empty when nothing on the page is close. */
export function insteadLine(near: readonly NearName[]): string {
  if (!near.length) return "";
  const said = near.map((n) => `a ${kindOf({ role: n.role, tag: "" })} ${quoted(n.name)}`);
  return `There is ${said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`}.`;
}
