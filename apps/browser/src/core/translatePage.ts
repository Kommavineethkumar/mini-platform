// Translate a page (Labs, `labsTranslate`; docs/design/translate-page.md): what the Browser sends into the page and how it reads
// the answers. The page is not Mini's, and can replace anything the script uses, so every answer is checked here before use.
import source from "./translatePage.page.js?raw";

/** A passage as the page gave it: its words, with links and bold words as `⟦1⟧ … ⟦/1⟧` and pictures as `⟦2/⟧`. */
export interface Passage { id: number; text: string }
/** Why passages stayed in their own language. */
export interface Kept { number: number; lost: number; long: number }
export interface PageState { found: number; done: number; kept: Kept; noTranslate: boolean; peeked: boolean; frame: string | null }
export interface Taken { items: Passage[]; more: boolean; state: PageState }
export interface Applied { done: number[]; bad: number[]; gone: number[] }
export interface PageOptions { lang: string; dir: "ltr" | "rtl"; maxChars: number; holdMs: number }

/** The most passages one look may bring. */
export const TAKE_MAX = 40;

/** Safe inside a script, whatever the text: no tag can end it and no line separator can break it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** A name no page can guess, new for every page. */
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return `_mt${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

let slim: string | null = null;
/** Put the script in the page. Answers true when it is there. */
export function installScript(key: string, opt: PageOptions): string {
  slim ??= source.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim();
  return `(function(){try{return (${slim})(${json(key)},${json(opt)})===true}catch(e){return false}})()`;
}

type Call = "take" | "apply" | "keep" | "release" | "show" | "kept" | "clear";
/** Ask the script in the page. `null` when it is not there (a new document), `{failed: true}` when it broke. */
export function callScript(key: string, call: Call, ...args: unknown[]): string {
  return `(function(){try{var t=window[${json(key)}];return t?t.${call}(${args.map(json).join(",")}):null}catch(e){return {failed:true}}})()`;
}

/** The page's declared language, from its `lang` alone. */
export const DECLARED_LANG = `(function(){try{var e=document.documentElement;return String((e&&e.getAttribute("lang"))||"").slice(0,40)}catch(e){return ""}})()`;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(100_000, Math.floor(v)) : 0);
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.slice(0, 200).filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0) : []);

export function readState(v: unknown): PageState {
  const s = rec(v) ?? {}, k = rec(s.kept) ?? {};
  return {
    found: count(s.found), done: count(s.done), kept: { number: count(k.number), lost: count(k.lost), long: count(k.long) },
    noTranslate: s.noTranslate === true, peeked: s.peeked === true, frame: typeof s.frame === "string" ? s.frame.slice(0, 2000) : null,
  };
}

/** A look's answer: `"gone"` when the script is no longer in the page, null when the answer makes no sense. */
export function readTaken(v: unknown, maxChars: number): Taken | "gone" | null {
  if (v === null || v === undefined) return "gone";
  const t = rec(v);
  if (!t || !Array.isArray(t.items)) return null;
  const seen = new Set<number>(), items: Passage[] = [];
  for (const raw of t.items.slice(0, TAKE_MAX)) {
    const it = rec(raw), id = ids([it?.id])[0];
    if (!it || id === undefined || seen.has(id) || typeof it.text !== "string" || !it.text.trim() || it.text.length > maxChars) continue;
    seen.add(id);
    items.push({ id, text: it.text });
  }
  return { items, more: t.more === true, state: readState(t.state) };
}

export function readApplied(v: unknown): Applied {
  const a = rec(v) ?? {};
  return { done: ids(a.done), bad: ids(a.bad), gone: ids(a.gone) };
}

export function readKeptAt(v: unknown): { at: number; of: number } {
  const a = rec(v) ?? {};
  return { at: count(a.at), of: count(a.of) };
}
