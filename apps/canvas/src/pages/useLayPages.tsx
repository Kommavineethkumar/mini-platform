// "Lay out pages" as the board meets it (docs/design/canvas-pages.md, "Laid out in rows"): the row in More, the command, the action the Agent
// has for it, the dialog, and the one press that puts the rows down as one step of Undo. It is there while Labs has web pages on a board.
//
// The Agent's action answers at once that the person was asked. What is found (open tabs, a site's pages, a project) is read by this view, for
// this view: no title, no address and no number goes back to the caller.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { mini, type Kv, type UiHandlerCtx } from "@mini/sdk";
import * as MINI from "@mini/types/appIds";
import { BOARD_ASK, BOARD_ASKED } from "@mini/types/projectBoard";
import type { MoreRow } from "../boardMenus";
import { pasteOps } from "../boardClipboard";
import { COORDS, type CanvasOp } from "../collab";
import { commands } from "../commands";
import { boundsOfAll } from "../fit";
import { siteOf } from "../linkCards";
import { newClientId, transact, type DocOp, type Rect, type ShapeId } from "../model";
import { Layout } from "../spatial";
import type { Pt } from "../tools";
import { LayPages } from "../later";
import type { Found } from "./LayPages";
import { LAY_ACTION, LAY_KEY, LAY_WAITS_MS, readLay, type LayAsk } from "./layAsk";
import { pageOps } from "./ops";
import { rowShapes, siteRows, tabRows, tidyRows, type TabLike } from "./rows";
import { readSiteAt } from "./siteMap";

export interface LayPagesHost {
  /** The switch is on, on a Mini that can open pages. */
  on: boolean;
  kv: Kv | undefined;
  /** The open board once it is read, as one key, or null. */
  board: string | null;
  shared: boolean; readOnly: boolean; hidden: boolean;
  layout(): Layout;
  viewMiddle(): Pt;
  nextId(): ShapeId;
  fits(n: number): boolean;
  commit(ops: DocOp[]): boolean;
  /** From now on these are the person's own: they are opened for their picture. */
  mine(urls: readonly string[]): void;
  land(placed: { top: ShapeId[]; bounds: Rect }, pick?: ShapeId[]): void;
  /** The shapes set off from here to where they stand. */
  glide(ids: readonly ShapeId[], over: readonly ShapeId[], at: ReadonlyMap<ShapeId, Pt>): void;
  lay(title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>): Promise<string>;
  say(text: string, ok: boolean): void;
  /** The board has the keys again. */
  focus(): void;
}
export interface LayPagesParts { row: MoreRow | null; dialog: ComponentChildren }
interface Waiting { id: string; ask: LayAsk; by: string; at: number }

const OFF = "Web pages on a board is off. The person can turn it on in Settings › Advanced › Labs.";
/** Who asks, in a word for the person. What the caller calls itself is never shown as Mini's own Agent. */
const callerOf = (ctx?: UiHandlerCtx): string | null => {
  const a = ctx?.actor;
  if (!a || a.kind === "user") return null;
  if ((a.kind === "app" || a.kind === "agent") && a.appId === MINI.agent) return "The Agent";
  const name = "name" in a && typeof a.name === "string" ? a.name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 40) : "";
  return a.kind === "external" && name ? `“${name}”` : "Another app";
};

export function useLayPages(host: LayPagesHost): LayPagesParts {
  const live = useRef(host);
  live.current = host;
  const [open, setOpen] = useState<{ ask: LayAsk; by: string | null; key: string } | null>(null), there = host.on && !!host.board && !host.hidden;
  const show = (ask: LayAsk, by: string | null) => setOpen({ ask, by, key: `${Date.now()}` });

  /** A request that waits is shown once, by the first view in sight that can. */
  const take = async () => {
    const { kv, on, board, hidden } = live.current;
    if (!kv || !on || !board || hidden || frameHidden()) return;
    const w = (await kv.get(LAY_KEY).catch(() => null)) as Waiting | null | undefined;
    if (!w || typeof w !== "object" || typeof w.at !== "number" || Math.abs(Date.now() - w.at) > LAY_WAITS_MS) return;
    const ask = readLay(w.ask);
    await kv.delete(LAY_KEY).catch(() => {});
    if (typeof ask !== "string") show(ask, typeof w.by === "string" && w.by ? w.by : "Another app");
  };
  const takeRef = useRef(take);
  takeRef.current = take;
  useEffect(() => { if (there) void takeRef.current(); }, [there, host.board]);
  useEffect(() => {
    const again = () => { void takeRef.current(); }, offs = [mini.on("visibility", (v) => { if (v !== false) again(); }), mini.on("command", (c) => { if (c.name === "view.params") again(); })];
    return () => { for (const o of offs) o(); };
  }, []);
  useEffect(() => {
    let off = () => {};
    try {
      off = mini.handle(LAY_ACTION, async (input: unknown, ctx?: UiHandlerCtx) => {
        const { on, kv } = live.current;
        if (!on || !kv) return { asked: false, note: OFF };
        const ask = readLay(input), by = callerOf(ctx);
        if (typeof ask === "string") return { asked: false, note: ask };
        await kv.set(LAY_KEY, { id: newClientId(), ask, by: by ?? "", at: Date.now() } satisfies Waiting);
        if (frameHidden() || !live.current.board) try { mini.ui.openView({ app: MINI.canvas, view: "main", params: { layPages: true } }); } catch { /* it waits for the person to come to Canvas */ }
        await takeRef.current();
        return { asked: true, note: "Canvas shows the person what would go on the board and asks. Nothing is there until they press Lay out, and you are not told what they had open or what they chose." };
      });
    } catch { /* not hosted */ }
    return () => off();
  }, []);

  const start = () => show({ what: "tabs" }, null), run = useRef(start);
  run.current = start;
  useEffect(() => (there ? commands.register({ id: "page.lay", label: "Lay out pages…", keywords: ["tabs", "site", "website", "sitemap", "project", "web", "rows", "map"], enabled: (c) => !c.presenting, run: () => run.current() }) : undefined), [there]);

  const tabs = async (): Promise<Found> => {
    let got: unknown;
    try { got = await mini.call("browser.tabs.list.v1", {}); } catch { throw new Error("The Browser could not be asked for its tabs."); }
    const list = (got as { tabs?: unknown } | null)?.tabs;
    return { rows: tabRows(Array.isArray(list) ? (list as TabLike[]) : []), title: "Open tabs" };
  };
  const site = async (url: string, gone: () => boolean): Promise<Found> => { const s = await readSiteAt(pageOps, url, gone); return { rows: siteRows(url, s.pages, s.title), title: siteOf(url) }; };

  const put = async (found: Found): Promise<string | null> => {
    const h = live.current, { rows } = tidyRows(found.rows), made = rowShapes(rows), urls = rows.flatMap((r) => r.pages.map((p) => p.url));
    if (!urls.length) return "There is nothing to lay out.";
    if (h.shared || h.readOnly) {
      const client = newClientId();
      let n = 0;
      const next = () => `${client}:${++n}` as ShapeId, empty = new Layout(new Map()), { ops } = pasteOps(empty, made, { x: 0, y: 0 }, next);
      try { await h.lay(found.title, [{ op: "arr", key: COORDS, value: { relativeAfter: 0 } }, ...[...transact(empty.doc, ops).doc].map(([id, value]): CanvasOp => ({ op: "set", id, value }))], async () => {}); } catch (e) { return e instanceof Error && e.message ? e.message : "A new board could not be made."; }
      h.mine(urls);
      return null;
    }
    const layout = h.layout();
    if (!h.fits(made.doc.size)) return "This board has no room for that many. Choose fewer rows, or make a new board first.";
    const beside = boundsOfAll(layout, (layout.tree.children.get("root") ?? []).filter((id) => layout.bounds(id))), size = boundsOfAll(new Layout(made.doc), made.top) as Rect;
    const at = beside ? { x: beside.x + beside.w + 240 + size.w / 2, y: beside.y + size.h / 2 } : h.viewMiddle(), { ops, ids } = pasteOps(layout, made, at, h.nextId);
    if (!ops.length || !h.commit(ops)) return "The board did not take them. Try again.";
    h.mine(urls);
    const bounds = boundsOfAll(h.layout(), ids);
    if (bounds) {
      h.land({ top: [], bounds }, []);
      // Dealt from one pile in the middle: the rows slide out to their places.
      h.glide(ids, ids, new Map(ids.flatMap((id) => { const b = h.layout().bounds(id); return b ? [[id, { x: bounds.x + (bounds.w - b.w) / 2, y: bounds.y + (bounds.h - b.h) / 2 }] as const] : []; })));
    }
    h.say(`${urls.length === 1 ? "1 page is" : `${urls.length} pages are`} on the board. Undo takes them off.`, true);
    return null;
  };
  /** Mini has the projects: it is asked to lay one out, as its own "Lay out on a board" does, and says only whether it did. */
  const putProject = (name: string | undefined) => new Promise<string | null>((done) => {
    const no = "Mini could not lay that project out. Open the project and choose “Lay out on a board” in its menu.";
    const t = setTimeout(() => { off(); done(no); }, 8000), off = mini.on("command", (c) => { if (c.name !== BOARD_ASKED) return; clearTimeout(t); off(); done((c.args as { ok?: unknown } | undefined)?.ok === true ? null : no); });
    if (window.parent !== window) window.parent.postMessage({ mini: 1, type: BOARD_ASK, ...(name ? { name } : {}) }, "*");
  });

  if (!there) return { row: null, dialog: null };
  return {
    row: { label: "Lay out pages…", icon: "globe", run: start },
    dialog: open && <LayPages key={open.key} ask={open.ask} by={open.by} project fresh={host.shared ? "They go on a new board of your own: nobody else sees them." : host.readOnly ? "They go on a new board of your own." : null}
      tabs={tabs} site={site} put={put} putProject={putProject} onClose={() => { setOpen(null); requestAnimationFrame(() => live.current.focus()); }} />,
  };
}
