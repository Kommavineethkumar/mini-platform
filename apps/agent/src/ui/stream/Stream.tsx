// Labs · Stream: one chronological stream of everything jotted down, read from and written to the workspace's Notes. Entries
// are grouped by day with the time on the right and a dotted line joining them; links show as small cards; the rail's Lists
// (#tags with counts) filter the stream. Off unless the Agent's `labsStream` setting is on (Settings › Labs).
//
// Seams for companions (Companions.tsx): `StreamView` takes `renderReplies(entry, tools)`, drawn under each entry in its
// `.st-replies` slot, `renderEntryTools(entry, tools)`, drawn beside an entry's time, `renderEnd(tools)`, drawn after the last day by
// the box, `railExtra`, drawn in the rail under Lists, and `onPosted`, told about each entry the composer posts. `tools` can
// look up any entry and jump to one (it comes into view and is marked for a moment, showing All when the list hides it).
//
// A note of highlights sent from the Browser's rail is drawn as its passages in their colours under the page it came from
// (HighlightEntry.tsx). In a Room (Customs), "This room" shows only what was written in it (`noteRooms`, core/stream/rooms.ts),
// and `tools.reach` holds only the entries companions' words may point at here: none walled in another Room.
import { Button, Icon, Skeleton, modKey, modPressed, reducedMotion, useFieldId } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { groupByDay, timeLabel, type Day } from "../../core/stream/days";
import { sourceLine, postText, type StreamEntry } from "../../core/stream/entries";
import { STREAM_OFF, streamOn } from "../../core/stream/gate";
import { highlightNote } from "../../core/stream/highlights";
import { companionReach, inRoomView, walledFrom, type NoteRooms } from "../../core/stream/rooms";
import { cleanRoom, type RoomTag } from "../../core/memory/rooms";
import { HighlightEntry } from "./HighlightEntry";
import type { LinkCard } from "../../core/stream/links";
import { inList, tagCounts, type TagCount } from "../../core/stream/tags";
import { loadEntries, loadWords, postEntry, postWords, type StreamMini } from "./notes";
import "./stream.css";

export type StreamViewMini = StreamMini & Pick<Mini, "settings" | "on"> & Partial<Pick<Mini, "activeInterval" | "room">>;

/** What the seams can do with the stream: look up an entry, jump to one, and the clock the day headings use. */
export interface StreamTools {
  /** Minute bucket for day grouping and relative copy. */
  now: number;
  /** One render snapshot for due-time comparisons, without rounding. */
  dueNow: number;
  entries: ReadonlyMap<string, StreamEntry>;
  /**
   * The entries companions' words may point at here: in a Room, the shared ones and this Room's, never one walled in another
   * Room (Customs). Every entry with no Room.
   */
  reach: ReadonlyMap<string, StreamEntry>;
  /** Bring an entry into view and mark it for a moment; when the list shown hides it, All is shown first. */
  jump: (noteId: string) => void;
}

export interface StreamViewProps {
  mini: StreamViewMini;
  /** Part 2 seam: what goes under an entry (a companion's replies). Return nothing to leave the slot out. */
  renderReplies?: (entry: StreamEntry, tools: StreamTools) => ComponentChildren;
  /** Beside an entry's time: small controls for that entry (Come back to it). */
  renderEntryTools?: (entry: StreamEntry, tools: StreamTools) => ComponentChildren;
  /** After the last day, by the box: what is back for you now. */
  renderEnd?: (tools: StreamTools) => ComponentChildren;
  /** Part 2 seam: more of the rail under Lists (the companions). */
  railExtra?: ComponentChildren;
  /** Which Room each note was written in, as Stream recorded it (core/stream/rooms.ts). */
  noteRooms?: NoteRooms;
  /** Told after the composer posted: the new entry, or null when Notes did not return it. */
  onPosted?: (entry: StreamEntry | null) => void;
  /** Test hook: the clock for day headings. */
  now?: () => number;
}

/** New notes are picked up on this light poll while the view is on screen, and whenever it comes back into view. */
export const STREAM_POLL_MS = 60_000;
/** A refresh asked for sooner than this after the last one (focus flapping) is skipped. */
const REFRESH_GAP_MS = 5_000;
/** How long an entry jumped to stays marked. */
export const FLASH_MS = 1_600;

type LoadState = { kind: "loading" } | { kind: "ready" } | { kind: "waiting" } | { kind: "missing" } | { kind: "denied" } | { kind: "failed" };

/** The view: the lab's switch first, then the stream. */
export function StreamView(props: StreamViewProps) {
  const { mini } = props;
  const [on, setOn] = useState(() => streamOn(mini.settings));
  useEffect(() => mini.on("settings", (s) => setOn(streamOn(s as Record<string, unknown>))), [mini]);
  if (!on) {
    return (
      <div class="st-off" data-mini-region="stream" data-mini-region-label="Stream">
        <p>{STREAM_OFF}</p>
      </div>
    );
  }
  return <Stream {...props} />;
}

/** The Room the shell says this window is in (Customs), kept current; none outside a Room, with the lab off or an older SDK. */
export function useRoom(mini: Pick<StreamViewMini, "on"> & Partial<Pick<Mini, "room">>): RoomTag | undefined {
  const read = () => {
    try {
      return cleanRoom((mini as { room?: unknown }).room);
    } catch {
      return undefined;
    }
  };
  const [room, setRoom] = useState(read);
  useEffect(() => mini.on("room", (r: unknown) => setRoom(cleanRoom(r))), [mini]);
  return room;
}

const NO_ROOMS: NoteRooms = new Map();

function useStream(mini: StreamViewMini) {
  const [entries, setEntries] = useState<StreamEntry[]>([]);
  const [capped, setCapped] = useState(false);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const reading = useRef<StreamEntry[] | null>(null);
  const refreshAfterRead = useRef(false);
  const last = useRef(0);
  const alive = useRef(true);
  // Leaving the view stops following a request Mini is still asking about.
  const stop = useRef(new AbortController());
  useEffect(() => () => { alive.current = false; stop.current.abort(); }, []);

  const refresh = useCallback(async (force = false): Promise<void> => {
    if (!alive.current) return;
    if (reading.current) {
      // A successful post without a full entry still needs a read newer than this snapshot.
      if (force) refreshAfterRead.current = true;
      return;
    }
    if (!force && Date.now() - last.current < REFRESH_GAP_MS) return;
    const postedDuringRead: StreamEntry[] = [];
    reading.current = postedDuringRead;
    last.current = Date.now();
    let canFollowUp = false;
    try {
      const r = await loadEntries(mini, { signal: stop.current.signal, onWaiting: () => { if (alive.current) setState({ kind: "waiting" }); } });
      if (!alive.current) return;
      canFollowUp = r.kind === "ok" || r.kind === "failed";
      if (r.kind === "ok") {
        const notes = r.value.entries;
        // The read may have taken its snapshot before Notes confirmed a post. Only this in-flight read
        // carries those entries forward; a later refresh can reflect any edits or removals in Notes.
        if (postedDuringRead.length) {
          const ids = new Set(notes.map((e) => e.id));
          const justPosted = postedDuringRead.filter((e) => !ids.has(e.id));
          setEntries([...notes, ...justPosted].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)));
        } else setEntries(notes);
        setCapped(r.value.capped);
        setState({ kind: "ready" });
      } else {
        // Once Notes is gone or refuses the read, its old entries can't still populate Lists.
        if (r.kind === "missing" || r.kind === "denied") {
          setEntries([]);
          setCapped(false);
        }
        setState((s) => (r.kind === "failed" && s.kind === "ready" ? s : { kind: r.kind }));
      }
    } finally {
      reading.current = null;
      const followUp = refreshAfterRead.current;
      refreshAfterRead.current = false;
      if (followUp && canFollowUp && alive.current) void refresh(true);
    }
  }, [mini]);

  useEffect(() => {
    void refresh(true);
    // Back on screen (a pane shown again, the window focused): read again, at most every few seconds.
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const endPoll = mini.activeInterval?.(() => void refresh(), STREAM_POLL_MS, { resume: "always" });
    return () => {
      window.removeEventListener("focus", onFocus);
      endPoll?.();
    };
  }, [mini, refresh]);

  const add = useCallback((e: StreamEntry) => {
    if (reading.current && !reading.current.some((x) => x.id === e.id)) reading.current.push(e);
    setEntries((xs) => (xs.some((x) => x.id === e.id) ? xs : [...xs, e]));
  }, []);
  return { entries, capped, state, refresh, add };
}

function Stream({ mini, renderReplies, renderEntryTools, renderEnd, railExtra, onPosted, now, noteRooms = NO_ROOMS }: StreamViewProps) {
  const { entries, capped, state, refresh, add } = useStream(mini);
  const room = useRoom(mini);
  const here = room?.id;
  const [thisRoom, setThisRoom] = useState(false);
  const inView = useMemo(() => inRoomView(entries, noteRooms, here, thisRoom), [entries, noteRooms, here, thisRoom]);
  const [list, setList] = useState<string | null>(null);
  const counts = useMemo(() => tagCounts(inView), [inView]);
  // A list whose last entry went (edited in Notes) falls back to All.
  const current = list && counts.some((c) => c.tag === list) ? list : null;
  useEffect(() => {
    // An empty Room can hide a list temporarily. Forget the selection only when the loaded Stream
    // no longer has that tag, so a note added later cannot silently switch the view back.
    if (state.kind === "ready" && list && !current && !entries.some((e) => e.tags.includes(list))) {
      setList((chosen) => chosen === list ? null : chosen);
    }
  }, [current, entries, list, state.kind]);
  const shown = useMemo(() => inList(inView, current), [inView, current]);
  // Keep the calendar grouping on its minute bucket, but judge due state from one exact time throughout this render.
  const dueNow = now?.() ?? Date.now();
  const at = Math.floor(dueNow / 60_000) * 60_000;
  const days = useMemo(() => groupByDay(shown, at), [shown, at]);
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const reach = useMemo(() => companionReach(byId, noteRooms, here), [byId, noteRooms, here]);

  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);
  const jump = useCallback((id: string) => {
    const e = byId.get(id);
    if (!e) return;
    if (current && !e.tags.includes(current)) setList(null);
    if (thisRoom && here && !inRoomView([e], noteRooms, here, true).length) setThisRoom(false);
    pinned.current = false;
    setFlash((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  }, [byId, current, thisRoom, here, noteRooms]);
  const tools = useMemo<StreamTools>(() => ({ now: at, dueNow, entries: byId, reach, jump }), [at, dueNow, byId, reach, jump]);
  const walledIn = useCallback((id: string) => (walledFrom(id, noteRooms, here) ? noteRooms.get(id)?.roomName ?? "" : undefined), [noteRooms, here]);
  const end = state.kind === "ready" ? renderEnd?.(tools) : null;
  // Newest is at the bottom, by the box: keep the view there unless the person scrolled up to read. Replies arriving under the
  // last entry, and entries coming back, grow the page too.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [days, renderReplies, end]);
  // A jump: the entry comes into view and takes focus, so the keyboard and a screen reader land there too.
  useEffect(() => {
    if (!flash) return;
    const el = document.getElementById(entryDomId(flash.id));
    el?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
    const t = setTimeout(() => setFlash((f) => (f?.n === flash.n ? null : f)), FLASH_MS);
    return () => clearTimeout(t);
  }, [flash]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const posted = (e: StreamEntry | null) => {
    pinned.current = true;
    if (e) add(e);
    else void refresh(true);
    onPosted?.(e);
  };

  return (
    <div class="st-root" data-mini-region="stream" data-mini-region-label="Stream">
      <Rail counts={counts} total={inView.length} current={current} onPick={setList} extra={railExtra}
        room={room ? { name: room.name, thisRoom, onPick: setThisRoom } : undefined} />
      <div class="st-main">
        <div class="st-scroll" ref={scroller} onScroll={onScroll}>
          <h1 class="visually-hidden">Stream</h1>
          <Body state={state} days={days} filtered={current ? "list" : thisRoom && here ? "room" : undefined} capped={capped} tools={tools} flash={flash?.id} walledIn={walledIn} renderReplies={renderReplies} renderEntryTools={renderEntryTools} />
          {end}
        </div>
        <Composer mini={mini} disabled={state.kind === "missing"} onPosted={posted} />
      </div>
    </div>
  );
}

interface BodyProps {
  state: LoadState;
  days: Day<StreamEntry>[];
  /** What hides entries: a list, or "This room". */
  filtered?: "list" | "room";
  capped: boolean;
  tools: StreamTools;
  flash?: string;
  renderReplies?: StreamViewProps["renderReplies"];
  renderEntryTools?: StreamViewProps["renderEntryTools"];
  /** In a Room: the other Room an entry was written in, when it was (its name, or "" when not known). */
  walledIn?: (noteId: string) => string | undefined;
}

/** The element id of an entry, for jumps. */
export const entryDomId = (noteId: string): string => `st-e-${noteId}`;

function Body({ state, days, filtered, capped, tools, flash, renderReplies, renderEntryTools, walledIn }: BodyProps) {
  if (state.kind === "loading") {
    return (
      <div class="st-days" aria-busy="true">
        <span class="visually-hidden">Reading your notes</span>
        <Skeleton width="40%" /><Skeleton width="70%" /><Skeleton width="55%" />
      </div>
    );
  }
  if (state.kind !== "ready") return <p class="st-note" role="status">{loadWords(state.kind)}</p>;
  if (!days.length) {
    return <p class="st-note">{filtered === "list" ? "Nothing in this list yet." : filtered === "room" ? "Nothing written in this room yet. What you post here stays with it." : "Nothing here yet. Write your first thought in the box below."}</p>;
  }
  return (
    <div class="st-days">
      {capped && <p class="st-note">Showing your 500 most recently edited notes.</p>}
      {days.map((d) => (
        <section class="st-day" key={d.key} aria-labelledby={`st-day-${d.key}`}>
          <h2 class="st-day-head" id={`st-day-${d.key}`}>{d.label}</h2>
          <ol class="st-entries">
            {d.entries.map((e) => <Entry key={e.id} e={e} flash={flash === e.id} replies={renderReplies?.(e, tools)} tools={renderEntryTools?.(e, tools)} walledIn={walledIn?.(e.id)} />)}
          </ol>
        </section>
      ))}
    </div>
  );
}

const present = (c: ComponentChildren) => c !== undefined && c !== null && c !== false;

function Entry({ e, replies, tools, flash, walledIn }: { e: StreamEntry; replies?: ComponentChildren; tools?: ComponentChildren; flash?: boolean; walledIn?: string }) {
  const from = sourceLine(e);
  const hasReplies = present(replies);
  // A note of highlights from the Browser: its passages in their colours, with the page it came from (and its link) on top.
  const highlights = useMemo(() => highlightNote(e), [e]);
  return (
    <li class="st-entry" id={entryDomId(e.id)} tabIndex={-1} data-flash={flash ? "true" : undefined}>
      <span class="st-dot" aria-hidden="true" />
      <div class="st-entry-main">
        <div class="st-entry-row">
          {highlights ? <HighlightEntry note={highlights} /> : <div class="st-text">{e.body || <span class="muted">Empty note</span>}</div>}
          <time class="st-time" dateTime={new Date(e.createdAt).toISOString()}>{timeLabel(e.createdAt)}</time>
          {present(tools) && <div class="st-entry-tools">{tools}</div>}
        </div>
        {!highlights && e.links.length > 0 && (
          <ul class="st-cards" aria-label="Links">
            {e.links.map((l) => <li key={l.url}><Card l={l} /></li>)}
          </ul>
        )}
        {from && <div class="st-from">{from}</div>}
        {walledIn !== undefined && <div class="st-from">{`Written in ${walledIn || "another room"}. Companions here do not point back to it.`}</div>}
        {hasReplies && <div class="st-replies">{replies}</div>}
      </div>
    </li>
  );
}

function Card({ l }: { l: LinkCard }) {
  return (
    <a class="st-card" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
      <Icon name="link" size={14} />
      <span class="st-card-text">
        <span class="st-card-title">{l.title ?? l.host}</span>
        {l.title && <span class="st-card-host">{l.host}</span>}
      </span>
    </a>
  );
}

interface RoomChoice {
  name?: string;
  thisRoom: boolean;
  onPick: (thisRoom: boolean) => void;
}

/** In a Room: which entries the stream shows, the ones written in this Room or all of them. */
function RoomChips({ room }: { room: RoomChoice }) {
  const where = room.name ? `in ${room.name}` : "in this room";
  return (
    <fieldset class="st-rooms" aria-label="Which rooms">
      <button type="button" class="chip st-room-chip" aria-pressed={room.thisRoom} title={`Only what you wrote ${where}`} onClick={() => room.onPick(true)}>This room</button>
      <button type="button" class="chip st-room-chip" aria-pressed={!room.thisRoom} title="Everything in your stream" onClick={() => room.onPick(false)}>All rooms</button>
    </fieldset>
  );
}

function Rail({ counts, total, current, onPick, extra, room }: { counts: TagCount[]; total: number; current: string | null; onPick: (t: string | null) => void; extra?: ComponentChildren; room?: RoomChoice }) {
  const items: { tag: string | null; label: string; count: number }[] = [{ tag: null, label: "All", count: total }, ...counts.map((c) => ({ tag: c.tag, label: `#${c.tag}`, count: c.count }))];
  const ul = useRef<HTMLUListElement>(null);
  const focusVersion = useRef(0);
  useLayoutEffect(() => {
    const doc = ul.current?.ownerDocument;
    const moved = () => { focusVersion.current++; };
    doc?.addEventListener("focusin", moved, true);
    return () => doc?.removeEventListener("focusin", moved, true);
  }, []);
  // A reload can retire the focused tag button. Hand focus only to the same rail's current tab stop.
  const list = ul.current;
  const active = list?.ownerDocument.activeElement;
  const focusedTag = active?.matches("button.st-list") && list?.contains(active) ? active : undefined;
  const version = focusVersion.current;
  useLayoutEffect(() => {
    if (!list?.isConnected || ul.current !== list || !focusedTag || focusedTag.isConnected || version !== focusVersion.current) return;
    const doc = list.ownerDocument;
    if (doc.activeElement !== doc.body) return;
    list.querySelector<HTMLButtonElement>('button.st-list[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  // Arrow keys move along the lists; Tab enters at the one shown and leaves the rail.
  const onKeyDown = (ev: KeyboardEvent) => {
    const buttons = [...(ul.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = ev.key === "ArrowDown" || ev.key === "ArrowRight" ? Math.min(at + 1, buttons.length - 1)
      : ev.key === "ArrowUp" || ev.key === "ArrowLeft" ? Math.max(at - 1, 0)
      : ev.key === "Home" ? 0 : ev.key === "End" ? buttons.length - 1 : -1;
    if (next < 0) return;
    ev.preventDefault();
    buttons[next]?.focus();
  };
  return (
    <nav class="st-rail" aria-label="Lists">
      {room && <RoomChips room={room} />}
      <h2 class="cap st-rail-head">Lists</h2>
      <ul class="st-lists" ref={ul} onKeyDown={onKeyDown}>
        {items.map((it) => {
          const on = it.tag === current;
          return (
            <li key={it.tag ?? ""}>
              <button type="button" class="st-list" aria-pressed={on} tabIndex={on ? 0 : -1} onClick={() => onPick(it.tag)}
                aria-label={`${it.label}, ${it.count} ${it.count === 1 ? "entry" : "entries"}`}>
                <span class="st-list-name">{it.label}</span>
                <span class="st-list-count" aria-hidden="true">{it.count}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {counts.length === 0 && <p class="st-rail-hint">Add a #tag to an entry to make a list.</p>}
      {extra}
    </nav>
  );
}

function Composer({ mini, disabled, onPosted }: { mini: StreamMini; disabled: boolean; onPosted: (e: StreamEntry | null) => void }) {
  const id = useFieldId("st");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The box stays editable while Notes responds. Even retyping identical words starts a new draft.
  const revision = useRef(0);
  const text = postText(draft);
  const send = async () => {
    if (!text || sending || disabled) return;
    const sentRevision = revision.current;
    setSending(true);
    setNote(null);
    const r = await postEntry(mini, text, { onWaiting: () => setNote(postWords("waiting")) });
    setSending(false);
    if (r.kind === "ok") {
      if (revision.current === sentRevision) setDraft("");
      setNote(null);
      onPosted(r.value);
    } else setNote(postWords(r.kind));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && modPressed(e) && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (!e.repeat) void send();
    }
  };
  return (
    <form class="st-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label class="visually-hidden" for={id}>What are you thinking?</label>
      <textarea id={id} class="inp st-input" rows={2} value={draft} placeholder="What are you thinking?" disabled={disabled}
        aria-describedby={`${id}-hint`} onInput={(e) => { revision.current++; setDraft(e.currentTarget.value); }} onKeyDown={onKeyDown} />
      <div class="st-composer-row">
        <span id={`${id}-hint`} class="st-hint" aria-live="polite">{disabled ? "Posting is unavailable because Notes is not installed here." : note ?? `Saved to Notes. ${modKey()} Enter posts.`}</span>
        <Button type="submit" kind="primary" size="sm" icon="send" disabled={!text || sending || disabled}>{sending ? "Posting" : "Post"}</Button>
      </div>
    </form>
  );
}
