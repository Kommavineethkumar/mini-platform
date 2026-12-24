// Change how it looks (Labs, `labsPageLook`): the person presses a part and changes its colors, sizes and corners on a small card beside it
// (page/look.js), and the Editor's worker (`editor.look.change.v1`) writes the values into the rule of the style sheet that says so. When
// it is not sure which rule that is, nothing is written. ../onpage/session is the half it shares with ../pagewords.
import { type Change, changeOnPage, type Kind, num, type OnPageDeps, pageScript } from "../onpage/session";
import { builtFrom } from "../partcode/core";
import { pageLookOn } from "./door";
import source from "./page/look.js?raw";

export const CHANGE = "editor.look.change.v1";
export const lookScript = (ask: Record<string, unknown>): string => pageScript(source, ask);
interface Value { prop: string; value: string | null }
interface Part { selector: string; media: string[]; file: string; set: Value[] }
interface LookChange extends Change { parts: Part[] }
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const valueOf = (v: unknown): Value[] => { const o = v as Record<string, unknown> | null, prop = text(o?.prop, 40), value = text(o?.value, 200); return prop && value ? [{ prop, value }] : []; };

const kind: Kind<LookChange> = {
  on: () => pageLookOn.peek(), source,
  read(c) {
    const parts = list(c.parts, 8).flatMap((v): Part[] => {
      const p = v as Record<string, unknown> | null, selector = text(p?.selector, 1000), set = list(p?.set, 8).flatMap(valueOf);
      return selector && set.length ? [{ selector, media: list(p?.media, 5).map((m) => text(m, 300)).filter(Boolean), file: builtFrom(text(p?.file, 1000)), set }] : [];
    });
    return parts.length ? { parts } : null;
  },
  async write(c, d) {
    const done: { path: string; part: Part; was: Value[] }[] = [];
    /** One rule after the other, the last first; false when one was changed since. */
    const back = async () => {
      let all = true;
      for (const { path, part, was } of done.splice(0).reverse()) if (((await d.invoke(CHANGE, { selector: part.selector, media: part.media, file: path, exact: true, set: was })) as { state?: unknown } | null)?.state !== "changed") all = false;
      return all;
    };
    for (const part of c.parts) {
      let r: { state?: unknown; path?: unknown; was?: unknown; count?: unknown } | null;
      // All of it or nothing: a part that is half changed is neither what it was nor what was meant.
      try { r = (await d.invoke(CHANGE, { selector: part.selector, media: part.media, set: part.set, ...(part.file ? { file: part.file } : {}) })) as typeof r; } catch (e) { await back().catch(() => false); throw e; }
      if (r?.state !== "changed" || typeof r.path !== "string") {
        await back().catch(() => false);
        return { not: r?.state === "several" ? `${num(r.count)} files say how this looks` : "this look isn't in a style sheet here" };
      }
      done.push({ path: r.path, part, was: list(r.was, 12).flatMap((v): Value[] => { const o = v as Record<string, unknown> | null, prop = text(o?.prop, 40); return prop ? [{ prop, value: typeof o?.value === "string" ? o.value : null }] : []; }) });
    }
    return { path: done.at(-1)?.path ?? "", undo: back };
  },
};
export const changeLook = (tabId: string, at?: { x: number; y: number }, deps?: Partial<OnPageDeps>): Promise<void> => changeOnPage(kind, tabId, at, deps);
