// A team's own layouts on screen (teamLayouts.ts): "Save as a team layout…" for a selection with its small dialog, and the list under
// the built-in ones in "Start from a layout…", where one is placed, named or removed. In a personal workspace they are the person's.
//
// Sticky notes are kept empty unless the person asks for their words: a layout is for starting again, and what people wrote on last
// month's notes would otherwise turn up on somebody else's board. Names of frames, headings and other words stay.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ago, Button, Checkbox, Dialog, Field, IconButton, MenuItem, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ContextRow } from "./BoardContextMenu";
import { cleanTitle, TITLE_MAX, UNDO_MS } from "./boards";
import type { CopiedShapes } from "./boardClipboard";
import { commands } from "./commands";
import { textOf, type Doc, type ShapeId } from "./model";
import { LAYOUT_NOTHING, layoutSketch, leftWords, takeLayout, tooLarge, tooLargeWords, type Taken, type TeamLayout } from "./teamLayouts";
import type { LayoutsStore } from "./useTeamLayouts";

const SKETCH_W = 82, SKETCH_H = 50;
/** Layouts shown before "Show all". */
export const LAYOUTS_SHOWN = 6;

function LayoutSketch({ drawing }: { drawing: CopiedShapes }) {
  const parts = useMemo(() => layoutSketch(drawing, SKETCH_W, SKETCH_H), [drawing]);
  return (
    <svg class="starter-sketch" viewBox={`0 0 ${SKETCH_W} ${SKETCH_H}`} width={SKETCH_W} height={SKETCH_H} aria-hidden="true" focusable="false">
      {parts.map((p) => (p.as === "arrow" ? <path key={p.id} class="sk-arrow" d={p.d} /> : <rect key={p.id} class={`sk-${p.as}`} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r} />))}
    </svg>
  );
}

const saveLabel = (team: boolean) => (team ? "Save as a team layout…" : "Save as a layout…");
const listName = (team: boolean) => (team ? "Your team’s layouts" : "Your layouts");

interface Asking { given: string; empty: Taken; words: Taken }

function SaveLayoutDialog({ ask, team, where, busy, failed, onSave, onClose }: { ask: Asking; team: boolean; where: string; busy: boolean; failed: boolean; onSave: (title: string, taken: Taken) => void; onClose: () => void }) {
  const [title, setTitle] = useState(ask.given);
  const [words, setWords] = useState(false);
  const taken = words ? ask.words : ask.empty, large = tooLarge(taken.drawing);
  const drawing = useMemo(() => ({ doc: new Map(taken.drawing.shapes), top: taken.drawing.top }), [taken]);
  const name = cleanTitle(title), save = () => { if (!busy && !large && name) onSave(name, taken); };
  return (
    <Dialog title={team ? "Save as a team layout" : "Save as a layout"} sub={team ? `Everyone in ${where} can start from it on any board.` : "Start from it on any board. Only you see it."} width={400} onClose={onClose} first="input" class="canvas-save-layout"
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || large || !name} onClick={save}>Save layout</Button></>}>
      <Field label="Name" value={title} placeholder="Weekly review" onInput={(t) => setTitle(t.slice(0, TITLE_MAX))} onEnter={save} />
      <div class="save-layout-what">
        <span class="save-layout-sketch"><LayoutSketch drawing={drawing} /></span>
        <p class="save-layout-note">{ask.words.worded > 0 && !words ? "Sticky notes are saved empty. Frame names, headings and other words stay." : "The shapes are saved with their words. Comments, votes and tasks are not."}</p>
      </div>
      {ask.words.worded > 0 && <Checkbox checked={words} onChange={setWords} label="Keep the words on sticky notes" />}
      {taken.left > 0 && <p class="save-layout-note">{leftWords(taken.left)}</p>}
      {large && <p class="save-layout-note" role="alert">{tooLargeWords(words && !tooLarge(ask.empty.drawing))}</p>}
      {failed && <p class="save-layout-note" role="alert">{listName(team)} could not be read here, so nothing can be saved now.</p>}
    </Dialog>
  );
}

function RenameField({ was, onDone }: { was: string; onDone: (title: string | null, /** Ended from the keyboard: the row takes it back. */ back: boolean) => void }) {
  const field = useRef<HTMLInputElement>(null), ended = useRef(false);
  useEffect(() => { field.current?.focus(); }, []);
  const end = (keep: boolean, back: boolean) => { if (!ended.current) { ended.current = true; onDone(keep ? field.current?.value ?? null : null, back); } };
  return (
    <input ref={field} class="inp layout-rename" aria-label="Layout name" defaultValue={was} maxLength={TITLE_MAX} onBlur={() => end(true, false)}
      onKeyDown={(e) => { if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return; e.preventDefault(); e.stopPropagation(); end(e.key === "Enter", true); }} />
  );
}

/** The ones with all of these words in their name. */
const named = (list: readonly TeamLayout[], query: string): readonly TeamLayout[] => { const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean); return words.length ? list.filter((l) => words.every((w) => l.title.toLowerCase().includes(w))) : list; };

/** The list beside the built-in layouts. */
function LayoutList({ store, query = "", alone = true, onPlace, onRename, onRemove }: { store: LayoutsStore; /** Only the ones with these words in their name. */ query?: string; /** They are all that shows: then it says so when there are none. */ alone?: boolean; onPlace: (l: TeamLayout) => void; onRename: (id: string, title: string) => void; onRemove: (l: TeamLayout) => void }) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; of: TeamLayout } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const list = useRef<HTMLElement>(null);
  const { team } = store, words = query.trim(), found = named(store.list, words);
  const shown = all ? found : found.slice(0, LAYOUTS_SHOWN);
  const back = (id: string) => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-layout="${id}"]`)?.focus());
  // The row that had the keyboard was removed: the first one takes it, or the list itself, so it does not fall out of the dialog.
  const count = useRef(store.list.length);
  useEffect(() => {
    const fewer = store.list.length < count.current;
    count.current = store.list.length;
    if (fewer && !naming && (!document.activeElement || document.activeElement === document.body)) (list.current?.querySelector<HTMLElement>(".layout-pick") ?? list.current)?.focus();
  }, [store.list.length]);
  const by = (l: TeamLayout) => (team ? `${l.by.id === store.me ? "You" : l.by.name.trim() || "Someone"} · ${ago(l.at)}` : ago(l.at));
  if (store.state === "failed") return <p class="layouts-note">{listName(team)} could not be read here.</p>;
  if (store.state === "ready" && !store.list.length && !store.mayWrite) return null;
  if (words.length && !found.length) return alone ? <p class="layouts-note">None of them has these words in its name.</p> : null;
  return (
    <section ref={list} class="layouts" tabIndex={-1} aria-label={listName(team)}>
      <h3 class="layouts-title">{listName(team)}</h3>
      {store.state === "waiting" ? <p class="layouts-note" role="status">Looking for them…</p> : !store.list.length ? <p class="layouts-note">None yet. Select a frame, then choose “{saveLabel(team)}” under More in its right-click menu.</p> : (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="layouts-list" role="list">
          {shown.map((l) => (
            <li key={l.id} class="layout-row">
              {naming === l.id ? <RenameField was={l.title} onDone={(t, keys) => { setNaming(null); if (keys) back(l.id); if (t !== null) onRename(l.id, t); }} /> : (
                <button type="button" class="layout-pick" data-layout={l.id} onClick={() => onPlace(l)}>
                  <LayoutSketch drawing={l.drawing} />
                  <span class="layout-words"><span class="layout-name" title={l.title}>{l.title}</span><span class="layout-by">{by(l)}</span></span>
                </button>
              )}
              {store.mayWrite && naming !== l.id && <IconButton icon="more" label={`More for ${l.title}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 200, y: r.bottom + 4, of: l }); }} />}
            </li>
          ))}
        </ul>
      )}
      {!all && found.length > LAYOUTS_SHOWN && <Button kind="ghost" size="sm" onClick={() => setAll(true)}>Show all {String(found.length)}</Button>}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label={`More for ${menu.of.title}`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setNaming(menu.of.id); }}>Rename</MenuItem>
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); onRemove(menu.of); }}>{team ? "Remove for everyone" : "Remove"}</MenuItem>
        </Popover>
      )}
    </section>
  );
}

export interface TeamLayouts {
  /** "Save as a team layout…" in the menu of the selected shapes; null where this person may not. */
  row: ContextRow | null;
  /** The dialog that names a new one, while it is open. */
  dialog: JSX.Element | null;
  /** The list, for "Start from a layout…"; `close` shuts that dialog. */
  list: (close: () => void) => { name: string; count: number; offered: boolean; found(query: string): number; list(query: string, alone: boolean): JSX.Element };
  /** On an empty board: opens them, once there are some. */
  start: { label: string; open: () => void } | null;
}

export function useLayoutParts(o: {
  store: LayoutsStore;
  /** The shapes picked now, on the board as it is now. */
  picked: () => { doc: Doc; ids: readonly ShapeId[] };
  /** This board can be changed. */
  canEdit: boolean;
  place(l: TeamLayout): void;
  openPicker(): void;
  /** The dialog is open, or not: the list is read while it is. */
  onAsking(on: boolean): void;
  tell(text: string): void; done(text: string): void; explain(e: unknown): string;
}): TeamLayouts {
  const { store } = o;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(o);
  live.current = o;
  /** Stops listening for Undo on what was removed last. */
  const undo = useRef<(() => void) | null>(null);
  const quietly = (p: Promise<unknown>) => { p.catch((e) => live.current.tell(live.current.explain(e))); };
  useEffect(() => () => undo.current?.(), []);
  const close = () => { setAsking(null); o.onAsking(false); };
  const ask = () => {
    const { doc, ids } = live.current.picked();
    const empty = takeLayout(doc, ids, false), words = takeLayout(doc, ids, true), one = ids.length === 1 && ids[0] ? doc.get(ids[0]) : undefined;
    if (!empty || !words) { live.current.tell(LAYOUT_NOTHING); return; }
    setAsking({ given: one?.kind === "frame" ? cleanTitle(textOf(one) ?? "") : "", empty, words });
    live.current.onAsking(true);
  };
  const save = async (title: string, taken: Taken) => {
    setBusy(true);
    try {
      if (await store.save(title, taken.drawing)) { close(); o.done(`Saved “${title}”. Find it under Start from a layout.`); }
    } catch (e) { o.tell(o.explain(e)); } finally { setBusy(false); }
  };
  const remove = async (l: TeamLayout) => {
    const back = await store.remove(l.id);
    if (!back) return;
    undo.current?.();
    const off = mini.on("command", (c) => {
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== "Undo") return;
      over();
      quietly(back());
    });
    const late = setTimeout(() => over(), UNDO_MS + 50);
    const over = () => { off(); clearTimeout(late); if (undo.current === over) undo.current = null; };
    undo.current = over;
    try { mini.ui.toast(store.team ? `Removed “${l.title}” for everyone` : `Removed “${l.title}”`, "Undo"); } catch { /* a host without toasts */ }
  };
  const can = o.canEdit && store.mayWrite, askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => (can ? commands.register({
    id: "layout.save", label: saveLabel(store.team), keywords: ["template", "starter", "share", "keep", "reuse"],
    enabled: (ctx) => !ctx.presenting && ctx.selection.length > 0, run: () => askRef.current(),
  }) : undefined), [can, store.team]);
  return {
    row: can ? { label: saveLabel(store.team), icon: "grid", run: ask } : null,
    dialog: asking && can ? <SaveLayoutDialog ask={asking} team={store.team} where={store.where} busy={busy || store.state !== "ready"} failed={store.state === "failed"} onSave={(t, d) => void save(t, d)} onClose={close} /> : null,
    list: (shut) => ({ name: listName(store.team), count: store.list.length, offered: store.list.length > 0 || store.mayWrite || store.state === "failed", found: (query) => named(store.list, query).length, list: (query, alone) => <LayoutList store={store} query={query} alone={alone} onPlace={(l) => { shut(); o.place(l); }} onRename={(id, t) => quietly(store.rename(id, t))} onRemove={(l) => quietly(remove(l))} /> }),
    start: store.list.length ? { label: `${listName(store.team)}…`, open: o.openPicker } : null,
  };
}
