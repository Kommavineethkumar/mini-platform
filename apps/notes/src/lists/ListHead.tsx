// Over the notes list: which kept list is on and what can be done with it; under the filters, the quiet row that clears them,
// narrows them by another tag, or keeps them as a list; and what stands in for the rows when a kept list finds nothing.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import { listIcon, type KeptList, type Look } from "./model";
import type { ListActs, Said } from "./useLists";

/** A tag and how many of the notes that are showing have it. */
interface TagUse { tag: string; count: number }
const NAMES_IN_MENU = 9;
const under = (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: b.left, y: b.bottom + 4 }; };

function NameField({ name, onDone }: { name: string; onDone: (name: string | null, byKey: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  const end = (v: string | null, byKey: boolean) => { if (!over.current) { over.current = true; onDone(v, byKey); } };
  useLayoutEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <input ref={ref} class="inp kept-name" type="text" aria-label="Name of this list" defaultValue={name} maxLength={60} onBlur={(e) => end(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") { e.preventDefault(); end(e.currentTarget.value, true); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(null, true); }
      }} />
  );
}

/** How many notes the list that is on has, and its menu: beside its name, wherever that stands. */
export function ListMore({ list, count, setNaming, acts }: { list: KeptList; count: number | undefined; setNaming: (on: boolean) => void; acts: ListActs }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <span class="kept-more">
      {count !== undefined && <span class="kept-n">{count}<span class="sr-only"> {count === 1 ? "note" : "notes"}</span></span>}
      <IconButton icon="more" size={15} label={`More for the list ${list.name}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(menu ? null : under(e))} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label={`List ${list.name}`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setTimeout(() => setNaming(true), 0); }}>Rename…</MenuItem>
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); setTimeout(acts.remove, 0); }}>Delete list</MenuItem>
        </Popover>
      )}
    </span>
  );
}

/** `named`: the name already stands over the list (the picker of a narrow pane), so only what it cannot say is drawn. */
export function ListHead({ list, count, changed, naming, setNaming, acts, named }: { list: KeptList; count: number | undefined; changed: boolean; naming: boolean; setNaming: (on: boolean) => void; acts: ListActs; named: boolean }) {
  if (named && !naming && !changed) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a captioned strip of controls, not a form
    <div class="kept-head" role="group" aria-label={`List: ${list.name}`} data-mini-region="note-list/kept" data-mini-region-label="Kept list">
      {(naming || !named) && <div class="kept-line">
        <Icon name={listIcon(list)} size={14} />
        {naming ? <NameField key={list.id} name={list.name} onDone={(v, byKey) => acts.rename(v ?? list.name, byKey)} /> : (
          <h2 title={list.name}>{list.name}</h2>
        )}
        {!naming && <ListMore list={list} count={count} setNaming={setNaming} acts={acts} />}
      </div>}
      {changed && !naming && (
        <div class="kept-changed">
          <span>The filters are different now.</span>
          <Button size="sm" label={`Update the list ${list.name} to what is showing`} onClick={acts.update}>Update list</Button>
          <Button size="sm" kind="ghost" label="Keep what is showing as a new list" onClick={acts.keep}>Keep as new</Button>
        </div>
      )}
    </div>
  );
}

/** `empty`: nothing is showing, so there is no list to keep. `also`: the other tags on the notes that are showing, worked out when asked for. `kept`: what is showing is a kept list. */
export function LookActs({ look, empty, kept, changed, acts, also }: { look: Look; empty: boolean; kept: boolean; changed: boolean; acts: ListActs; also?: () => TagUse[] }) {
  const [menu, setMenu] = useState<{ x: number; y: number; tags: TagUse[]; all?: boolean } | null>(null);
  const shown = menu && (menu.all || menu.tags.length <= NAMES_IN_MENU + 1 ? menu.tags : menu.tags.slice(0, NAMES_IN_MENU));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of buttons beside the filters, not a form
    <div class="look-acts" role="group" aria-label="These filters" data-mini-region="note-list/look" data-mini-region-label="What the list shows">
      <Button size="sm" kind="ghost" label={look.query.trim() ? "Clear the search and filters" : "Clear filter"} onClick={acts.clear}>Clear</Button>
      {also && <Button size="sm" kind="ghost" haspopup="menu" expanded={!!menu} title="Show only notes that have another tag as well" onClick={(e) => setMenu(menu ? null : { ...under(e), tags: also() })}>Also tagged…</Button>}
      {!empty && !kept && !changed && <Button size="sm" kind="ghost" onClick={acts.keep}>Keep this list</Button>}
      {menu && shown && (
        <Popover x={menu.x} y={menu.y} width={220} label="Also tagged" onClose={() => setMenu(null)}>
          {!menu.tags.length && <MenuItem disabled>These notes have no other tags</MenuItem>}
          {shown.map((t) => <MenuItem key={t.tag} icon="tag" shortcut={String(t.count)} onClick={() => { setMenu(null); acts.alsoTag(t.tag); }}>#{t.tag}</MenuItem>)}
          {shown.length < menu.tags.length && <MenuItem icon="down" onClick={() => setMenu({ ...menu, all: true })}>Show all {menu.tags.length}</MenuItem>}
        </Popover>
      )}
    </div>
  );
}

/** `missing`: tags it asks for that no note has, as after one was taken off everywhere. */
export function ListNothing({ list, missing, tagLine, onNew }: { list: KeptList; missing: readonly string[]; tagLine?: string; onNew?: () => Promise<boolean> }) {
  const why = missing.length ? `No note has ${missing.map((t) => `#${t}`).join(" or ")}. ` : "";
  return <Empty icon={listIcon(list)} title="Nothing here right now" sub={`${why}Notes that fit “${list.name}” show up here by themselves.`} action={tagLine && onNew ? <Button size="sm" icon="plus" onClick={() => void onNew()}>New note tagged {tagLine}</Button> : undefined} />;
}

/** How long the line at the foot stays; longer while it is pointed at or has the keyboard. */
const UNDO_MS = 10_000;
/** What was just done to a list, with Undo: at the foot of the app, as after a change on the Connections page. */
export function ListNotice({ said, onClose }: { said: Said; onClose: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setInterval(() => { if (!strip.current?.contains(document.activeElement) && !strip.current?.matches(":hover")) onClose(); }, UNDO_MS);
    return () => clearInterval(t);
  }, [said]);
  // The button that had the keyboard is gone: on to the list, or to the search.
  const landing = () => setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) [".kept-more button", ".list-head input"].map((s) => document.querySelector<HTMLElement>(`.notes ${s}`)).find(Boolean)?.focus(); }, 0);
  return (
    <div ref={strip} class="links-notice" data-mini-region="lists-notice" data-mini-region-label="What was just changed">
      <p role="status">{said.words}</p>
      <Button size="sm" onClick={() => { said.undo(); landing(); }}>Undo</Button>
      <IconButton icon="x" size={14} label="Dismiss" onClick={() => { onClose(); landing(); }} />
    </div>
  );
}
