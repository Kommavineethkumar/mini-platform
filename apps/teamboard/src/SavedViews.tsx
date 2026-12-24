// Your own views of the board (Labs): the list as kept on this device, the row of chips under the toolbar, "Save this view" in
// Filters, and the way back from a change. What a view holds and shows is in savedViews.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { KvStore } from "./personal";
import { NAME_MAX, VIEWS_MAX, VIEWS_SHOWN, cleanName, goneWords, moveView, parseViews, resolveView, sameState, splitViews, suggestName, tidy, viewTasks, withView, withoutView, worthSaving } from "./savedViews";
import type { SavedView, ViewBoard, ViewState } from "./savedViews";
import "./savedViews.css";

const UNDO_MS = 8_000;
/** Room for about this much of the row for each chip. */
const CHIP_PX = 150;
type Change = (views: readonly SavedView[]) => SavedView[];
interface Resolved { view: SavedView; state: ViewState; gone: string[]; count: number }

export interface SavedViewsInput {
  on: boolean; store: KvStore; storeKey: string;
  /** What is on screen, and what the board has. Null until the board was read. */
  now: ViewState; board: ViewBoard | null;
  /** Shows a view. */
  apply: (state: ViewState) => void;
  /** Everything again: in the view and the sort the board had before a saved view was pressed. */
  reset: () => void;
  say: (words: string) => void; onUnsaved: () => void;
}
export interface SavedViewsState extends SavedViewsInput {
  /** Null while the lab is off or the views were not read yet. */
  list: Resolved[] | null;
  /** The view that was pressed last, while something of it is still on. */
  current: string | null;
  /** A view was pressed or saved here, and something of it is still on. */
  pressed: boolean;
  /** Whether what is on screen is that view, whole. */
  whole: boolean;
  press: (id: string) => void;
  save: (name: string) => void;
  change: (words: string, run: Change, back: Change) => void;
  undo: { words: string; at: number } | null;
  takeBack: () => void;
  /** What the keyboard goes to once a change is drawn. */
  goTo: { current: string | null };
}

export function useSavedViews(p: SavedViewsInput): SavedViewsState {
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ words: string; back: Change; at: number } | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    setViews(null); setPressed(null); setUndo(null);
    if (!p.on) return;
    let live = true;
    p.store.get(p.storeKey).then((raw) => { if (live) setViews(parseViews(raw)); }, () => { if (live) setViews([]); });
    return () => { live = false; };
  }, [p.on, p.store, p.storeKey]);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), Math.max(0, undo.at + UNDO_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [undo]);

  const { board } = p;
  const list = useMemo(() => (views && board ? views.map((view) => { const r = resolveView(view.state, board); return { view, ...r, count: viewTasks(r.state, board).length }; }) : null), [views, board]);
  const same = list?.find((r) => r.view.id === pressed && sameState(r.state, p.now)) ?? list?.find((r) => sameState(r.state, p.now) && worthSaving(r.state));
  const current = same?.view.id ?? (list?.some((r) => r.view.id === pressed) ? pressed : null);
  // Everything is cleared: the view that was changed on the way is off as well.
  const off = pressed !== null && !same && !worthSaving(p.now);
  useEffect(() => { if (off) setPressed(null); }, [off]);

  const write = (run: Change) => {
    setViews((v) => (v ? run(v) : v));
    // Another window may have changed another view: the change is made to what is stored now.
    const { store, storeKey } = p;
    saving.current = saving.current.then(async () => { await store.set(storeKey, { v: 1, views: run(parseViews(await store.get(storeKey))) }); }).catch(p.onUnsaved);
  };
  const change = (words: string, run: Change, back: Change) => { write(run); setUndo({ words, back, at: Date.now() }); p.say(`${words}. Press Z to undo.`); };
  return {
    ...p, list, current: off ? null : current, pressed: pressed !== null && !off && !!list?.some((r) => r.view.id === pressed), whole: !!same, goTo, undo, change,
    press: (id) => {
      const r = list?.find((x) => x.view.id === id);
      if (!r) return;
      if (same === r) { setPressed(null); p.reset(); p.say(`${r.view.name} is off. Everything is shown.`); return; }
      setPressed(id);
      p.apply(r.state);
      p.say(`${r.view.name}, ${r.count} ${r.count === 1 ? "task" : "tasks"}${r.gone.length ? `. ${goneWords(r.gone)}` : ""}`);
    },
    save: (name) => {
      const taken = new Set((views ?? []).map((v) => v.id));
      let id = `v${Date.now().toString(36)}`;
      while (taken.has(id)) id += "x";
      const view: SavedView = { id, name, state: tidy(p.now) };
      goTo.current = id;
      setPressed(id);
      change(`Saved ${name}`, (v) => withView(v, view), (v) => withoutView(v, id));
    },
    takeBack: () => {
      if (!undo) return;
      setUndo(null);
      write(undo.back);
      p.say(`Undone: ${undo.words}`);
    },
  };
}

/** A name being typed: Enter keeps it, Escape leaves it as it was. */
function NameField({ label, start, taken, onKeep, onLeave }: { label: string; start: string; taken: readonly string[]; onKeep: (name: string) => void; onLeave: () => void }) {
  const [name, setName] = useState(start);
  const input = useRef<HTMLInputElement>(null);
  // Before the next key can come.
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const clean = cleanName(name), used = clean.toLowerCase() !== start.toLowerCase() && taken.some((t) => t.toLowerCase() === clean.toLowerCase());
  return (
    <form class="sv-name mini-settle-sm" onSubmit={(e) => { e.preventDefault(); if (clean && !used) onKeep(clean); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onLeave(); } }}>
      <input ref={input} class="inp sm" aria-label={label} value={name} maxLength={NAME_MAX} aria-invalid={used} aria-describedby={used ? "sv-used" : undefined} onInput={(e) => setName(e.currentTarget.value)} />
      <Button size="sm" type="submit" disabled={!clean || used}>Save</Button>
      <Button size="sm" kind="ghost" onClick={onLeave}>Cancel</Button>
      {used && <span id="sv-used" class="sv-used" role="alert">You have a view with this name.</span>}
    </form>
  );
}

/** At the end of Filters, while something is on that no saved view stands for. */
export function SaveView({ saved, onSaved }: { saved: SavedViewsState; onSaved: () => void }) {
  const [naming, setNaming] = useState(false);
  const opener = useRef<HTMLSpanElement>(null);
  const offered = !!saved.list && worthSaving(saved.now) && !saved.whole;
  useEffect(() => { if (!offered) setNaming(false); }, [offered]);
  if (!offered || !saved.list) return null;
  const names = saved.list.map((r) => r.view.name);
  if (saved.list.length >= VIEWS_MAX) return <span class="sv-full muted">You have {VIEWS_MAX} views. Delete one to save another.</span>;
  const leave = () => { setNaming(false); window.setTimeout(() => opener.current?.querySelector("button")?.focus(), 0); };
  return naming
    ? <NameField label="Name of this view" start={suggestName(saved.now, names)} taken={names} onKeep={(name) => { setNaming(false); saved.save(name); onSaved(); }} onLeave={leave} />
    : <span ref={opener} class="sv-save"><Button size="sm" kind="ghost" icon="bookmark" onClick={() => setNaming(true)}>Save this view</Button></span>;
}

const at = (el: Element, width: number) => { const r = el.getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), y: r.bottom + 4 }; };

/** The row under the toolbar. */
export function SavedViewsRow({ saved }: { saved: SavedViewsState }) {
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(VIEWS_SHOWN);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [rest, setRest] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const { list, current, whole, goTo } = saved, there = !!list?.length;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (el.clientWidth) setRoom(Math.max(1, Math.min(VIEWS_SHOWN, Math.floor((el.clientWidth - 60) / CHIP_PX)))); };
    const ro = new ResizeObserver(measure);
    measure(); ro.observe(el);
    return () => ro.disconnect();
  }, [there]);
  // The menu of any view also opens with a right click, or the menu key, on its chip.
  useEffect(() => {
    const el = row.current;
    const onMenu = (e: MouseEvent) => {
      const one = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-view]") : null, id = one?.dataset.view;
      if (!one || !id) return;
      e.preventDefault();
      setMenu({ id, ...at(one, 240) });
    };
    el?.addEventListener("contextmenu", onMenu);
    return () => el?.removeEventListener("contextmenu", onMenu);
  }, [there]);
  useLayoutEffect(() => {
    const id = goTo.current, el = row.current;
    if (!id || !el) return;
    const chip = [...el.querySelectorAll<HTMLElement>("[data-view]")].find((n) => n.dataset.view === id)?.querySelector<HTMLElement>("button");
    if (!chip) return;
    goTo.current = null;
    chip.focus();
  });
  if (!list?.length) return null;
  const { shown, more } = splitViews(list.map((r) => r.view), room, current);
  const of = (id: string) => list.find((r) => r.view.id === id);
  const open = menu ? of(menu.id) : undefined, i = open ? list.indexOf(open) : -1;
  const act = (run: () => void) => { setMenu(null); run(); };
  const now = tidy(saved.now), on = current ? of(current) : undefined;
  const replace = (r: Resolved, next: SavedView, words: string) => { goTo.current = r.view.id; saved.change(words, (v) => (v.some((x) => x.id === next.id) ? withView(v, next) : [...v]), (v) => (v.some((x) => x.id === next.id) ? withView(v, r.view) : [...v])); };
  const move = (r: Resolved, by: 1 | -1) => { goTo.current = r.view.id; saved.change(`Moved ${r.view.name} ${by < 0 ? "left" : "right"}`, (v) => moveView(v, r.view.id, by), (v) => moveView(v, r.view.id, by < 0 ? 1 : -1)); };
  const remove = (r: Resolved) => {
    const from = list.indexOf(r);
    goTo.current = (list[from + 1] ?? list[from - 1])?.view.id ?? null;
    saved.change(`Deleted ${r.view.name}`, (v) => withoutView(v, r.view.id), (v) => { const out = withoutView(v, r.view.id); out.splice(Math.min(from, out.length), 0, r.view); return out; });
  };
  return (
    <>
      <div ref={row}><ChipGroup label="Your views" class="sv">
        {shown.map((v) => {
          const r = of(v.id), mine = v.id === current;
          if (!r) return null;
          if (renaming === v.id) return <NameField key={v.id} label={`Name of ${v.name}`} start={v.name} taken={list.map((x) => x.view.name)}
            onKeep={(name) => { setRenaming(null); goTo.current = v.id; if (name !== v.name) replace(r, { ...v, name }, `Renamed ${v.name} to ${name}`); }} onLeave={() => { goTo.current = v.id; setRenaming(null); }} />;
          return (
            <span key={v.id} class="sv-one" data-view={v.id}>
              <Chip pressed={mine && whole} icon={r.gone.length ? "warn" : undefined} count={r.count} title={r.gone.length ? goneWords(r.gone) : v.name} onClick={() => saved.press(v.id)}>
                {v.name}{mine && !whole && <span class="sv-changed"> · changed</span>}
              </Chip>
              {mine && <IconButton icon="more" size={14} label={`Options for ${v.name}`} haspopup="menu" expanded={menu?.id === v.id} onClick={(e) => { const p = at(e.currentTarget as HTMLElement, 240); setMenu((m) => (m ? null : { id: v.id, ...p })); }} />}
            </span>
          );
        })}
        {more.length > 0 && <Button size="sm" kind="ghost" haspopup="menu" expanded={!!rest} label={`More views, ${more.length}`} onClick={(e) => { const p = at(e.currentTarget as HTMLElement, 240); setRest((r) => (r ? null : p)); }}>More · {more.length}</Button>}
      </ChipGroup></div>
      {on && whole && on.gone.length > 0 && (
        <p class="sv-gone"><Icon name="warn" size={13} /><span>{goneWords(on.gone)}</span>
          <Button size="sm" kind="ghost" onClick={() => replace(on, { ...on.view, state: on.state }, `Updated ${on.view.name}`)}>Update the view</Button></p>
      )}
      {rest && more.length > 0 && (
        <Popover x={rest.x} y={rest.y} width={240} label="More views" onClose={() => setRest(null)}>
          {more.map((v) => <MenuItem key={v.id} icon={of(v.id)?.gone.length ? "warn" : "bookmark"} sub={String(of(v.id)?.count ?? 0)} onClick={() => { setRest(null); goTo.current = v.id; saved.press(v.id); }}>{v.name}</MenuItem>)}
        </Popover>
      )}
      {menu && open && (
        <Popover x={menu.x} y={menu.y} width={240} label={`Options for ${open.view.name}`} onClose={() => setMenu(null)}>
          {!sameState(open.view.state, now) && worthSaving(now) && <MenuItem icon="update" onClick={() => act(() => { replace(open, { ...open.view, state: now }, `Updated ${open.view.name}`); })}>Update to what is on screen</MenuItem>}
          <MenuItem icon="edit" onClick={() => act(() => setRenaming(open.view.id))}>Rename</MenuItem>
          {i > 0 && <MenuItem icon="left" onClick={() => act(() => move(open, -1))}>Move left</MenuItem>}
          {i < list.length - 1 && <MenuItem icon="right" onClick={() => act(() => move(open, 1))}>Move right</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => act(() => remove(open))}>Delete</MenuItem>
        </Popover>
      )}
    </>
  );
}
