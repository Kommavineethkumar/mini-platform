// Labs · Stream: one chronological stream of everything jotted down, read from and written to the workspace's Notes. Entries
// are grouped by day with the time on the right and a dotted line joining them; links show as small cards; the rail's Lists
// (#tags with counts) filter the stream. Off unless the Agent's `labsStream` setting is on (Settings › Labs).
//
// Seams for companions (Companions.tsx): `StreamView` takes `renderReplies(entry)`, drawn under each entry in its `.st-replies`
// slot, `railExtra`, drawn in the rail under Lists, and `onPosted`, told about each entry the composer posts.
import { Button, Icon, Skeleton, modKey, modPressed, useFieldId } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { groupByDay, timeLabel, type Day } from "../../core/stream/days";
import { sourceLine, postText, type StreamEntry } from "../../core/stream/entries";
import { STREAM_OFF, streamOn } from "../../core/stream/gate";
import type { LinkCard } from "../../core/stream/links";
import { inList, tagCounts, type TagCount } from "../../core/stream/tags";
import { loadEntries, loadWords, postEntry, postWords, type StreamMini } from "./notes";
import "./stream.css";

export type StreamViewMini = StreamMini & Pick<Mini, "settings" | "on"> & Partial<Pick<Mini, "activeInterval">>;

export interface StreamViewProps {
  mini: StreamViewMini;
  /** Part 2 seam: what goes under an entry (a companion's replies). Return nothing to leave the slot out. */
  renderReplies?: (entry: StreamEntry) => ComponentChildren;
  /** Part 2 seam: more of the rail under Lists (the companions). */
  railExtra?: ComponentChildren;
  /** Told after the composer posted: the new entry, or null when Notes did not return it. */
  onPosted?: (entry: StreamEntry | null) => void;
  /** Test hook: the clock for day headings. */
  now?: () => number;
}

/** New notes are picked up on this light poll while the view is on screen, and whenever it comes back into view. */
export const STREAM_POLL_MS = 60_000;
/** A refresh asked for sooner than this after the last one (focus flapping) is skipped. */
const REFRESH_GAP_MS = 5_000;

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

function useStream(mini: StreamViewMini) {
  const [entries, setEntries] = useState<StreamEntry[]>([]);
  const [capped, setCapped] = useState(false);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const busy = useRef(false);
  const last = useRef(0);
  const alive = useRef(true);
  // Leaving the view stops following a request Mini is still asking about.
  const stop = useRef(new AbortController());
  useEffect(() => () => { alive.current = false; stop.current.abort(); }, []);

  const refresh = useCallback(async (force = false) => {
    if (busy.current || (!force && Date.now() - last.current < REFRESH_GAP_MS)) return;
    busy.current = true;
    last.current = Date.now();
    try {
      const r = await loadEntries(mini, { signal: stop.current.signal, onWaiting: () => { if (alive.current) setState({ kind: "waiting" }); } });
      if (!alive.current) return;
      if (r.kind === "ok") {
        setEntries(r.value.entries);
        setCapped(r.value.capped);
        setState({ kind: "ready" });
      } else setState((s) => (r.kind === "failed" && s.kind === "ready" ? s : { kind: r.kind }));
    } finally {
      busy.current = false;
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

  const add = useCallback((e: StreamEntry) => setEntries((xs) => (xs.some((x) => x.id === e.id) ? xs : [...xs, e])), []);
  return { entries, capped, state, refresh, add };
}

function Stream({ mini, renderReplies, railExtra, onPosted, now }: StreamViewProps) {
  const { entries, capped, state, refresh, add } = useStream(mini);
  const [list, setList] = useState<string | null>(null);
  const counts = useMemo(() => tagCounts(entries), [entries]);
  // A list whose last entry went (edited in Notes) falls back to All.
  const current = list && counts.some((c) => c.tag === list) ? list : null;
  const shown = useMemo(() => inList(entries, current), [entries, current]);
  const days = useMemo(() => groupByDay(shown, now?.() ?? Date.now()), [shown, now]);

  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  // Newest is at the bottom, by the box: keep the view there unless the person scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [days]);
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
      <Rail counts={counts} total={entries.length} current={current} onPick={setList} extra={railExtra} />
      <div class="st-main">
        <div class="st-scroll" ref={scroller} onScroll={onScroll}>
          <h1 class="visually-hidden">Stream</h1>
          <Body state={state} days={days} filtered={!!current} capped={capped} renderReplies={renderReplies} />
        </div>
        <Composer mini={mini} disabled={state.kind === "missing"} onPosted={posted} />
      </div>
    </div>
  );
}

function Body({ state, days, filtered, capped, renderReplies }: { state: LoadState; days: Day<StreamEntry>[]; filtered: boolean; capped: boolean; renderReplies?: (e: StreamEntry) => ComponentChildren }) {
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
    return <p class="st-note">{filtered ? "Nothing in this list yet." : "Nothing here yet. Write your first thought in the box below."}</p>;
  }
  return (
    <div class="st-days">
      {capped && <p class="st-note">Showing your 500 most recently edited notes.</p>}
      {days.map((d) => (
        <section class="st-day" key={d.key} aria-labelledby={`st-day-${d.key}`}>
          <h2 class="st-day-head" id={`st-day-${d.key}`}>{d.label}</h2>
          <ol class="st-entries">
            {d.entries.map((e) => <Entry key={e.id} e={e} replies={renderReplies?.(e)} />)}
          </ol>
        </section>
      ))}
    </div>
  );
}

function Entry({ e, replies }: { e: StreamEntry; replies?: ComponentChildren }) {
  const from = sourceLine(e);
  const hasReplies = replies !== undefined && replies !== null && replies !== false;
  return (
    <li class="st-entry">
      <span class="st-dot" aria-hidden="true" />
      <div class="st-entry-main">
        <div class="st-entry-row">
          <div class="st-text">{e.body || <span class="muted">Empty note</span>}</div>
          <time class="st-time" dateTime={new Date(e.createdAt).toISOString()}>{timeLabel(e.createdAt)}</time>
        </div>
        {e.links.length > 0 && (
          <ul class="st-cards" aria-label="Links">
            {e.links.map((l) => <li key={l.url}><Card l={l} /></li>)}
          </ul>
        )}
        {from && <div class="st-from">{from}</div>}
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

function Rail({ counts, total, current, onPick, extra }: { counts: TagCount[]; total: number; current: string | null; onPick: (t: string | null) => void; extra?: ComponentChildren }) {
  const items: { tag: string | null; label: string; count: number }[] = [{ tag: null, label: "All", count: total }, ...counts.map((c) => ({ tag: c.tag, label: `#${c.tag}`, count: c.count }))];
  const ul = useRef<HTMLUListElement>(null);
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
  const text = postText(draft);
  const send = async () => {
    if (!text || sending || disabled) return;
    setSending(true);
    setNote(null);
    const r = await postEntry(mini, text, { onWaiting: () => setNote(postWords("waiting")) });
    setSending(false);
    if (r.kind === "ok") {
      setDraft("");
      setNote(null);
      onPosted(r.value);
    } else setNote(postWords(r.kind));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && modPressed(e)) {
      e.preventDefault();
      void send();
    }
  };
  return (
    <form class="st-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label class="visually-hidden" for={id}>What are you thinking?</label>
      <textarea id={id} class="inp st-input" rows={2} value={draft} placeholder="What are you thinking?" disabled={disabled}
        aria-describedby={`${id}-hint`} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} onKeyDown={onKeyDown} />
      <div class="st-composer-row">
        <span id={`${id}-hint`} class="st-hint" aria-live="polite">{note ?? `Saved to Notes. ${modKey()} Enter posts.`}</span>
        <Button type="submit" kind="primary" size="sm" icon="send" disabled={!text || sending || disabled}>{sending ? "Posting" : "Post"}</Button>
      </div>
    </form>
  );
}
