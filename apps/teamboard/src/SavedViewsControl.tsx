// The views a board keeps, on screen (savedViews.ts): one control at the end of the filters row. With none kept yet it is "Save this
// view…", and only while something is filtered or grouped; else it names the list, or the view that is on and whether the board was
// changed since. Its menu opens a view and, for whoever may edit, saves, names and removes one.
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, MenuItem, MenuSep, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Ctx } from "./core";
import { NAME_MAX, cleanName, goneWords, isPlain, nameTaken, readView, showingKey, takeView, viewWords, type BoardFacts, type SavedView, type Showing } from "./savedViews";
import { useViewStore, type TakeBack } from "./useSavedViews";
import "./savedViews.css";

const UNDO_MS = 10_000;
/** Rows before "More views…". */
const ROWS = 6;

/** Says what was done with an Undo beside it, for as long as the message stays. A second one takes its place. */
function useTakeBack(): (text: string, back: TakeBack) => void {
  const last = useRef<(() => void) | null>(null);
  useEffect(() => () => last.current?.(), []);
  return useCallback((text, back) => {
    last.current?.();
    const off = mini.on("command", (c) => {
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== "Undo") return;
      over();
      void back();
    });
    const late = setTimeout(() => over(), UNDO_MS);
    const over = () => { off(); clearTimeout(late); if (last.current === over) last.current = null; };
    last.current = over;
    mini.ui.toast(text, "Undo");
  }, []);
}

function NameDialog({ title, sub, keeps, given, button, taken, onName, onClose }: { title: string; sub: string; keeps?: { shows: string; own: string }; given: string; button: string; taken: (name: string) => boolean; onName: (name: string) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(given), [busy, setBusy] = useState(false);
  const clean = cleanName(name), used = !busy && !!clean && taken(clean);
  const go = async () => {
    if (busy || !clean || used) return;
    setBusy(true);
    if (await onName(clean)) onClose(); else setBusy(false);
  };
  return (
    <Dialog title={title} sub={sub} width={400} onClose={onClose} first="input"
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !clean || used} onClick={() => void go()}>{button}</Button></>}>
      <Field label="Name" value={name} placeholder="Weekly review" error={used ? "There is a view with this name. Choose another." : undefined} onInput={(t) => setName(t.slice(0, NAME_MAX))} onEnter={() => void go()} />
      {keeps && <p class="sv-keeps">{keeps.shows}</p>}
      {keeps?.own && <p class="sv-keeps muted">{keeps.own}</p>}
    </Dialog>
  );
}

export interface SavedViewsUi {
  /** A view is on, so the filters stay in sight. */
  on: boolean;
  /** The board shows everything again. */
  leave: () => void;
  /** For the end of the filters row. */
  control: JSX.Element | null;
}

export function useSavedViews(o: {
  /** The filters are on screen. */
  wanted: boolean;
  ctx: Ctx; personal: boolean; canWrite: boolean;
  /** What the board shows now. */
  now: Showing; facts: BoardFacts;
  /** Filters that are on and are this person's alone, by name: a view does not keep them. */
  own: readonly string[];
  show: (s: Showing) => void;
}): SavedViewsUi {
  const team = !o.personal, store = useViewStore({ on: o.wanted, ctx: o.ctx, personal: o.personal, canWrite: o.canWrite });
  const [open, setOpen] = useState<{ view: SavedView; as: string; gone: string[] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [all, setAll] = useState(false);
  const [asking, setAsking] = useState<"save" | "rename" | null>(null);
  const takeBack = useTakeBack();
  const plain = isPlain(o.now), now = useMemo(() => showingKey(o.now), [o.now]);
  const view = open && store.list.find((v) => v.id === open.view.id);
  const changed = !!open && now !== open.as;
  /** Somebody saved something else under it since this person opened it. */
  const newer = !!open && !!view && view.at !== open.view.at;
  const leave = () => setOpen(null);
  // Every filter was taken off by hand: that is no view any more.
  useEffect(() => { if (open && changed && plain) leave(); }, [open, changed, plain]);

  const show = (v: SavedView) => {
    const { showing, gone } = readView(v.shows, o.facts);
    o.show(showing);
    setOpen({ view: v, as: showingKey(showing), gone });
  };
  const everyone = team ? " for everyone on this board" : "";
  const save = async (name: string) => {
    const v = await store.save(name, takeView(o.now, o.facts));
    if (v) { setOpen({ view: v, as: now, gone: [] }); mini.ui.toast(`Saved “${v.name}”${everyone}`); }
    return !!v;
  };
  const update = async (was: NonNullable<typeof open>) => {
    const done = await store.update(was.view, takeView(o.now, o.facts));
    if (!done) return;
    setOpen({ view: done.now, as: now, gone: [] });
    takeBack(`Saved changes to “${done.now.name}”${everyone}`, async () => {
      if (!(await done.back())) return false;
      setOpen((at) => (at?.view.at === done.now.at && at.view.id === done.now.id ? was : at));
      return true;
    });
  };
  const rename = async (v: SavedView, name: string) => {
    if (name === v.name) return true;
    const back = await store.rename(v.id, name);
    if (back) takeBack(`Renamed “${v.name}” to “${name}”`, back);
    return !!back;
  };
  const remove = async (v: SavedView) => {
    const back = await store.remove(v.id);
    if (back) takeBack(`Removed “${v.name}”${everyone}`, back);
  };

  const shut = () => { setMenu(null); setAll(false); }, then = (what: () => void) => () => { shut(); what(); };
  const { list, mayWrite } = store, may = mayWrite && !plain;
  if (!list.length && !may) return { on: false, leave, control: null };
  const rows = all || list.length <= ROWS + 1 ? list : list.filter((v, i) => i < ROWS || v.id === view?.id);
  const state = !view ? "" : changed ? "changed" : newer ? "updated" : "", missing = view && open ? goneWords(open.gone) : "";
  const control = (
    <span class="sv">
      {list.length ? (
        <Button size="sm" kind={view ? undefined : "ghost"} icon="bookmark" haspopup="menu" expanded={!!menu} label={view ? `Saved view: ${view.name}${state ? `, ${state}` : ""}` : "Saved views"} title={view ? viewWords(view.shows, team, o.facts) : undefined}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { x: Math.max(8, Math.min(r.left, innerWidth - 288)), y: r.bottom + 4 })); }}>
          <span class="sv-name">{view ? view.name : "Saved views"}</span>{state && <span class="sv-state">· {state}</span>}
        </Button>
      ) : <Button size="sm" kind="ghost" icon="bookmark" onClick={() => setAsking("save")}>Save this view…</Button>}
      {missing && <span class="sv-gone muted" role="status">{missing}</span>}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={280} label="Saved views" onClose={shut}>
          {rows.map((v) => <MenuItem key={v.id} check={v.id === view?.id} sub={viewWords(v.shows, team, o.facts)} onClick={then(() => show(v))}>{v.name}</MenuItem>)}
          {rows.length < list.length && <MenuItem icon="more" onClick={() => setAll(true)}>More views…</MenuItem>}
          {(may || (mayWrite && view)) && <MenuSep />}
          {may && view && open && (changed || open.gone.length > 0) && <MenuItem icon="check" onClick={then(() => void update(open))}>Save changes</MenuItem>}
          {may && (!view || changed) && <MenuItem icon="plus" onClick={then(() => setAsking("save"))}>{view ? "Save as a new view…" : "Save this view…"}</MenuItem>}
          {mayWrite && view && <MenuItem icon="edit" onClick={then(() => setAsking("rename"))}>Rename…</MenuItem>}
          {mayWrite && view && <MenuItem icon="trash" danger onClick={then(() => void remove(view))}>{team ? "Remove for everyone" : "Remove"}</MenuItem>}
        </Popover>
      )}
      {asking === "save" && may && <NameDialog title="Save this view" sub={team ? "Everyone on this board can open it." : "Open it again with one press."} given="" button="Save view" taken={(n) => nameTaken(n, list)} onName={save} onClose={() => setAsking(null)}
        keeps={{ shows: `It shows: ${viewWords(takeView(o.now, o.facts), team)}`, own: o.own.length ? `Not kept, because only you have it: ${o.own.join(", ")}.` : "" }} />}
      {asking === "rename" && view && mayWrite && <NameDialog title="Rename this view" sub={team ? "The name changes for everyone." : "Only the name changes."} given={view.name} button="Rename" taken={(n) => nameTaken(n, list, view.id)} onName={(n) => rename(view, n)} onClose={() => setAsking(null)} />}
    </span>
  );
  return { on: !!view, leave, control };
}
