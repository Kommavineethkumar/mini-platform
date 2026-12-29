// Parts on the board (parts.ts): making one of the selection, the library beside the board, what can be done with a selected copy,
// and the board keeping its copies in step with their originals. App.tsx calls it once and mounts what comes back.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniCollab } from "@mini/sdk";
import type { ContextRow } from "./BoardContextMenu";
import { cleanTitle, TITLE_MAX, UNDO_MS } from "./boards";
import { commands, needsEditable, type CommandContext } from "./commands";
import { buildTree, isBox, textOf, transact, type Doc, type DocOp, type Rect, type ShapeId } from "./model";
import {
  adoptOps, cannotMake, changesOf, copyAt, detachOps, isCopy, makeOps, namesNow, newPartKey, NO_PART, originalAt, PART_LARGE, partOf, partsOn, partTooLarge, placePartOps,
  reaches, resetOps, sameDrawing, strayOps, syncOps, takePart, type Part, type PartHome, type TakenPart,
} from "./parts";
import { PartBar } from "./PartBar";
import { MakePartDialog } from "./later";
import { PartsPanel } from "./PartsPanel";
import type { Palette } from "./render";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";
import { usePartsRoom } from "./usePartsRoom";
import "./parts.css";

/** How long the board rests after a change before its copies follow, and how much longer on a device that did not make the change itself. */
const FOLLOW_MS = 220, WATCH_MS = 1100, MINE_MS = 2500;

export interface PartsHost {
  collab: MiniCollab | undefined;
  /** The board on screen is loaded, and nothing else (its history, a presentation) stands in its place. */
  ready: boolean;
  /** The board on screen: null is the shared one. */
  board: string | null;
  readOnly: boolean; online: boolean;
  doc: Doc; selection: readonly ShapeId[]; editing: ShapeId | null;
  layout(): Layout;
  /** Nothing is in hand on the board. */
  idle(): boolean;
  open: boolean; setOpen(open: boolean): void;
  /** Presenting, looking back, typing: no bar on the board. */
  hidden: boolean;
  stage: { readonly current: HTMLDivElement | null }; vp: Viewport;
  palette(): Palette | null;
  nextId(): ShapeId; fits(more: number): boolean;
  commit(ops: DocOp[]): boolean;
  settle(ops: DocOp[]): Promise<boolean>;
  viewMiddle(): Pt; toBoard(client: Pt): Pt | null;
  select(ids: ShapeId[]): void; show(ids: ShapeId[]): void;
  openBoard(home: PartHome): void;
  boardName(board: string | null): string | undefined;
  nameOf(id: ShapeId): string;
  tell(text: string): void; done(text: string): void; say(text: string): void; explain(e: unknown): string; focus(): void;
}

/** What is selected, when it is a part: the copy or the original it is, or is in. */
export interface PartHere { root: ShapeId; copy: boolean; key: string; part: Part | undefined; /** Its original stands on this board. */ homeHere: ShapeId | null }

export interface Parts {
  /** "Make a part…" in the menu of the selected shapes. */
  row: ContextRow | null;
  panel: ComponentChildren; bar: ComponentChildren; dialog: ComponentChildren;
  /** This edit was made here: the copies follow it at once, and on other devices a little later. */
  touched(): void;
  make(): void;
}

interface Asking { ids: ShapeId[]; given: string; taken: TakenPart; shapes: number }

export function useParts(o: PartsHost): Parts {
  const live = useRef(o);
  live.current = o;
  const on = useMemo(() => partsOn(o.doc), [o.doc]);
  const [asking, setAsking] = useState<Asking | null>(null), [busy, setBusy] = useState(false);
  const store = usePartsRoom({ collab: o.collab, wanted: o.open || !!asking || (o.ready && on.size > 0), tell: o.tell });
  const lib = useRef(store);
  lib.current = store;
  const byKey = useMemo(() => new Map(store.list.map((p) => [p.key, p])), [store.list]);
  const quietly = (p: Promise<unknown>) => { p.catch((e) => live.current.tell(live.current.explain(e))); };

  // ---------------------------------------------------------------- keeping in step
  const mine = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(), stuck = useRef({ sig: "", n: 0 }), warned = useRef(new Set<string>());
  /** Parts made here since the board opened: Undo of one takes it out of the library again, and Redo puts it back. */
  const fresh = useRef(new Map<string, { back: (() => Promise<void>) | null; frame: ShapeId; held: ShapeId[]; board: string | null }>());
  const step = useRef(async () => {});
  step.current = async () => {
    const h = live.current, s = lib.current;
    if (!h.ready || h.readOnly || !h.online || s.state !== "ready") return;
    if (!h.idle()) { later(FOLLOW_MS); return; }
    const w = h.layout(), here = partsOn(w.doc), parts = new Map(s.list.map((p) => [p.key, p]));
    for (const [key, f] of fresh.current) {
      if (f.board !== h.board || !s.live) continue;
      const marks = here.get(key);
      if (f.back && marks?.originals.length) { const back = f.back; f.back = null; await back(); return; }
      // The marks went and the shapes are still there: that was Undo, not somebody deleting the original.
      if (!f.back && !marks && parts.has(key) && f.held.some((id) => w.doc.has(id))) { f.back = await s.remove(key); return; }
    }
    const ops: DocOp[] = [];
    for (const [key, { originals, copies }] of here) {
      const part = parts.get(key);
      if (!part) continue;
      const real = originals.find((id) => part.home?.board === h.board && part.home.shape === id);
      for (const id of originals) if (id !== real) ops.push(...strayOps(w, id, part.drawing));
      let drawing = part.drawing;
      if (real) {
        const taken = takePart(w, real, (k) => reaches(s.list, k, key));
        const names = namesNow(w.doc.get(real), part.title), title = names.title ?? part.title;
        if (names.name !== undefined) ops.push({ op: "update", id: real, patch: { text: names.name, part: { v: 1, key, name: names.name } } });
        if (taken && partTooLarge(taken.drawing)) {
          if (!warned.current.has(key)) { warned.current.add(key); h.tell(`“${part.title}” is too large for its copies to follow. Take something out of the original.`); }
        } else if (taken) {
          warned.current.delete(key);
          drawing = taken.drawing;
          if (s.live && s.mayWrite && (names.name === undefined || names.title !== undefined)) {
            if (!sameDrawing(drawing, part.drawing) || title !== part.title || taken.uses.join() !== part.uses.join()) void s.follow(key, { title, drawing, home: part.home, uses: taken.uses });
          }
        }
      }
      for (const id of copies) ops.push(...syncOps(w, id, drawing));
    }
    if (!ops.length) { stuck.current = { sig: "", n: 0 }; return; }
    // The same answer over and over means something here cannot be written (a full board, a shape another app holds): leave it.
    const sig = JSON.stringify(ops);
    stuck.current = stuck.current.sig === sig ? { sig, n: stuck.current.n + 1 } : { sig, n: 0 };
    if (stuck.current.n > 3) return;
    if (!(await h.settle(ops))) later(WATCH_MS);
  };
  const later = (ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => { void step.current().catch(() => {}); }, ms); };
  useEffect(() => {
    if (!o.ready || o.readOnly || store.state !== "ready" || (!on.size && !fresh.current.size)) return;
    later(Date.now() - mine.current < MINE_MS ? FOLLOW_MS : WATCH_MS + Math.random() * 700);
  }, [o.doc, o.ready, o.readOnly, o.online, o.board, store.list, store.state, o.editing]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { fresh.current.clear(); }, [o.board]);

  // ---------------------------------------------------------------- what is selected
  const w = o.layout(), here = ((): PartHere | null => {
    const roots = new Set(o.selection.map((id) => (w.doc.has(id) ? copyAt(w, id) ?? originalAt(w, id) : null))), [root] = roots;
    if (roots.size !== 1 || !root) return null;
    const mark = partOf(w.doc.get(root)), key = mark?.key;
    // A shape inside an original is edited as any other: the bar is for the part itself.
    if (!key || (!mark.copy && !o.selection.includes(root))) return null;
    const part = byKey.get(key), home = part?.home;
    return { root, copy: !!mark.copy, key, part, homeHere: home && home.board === o.board && w.doc.has(home.shape) ? home.shape : null };
  })();
  const changes = here?.copy ? changesOf(w, here.root) : [];
  const count = (key: string) => (on.get(key)?.copies.length ?? 0) + (on.get(key)?.originals.length ?? 0);

  // ---------------------------------------------------------------- what can be done
  const canEdit = o.ready && !o.readOnly;
  const ask = () => {
    const h = live.current, l = h.layout(), ids = h.selection.filter((id) => l.doc.has(id));
    const no = cannotMake(l, ids);
    if (no) { h.tell(NO_PART[no]); return; }
    const made = makeOps(l, ids, newPartKey(), "Part", "tmp:1" as ShapeId);
    if (!made) { h.tell(NO_PART.nothing); return; }
    const taken = draft(l, made.ops, made.root);
    if (!taken) { h.tell(NO_PART.nothing); return; }
    const one = ids.length === 1 && ids[0] ? l.doc.get(ids[0]) : undefined, words = cleanTitle((one ? textOf(one) ?? "" : "").split("\n")[0] ?? "").slice(0, 40).trim();
    setAsking({ ids, given: words, taken, shapes: taken.drawing.shapes.length - 1 });
  };
  const make = async (title: string) => {
    const h = live.current, l = h.layout(), key = newPartKey();
    if (!asking || busy || !h.fits(1)) return;
    const made = makeOps(l, asking.ids.filter((id) => l.doc.has(id)), key, title, h.nextId()), taken = made && draft(l, made.ops, made.root);
    if (!made || !taken) { setAsking(null); h.tell(NO_PART.nothing); return; }
    if (partTooLarge(taken.drawing)) { h.tell(PART_LARGE); return; }
    setBusy(true);
    try {
      if (!(await lib.current.add(key, { title, drawing: taken.drawing, home: { board: h.board, shape: made.root }, uses: taken.uses }))) return;
      if (!live.current.commit(made.ops)) { await lib.current.remove(key); h.tell("The board could not be changed just now. Try again."); return; }
      fresh.current.set(key, { back: null, frame: made.root, held: taken.drawing.shapes.map(([id]) => id).filter((id) => id !== made.root).concat(asking.ids), board: h.board });
      setAsking(null);
      h.select([made.root]);
      h.setOpen(true);
      h.done(`“${title}” is a part now. Place copies of it from Parts.`);
    } catch (e) { h.tell(h.explain(e)); } finally { setBusy(false); }
  };
  const place = (part: Part, at?: Pt) => {
    const h = live.current;
    if (h.readOnly || !h.ready || !h.idle() || !h.fits(part.drawing.shapes.length)) return;
    const l = h.layout(), root = h.nextId();
    const ops = placePartOps(l, part, at ?? clear(l, h.viewMiddle(), sizeOf(part)), root);
    if (!ops.length || !h.commit(ops)) return;
    // Dropped somewhere: it is in view already, and the board stays under the hand.
    if (at) h.select([root]); else h.show([root]);
    h.say(`Copy of ${part.title} placed.`);
  };
  const edit = (part: Part) => {
    const h = live.current, home = part.home, l = h.layout();
    if (home && home.board === h.board) {
      if (l.doc.has(home.shape)) { h.show([home.shape]); return; }
      const copy = on.get(part.key)?.copies[0];
      if (copy) { h.show([copy]); h.tell(`The original of “${part.title}” is gone from this board. Choose “Make this the original” on a copy to change them all again.`); return; }
      if (h.readOnly) { h.tell(`The original of “${part.title}” is gone from this board.`); return; }
      renew(part);
      return;
    }
    if (home) h.openBoard(home); else renew(part);
  };
  /** An original again, for a part that has none: put on this board, in the middle. */
  const renew = (part: Part) => {
    const h = live.current, l = h.layout(), root = h.nextId(), ops = placePartOps(l, part, clear(l, h.viewMiddle(), sizeOf(part)), root);
    if (!h.fits(ops.length)) return;
    const pieces = ops.map((op): DocOp => op.op !== "create" ? op : { ...op, shape: { ...op.shape, piece: { of: (op.shape as { piece: { of: ShapeId } }).piece.of }, ...(op.id === root ? { part: { v: 1, key: part.key, name: part.title }, text: part.title } : {}) } as typeof op.shape });
    if (!h.commit(pieces)) return;
    h.show([root]);
    void lib.current.follow(part.key, { title: part.title, drawing: part.drawing, home: { board: h.board, shape: root }, uses: part.uses });
    h.done(`This is the original of “${part.title}” now. Its copies follow it.`);
  };
  const adopt = async (root: ShapeId, part: Part) => {
    const h = live.current;
    if (!(await lib.current.follow(part.key, { title: part.title, drawing: part.drawing, home: { board: h.board, shape: root }, uses: part.uses }))) { h.tell("That could not be changed just now. Try again."); return; }
    if (h.commit(adoptOps(h.layout(), root, part.title))) h.done(`This is the original of “${part.title}” now. The other copies follow it.`);
  };
  const detach = (root: ShapeId) => {
    const h = live.current, l = h.layout(), copy = isCopy(l.doc.get(root)), name = h.nameOf(root);
    if (h.commit(detachOps(l, root))) h.done(copy ? `“${name}” is detached. It no longer follows its original.` : `“${name}” is a plain frame now.`);
  };
  const reset = (root: ShapeId, ids: readonly ShapeId[]) => {
    const h = live.current, l = h.layout(), part = byKey.get(partOf(l.doc.get(root))?.key ?? "");
    if (h.commit(resetOps(l, ids, part?.drawing))) h.say(ids.length === 1 ? "Change reset to the original." : "Changes reset to the original.");
  };
  /** Stops listening for Undo on the part deleted last. */
  const undo = useRef<(() => void) | null>(null);
  useEffect(() => () => undo.current?.(), []);
  const remove = async (part: Part) => {
    const back = await lib.current.remove(part.key);
    if (!back) return;
    fresh.current.delete(part.key);
    undo.current?.();
    const off = mini.on("command", (c) => {
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== "Undo") return;
      over();
      quietly(back());
    });
    const late = setTimeout(() => over(), UNDO_MS + 50);
    const over = () => { off(); clearTimeout(late); if (undo.current === over) undo.current = null; };
    undo.current = over;
    try { mini.ui.toast(`Deleted “${part.title}” from Parts. Copies stay as they are.`, "Undo"); } catch { /* a host without toasts */ }
  };

  const acts = useRef({ ask, open: () => {}, detach: () => {}, reset: () => {}, edit: () => {} });
  acts.current = {
    ask, open: () => { o.setOpen(true); },
    detach: () => { if (here) detach(here.root); }, reset: () => { if (here?.copy) reset(here.root, changes.map((c) => c.id)); }, edit: () => { if (here?.part) edit(here.part); },
  };
  useEffect(() => {
    const can = (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx), l = () => live.current.layout();
    const copy = (ctx: CommandContext) => ctx.selection.length > 0 && ctx.selection.every((id) => ctx.doc.has(id) && copyAt(l(), id) !== null);
    const undo = [
      commands.register({ id: "part.make", label: "Make a part…", shortcut: "Mod+Alt+K", keywords: ["component", "symbol", "reusable", "library", "master", "reuse"], enabled: (ctx) => can(ctx) && ctx.selection.length > 0 && !copy(ctx), run: () => acts.current.ask() }),
      commands.register({ id: "part.edit", label: "Edit original", keywords: ["part", "component", "main", "master"], enabled: (ctx) => !ctx.presenting && copy(ctx), run: () => acts.current.edit() }),
      commands.register({ id: "part.reset", label: "Reset changes on this copy", keywords: ["part", "overrides", "component", "restore"], enabled: (ctx) => can(ctx) && copy(ctx), run: () => acts.current.reset() }),
      commands.register({ id: "part.detach", label: "Detach copy", keywords: ["part", "unlink", "component", "break link"], enabled: (ctx) => can(ctx) && copy(ctx), run: () => acts.current.detach() }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  const no = o.selection.length ? cannotMake(w, o.selection) : "nothing";
  const actsFor = here && { part: here.part, edit: () => here.part && edit(here.part), reset: (ids?: readonly ShapeId[]) => reset(here.root, ids ?? changes.map((c) => c.id)), detach: () => detach(here.root), adopt: () => { if (here.part) quietly(adopt(here.root, here.part)); }, place: () => { if (here.part) place(here.part); }, pick: (id: ShapeId) => o.show([id]) };
  return {
    row: canEdit && o.selection.length > 0 && no === null ? { label: "Make a part…", icon: "puzzle", keys: "Mod+Alt+K", seldom: 0.5, run: ask } : null,
    make: ask,
    touched: () => { mine.current = Date.now(); },
    dialog: asking && <MakePartDialog given={asking.given} drawing={asking.taken.drawing} shapes={asking.shapes} left={asking.taken.left} large={partTooLarge(asking.taken.drawing)} wrap={!(asking.ids.length === 1 && isBox(w.doc.get(asking.ids[0] as ShapeId)) && w.doc.get(asking.ids[0] as ShapeId)?.kind === "frame")}
      store={store} busy={busy} palette={o.palette} onMake={(t) => void make(t.slice(0, TITLE_MAX))} onClose={() => { setAsking(null); o.focus(); }} />,
    panel: <PartsPanel open={o.open} store={store} canEdit={canEdit} canMake={canEdit && no === null} palette={o.palette} counts={count} here={here} changes={changes} acts={actsFor} nameOf={o.nameOf} boardName={o.boardName} board={o.board}
      onMake={ask} onPlace={place} onEdit={edit} onRename={(p, t) => quietly(store.rename(p.key, t))} onRemove={(p) => quietly(remove(p))} toBoard={o.toBoard} onClose={() => { o.setOpen(false); o.focus(); }} />,
    bar: here && !o.hidden && !o.editing && <PartBar key={here.root} here={here} changes={changes.length} name={o.nameOf(here.root)} copies={(on.get(here.key)?.copies.length ?? 0) - (here.copy ? 1 : 0)} known={store.state === "ready"} canEdit={canEdit} acts={actsFor}
      box={w.off.has(here.root) ? undefined : w.bounds(here.root)} vp={o.vp} stage={o.stage} openPanel={() => o.setOpen(true)} />,
  };
}

/** What a new part would hold, read off the board as the edit would leave it. */
function draft(l: Layout, ops: DocOp[], root: ShapeId): TakenPart | null {
  const { doc } = transact(l.doc, ops);
  return takePart({ doc, tree: buildTree(doc) }, root);
}

const sizeOf = (part: Part): { w: number; h: number } => { const top = part.doc.get(part.drawing.top); return isBox(top) ? top : { w: 0, h: 0 }; };

/** The middle for something of this size nearest to `at` where it covers nothing at the top of the board: there, or right beside, above or under a shape. */
export function clear(l: Layout, at: Pt, { w, h }: { w: number; h: number }): Pt {
  const GAP = 24, taken = (l.tree.children.get("root") ?? []).flatMap((id): Rect[] => { const b = isBox(l.doc.get(id)) ? l.bounds(id) : undefined; return b ? [b] : []; });
  const free = (c: Pt) => !taken.some((r) => c.x - w / 2 < r.x + r.w + GAP && c.x + w / 2 > r.x - GAP && c.y - h / 2 < r.y + r.h + GAP && c.y + h / 2 > r.y - GAP);
  // A window is wider than it is high, so beside comes before under.
  const far = (c: Pt) => Math.hypot((c.x - at.x) * 0.6, c.y - at.y);
  const beside = taken.flatMap((r): Pt[] => [{ x: r.x + r.w + GAP + w / 2, y: at.y }, { x: at.x, y: r.y + r.h + GAP + h / 2 }, { x: r.x - GAP - w / 2, y: at.y }, { x: at.x, y: r.y - GAP - h / 2 }]);
  return [at, ...beside.sort((a, b) => far(a) - far(b))].find(free) ?? at;
}
