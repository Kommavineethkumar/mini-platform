// "Move words to another note" (labs): where the words go, and how they will read there. Nothing is written from here: "Move"
// hands the choice to useMoveWords.tsx. The keyboard stays in the search field: the arrows go through the notes, Tab leads to
// the places in the chosen one, Enter moves from either.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Checkbox, Icon, Sheet, ago } from "@mini/kit";
import { api } from "../api";
import { NOTE_FULL } from "../append";
import { canLink, keyOf } from "../connections/model";
import { LISTED, MAX_TEXT, isTrashed, kindOf, titleOf, type NoteView } from "../core";
import { Markdown } from "../markdown";
import type { Digest } from "../related/model";
import { digest, foundRows, lastRows, recentRows, sharing, type Kept, type Row, type Shares } from "./find";
import { around, firstWords, newNote, newTitle, placeIn, spotIndex, spotsOf, type At, type Spot, type Take } from "./model";
import type { Goal } from "./useMoveWords";
import "./movewords.css";

const WIDTH = 780, SEARCH_MS = 150, SLICE_MS = 8, NEW = "new";
/** Characters of a preview that are drawn: a long passage is only begun. */
const DRAWN = 12_000;

export interface MoveSheetProps {
  source: string; take: Take;
  /** The words are not in the note any more as they were, or the note may not be changed now. */
  lost: boolean;
  notes: readonly NoteView[];
  /** Notes used last that are past the listed ones. */
  older: readonly NoteView[];
  kept: Kept;
  /** Who sees these notes; null for a person's own. */
  shared: string | null;
  /** `notes` is all there is: nothing more to search for. */
  whole: boolean;
  busy: "move" | "copy" | null; failed: { why: string; newer?: boolean } | null;
  onNewer: () => void; onGo: (goal: Goal, copy: boolean, link: boolean) => void; onClose: () => void;
}
interface Group { label: string; rows: readonly Row[] }

const digests = new WeakMap<NoteView, Digest>();
/** The notes that share words with what goes, read in small pieces after the sheet has opened. */
function useSharing(lines: readonly string[], notes: readonly NoteView[], source: string): readonly Shares[] {
  const [found, setFound] = useState<readonly Shares[]>([]);
  const words = lines.join("\n");
  useEffect(() => {
    const written = notes.filter((n) => n.id !== source && !isTrashed(n) && kindOf(n) === "note");
    let next = 0, timer = setTimeout(function step() {
      const until = performance.now() + SLICE_MS;
      for (; next < written.length; next++) {
        const n = written[next];
        if (!n || digests.has(n)) continue;
        if (performance.now() > until) { timer = setTimeout(step, 0); return; }
        digests.set(n, digest(n.text));
      }
      setFound(sharing(words.split("\n"), written.flatMap((n) => { const d = digests.get(n); return d ? [{ id: n.id, updatedAt: n.updatedAt, digest: d }] : []; })));
    }, 0);
    return () => clearTimeout(timer);
  }, [words, notes, source]);
  return found;
}

export function MoveSheet({ source, take, lost, notes, older, kept, shared, whole, busy, failed, onNewer, onGo, onClose }: MoveSheetProps) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [own, setOwn] = useState<{ row: string; at: At } | null>(null);
  const [link, setLink] = useState(kept.link);
  const [far, setFar] = useState<{ query: string; notes: readonly NoteView[] }>({ query: "", notes: [] });
  const id = useId(), field = useRef<HTMLInputElement>(null), rowsBox = useRef<HTMLDivElement>(null);
  const typed = query.trim();
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);

  // ---- the notes: those listed here, those used last, and in a large library what a search of all of it finds
  const all = useMemo(() => {
    const by = new Map<string, NoteView>();
    for (const n of [...far.notes, ...older, ...notes]) by.set(n.id, n);
    return by;
  }, [notes, older, far.notes]);
  const partial = !whole && notes.length >= LISTED;
  useEffect(() => {
    if (!typed || !partial) return;
    let on = true;
    const ws = mini.context?.workspace;
    const timer = setTimeout(() => { api.search(typed).then((l) => { if (on && ws === mini.context?.workspace) setFar({ query: typed, notes: l }); }, () => { if (on) setFar({ query: typed, notes: [] }); }); }, SEARCH_MS);
    return () => { on = false; clearTimeout(timer); };
  }, [typed, partial]);
  const looking = partial && !!typed && far.query !== typed;
  const shares = useSharing(take.lines, notes, source);
  const { groups, more } = useMemo((): { groups: Group[]; more: boolean } => {
    if (typed) { const f = foundRows([...all.values()], typed, source); return { groups: f.rows.length ? [{ label: "Notes found", rows: f.rows }] : [], more: f.more }; }
    const last = lastRows(all, kept.places, source), not = new Set([source, ...last.map((r) => r.id)]);
    const recent = recentRows(notes, not, ago).map((r) => ({ ...r, sub: shares.find((s) => s.id === r.id)?.why ?? r.sub }));
    for (const r of recent) not.add(r.id);
    const alike = shares.flatMap(({ id: note, why }): Row[] => { const n = all.get(note); return n && !not.has(note) ? [{ key: `like:${note}`, id: note, title: n.title || titleOf(n.text), at: "end", sub: why }] : []; });
    return { groups: [{ label: "Used last", rows: last }, { label: "Changed last", rows: recent }, { label: "About the same things", rows: alike }].filter((g) => g.rows.length), more: false };
  }, [typed, all, notes, kept, shares, source]);
  const flat = groups.flatMap((g) => g.rows), keys = [...flat.map((r) => r.key), NEW];
  const key = picked !== null && keys.includes(picked) ? picked : keys[0] ?? NEW, row = flat.find((r) => r.key === key);
  const fresh = useMemo(() => newTitle(take.lines, typed), [take.lines, typed]);

  // ---- the place in the chosen note, and how it will read
  const note = row && all.get(row.id);
  const spots = useMemo(() => (note ? spotsOf(note.text) : []), [note]);
  const spot = row ? spotIndex(spots, own?.row === row.key ? own.at : row.at) : -1, at = spots[spot]?.at ?? "end";
  const placed = useMemo(() => (note ? placeIn(note.text, at, take.lines) : null), [note, at, take.lines]);
  const made = useMemo(() => (row ? "" : newNote(take.lines, typed)), [row, take.lines, typed]);
  const look = useMemo(() => (placed ? around(placed) : null), [placed]);
  const long = (placed?.text.length ?? made.length) > MAX_TEXT;
  const title = row?.title ?? fresh, twins = useMemo(() => { const k = keyOf(title); let n = row ? 0 : 1; for (const x of all.values()) if (!isTrashed(x) && keyOf(x.title || titleOf(x.text)) === k) n++; return n; }, [all, title, row]);
  const linkable = canLink(title) && twins === 1;

  const ready = !busy && !lost && !long && (row ? !!placed : true);
  const go = (copy: boolean) => { if (ready) onGo(row ? { id: row.id, title: row.title, at } : { name: typed }, copy, link && linkable); };
  const pick = (k: string | undefined) => { if (k !== undefined) setPicked(k); };
  useLayoutEffect(() => { rowsBox.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [key, groups]);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const i = keys.indexOf(key);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") pick(keys[(i + (e.key === "ArrowDown" ? 1 : keys.length - 1)) % keys.length]);
    else if (e.key === "Enter" && !e.repeat && !e.shiftKey && !e.altKey) go(false);
    else return;
    e.preventDefault();
  };
  const option = (k: string, body: ComponentChildren, tip: string) => (
    // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the field, which names the row it is on (aria-activedescendant)
    // biome-ignore lint/a11y/useKeyWithClickEvents: the field's Enter does what is chosen
    <div key={k} id={`${id}-${k}`} class="mw-row" role="option" aria-selected={k === key} title={tip} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => { pick(k); field.current?.focus({ preventScroll: true }); }}>{body}</div>
  );

  return (
    <Sheet title="Move to another note" sub={<><span class="mw-what">{take.what.replace(/^./, (c) => c.toUpperCase())}</span>{`: ${firstWords(take.lines)}`}</>} width={WIDTH} scrim onClose={onClose} footer={
      <>
        <span class="mw-link"><Checkbox checked={link && linkable} disabled={!linkable || !!busy} onChange={setLink} label="Leave a link here" sub={linkable ? undefined : twins > 1 ? "Two notes have that title, so a link could open the other one." : "A link can't say that title."} /></span>
        <Button disabled={!ready} busy={busy === "copy"} onClick={() => go(true)}>Copy</Button>
        <Button kind="primary" disabled={!ready} busy={busy === "move"} onClick={() => go(false)}>{row ? "Move" : "Move to new note"}</Button>
      </>}>
      <div class="mw">
        {lost ? <Banner tone="warn" title="These words changed while you were choosing">Close this and choose them again. Nothing was moved.</Banner>
          : failed && <Banner tone="warn" action={failed.newer && <Button size="sm" onClick={onNewer}>Show the newer version</Button>}>{failed.why}</Banner>}
        <div class="mw-cols">
        <section class="mw-find" aria-label="Note">
          <div class="mw-field"><Icon name="search" size={14} />
            <input ref={field} class="inp" type="text" role="combobox" aria-label="Find a note or a heading" placeholder="Find a note or a heading" autocomplete="off" spellcheck={false} value={query}
              aria-expanded="true" aria-controls={`${id}-rows`} aria-autocomplete="list" aria-activedescendant={`${id}-${key}`} onInput={(e) => { setQuery(e.currentTarget.value); setPicked(null); }} onKeyDown={onKey} />
          </div>
          <div ref={rowsBox} class="mw-rows" id={`${id}-rows`} role="listbox" aria-label="Notes">
            {groups.map((g) => (
              // biome-ignore lint/a11y/useSemanticElements: a group of options in a list box
              <div key={g.label} role="group" aria-label={g.label}>
                <p class="mw-label" aria-hidden="true">{g.label}</p>
                {g.rows.map((r) => option(r.key, <><span class="mw-name" dir="auto">{r.title}</span><span class="mw-sub" dir="auto">{r.sub}</span></>, r.place ? `${r.title}, ${r.sub}` : r.title))}
              </div>
            ))}
            {typed && !flat.length && <p class="mw-none">{looking ? "Looking through all your notes…" : `No other note has “${typed}”.`}</p>}
            {more && <p class="mw-none">There are more. Type another word to find fewer.</p>}
            <div class="mw-new">{option(NEW, <><Icon name="plus" size={14} /><span class="mw-name">New note, <span dir="auto">“{fresh}”</span></span></>, `New note, “${fresh}”`)}</div>
          </div>
          <span class="sr-only" role="status">{typed && !looking ? `${flat.length} found` : ""}</span>
          {shared && <p class="mw-shared"><Icon name="users" size={13} /> {shared}</p>}
        </section>
        <section class="mw-there" aria-label="Place">
          {row && <><h3 class="lbl" id={`${id}-in`}>Where in “<span dir="auto">{row.title}</span>”</h3>
            <Places key={row.id} spots={spots} spot={spot} labelledby={`${id}-in`} onPick={(s) => setOwn({ row: row.key, at: s.at })} onGo={() => go(false)} /></>}
          <h3 class="lbl">{row ? "How it will read" : "The new note"}</h3>
          {long ? <p class="mw-long" role="alert">{NOTE_FULL}</p> : look ? <Look text={look.text} from={look.from} to={look.to} note={look.first === 0} more={look.more} /> : made && <Look text={made} note />}
          {take.all && !long && <p class="mw-none">These are all the words in this note. Moving them leaves it empty.</p>}
        </section>
        </div>
      </div>
    </Sheet>
  );
}

/** The places in the chosen note, as its headings stand in it. Only the rows in sight are drawn, so thousands are no wait. */
function Places({ spots, spot, labelledby, onPick, onGo }: { spots: readonly Spot[]; spot: number; labelledby: string; onPick: (s: Spot) => void; onGo: () => void }) {
  const box = useRef<HTMLDivElement>(null), id = useId();
  const [size, setSize] = useState({ row: 0, view: 0, top: 0 });
  const measure = () => { const el = box.current; if (el) setSize({ row: el.querySelector<HTMLElement>("[role=option]")?.offsetHeight ?? 0, view: el.clientHeight, top: el.scrollTop }); };
  useLayoutEffect(measure, [spots.length]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !size.row) return;
    const y = spot * size.row;
    if (y < el.scrollTop) el.scrollTop = Math.max(0, y - size.row / 2); else if (y + size.row > el.scrollTop + el.clientHeight) el.scrollTop = y + size.row * 1.5 - el.clientHeight;
  }, [spot, size.row]);
  const from = size.row ? Math.max(0, Math.floor(size.top / size.row) - 6) : 0, to = size.row ? Math.min(spots.length, Math.ceil((size.top + size.view) / size.row) + 6) : Math.min(spots.length, 60);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const next = e.key === "ArrowDown" ? spot + 1 : e.key === "ArrowUp" ? spot - 1 : e.key === "Home" ? 0 : e.key === "End" ? spots.length - 1 : null;
    if (next !== null) { const s = spots[next]; if (s) onPick(s); } else if (e.key === "Enter" && !e.repeat) onGo(); else return;
    e.preventDefault();
  };
  return (
    <div ref={box} class="mw-places" role="listbox" tabIndex={0} aria-labelledby={labelledby} aria-activedescendant={spot >= from && spot < to ? `${id}-${spot}` : undefined} onScroll={measure} onKeyDown={onKey}>
      <div style={{ height: from * size.row }} />
      {spots.slice(from, to).map((s, k) => {
        const i = from + k, end = typeof s.at === "string";
        // biome-ignore lint/a11y/useFocusableInteractive: the list has the keyboard and names its row (aria-activedescendant)
        // biome-ignore lint/a11y/useKeyWithClickEvents: the list's arrows choose
        return <div key={i} id={`${id}-${i}`} class="mw-place" data-end={end || undefined} role="option" aria-selected={i === spot} aria-setsize={spots.length} aria-posinset={i + 1} style={s.depth ? { paddingLeft: `calc(var(--sp-2) + ${s.depth} * var(--sp-4))` } : undefined} title={s.label} dir={end ? undefined : "auto"} onClick={() => onPick(s)}><span>{s.label}</span></div>;
      })}
      <div style={{ height: (spots.length - to) * size.row }} />
    </div>
  );
}

/** The note around the new lines, drawn as Preview draws it, with those lines marked. */
function Look({ text, from = 0, to = 0, note, more }: { text: string; from?: number; to?: number; note: boolean; more?: { above: boolean; below: boolean } }) {
  const page = useRef<HTMLDivElement>(null), [mark, setMark] = useState<{ top: number; height: number } | null>(null);
  const cut = text.length > DRAWN ? text.lastIndexOf("\n", DRAWN) : -1;
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const isNew = [...el.querySelectorAll<HTMLElement>("[data-block-line]")].filter((b) => { const n = Number(b.dataset.blockLine); return n >= from && n < to; });
    // The new lines stand together, so one mark goes behind them all.
    const measure = () => {
      const base = el.getBoundingClientRect().top - el.scrollTop, boxes = isNew.map((b) => b.getBoundingClientRect());
      const top = Math.min(...boxes.map((b) => b.top)) - base, height = Math.max(...boxes.map((b) => b.bottom)) - base - top;
      setMark(boxes.length ? { top, height } : null);
      return boxes.length ? { top, height } : null;
    };
    const at = measure();
    // From the start when the new lines are in sight there, else with a little of what stands over them.
    el.scrollTop = at && at.top + at.height > el.clientHeight - 12 ? Math.max(0, at.top - el.clientHeight / 4) : 0;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text, from, to]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
    <div ref={page} class="mw-look" role="document" aria-label={to > from ? "How it will read. The marked lines are new." : "The new note"} tabIndex={0}>
      {mark && <div key={`${from} ${text}`} class="mw-mark" aria-hidden="true" style={mark} />}
      {more?.above && <p class="mw-dots" aria-hidden="true">…</p>}
      <div class="notes"><Markdown note={note} readOnly text={cut > 0 ? text.slice(0, cut) : text} /></div>
      {(more?.below || cut > 0) && <p class="mw-dots" aria-hidden="true">…</p>}
    </div>
  );
}
