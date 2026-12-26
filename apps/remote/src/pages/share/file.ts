// Button pages as a file: what is written, and how one is read again. A file can come from anyone, so nothing in it is believed: it is
// read strictly, every name is plain text, ids are left behind, and what a step does is told by the installed app (`preview.ts`).
import { NAME_MAX, MAX_BUTTONS, MAX_PAGES, MAX_STEPS, readPages, stepNow, type ActionStep, type ButtonPage, type PageButton, type Step } from "../model";
import { isObj, prettyAction, schemaFields, type FormField } from "../../model";
import type { RemoteAppDescriptor } from "../../protocol";
import { isSecret } from "./secrets";

export const FORMAT = "mini.button-pages";
export const VERSION = 1;
/** A hundred times what a full set of pages comes to in practice. */
export const FILE_MAX = 1024 * 1024;

type Apps = readonly RemoteAppDescriptor[];

// ---------------------------------------------------------------- what is filled in, field by field

export interface Filled { field: Pick<FormField, "key" | "title" | "path"> & Partial<FormField>; raw?: unknown; value: unknown }
const pathOf = (f: Pick<FormField, "key" | "path">): string[] => f.path ?? [f.key];
const starts = (whole: readonly string[], part: readonly string[]) => part.length <= whole.length && part.every((k, i) => k === whole[i]);
const own = (o: unknown, path: readonly string[]): unknown => path.reduce<unknown>((v, k) => (isObj(v) && Object.hasOwn(v, k) ? v[k] : undefined), o);
const rawOf = (schema: unknown, path: readonly string[]): unknown => path.reduce<unknown>((s, k) => (isObj(s) && isObj(s.properties) && Object.hasOwn(s.properties, k) ? s.properties[k] : undefined), schema);

/** The filled-in values by the fields of the installed action, and what is there besides, which no field takes. Without a schema: as they stand. */
export function filledIn(input: Record<string, unknown> | undefined, schema?: unknown, known = true): { values: Filled[]; extra: string[] } {
  if (!input) return { values: [], extra: [] };
  if (!known) {
    const values: Filled[] = [];
    const walk = (o: Record<string, unknown>, path: string[]) => { for (const [k, value] of Object.entries(o)) { const at = [...path, k]; if (isObj(value) && at.length < 6 && Object.keys(value).length) walk(value, at); else values.push({ field: { key: at.join("."), path: at, title: at.map(prettyAction).join(" / ") }, value }); } };
    walk(input, []);
    return { values, extra: [] };
  }
  const fields = schemaFields(schema), extra: string[] = [];
  const walk = (o: Record<string, unknown>, path: string[]) => {
    for (const [k, v] of Object.entries(o)) {
      const at = [...path, k];
      if (fields.some((f) => pathOf(f).length === at.length && starts(pathOf(f), at))) continue;
      if (isObj(v) && fields.some((f) => starts(pathOf(f), at))) walk(v, at);
      else extra.push(at.map(prettyAction).join(" / "));
    }
  };
  walk(input, []);
  return { values: fields.flatMap((field) => { const value = own(input, pathOf(field)); return value === undefined ? [] : [{ field, raw: rawOf(schema, pathOf(field)), value }]; }), extra };
}
export function inputFrom(list: readonly Filled[]): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const { field, value } of list) {
    const path = pathOf(field);
    let o = out;
    for (const k of path.slice(0, -1)) { if (!isObj(o[k])) o[k] = {}; o = o[k] as Record<string, unknown>; }
    o[path[path.length - 1]!] = value;
  }
  return list.length ? out : undefined;
}
/** A choice from the app's own list is no secret, and neither is a yes or a no. */
export const secret = (f: Filled): boolean => f.field.type !== "enum" && f.field.type !== "boolean" && isSecret(f.value, [f.field.key, f.field.title], f.raw);

/** A step without the values that look like secrets, which it asks for at every press instead. */
export function withoutSecrets(s: ActionStep, list: readonly Filled[]): { step: ActionStep; kept: Filled[]; left: string[] } {
  const kept = list.filter((f) => !secret(f)), out = list.filter(secret);
  const { input: _i, ask: _a, ...rest } = s;
  const input = inputFrom(kept), ask = [...new Set([...(s.ask ?? []), ...out.map((f) => f.field.key)])];
  return { step: { ...rest, ...(input ? { input } : {}), ...(ask.length ? { ask } : {}) }, kept, left: out.map((f) => f.field.title) };
}

// ---------------------------------------------------------------- showing a value

/** Characters that change how the ones around them are shown, or are not shown at all. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters looked for
const UNSEEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;
/** A name from a file: one line, and nothing in it that turns or hides the words beside it. */
const plain = (v: unknown): unknown => (typeof v === "string" ? v.slice(0, 4000).replace(UNSEEN, " ") : v);

/** A value as a person reads it. Nothing in it stays unseen: a character that does not show has a mark of its own. */
export function showValue(v: unknown): string {
  if (v === true) return "Yes";
  if (v === false) return "No";
  if (v === null || v === "") return "Empty";
  if (Array.isArray(v) && v.every((x) => typeof x !== "object")) return v.length ? v.map((x) => showValue(x)).join("\n") : "Empty";
  const s = typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v);
  return s.replace(/\r\n/g, "\n").replace(UNSEEN, (c) => (c === "\r" ? "␍" : c === "\u001B" ? "␛" : "�"));
}

// ---------------------------------------------------------------- saving

export interface SaidValue { button: string; title: string; value: string }
export interface Saved { text: string; name: string; pages: number; buttons: number; words: SaidValue[]; left: { button: string; titles: string[] }[]; tooLarge: boolean }

/** A file name every system takes. */
export function fileName(pages: readonly ButtonPage[]): string {
  const base = pages.length === 1 ? String(plain(pages[0]?.name ?? "")).replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "") : "My button pages";
  return `${pages.length === 1 ? `${base || "Page"} buttons` : base}.json`;
}

export function saveFile(pages: readonly ButtonPage[], apps: Apps): Saved {
  const said: SaidValue[] = [], left: Saved["left"] = [];
  const step = (s: Step, b: PageButton): Step => {
    if (s.kind === "open") return s;
    const now = stepNow(s, apps), r = withoutSecrets(s, filledIn(s.input, now.ok ? now.action?.input : undefined, now.ok).values);
    said.push(...r.kept.filter((f) => f.value !== "" && f.value !== null).map((f) => ({ button: b.label, title: f.field.title, value: showValue(f.value) })));
    if (r.left.length) { const one = left.find((l) => l.button === b.label); if (one) one.titles.push(...r.left); else left.push({ button: b.label, titles: r.left }); }
    return r.step;
  };
  const out = pages.map(({ id: _p, buttons, ...page }) => ({ ...page, buttons: buttons.map(({ id: _b, ...b }) => ({ ...b, steps: b.steps.map((s) => step(s, { ...b, id: "" })) })) }));
  const text = `${JSON.stringify({ format: FORMAT, v: VERSION, pages: out }, null, 2)}\n`;
  return { text, name: fileName(pages), pages: pages.length, buttons: pages.reduce((n, p) => n + p.buttons.length, 0), words: said, left, tooLarge: new TextEncoder().encode(text).length > FILE_MAX };
}

// ---------------------------------------------------------------- opening

export interface FilePage { page: ButtonPage; /** Buttons that could not be read, and are not offered. */ unread: number; /** Buttons past what a page holds. */ over: number }
export type Read = { ok: true; pages: FilePage[]; /** Pages that could not be read, and past what fits in Mini at all. */ unread: number; over: number } | { ok: false; title: string; why: string };

const NOT_OURS: Read = { ok: false, title: "This is not a file of button pages", why: "Choose a file that was saved with “Save to a file” in Remote. Nothing was changed." };
const DAMAGED: Read = { ok: false, title: "This file is damaged", why: "It could not be read to its end, so nothing in it was opened. Ask for it again, or save it once more. Nothing was changed." };
export const TOO_LARGE: Read = { ok: false, title: "This file is too large", why: "Button pages come to much less than 1 MB, so this is another kind of file. Nothing was changed." };

/** A value from a file as plain data: no odd keys, nothing deeper than a form goes. Undefined when it is more than that. */
function data(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (depth > 8 || typeof v !== "object") return undefined;
  if (Array.isArray(v)) { const l = v.map((x) => data(x, depth + 1)); return l.includes(undefined) ? undefined : l; }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as object)) { if (["__proto__", "prototype", "constructor"].includes(k)) return undefined; const d = data(x, depth + 1); if (d === undefined) return undefined; out[k] = d; }
  return out;
}

export function readFile(text: string, icons: ReadonlySet<string>): Read {
  if (text.length > FILE_MAX) return TOO_LARGE;
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return text.includes(`"${FORMAT}"`) ? DAMAGED : NOT_OURS; }
  if (!isObj(raw) || raw.format !== FORMAT) return NOT_OURS;
  if (typeof raw.v !== "number" || !Number.isInteger(raw.v) || raw.v < 1) return DAMAGED;
  if (raw.v > VERSION) return { ok: false, title: "This file was made by a newer Mini", why: "Update Mini on this computer, then open the file again. Nothing was changed." };
  if (!Array.isArray(raw.pages)) return DAMAGED;
  const look = (v: unknown, or: string) => (typeof v === "string" && icons.has(v) ? v : or);

  const readStep = (v: unknown): unknown => {
    if (!isObj(v)) return null;
    const base = { kind: v.kind, appId: v.appId, appName: plain(v.appName) };
    if (v.kind === "open") return base;
    const input = v.input === undefined ? undefined : data(v.input);
    // A step whose filled-in part cannot be read, or is larger than one can be, would do something else than it says.
    if (v.input !== undefined && (!isObj(input) || JSON.stringify(input).length > 16 * 1024)) return null;
    return { ...base, actionId: v.actionId, title: plain(v.title), ask: v.ask, input };
  };
  const readOne = (v: unknown): FilePage | null => {
    if (!isObj(v) || !Array.isArray(v.buttons)) return null;
    let unread = 0;
    const buttons: PageButton[] = [];
    for (const [i, b] of v.buttons.slice(0, MAX_BUTTONS).entries()) {
      const one = isObj(b) && Array.isArray(b.steps) && b.steps.length <= MAX_STEPS
        ? readPages({ pages: [{ id: "p", buttons: [{ id: `b${i}`, label: plain(b.label), icon: look(b.icon, "zap"), tone: b.tone, steps: b.steps.map(readStep) }] }] }).pages[0]?.buttons[0] : undefined;
      if (one) buttons.push(one); else unread++;
    }
    const page = readPages({ pages: [{ id: "p", name: plain(v.name), icon: look(v.icon, "grid"), tone: v.tone, appId: v.appId, appName: plain(v.appName), buttons: [] }] }).pages[0];
    return page ? { page: { ...page, name: [...page.name].slice(0, NAME_MAX).join(""), buttons }, unread, over: Math.max(0, v.buttons.length - MAX_BUTTONS) } : null;
  };
  const all = raw.pages.slice(0, MAX_PAGES).map(readOne), pages = all.filter((p): p is FilePage => !!p);
  if (!pages.length) return raw.pages.length ? DAMAGED : { ok: false, title: "There are no pages in this file", why: "Nothing was changed." };
  return { ok: true, pages, unread: all.length - pages.length, over: Math.max(0, raw.pages.length - MAX_PAGES) };
}
