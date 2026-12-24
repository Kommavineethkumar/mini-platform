// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md): what the Browser sends into the page and how it reads the
// answers. The page is not Mini's, and can replace anything the script uses, so every answer is checked here before use.
import source from "./detailsPage.page.js?raw";
import type { PageField } from "./detailsFields";
import type { Target } from "./details";
import { newKey } from "./translatePage";

/** Safe inside a script, whatever the text: no tag can end it and no line separator can break it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
let slim: string | null = null;
const script = () => (slim ??= source.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim());

/** How the field with focus is marked, or null. Never what is in it, and nothing stays in the page. */
export const focusScript = (): string => `(function(){try{return (${script()})("",true)}catch(e){return null}})()`;
export const installScript = (key: string): string => `(function(){try{return (${script()})(${json(key)},false)===true}catch(e){return false}})()`;
type Call = "look" | "fill" | "check" | "undo" | "read" | "clear";
export const callScript = (key: string, call: Call, ...args: unknown[]): string =>
  `(function(){try{var t=window[${json(key)}];return t?t.${call}(${args.map(json).join(",")}):null}catch(e){return null}})()`;
export { newKey };

export const MAX_FIELDS = 120, MAX_OPTIONS = 400;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const whole = (v: unknown, or: number): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= -1 && v < 100_000 ? v : or);

/** One field as the page described it, or null when it makes no sense. */
export function readField(v: unknown): PageField | null {
  const o = rec(v), tag = o?.tag;
  if (!o || (tag !== "input" && tag !== "select" && tag !== "textarea")) return null;
  const i = whole(o.i, -1);
  if (i < 0 || i >= MAX_FIELDS) return null;
  const f: PageField = {
    i, tag, type: text(o.type, 20), auto: text(o.auto, 80), name: text(o.name, 80), id: text(o.id, 80), label: text(o.label, 100), hint: text(o.hint, 80),
    max: Math.max(0, whole(o.max, 0)), form: whole(o.form, -1), caption: text(o.caption, 80),
    has: o.has === true, focus: o.focus === true, seen: o.seen === true, off: o.off === true,
  };
  if (tag === "select") {
    f.at = whole(o.at, -1);
    f.options = (Array.isArray(o.options) ? o.options : []).slice(0, MAX_OPTIONS).map((x) => { const r = rec(x); return { value: text(r?.value, 60), text: text(r?.text, 80) }; });
  }
  return f;
}

export interface Look { fields: PageField[]; /** Forms that would send what is typed unprotected. */ plain: number[]; lang: string }
export function readLook(v: unknown): Look | null {
  const o = rec(v);
  if (!o || !Array.isArray(o.fields)) return null;
  const seen = new Set<number>(), fields: PageField[] = [];
  for (const raw of o.fields.slice(0, MAX_FIELDS)) { const f = readField(raw); if (f && !seen.has(f.i)) { seen.add(f.i); fields.push(f); } }
  const lang = text(o.lang, 20);
  return { fields, plain: (Array.isArray(o.plain) ? o.plain.slice(0, 50) : []).map((n) => whole(n, -1)).filter((n) => n >= 0), lang: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) ? lang : "" };
}

/** What goes into the page: only the ticked values, by the numbers the page gave its fields. */
export const fillOps = (targets: readonly Target[]): { i: number; text?: string; option?: { value: string; text: string } }[] =>
  targets.filter((t) => !t.waits).map((t) => ({ i: t.i, ...(t.option ? { option: t.option } : { text: t.text ?? "" }) }));
export type Went = "ok" | "gone" | "hidden" | "off" | "lost";
export const readWent = (v: unknown, n: number): Went[] | null =>
  (Array.isArray(v) && v.length === n ? v.map((x) => (x === "ok" || x === "hidden" || x === "off" || x === "lost" ? x : "gone")) : null);
export function readCheck(v: unknown, n: number, waiting: number): { held: Went[]; lists: (PageField | null)[] } | null {
  const o = rec(v), held = readWent(o?.held, n);
  return held && Array.isArray(o?.lists) ? { held, lists: o.lists.slice(0, waiting).map(readField) } : null;
}
export function readUndo(v: unknown): { back: number; left: number } | null {
  const o = rec(v);
  return o ? { back: Math.max(0, whole(o.back, 0)), left: Math.max(0, whole(o.left, 0)) } : null;
}
export const readTyped = (v: unknown, ids: readonly number[]): Map<number, string> => new Map(Array.isArray(v) ? ids.flatMap((i, n) => { const t = text(v[n], 200); return t ? [[i, t] as [number, string]] : []; }) : []);
