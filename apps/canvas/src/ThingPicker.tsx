// "Add from your apps" (useThings.tsx): a search field over the tasks, notes, events and files to put on the board, grouped by app.
// Nothing typed: a few recent or coming ones of each. The field keeps the keyboard the whole time, as the command menu's does (Up
// and Down to move, Enter to add, Escape to close), and several can be added one after another. An app that is not installed is
// left out, and one that cannot be read says so under its own name.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, Spinner } from "@mini/kit";
import { offered } from "./boardTasks";
import { findThings, offeredKinds, RECORDS_AWAY, type Found, type ReadAt } from "./thingReads";
import { cannotRead, thingIcon, thingKey, THINGS, type Offered, type Thing, type ThingKind } from "./things";
import "./thingPicker.css";

export interface ThingPickerProps {
  /** Where the things are from (thingReads.ts). */
  at: Pick<ReadAt, "here" | "board" | "ask">;
  /** Other people can open this board: only what may go on one is listed, and `why` says so. */
  shared: boolean; why: string;
  /** Puts one on the board. False when it could not be. */
  add: (t: Thing) => boolean;
  onClose: () => void;
}

/** How long typing rests before the apps are asked. */
export const SEARCH_MS = 200;
/** What one app answered for what was typed: its rows, and words in their place when it could not be read or may not name them. */
interface Group extends Found { kind: ThingKind; unread?: true }

export function ThingPicker({ at, shared, why, add, onClose }: ThingPickerProps) {
  /** Undefined while Mini is asked which apps are here. */
  const [apps, setApps] = useState<Offered | undefined>(undefined);
  const [query, setQuery] = useState(""), typed = query.trim();
  const [found, setFound] = useState<{ query: string; groups: Group[] } | null>(null);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set()), [active, setActive] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void offered().then((a) => { if (live) setApps(a); });
    return () => { live = false; };
  }, []);
  const kinds = useMemo(() => (apps === undefined ? null : offeredKinds(apps, shared)), [apps, shared]);
  useEffect(() => {
    if (!kinds?.length) return;
    let live = true;
    const ask = () => {
      const got = new Map<ThingKind, Group>(), now = Date.now();
      // Each app's rows show as they come, in the same order; the last answer stays until the first of the next one is here.
      for (const kind of kinds) void findThings(kind, typed, { ...at, offered: apps ?? null, now }).then((found): Group => ({ kind, ...found }), (): Group => ({ kind, rows: [], note: unread(kind), unread: true })).then((g) => {
        if (!live) return;
        got.set(kind, g);
        setFound({ query: typed, groups: kinds.flatMap((k) => got.get(k) ?? []) });
      });
    };
    const timer = setTimeout(ask, typed ? SEARCH_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [kinds, typed]);

  const groups = found?.groups ?? [], rows = groups.flatMap((g) => g.rows), keys = rows.map((r) => thingKey(r.thing));
  const settled = !!kinds && (!kinds.length || (found?.query === typed && groups.length === kinds.length));
  const current = active === null ? (rows.length ? 0 : -1) : keys.indexOf(active);
  const rowId = (i: number) => `canvas-thing-${i}`;
  useLayoutEffect(() => { if (current >= 0) list.current?.querySelector<HTMLElement>(`#${rowId(current)}`)?.scrollIntoView?.({ block: "nearest" }); }, [current, rows.length]);
  const choose = (i: number) => {
    const row = rows[i], key = keys[i];
    // The rows shown can still be those of what was typed before.
    if (!row || !key || added.has(key) || found?.query !== typed) return;
    setActive(key);
    if (add(row.thing)) setAdded(new Set([...added, key]));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const n = rows.length;
    if (e.key === "ArrowDown") { e.preventDefault(); if (n) setActive(keys[(current + 1) % n] ?? null); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (n) setActive(keys[current < 0 ? n - 1 : (current - 1 + n) % n] ?? null); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) choose(current); }
  };
  // Records of the team's own apps are named only where this Mini can list them.
  const records = kinds?.includes("record") === true;
  const searches = shared ? (records ? "Search tasks and records" : "Search tasks") : records ? "Search tasks, notes, events, files, chats and records" : "Search tasks, notes, events, files and chats";
  const nothing = !settled ? null : !kinds?.length
    ? shared ? "Board is off or not installed here, so there is nothing to add to a shared board." : "Board, Notes, Schedule, Files and the Agent are off or not installed here, so there is nothing to add."
    : rows.length || groups.some((g) => g.unread || (g.note && !typed)) ? null
    : typed ? `Nothing matches “${typed}”. Try another word.`
    : shared ? `Nothing here yet. ${records ? "Tasks on this board's own Board and records from your team's apps" : "Tasks on this board's own Board"} show up here.` : "Nothing here yet. Tasks, notes, events and files you make show up here.";
  let i = -1;
  return (
    <Dialog title="Add from your apps" sub={shared ? why : "Each one becomes a card that shows how it is now."} width={520} onClose={onClose} class="thing-picker" first=".thing-search" footer={
      <><span class="thing-count" role="status">{added.size ? `${added.size} added` : ""}</span><Button kind="primary" onClick={onClose}>Done</Button></>
    }>
      <input class="inp thing-search" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false}
        aria-label={searches} aria-expanded="true" aria-controls="canvas-thing-list" aria-autocomplete="list" aria-activedescendant={current >= 0 ? rowId(current) : undefined}
        placeholder={searches} value={query} onInput={(e) => { setQuery(e.currentTarget.value); setActive(null); }} onKeyDown={onKey} />
      <div ref={list} id="canvas-thing-list" class="thing-list" role="listbox" aria-label="Things to add" aria-busy={!settled}>
        {groups.map((g) => (!g.rows.length && !g.note ? null : (
          // biome-ignore lint/a11y/useSemanticElements: a group of options in a listbox is a role, not a fieldset
          <div key={g.kind} role="group" aria-labelledby={`canvas-thing-${g.kind}`}>
            <div id={`canvas-thing-${g.kind}`} class="thing-app">{THINGS[g.kind].many ?? THINGS[g.kind].appName}</div>
            {g.note && <p class="thing-none">{g.note}</p>}
            {g.rows.map((r) => {
              const at = ++i, key = keys[at] ?? "", on = added.has(key);
              return (
                <div key={key} id={rowId(at)} role="option" tabIndex={-1} aria-selected={at === current ? "true" : "false"} class="thing-row" data-added={on ? "" : undefined}
                  onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (at !== current) setActive(key); }} onClick={() => choose(at)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) choose(at); } }}>
                  <Icon name={thingIcon(r.thing)} size={14} /><span class="thing-title">{r.thing.title}</span><span class="thing-sub">{r.sub}</span>
                  {on && <span class="thing-added"><Icon name="check" size={12} />Added</span>}
                </div>
              );
            })}
          </div>
        )))}
      </div>
      {!settled && !rows.length && <p class="thing-none"><Spinner size={12} label="Looking in your apps" /></p>}
      {nothing && <p class="thing-none">{nothing}</p>}
      <div class="sr-only" role="status" aria-live="polite">{!settled ? "" : rows.length === 1 ? "1 to choose from" : `${rows.length} to choose from`}</div>
    </Dialog>
  );
}

/** "Notes can't be read now. Try again in a moment." */
const unread = (kind: ThingKind): string => { if (kind === "record") return RECORDS_AWAY; const s = cannotRead(kind); return s.is === "unread" ? `${s.why}. Try again in a moment.` : ""; };
