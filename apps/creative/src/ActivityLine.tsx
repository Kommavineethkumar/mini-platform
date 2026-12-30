// What's happening (Labs): the session's activity, told calmly (activity.ts holds the rules and the words).
//
// - In the header, one line that says the newest thing someone else did. It beats once, in that person's colour, as it
//   comes in; a burst of the same kind counts up in place ("Kenji added 3 cards to Ideas") instead of stacking up. When
//   nothing has happened for a while it rests, dimmed, with how long ago.
// - Coming back to the window after a while, the line says what happened meanwhile, in one sentence. Opening a session
//   that was already going says what is there so far.
// - Pressing the line opens "What's happening": the last few happenings, newest first, with who and when; one about a
//   card brings that card into view and lights it.
// - Under each lane, while someone is writing in its Add box, "Kenji is writing" with their face and three slow dots; a
//   card someone is changing wears their colour and their name.
//
// It is quiet for screen readers on purpose: the line is a button whose name is the newest happening, so it is there when
// asked for, and nothing is announced on its own (the kit's live bar already says hands and the countdown).
import { Fragment } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden, peerHue, peerInitials, Popover, type CollabPeerLike, type LiveSessionLike } from "@mini/kit";
import { hashOf } from "./lightUp";
import "./ActivityLine.css";
import type { Board, Entry, Item, Person } from "./model";
import type { Room } from "./rooms";
import {
  agoText, awayText, foldIn, happeningsBetween, happeningText, historyOf, sightOf, soFarText, writingKey, writingOf, writingText,
  type Happening, type LiveBits, type Sight, type WritingAt,
} from "./activity";

/** A line this new beats and stands out; older, it rests. */
export const FRESH_MS = 4000;
/** Hidden at least this long counts as having been away. */
export const AWAY_MS = 20_000;
/** How long "While you were away" and "So far" stay on the line unless something newer comes. */
export const BACK_MS = 30_000;
/** Comings and goings in the first moments after opening are the room filling in, not news. */
export const SETTLE_MS = 3000;
/** How long a writer stays "writing" after their last key press. */
export const WRITING_IDLE_MS = 6000;

const NO_LIVE: LiveBits = { hands: [], spotlight: null, timer: null, host: null };

export interface ActivityInput {
  on: boolean;
  /** The board has loaded: the first sight is what was already there. */
  ready: boolean;
  /** The entries the board shows (cards face down in a round left out). */
  entries: readonly Entry<Item>[];
  board: Board;
  peers: readonly CollabPeerLike[];
  live: LiveSessionLike | null;
  me: string;
  /** The cards this person put in without their name. */
  mine?: ReadonlySet<string>;
  veiled: boolean;
}

export interface Activity {
  log: readonly Happening[];
  /** Where the happenings since I came back begin (an index into log), or null. */
  awayFrom: number | null;
  /** The line to show instead of the newest happening, for a while: "While you were away: …" or "So far: …". */
  summary: { text: string; tone: "away" | "sofar"; at: number } | null;
  dropSummary(): void;
}

/** Follows the session and keeps its happenings. Does nothing while `on` is false. */
function bitsOf(session: LiveSessionLike): LiveBits {
  const snap = session.snapshot();
  const st = snap?.state;
  if (snap?.phase !== "live" || !st) return NO_LIVE;
  return { hands: snap.hands.map((h) => ({ id: h.id, name: h.name })), spotlight: st.spotlight, timer: st.timer, host: st.host };
}

/**
 * What of the live session the line tells: hands, spotlight, timer and host. Reactions and every other signal change
 * the session many times a minute in a crowd; this hands on a change only when one of those four did, so the session
 * screen that holds it is not drawn again for a reaction.
 */
function useLiveBits(session: LiveSessionLike | null): LiveBits {
  const [bits, setBits] = useState<LiveBits>(() => (session ? bitsOf(session) : NO_LIVE));
  const key = useRef("");
  useEffect(() => {
    const take = () => {
      const next = session ? bitsOf(session) : NO_LIVE;
      const k = JSON.stringify(next);
      if (k === key.current) return;
      key.current = k;
      setBits(next);
    };
    take();
    return session ? session.subscribe(take) : undefined;
  }, [session]);
  return bits;
}

export function useActivity({ on, ready, entries, board, peers, live, me, mine, veiled }: ActivityInput): Activity {
  const bits = useLiveBits(on ? live : null);
  const lanes = board.lanes;
  const laneTitle = useCallback((id: string) => lanes.find((l) => l.lane.id === id)?.lane.title, [lanes]);
  const people = useMemo(() => peers.map((p) => ({ id: p.id, name: p.name })), [peers]);
  const sight = useMemo<Sight | null>(() => (on && ready ? sightOf(entries, people, bits) : null), [on, ready, entries, people, bits]);

  const prev = useRef<Sight | null>(null);
  const opened = useRef(0);
  const [log, setLog] = useState<Happening[]>([]);
  const [summary, setSummary] = useState<Activity["summary"]>(null);
  const [awayFrom, setAwayFrom] = useState<number | null>(null);
  const logLen = useRef(0);
  logLen.current = log.length;

  useEffect(() => {
    if (!on) { prev.current = null; setLog([]); setSummary(null); setAwayFrom(null); return; }
    if (!sight) return;
    const before = prev.current;
    prev.current = sight;
    const now = Date.now();
    const telling = { me, veiled, laneTitle, ...(mine ? { mine } : {}) };
    if (!before) {
      opened.current = now;
      setLog(historyOf(entries, board, telling));
      const sofar = soFarText(entries, board, me, veiled);
      setSummary(sofar ? { text: sofar, tone: "sofar", at: now } : null);
      return;
    }
    let fresh = happeningsBetween(before, sight, { ...telling, now });
    if (now - opened.current < SETTLE_MS) fresh = fresh.filter((h) => h.kind !== "joined" && h.kind !== "left");
    if (fresh.length) setLog((l) => foldIn(l, fresh));
    // Only the board, the people and the live session drive this; the rest is read as it is.
  }, [on, sight]);

  // Away: the window (or Mini's pane) was hidden for a while. What came in meanwhile is told once, on return.
  const hiddenAt = useRef<number | null>(null);
  const awayMark = useRef<{ at: number; index: number } | null>(null);
  useEffect(() => {
    if (!on) return;
    const hide = () => { if (hiddenAt.current === null) hiddenAt.current = Date.now(); if (!awayMark.current) awayMark.current = { at: Date.now(), index: logLen.current }; };
    const show = () => {
      const at = hiddenAt.current;
      hiddenAt.current = null;
      const mark = awayMark.current;
      awayMark.current = null;
      if (at === null || !mark || Date.now() - at < AWAY_MS) return;
      // Read the log as it stands now (setState with the old value hands it over without a change).
      setLog((l) => {
        const since = l.slice(Math.min(mark.index, l.length)).filter((h) => !h.past);
        const text = awayText(since);
        if (text) { setSummary({ text, tone: "away", at: Date.now() }); setAwayFrom(Math.min(mark.index, l.length)); }
        return l;
      });
    };
    const onVis = () => { if (document.visibilityState === "hidden") hide(); else show(); };
    if (document.visibilityState === "hidden" || frameHidden()) hide();
    document.addEventListener("visibilitychange", onVis);
    const off = onFrameHidden((h) => { if (h) hide(); else show(); });
    return () => { document.removeEventListener("visibilitychange", onVis); off(); };
  }, [on]);

  // A summary gives way after a while, or as soon as something newer comes in.
  useEffect(() => {
    if (!summary) return;
    const t = setTimeout(() => setSummary(null), BACK_MS);
    return () => clearTimeout(t);
  }, [summary]);
  const newest = log[log.length - 1];
  const sumAt = summary?.at ?? 0;
  useEffect(() => { if (newest && !newest.past && newest.at > sumAt) setSummary(null); }, [newest, sumAt]);

  const dropSummary = useCallback(() => setSummary(null), []);
  return { log, awayFrom, summary, dropSummary };
}

// ---------------------------------------------------------------- the line

interface Face { name: string; initials: string; hue: number }
function facesOf(who: readonly Person[], hues: ReadonlyMap<string, number>, max = 3): Face[] {
  return who.slice(0, max).map((p) => ({ name: p.name, initials: peerInitials(p.name), hue: hues.get(p.name) ?? peerHue(hashOf(p.name)) }));
}

function Faces({ who, hues }: { who: readonly Person[]; hues: ReadonlyMap<string, number> }) {
  if (who.length === 0) return <span class="act-faces"><span class="act-face act-face-app" aria-hidden="true">✦</span></span>;
  return (
    <span class="act-faces" aria-hidden="true">
      {facesOf(who, hues).map((f) => <span key={f.name} class="act-face" data-peer-hue={f.hue}>{f.initials}</span>)}
    </span>
  );
}

/** Ticks while shown, so "3 min" stays true; stops while nobody can see it. */
function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    const follow = (hidden: boolean) => {
      clearInterval(t); t = undefined;
      if (hidden) return;
      setNow(Date.now());
      t = setInterval(() => setNow(Date.now()), every);
    };
    follow(frameHidden());
    const off = onFrameHidden(follow);
    return () => { off(); clearInterval(t); };
  }, [every]);
  return now;
}

export interface ActivityLineProps {
  activity: Activity;
  hues: ReadonlyMap<string, number>;
  /** Brings a card into view and lights it. */
  onShowCard: (id: string) => void;
  /** Whether a card is still on the board. */
  hasCard: (id: string) => boolean;
}

/** The header's line. Draws nothing until there is something to say. */
export function ActivityLine({ activity, hues, onShowCard, hasCard }: ActivityLineProps) {
  const { log, summary, awayFrom } = activity;
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = useNow(open ? 5000 : 15_000);
  const newest = log[log.length - 1];
  // While the newest line is fresh, one timer lets it settle to rest on time.
  const [, rest] = useState(0);
  useEffect(() => {
    if (!newest || newest.past) return;
    const left = FRESH_MS - (Date.now() - newest.at);
    if (left <= 0) return;
    const t = setTimeout(() => rest((n) => n + 1), left + 20);
    return () => clearTimeout(t);
  }, [newest]);
  const at = Math.max(now, Date.now());
  const isFresh = !!newest && !newest.past && at - newest.at < FRESH_MS;

  const lead = summary ? null : newest ?? null;
  if (!summary && !lead) return null;
  const text = summary ? summary.text : lead ? happeningText(lead) : "";
  const hue = lead?.who[0] ? hues.get(lead.who[0].name) ?? peerHue(hashOf(lead.who[0].name)) : undefined;
  const ago = lead ? agoText(lead.at, at) : "";
  const label = summary || !lead ? `${text}. Show what's happening` : `${text}, ${ago === "now" ? "just now" : `${ago} ago`}. Show what's happening`;
  const toggle = () => {
    if (open) { setOpen(null); return; }
    const r = button.current?.getBoundingClientRect();
    if (r) setOpen({ x: Math.max(8, r.right - LIST_WIDTH), y: r.bottom + 4 });
    activity.dropSummary();
  };
  return (
    <>
      <button ref={button} type="button" class={`act-line${isFresh ? " fresh" : ""}${summary ? ` ${summary.tone}` : ""}`} aria-label={label}
        aria-haspopup="dialog" aria-expanded={open !== null} onClick={toggle} title={text}>
        <span key={lead ? `${lead.key}:${lead.count}` : summary?.tone} class="act-dot" data-peer-hue={hue} aria-hidden="true" />
        <span class="act-swap" aria-hidden="true">
          <span key={lead ? lead.key : `s:${summary?.at}`} class="act-text">{text}</span>
        </span>
        {lead && !isFresh && <span class="act-ago" aria-hidden="true">{ago}</span>}
      </button>
      {open && (
        <Popover x={open.x} y={open.y} width={LIST_WIDTH} label="What's happening" role="dialog" onClose={() => { setOpen(null); button.current?.focus(); }}>
          <ActivityList log={log} awayFrom={awayFrom} hues={hues} now={now} hasCard={hasCard}
            onShowCard={(id) => { setOpen(null); onShowCard(id); }} />
        </Popover>
      )}
    </>
  );
}

const LIST_WIDTH = 320;
/** The list shows this many, newest first. */
export const LIST_MAX = 12;

/** "What's happening": the last few happenings, newest first, a quiet rule where I came back and where I arrived. */
export function ActivityList({ log, awayFrom, hues, now, hasCard, onShowCard }: {
  log: readonly Happening[]; awayFrom: number | null; hues: ReadonlyMap<string, number>; now: number;
  hasCard: (id: string) => boolean; onShowCard: (id: string) => void;
}) {
  const rows = log.map((h, i) => ({ h, i })).slice(-LIST_MAX).reverse();
  const firstPast = log.findIndex((h) => h.past);
  const lastPast = firstPast < 0 ? -1 : log.reduce((n, h, i) => (h.past ? i : n), -1);
  return (
    <div class="act-list">
      <h2 class="act-head">What's happening</h2>
      {rows.length === 0 ? <p class="act-empty muted">Nothing yet. What other people do here will show up as it happens.</p> : (
        <ol class="act-rows">
          {rows.map(({ h, i }) => {
            const card = h.card && hasCard(h.card) ? h.card : null;
            const body = (
              <>
                <Faces who={h.who} hues={hues} />
                <span class="act-row-text">{happeningText(h)}</span>
                <span class="act-row-ago muted">{agoText(h.at, now)}</span>
              </>
            );
            return (
              <Fragment key={h.key}>
                {/* The rule sits above the first row that came after it (the list runs newest first). */}
                {awayFrom !== null && i === awayFrom - 1 && i < log.length - 1 && <li class="act-rule" aria-hidden="true"><span>Before you looked away</span></li>}
                {lastPast >= 0 && i === lastPast && i < log.length - 1 && <li class="act-rule" aria-hidden="true"><span>Before you came in</span></li>}
                <li class={`act-row${h.past ? " past" : ""}`}>
                  {card ? <button type="button" class="act-row-btn" title="Show this card" onClick={() => onShowCard(card)}>{body}</button> : <span class="act-row-btn">{body}</span>}
                </li>
              </Fragment>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- who is writing

export interface Writer { name: string; hue: number }
export interface Writers { lanes: ReadonlyMap<string, Writer[]>; cards: ReadonlyMap<string, Writer[]> }
export const NO_WRITERS: Writers = { lanes: new Map(), cards: new Map() };

/** Who is writing where, from the people here (never me). */
export function writersOf(peers: readonly CollabPeerLike[], me: string): Writers {
  const lanes = new Map<string, Writer[]>();
  const cards = new Map<string, Writer[]>();
  for (const p of peers) {
    if (p.id === me) continue;
    const at = writingOf(p.editing);
    if (!at) continue;
    const w = { name: p.name, hue: peerHue(p.hue) };
    const into = "lane" in at ? lanes : cards;
    const k = "lane" in at ? at.lane : at.card;
    const list = into.get(k) ?? [];
    if (!list.some((x) => x.name === w.name)) list.push(w);
    into.set(k, list);
  }
  return lanes.size || cards.size ? { lanes, cards } : NO_WRITERS;
}

/** Under a lane: "Kenji is writing" with their faces and three slow dots. */
export function WritingLine({ writers }: { writers: readonly Writer[] }) {
  const text = writingText(writers.map((w) => ({ id: w.name, name: w.name })));
  return (
    <p class="act-writing" title={text}>
      <span class="act-faces" aria-hidden="true">
        {writers.slice(0, 3).map((w) => <span key={w.name} class="act-face" data-peer-hue={w.hue}>{peerInitials(w.name)}</span>)}
      </span>
      <span class="act-writing-text">{text}</span>
      <span class="act-writing-dots" aria-hidden="true"><i /><i /><i /></span>
    </p>
  );
}

/** A card someone else is changing wears their colour and their name (drawn by CSS from two attributes). */
export function useCardWriters(container: { current: HTMLElement | null }, cards: Writers["cards"]): void {
  useLayoutEffect(() => {
    const root = container.current;
    if (!root || cards.size === 0) return;
    const marked: HTMLElement[] = [];
    for (const [id, who] of cards) {
      const el = root.querySelector<HTMLElement>(`.card[data-card="${CSS.escape(id)}"]`);
      if (!el || !who[0]) continue;
      el.setAttribute("data-writer", who.length === 1 ? `${who[0].name} is changing this` : `${who.length} people are changing this`);
      el.style.setProperty("--writer", `var(--peer-${who[0].hue})`);
      marked.push(el);
    }
    return () => { for (const el of marked) { el.removeAttribute("data-writer"); el.style.removeProperty("--writer"); } };
  });
}

/**
 * Says, through presence, where I am writing: a lane's Add box while it holds words, or a card being changed. Cleared on
 * leaving the box, on sending (the box empties) and after a few quiet seconds.
 */
export function useWritingPresence(on: boolean, room: Room<unknown> | Room<Item> | null, container: { current: HTMLElement | null }, onWhere?: (at: WritingAt | null) => void): void {
  // Where I am writing also goes to whoever asked (App, for Live now on Home); kept in a ref so a new callback does not
  // restart the listeners.
  const tell = useRef(onWhere);
  tell.current = onWhere;
  useEffect(() => {
    const root = container.current;
    if (!on || !room || !root) return;
    let current: string | null = null;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const set = (at: WritingAt | null) => {
      const key = at ? writingKey(at) : null;
      if (key === current) return;
      current = key;
      try { room.setPresence({ editing: key }); } catch { /* a closed room says nothing */ }
      tell.current?.(at);
    };
    const where = (t: EventTarget | null): WritingAt | null => {
      if (!(t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement)) return null;
      if (t.closest(".lane-add")) { const lane = t.closest<HTMLElement>("section.lane[data-lane]")?.dataset.lane; return lane ? { lane } : null; }
      if (t.closest(".card-edit")) { const card = t.closest<HTMLElement>("[data-card]")?.dataset.card; return card ? { card } : null; }
      return null;
    };
    const onInput = (e: Event) => {
      const at = where(e.target);
      if (!at) return;
      clearTimeout(idle);
      const value = (e.target as HTMLTextAreaElement).value;
      if (!value.trim()) { set(null); return; }
      set(at);
      idle = setTimeout(() => set(null), WRITING_IDLE_MS);
    };
    // A card added with Enter empties its field without an input event: nobody is writing it any more.
    let sent: ReturnType<typeof setTimeout> | undefined;
    const onEnter = (e: KeyboardEvent) => {
      const field = e.target as HTMLTextAreaElement;
      if (e.key !== "Enter" || !where(field)) return;
      clearTimeout(sent);
      sent = setTimeout(() => { if (!field.value.trim()) { clearTimeout(idle); set(null); } }, 80);
    };
    const onOut = (e: FocusEvent) => { if (where(e.target)) { clearTimeout(idle); set(null); } };
    root.addEventListener("input", onInput);
    root.addEventListener("focusout", onOut);
    root.addEventListener("keydown", onEnter);
    return () => { root.removeEventListener("keydown", onEnter); clearTimeout(sent); root.removeEventListener("input", onInput); root.removeEventListener("focusout", onOut); clearTimeout(idle); set(null); };
  }, [on, room, container]);
}
