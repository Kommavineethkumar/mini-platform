// Screens (docs/design/builder-screens.md): the panel beside the live app that adds a screen, changes what one shows, its name and
// its place, and takes one away, with no model. The app beside it opens the screen in hand and shows each choice as it is made; Keep
// makes all of them one step in the chat, Cancel puts the app back.
import { Button, Checkbox, formatShortcut, Icon, IconButton, MenuItem, MenuSep, Popover, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { moved } from "../core/fieldRows";
import { MAX_SCREEN_NAME, MAX_SCREENS } from "../core/screens";
import { applyScreens, canShow, datesOf, DAYS, firstShows, goesBy, isDate, KINDS, nameFor, numbersOf, picksOf, screensAsk, screensChanged, wordsOfField } from "../core/screensEdit";
import { capital, readScreens, type Screen, type ScreenKind, type ScreenTable, type Shows, showsWords } from "../core/screensRead";
import { useActedSettle, usePanelLeaves } from "./motion";
import "./FieldsPanel.css";
import "./ScreenPanel.css";

/** What the stage needs for the panel: absent for an app whose screens only a model can change. */
export interface StageScreens {
  /** The app's page as it is kept. */
  html: string;
  /** Opens the panel: at a new screen, at one by its name, or at all of them. A new `key` asks again. */
  open?: ScreensAt & { key: number };
  onKeep: (html: string, ask: string) => Promise<void>;
  /** Writes the start of a change in the chat box. Absent: no model can take it. */
  onAsk?: (ask: string) => void;
  busy?: boolean;
}
export interface ScreensAt { add?: boolean; name?: string }

const WAIT_MS = 250;
const MENU = 200;
let seq = 0;

export function ScreenPanel({ screens, start, nudge, show, look, dirty, onKeep, onFields, onClose }: {
  screens: StageScreens;
  /** Where to begin; a new object goes there with what was changed so far. */
  start: ScreensAt;
  /** Counts the times the person tried to go on with changes that are not kept. */
  nudge: number;
  /** Shows a page on the live app, open at a screen; null shows the kept one. */
  show: (html: string | null, name?: string) => void;
  /** Opens a screen of the app that is on show. */
  look: (name: string) => void;
  dirty: (is: boolean) => void;
  onKeep: (html: string, ask: string) => void;
  /** Opens Fields at a list, to add what a kind of screen needs. */
  onFields?: (table: string) => void;
  onClose: () => void;
}) {
  const { html } = screens;
  const was = useMemo(() => readScreens(html), [html]);
  const [rows, setRows] = useState<readonly Screen[]>(was?.screens ?? []);
  // Which screen is in hand: one of the rows, "new" before its kind is picked, or null for all of them.
  const [at, setAt] = useState<string | null>(null);
  /** New screens whose name the person typed: the others are called by what they show. */
  const [named, setNamed] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const root = useRef<HTMLElement>(null), leaves = usePanelLeaves(root), body = useRef<HTMLDivElement>(null);
  // Into a screen and back to all of them.
  useActedSettle(body, at);
  const next = useRef<string | null>(null);
  const first = useRef(html);
  // A step kept elsewhere, or undone, is what the panel starts from again.
  useEffect(() => { if (first.current === html) return; first.current = html; setRows(was?.screens ?? []); setNamed(new Set()); setAt(null); }, [html]);
  const go = (id: string | null) => { setAt(id); root.current?.focus({ preventScroll: true }); const s = rows.find((r) => r.id === id); if (s) look(s.name); };
  useEffect(() => { go(start.add ? "new" : rows.find((r) => r.name === start.name)?.id ?? null); }, [start]);

  const from = was?.screens ?? [];
  const changed = useMemo(() => screensChanged(from, rows), [from, rows]);
  const got = useMemo(() => (changed ? applyScreens(html, rows) : null), [changed, html, rows]);
  const page = got && "html" in got ? got.html : null;
  useEffect(() => { dirty(changed); }, [changed]);
  // The last state that works stays on the app while a name is half typed.
  useEffect(() => {
    if (!changed) { show(null); return; }
    if (page === null) return;
    const t = setTimeout(() => show(page, rows.find((r) => r.id === at)?.name), WAIT_MS);
    return () => clearTimeout(t);
  }, [page, changed]);
  useEffect(() => {
    if (!next.current) return;
    root.current?.querySelector<HTMLElement>(`[data-at="${next.current}"]`)?.focus();
    next.current = null;
  });

  if (!was) return null;
  const { tables } = was;
  const now = rows.find((r) => r.id === at);
  const put = (id: string, to: (s: Screen) => Screen) => setRows(rows.map((r) => (r.id === id ? to(r) : r)));
  const isNew = (s: Screen) => !from.some((x) => x.id === s.id);
  const called = (shows: Shows, id?: string) => nameFor(shows, tables, rows.filter((r) => r.id !== id).map((r) => r.name));
  const shows = (s: Screen, to: Shows) => put(s.id, () => ({ ...s, shows: to, ...(isNew(s) && !named.has(s.id) ? { name: called(to, s.id) } : {}) }));
  const pickKind = (kind: ScreenKind) => {
    const t = tables.find((x) => x.name === now?.shows.table && canShow(kind, x)) ?? tables.find((x) => canShow(kind, x));
    if (!t) return;
    const to = firstShows(kind, t, rows);
    if (now) { shows(now, to); return; }
    const id = `new-${++seq}`;
    setRows([...rows, { id, name: called(to), shows: to }]);
    setAt(id);
  };
  const move = (id: string, by: number) => {
    const i = rows.findIndex((r) => r.id === id), to = moved(rows, i, i + by);
    if (to === rows) return;
    next.current = id;
    setSaid(`${rows[i]?.name} is now ${i + by + 1} of ${rows.length}`);
    setRows(to);
  };
  const remove = (s: Screen) => {
    const i = rows.indexOf(s), near = rows[i + 1] ?? rows[i - 1];
    if (!near) return;
    next.current = near.id;
    setSaid(`${s.name} is taken away`);
    setRows(rows.filter((r) => r !== s));
    setAt(null);
  };
  /** The menu gives the keyboard back to its button first; then the change is made. */
  const closing = (act: () => void) => { setMenu(null); setTimeout(act, 0); };
  const inMenu = menu ? rows.find((r) => r.id === menu.id) : undefined;
  const keep = () => { if (page !== null) { onKeep(page, screensAsk(was, rows)); onClose(); } };

  return (
    <aside ref={leaves} class="bd-fields" aria-labelledby="bd-screens-h" tabIndex={-1}
      onKeyDown={(e) => { if (e.key === "Escape" && !changed && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div class="bd-fields-head">
        <span class="bd-screens-top">
          {at !== null && <IconButton icon="left" size={16} label="All screens" onClick={() => go(null)} />}
          <h2 id="bd-screens-h">{at === null ? "Screens" : now && !isNew(now) ? "Change a screen" : "New screen"}</h2>
        </span>
        {!changed && <IconButton icon="x" size={14} label="Close" onClick={onClose} />}
      </div>
      <div ref={body} class="bd-fields-body">
        {at === null ? (
          <>
            <ScreenList rows={rows} tables={tables} opened={menu?.id} onGo={go} onMove={move} onMenu={setMenu} />
            {rows.length < MAX_SCREENS && <span><Button size="sm" kind="ghost" icon="plus" onClick={() => go("new")}>Add a screen</Button></span>}
          </>
        ) : (
          <>
            {now?.own
              ? <OwnScreen screen={now} tables={tables} onShows={(to) => shows(now, to)} {...(screens.onAsk ? { onAsk: () => { screens.onAsk?.(`On the ${now.name} screen, `); show(null); onClose(); } } : {})} asks={!changed} />
              : <Kinds tables={tables} value={now?.shows.kind} onPick={pickKind} {...(onFields && !changed ? { onAdd: () => onFields((tables[0] as ScreenTable).name) } : {})} />}
            {now && !now.own && <Form screen={now} tables={tables} onShows={(to) => shows(now, to)} />}
            {now && (
              <label class="bd-screens-part"><span class="lbl">Name</span>
                <input class="inp" value={now.name} maxLength={MAX_SCREEN_NAME} autocomplete="off" aria-invalid={now.name.trim() ? undefined : true}
                  onInput={(e) => { const name = e.currentTarget.value; setNamed(new Set([...named, now.id])); put(now.id, (s) => ({ ...s, name })); }} />
              </label>
            )}
            {now && rows.length > 1 && <span><Button size="sm" kind="ghost" icon="trash" onClick={() => remove(now)}>Remove this screen</Button></span>}
          </>
        )}
        {got && "problem" in got && <p class="bd-row-wrong bd-screens-wrong" role="alert">{got.problem}</p>}
        <span class="sr-only" role="status">{said}</span>
      </div>
      <div class="bd-fields-foot">
        <p class="muted" role="status">
          {screens.busy ? "Keep waits until the change that is running is done." : nudge > 0 && changed ? "Keep your changes, or cancel them, first." : ""}
        </p>
        <Button size="sm" onClick={() => { show(null); onClose(); }}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={page === null || screens.busy} onClick={keep}>Keep</Button>
      </div>
      {menu && inMenu && (
        <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${inMenu.name}`} onClose={() => setMenu(null)}>
          <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} disabled={rows.indexOf(inMenu) === 0} onClick={() => closing(() => move(inMenu.id, -1))}>Move up</MenuItem>
          <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} disabled={rows.indexOf(inMenu) === rows.length - 1} onClick={() => closing(() => move(inMenu.id, 1))}>Move down</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" disabled={rows.length === 1} {...(rows.length === 1 ? { sub: "An app needs a screen" } : {})} onClick={() => closing(() => remove(inMenu))}>Remove</MenuItem>
        </Popover>
      )}
    </aside>
  );
}

/** The screens in the order of their tabs: one moved, taken away or added is followed by the eye. Another screen in hand is not a change of the list. */
function ScreenList({ rows, tables, opened, onGo, onMove, onMenu }: {
  rows: readonly Screen[]; tables: readonly ScreenTable[]; opened: string | undefined; onGo: (id: string) => void; onMove: (id: string, by: number) => void; onMenu: (at: { id: string; x: number; y: number }) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((s) => s.id));
  return (
    <ul ref={list} class="bd-screens-list" aria-label="Screens, in the order of their tabs">
      {rows.map((s) => (
        <li key={s.id} data-flip-key={s.id} onKeyDown={(e) => {
          if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          onMove(s.id, e.key === "ArrowUp" ? -1 : 1);
        }}>
          <button type="button" data-at={s.id} class="bd-screens-row" onClick={() => onGo(s.id)}>
            <KindPicture kind={s.shows.kind} />
            <span class="bd-screens-words"><b class="ell">{s.name}</b><span class="muted ell">{aboutRow(s, tables)}</span></span>
          </button>
          <IconButton icon="more" size={16} label={`More for ${s.name}`} haspopup expanded={opened === s.id}
            onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ id: s.id, x: b.right - MENU, y: b.bottom + 4 }); }} />
        </li>
      ))}
    </ul>
  );
}

const KIND_NAME = Object.fromEntries(KINDS.map((k) => [k.kind, k.name])) as Record<ScreenKind, string>;
/** A screen that came with the app may show less than its list says, so only the list is named. */
const aboutRow = (s: Screen, tables: readonly ScreenTable[]) =>
  s.own ? `${KIND_NAME[s.shows.kind]} of ${tables.find((t) => t.name === s.shows.table)?.many ?? "records"}` : capital(showsWords(s.shows, tables));

/** What a screen can look like, in small pictures. One the app has no fields for says what is missing. */
function Kinds({ tables, value, onPick, onAdd }: { tables: readonly ScreenTable[]; value: ScreenKind | undefined; onPick: (k: ScreenKind) => void; onAdd?: () => void }) {
  const can = (k: ScreenKind) => tables.some((t) => canShow(k, t));
  const missing = KINDS.some((k) => !can(k.kind));
  return (
    <fieldset class="bd-screens-part">
      <legend class="lbl">What should it show?</legend>
      <div class="bd-screens-kinds">
        {KINDS.map((k) => (
          <label key={k.kind} class="bd-screens-kind" data-off={can(k.kind) ? undefined : ""}>
            <input type="radio" name="bd-screen-kind" checked={value === k.kind} disabled={!can(k.kind)} onChange={() => onPick(k.kind)} />
            <KindPicture kind={k.kind} />
            <span>{k.name}</span>
            {!can(k.kind) && <span class="muted">Needs {k.needs}</span>}
          </label>
        ))}
      </div>
      {missing && onAdd && <span><Button size="sm" kind="ghost" icon="list" onClick={onAdd}>Add a field for it</Button></span>}
    </fieldset>
  );
}

function Pick({ label, value, items, onPick }: { label: string; value: string; items: readonly (readonly [string, string])[]; onPick: (v: string) => void }) {
  return (
    <label class="bd-screens-part"><span class="lbl">{label}</span>
      <select class="inp" value={value} onChange={(e) => onPick(e.currentTarget.value)}>{items.map(([v, words]) => <option key={v} value={v} selected={v === value}>{words}</option>)}</select>
    </label>
  );
}
const days = DAYS.map((n) => [String(n), `The next ${n} days`] as const);

/** The choices that fit the kind. One with a single answer is not asked. */
function Form({ screen, tables, onShows }: { screen: Screen; tables: readonly ScreenTable[]; onShows: (s: Shows) => void }) {
  const s = screen.shows, { kind } = s;
  const lists = tables.filter((t) => canShow(kind, t));
  const t = tables.find((x) => x.name === s.table) as ScreenTable;
  const fields = goesBy(kind, t), by = s.by ?? s.date ?? "";
  const byWord = kind === "board" ? "Its columns" : kind === "summary" ? "A bar for each" : "By which date";
  // A list goes by one field of its records, or none.
  const which = s.by ? `by ${s.by}` : s.days ? `near ${s.date}` : "";
  const picks = picksOf(t), dates = datesOf(t), picked = picks.find((f) => f.id === s.by);
  const narrow = (v: string) => {
    const [how, id] = v.split(" ") as [string, string], f = picks.find((x) => x.id === id);
    onShows({ kind, table: s.table, ...(how === "by" ? { by: id, only: wordsOfField(f).slice(0, 1) } : how === "near" ? { date: id, days: 7 } : {}) });
  };
  return (
    <>
      {lists.length > 1 && <Pick label="Which list" value={s.table} items={lists.map((x) => [x.name, capital(x.many)])} onPick={(v) => onShows(firstShows(kind, lists.find((x) => x.name === v) as ScreenTable))} />}
      {fields.length > 1 && <Pick label={byWord} value={by} items={fields.map((f) => [f.id, kind === "summary" && isDate(t, f.id) ? `Month of ${f.label}` : f.label])}
        onPick={(v) => { const { by: _b, date: _d, ...rest } = s; onShows({ ...rest, ...(isDate(t, v) ? { date: v } : { by: v }) }); }} />}
      {kind === "soon" && <Pick label="How far ahead" value={String(s.days)} items={days} onPick={(v) => onShows({ ...s, days: Number(v) })} />}
      {kind === "summary" && numbersOf(t).length > 0 && <Pick label="What it counts" value={s.sum ?? ""} items={[["", `How many ${t.many}`], ...numbersOf(t).map((f) => [f.id, `${f.label}, added up`] as const)]}
        onPick={(v) => { const { sum: _s, ...rest } = s; onShows(v ? { ...rest, sum: v } : rest); }} />}
      {kind === "list" && picks.length + dates.length > 0 && <Pick label={`Which ${t.many}`} value={which}
        items={[["", "All of them"], ...picks.map((f) => [`by ${f.id}`, `By ${f.label}`] as const), ...dates.map((f) => [`near ${f.id}`, `${f.label} is near`] as const)]} onPick={narrow} />}
      {kind === "list" && picked && (
        <fieldset class="bd-screens-part bd-screens-only">
          <legend class="sr-only">{picked.label}</legend>
          {wordsOfField(picked).map((w) => (
            <Checkbox key={String(w)} size="sm" label={w === true ? "Yes" : w === false ? "No" : w} checked={s.only?.includes(w) ?? false}
              onChange={(on) => onShows({ ...s, only: wordsOfField(picked).filter((x) => (x === w ? on : s.only?.includes(x))) })} />
          ))}
        </fieldset>
      )}
      {kind === "list" && s.days !== undefined && <Pick label="How far ahead" value={String(s.days)} items={days} onPick={(v) => onShows({ ...s, days: Number(v) })} />}
    </>
  );
}

/** A screen that came with the app: what a board or a calendar goes by can be picked; the rest of it is asked for. */
function OwnScreen({ screen, tables, onShows, onAsk, asks }: { screen: Screen; tables: readonly ScreenTable[]; onShows: (s: Shows) => void; onAsk?: () => void; asks: boolean }) {
  const s = screen.shows, t = tables.find((x) => x.name === s.table), key = s.kind === "board" ? "by" : "date";
  const fields = s[key] ? goesBy(s.kind, t) : [];
  return (
    <>
      {fields.length > 1 && <Pick label={s.kind === "board" ? "Its columns" : "By which date"} value={s[key] ?? ""} items={fields.map((f) => [f.id, f.label])} onPick={(v) => onShows({ ...s, [key]: v })} />}
      <div class="bd-screens-own">
        <KindPicture kind={s.kind} />
        <p class="muted">{fields.length > 1 ? "The rest of what it shows came with the app." : "What it shows came with the app."}{onAsk ? " Ask in the chat to change it." : ""}</p>
        {onAsk && asks && <Button size="sm" onClick={onAsk}><Icon name="chat" size={14} />Ask</Button>}
      </div>
    </>
  );
}

/** A kind of screen as a small drawing. A look only: its name stands beside it. */
function KindPicture({ kind }: { kind: ScreenKind }) {
  return (
    <svg class="bd-screens-pic" viewBox="0 0 72 48" aria-hidden="true">
      {kind === "list" && [9, 20, 31].map((y, i) => <g key={y}><rect class="a" x={9} y={y} width={7} height={7} rx={2} /><rect x={21} y={y + 2} width={i === 1 ? 26 : 36} height={3} rx={1.5} /></g>)}
      {kind === "board" && [[9, 2], [28, 3], [47, 1]].map(([x = 0, n = 0]) => <g key={x}>{Array.from({ length: n }, (_, i) => <rect key={i} class={x === 28 && i === 0 ? "a" : ""} x={x} y={9 + i * 11} width={16} height={8} rx={2} />)}</g>)}
      {kind === "month" && Array.from({ length: 15 }, (_, i) => <rect key={i} class={i === 6 || i === 12 ? "a" : ""} x={10 + (i % 5) * 11} y={9 + Math.floor(i / 5) * 11} width={8} height={8} rx={2} />)}
      {kind === "summary" && <><rect x={9} y={8} width={24} height={8} rx={2} /><rect x={39} y={8} width={24} height={8} rx={2} />{[[12, 12], [25, 19], [38, 9], [51, 15]].map(([x = 0, h = 0]) => <rect key={x} class="a" x={x} y={41 - h} width={8} height={h} rx={2} />)}</>}
      {kind === "soon" && <><rect class="a" x={9} y={8} width={14} height={3} rx={1.5} /><rect x={9} y={15} width={34} height={3} rx={1.5} /><rect class="a" x={51} y={14} width={12} height={5} rx={2.5} /><rect class="a" x={9} y={26} width={20} height={3} rx={1.5} />{[33, 40].map((y) => <g key={y}><rect x={9} y={y} width={y === 33 ? 28 : 36} height={3} rx={1.5} /><rect class="a" x={51} y={y - 1} width={12} height={5} rx={2.5} /></g>)}</>}
    </svg>
  );
}
