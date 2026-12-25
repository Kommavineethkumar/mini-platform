// A found thing's rows in the launcher's Actions menu, and their keys on the row itself (hitActions.ts says which). Written
// against a few callbacks, as `launcher` is (picker/launch.ts), so the palette in the window and the floating one share it: the
// floating one asks and copies by itself, and hands the rest to the main window by name (hitRun.ts `runHitPayload`).
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import type { RowAction } from "../picker/Actions";
import { keyIs } from "../picker/keys";
import type { Place } from "../picker/Place";
import { plain } from "../picker/rows";
import { holdFloating } from "./floating";
import { isRisky, riskSentence } from "./barRows";
import { hitVerbs, openTitle, type HitDo, type HitVerb, type Picked } from "./hitActions";
import { elsewhere, hitForPayload, readFor, runHit } from "./hitRun";

const FOUND: ReadonlySet<string> = new Set(["tab", "bookmark", "teampage", "history", "recent", "chat", "note", "file", "task", "recipe", "bot", "event", "folder", "live"]);

export interface HitMenuDeps {
  standalone: boolean;
  actions: readonly ActionInfo[];
  installed: (appId: string) => boolean;
  push: (p: Place) => void;
  /** Show another list in the Actions menu's place. */
  menu: (m: { title: string; find: string; actions: RowAction[] }) => void;
  close: () => void;
  live: () => boolean;
  /** Hand a message to the main window; false when it is too big to be sent, which the launcher then says. */
  send: (payload: Record<string, unknown>) => boolean;
  open: (appId: string, params: Record<string, unknown>, beside?: boolean) => void;
  /** The hit's own Run (Palette's `runHit`), which asks and hands over as it always has. */
  trigger: (action: string, h: CrossHit, said: (out: unknown) => string) => void;
  notice: (text: string) => void;
  /** Say that something was copied. The floating launcher is gone by then and says nothing, as for its other copies. */
  copied: (text: string) => void;
  fail: (e: unknown) => void;
  /** Words are being fetched to copy: a second press does nothing. */
  busy: { current: boolean };
}

/** Put words that are still on their way on the clipboard. Where the browser takes a promise it is given one, so the copy still counts as the person's press. */
async function copyWhen(text: Promise<string>): Promise<void> {
  const c = navigator.clipboard;
  if (typeof ClipboardItem === "function" && typeof c.write === "function") {
    try { await c.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]); return; } catch { /* the plain way, which also says why the words did not come */ }
  }
  await c.writeText(await text);
}

export function hitMenu(d: HitMenuDeps) {
  const hitOf = (it: PaletteItem | undefined): CrossHit | null => (it && FOUND.has(it.kind) ? (it.data as CrossHit | undefined) ?? null : null);

  const copyFrom = async (x: Extract<HitDo, { do: "copyFrom" }>) => {
    if (d.busy.current) return;
    d.busy.current = true;
    let got: Picked | null | undefined;
    const words = readFor(d.actions, x.action, x.input).then((o) => { got = x.pick(o); if (!got) throw new Error(x.none); return got.text; });
    try {
      await copyWhen(words);
      if (d.live()) d.close();
      d.copied(got?.said ?? x.said);
    } catch (e) {
      if (got === null) d.notice(x.none);
      else if (got) d.notice("Mini could not copy that.");
      else d.fail(e);
    } finally { d.busy.current = false; }
  };

  /** `text`: the line typed for a verb that asks for one, so the main window can work the rest out again. */
  const act = (h: CrossHit, v: HitVerb, x: HitDo = v.does, text?: string): void => {
    const no = elsewhere(h);
    if (no) { d.notice(no); return; }
    switch (x.do) {
      case "copy": void holdFloating(navigator.clipboard.writeText(x.text).then(() => d.copied(x.said), () => d.notice("Mini could not copy that."))); d.close(); return;
      case "copyFrom": void copyFrom(x); return;
      case "open": d.close(); d.open(x.appId, x.params, x.beside); return;
      case "make":
        if (d.standalone && !d.send({ kind: "make", ...x.pick })) return;
        d.close();
        if (!d.standalone) void import("./makeRun").then((m) => m.runMake(x.pick), d.fail);
        return;
      case "pick": d.menu({ title: x.title, find: x.find, actions: x.from.map((f) => row(h, f)) }); return;
      case "trigger": d.trigger(x.action, h, x.said); return;
      case "form": d.push({ kind: "form", title: v.title.replace(/…$/, ""), icon: v.icon, appId: h.appId, fields: [{ key: "text", label: x.label, type: "string", required: true }], values: { text: x.value ?? "" }, submit: x.submit, done: (given) => { const text = String(given.text), next = x.next(text); if (typeof next === "string") return next; act(h, v, next, text); } }); return;
      case "close": case "run": {
        const a = x.do === "run" ? d.actions.find((i) => i.id === x.action) : undefined;
        if (x.do === "run" && !a) { d.notice("No app provides that action."); return; }
        const go = (asked: boolean) => {
          if (d.standalone && !d.send({ kind: "hit", hit: hitForPayload(h), verb: v.id, ...(text !== undefined ? { text } : {}), ...(asked ? { asked: true } : {}) })) return;
          d.close();
          if (!d.standalone) void runHit(h, x, d.actions, asked);
        };
        if (x.do !== "run" || !a || !isRisky(a)) { go(false); return; }
        d.push({ kind: "ask", title: v.title, icon: v.icon, appId: a.appId, sentence: `${riskSentence(a)} ${plain(x.question)}`, submit: v.id.startsWith("move:") ? "Move it" : v.title, danger: a.sideEffect === "destructive", done: () => go(true) });
      }
    }
  };
  const row = (h: CrossHit, v: HitVerb): RowAction => ({ id: v.id, title: v.title, icon: v.icon, ...(v.key ? { key: v.key } : {}), ...(v.danger ? { danger: true, section: "away" } : {}), run: () => act(h, v) });
  const rows = (it: PaletteItem | undefined): RowAction[] => {
    const h = hitOf(it);
    return h ? hitVerbs(h, { actions: d.actions, installed: d.installed, now: Date.now() }).filter((v) => !(d.standalone && v.does.do === "open" && v.does.beside)).map((v) => row(h, v)) : [];
  };
  return {
    rows, act,
    /** Join the call of an event, as its row's action does. */
    join: (h: CrossHit): void => {
      const v = hitVerbs(h, { actions: d.actions, installed: d.installed, now: Date.now() }).find((x) => x.id === "join");
      if (v) act(h, v); else d.notice("There is no call to join now.");
    },
    /** What Return does with it, when the launcher's own word would not say which place. */
    openTitle: (it: PaletteItem): string | null => { const h = hitOf(it); return h ? openTitle(h, d.installed) : null; },
    /** The row's action this press is the key of. */
    byKey: (it: PaletteItem | undefined, e: KeyboardEvent): RowAction | undefined => (e.metaKey || e.ctrlKey ? rows(it).find((a) => a.key && keyIs(a.key, e)) : undefined),
  };
}
