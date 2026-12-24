// Change how it looks (Labs, `labsPageLook`): the person presses a part and changes its colors, sizes and corners on a small card beside it
// (page/look.js), and the Editor's worker (`editor.look.change.v1`) writes the values into the rule of the style sheet that says so. When
// it is not sure which rule that is, nothing is written. ../onpage/session is the half it shares with ../pagewords.
import { type Change, changeOnPage, type Kind, num, type OnPageDeps, pageScript } from "../onpage/session";
import { builtFrom } from "../partcode/core";
import { pageLookOn } from "./door";
import source from "./page/look.js?raw";

export const CHANGE = "editor.look.change.v1", CLASSES = "editor.classes.change.v1";
export const lookScript = (ask: Record<string, unknown>): string => pageScript(source, ask);
interface Value { prop: string; value: string | null }
interface Part { selector: string; media: string[]; file: string; set: Value[] }
interface Classes { all: string; swap: { from: string; to: string }[] }
interface LookChange extends Change { parts: Part[]; /** Where the look comes from classes that a tool makes. */ classes?: Classes }
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const valueIn = (v: unknown): Value[] => { const o = v as Record<string, unknown> | null, prop = text(o?.prop, 40), value = text(o?.value, 200); return prop && value ? [{ prop, value }] : []; };

const kind: Kind<LookChange> = {
  on: () => pageLookOn.peek(), source,
  read(c) {
    const parts = list(c.parts, 8).flatMap((v): Part[] => {
      const p = v as Record<string, unknown> | null, selector = text(p?.selector, 1000), set = list(p?.set, 8).flatMap(valueIn);
      return selector && set.length ? [{ selector, media: list(p?.media, 5).map((m) => text(m, 300)).filter(Boolean), file: builtFrom(text(p?.file, 1000)), set }] : [];
    });
    const k = c.classes as Record<string, unknown> | null | undefined, all = text(k?.all, 4000), swap = list(k?.swap, 12).flatMap((v) => { const o = v as Record<string, unknown> | null, from = text(o?.from, 120), to = text(o?.to, 120); return from && to && from !== to ? [{ from, to }] : []; });
    return parts.length || swap.length ? { parts, ...(all && swap.length ? { classes: { all, swap } } : {}) } : null;
  },
  async write(c, d, tabId) {
    /** Each writes back what stood there; false when that was changed since. */
    const done: (() => Promise<boolean>)[] = [];
    let path = "";
    // One after the other, the last first.
    const back = async () => { let all = true; for (const undo of done.splice(0).reverse()) if (!(await undo())) all = false; return all; };
    const ask = async (action: string, input: unknown) => (await d.invoke(action, input)) as { state?: unknown; path?: unknown; line?: unknown; was?: unknown; count?: unknown } | null;
    const steps: (() => Promise<string>)[] = c.parts.map((part) => async () => {
      const r = await ask(CHANGE, { selector: part.selector, media: part.media, set: part.set, ...(part.file ? { file: part.file } : {}) });
      if (r?.state !== "changed" || typeof r.path !== "string") return r?.state === "several" ? `${num(r.count)} files say how this looks` : "this look isn't in a style sheet here";
      const file = r.path, was = list(r.was, 12).flatMap((v): Value[] => { const o = v as Record<string, unknown> | null, prop = text(o?.prop, 40); return prop ? [{ prop, value: typeof o?.value === "string" ? o.value : null }] : []; });
      path = file;
      done.push(async () => (await ask(CHANGE, { selector: part.selector, media: part.media, file, exact: true, set: was }))?.state === "changed");
      return "";
    });
    const { classes } = c;
    if (classes) steps.push(async () => {
      const at = (await d.part(tabId, c, d).catch(() => null))?.file, { all, swap } = classes;
      const r = await ask(CLASSES, { all, swap, ...(at ? { file: at.path, ...(at.line ? { line: at.line } : {}) } : {}) });
      if (r?.state !== "changed" || typeof r.path !== "string") return r?.state === "several" ? `${num(r.count)} places in your code have these classes` : "these classes aren't in your code as they are";
      const file = r.path, line = num(r.line), now = all.split(/\s+/).map((x) => swap.find((s) => s.from === x)?.to ?? x).join(" ");
      path = file;
      done.push(async () => (await ask(CLASSES, { all: now, swap: swap.map((s) => ({ from: s.to, to: s.from })), file, line, exact: true }))?.state === "changed");
      return "";
    });
    // All of it or nothing: a part that is half changed is neither what it was nor what was meant.
    for (const step of steps) {
      const not = await step().catch(async (e: unknown) => { await back().catch(() => false); throw e; });
      if (not) { await back().catch(() => false); return { not }; }
    }
    return { path, undo: back };
  },
};
export const changeLook = (tabId: string, at?: { x: number; y: number }, deps?: Partial<OnPageDeps>): Promise<void> => changeOnPage(kind, tabId, at, deps);
