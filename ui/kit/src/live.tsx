// Live session controls: the bar a running session shows, the people in it and the reactions passing through.
// They draw the SDK's live session (sdk/js/src/live.ts), which runs over any collab room, so every app that goes
// live looks and behaves the same.
//
// The types here are structural on purpose, like collab.tsx: the kit does not import the SDK, and an SDK
// `LiveSession` satisfies `LiveSessionLike` as is. CSS in tokens.css (.live-bar, .live-people, .live-burst).
//
// Meaning is never carried by colour alone: "Live", the host, a raised hand and a finished countdown are all words.
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { peerHue, peerInitials, peerShape } from "./collab";
import { Button, Icon, MenuItem, MenuSep, Pill, Popover } from "./components";
import { frameHidden, onFrameHidden } from "./motion";
import { useDoorMotion, useDoorway, type DoorPlace } from "./doorway";

// ---------------------------------------------------------------- structural types

export type LiveReactionLike = "agree" | "applause" | "love" | "laugh" | "unsure";

export interface LivePersonLike {
  id: string;
  name: string;
  /** Index into the kit presence palette; null for me. */
  hue: number | null;
  me: boolean;
  host: boolean;
  /** When the hand went up, or null. */
  hand: number | null;
  reaction: LiveReactionLike | null;
  focus: string | null;
  /** Their role only lets them look, so they are not offered the host's seat. */
  onlyLooks?: true;
}

export interface LiveBurstLike { key: string; kind: LiveReactionLike; id: string; name: string; hue: number | null; me: boolean }

export interface LiveStateLike {
  title: string;
  kind: string;
  host: { id: string; name: string };
  startedAt: number;
  endedAt: number | null;
  timer: { label: string; startedAt: number; endsAt: number } | null;
  spotlight: string | null;
}

export interface LiveSnapshotLike {
  state: LiveStateLike | null;
  phase: "idle" | "live" | "ended";
  people: LivePersonLike[];
  hands: LivePersonLike[];
  bursts: LiveBurstLike[];
  me: { id: string; name: string; hand: boolean; host: boolean };
  hostHere: boolean;
  canStart: boolean;
  canControl: boolean;
  canTakeOver: boolean;
}

export type LiveResultLike = { ok: true } | { ok: false; reason: string; error?: unknown };

export interface LiveSessionLike {
  snapshot(): LiveSnapshotLike;
  subscribe(cb: () => void): () => void;
  end(): Promise<LiveResultLike>;
  takeOver(): Promise<LiveResultLike>;
  passHost(id: string): Promise<LiveResultLike>;
  setTimer(minutes: number, label?: string): Promise<LiveResultLike>;
  clearTimer(): Promise<LiveResultLike>;
  raiseHand(up: boolean): boolean;
  react(kind: LiveReactionLike): boolean;
}

// ---------------------------------------------------------------- words

/** A reaction is a picture with a name: the picture is decoration, the name is what a screen reader hears. */
export const LIVE_REACTION_MARKS: Record<LiveReactionLike, { glyph: string; label: string }> = {
  agree: { glyph: "👍", label: "Agree" },
  applause: { glyph: "👏", label: "Applause" },
  love: { glyph: "❤️", label: "Love" },
  laugh: { glyph: "😄", label: "Laugh" },
  unsure: { glyph: "🤔", label: "Not sure" },
};

const REACTIONS = Object.keys(LIVE_REACTION_MARKS) as LiveReactionLike[];

/** Countdown lengths a host can pick, in minutes. */
export const LIVE_TIMERS = [1, 3, 5, 10, 15] as const;

const two = (n: number): string => String(n).padStart(2, "0");

/**
 * A length of time as a clock: "0:07", "4:05", "1:02:03". A countdown rounds up, so it reads 0:01 until it is
 * really over; time that has passed rounds down.
 */
export function liveClock(ms: number, round: "down" | "up" = "down"): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const total = round === "up" ? Math.ceil(safe / 1000) : Math.floor(safe / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** A length of time in words: "under a minute", "1 minute", "23 minutes", "1 hr 5 min". */
export function liveSpan(ms: number): string {
  const minutes = Math.floor((Number.isFinite(ms) ? Math.max(0, ms) : 0) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} hr` : `${Math.floor(minutes / 60)} hr ${rest} min`;
}

/** Why a host action did not happen, as a sentence. Unknown reasons read as a plain failure. */
export function liveRefusalText(reason: string): string {
  switch (reason) {
    case "read_only": return "You can follow this session, but your role cannot run it.";
    case "invalid": return "That did not look right. Check it and try again.";
    case "not_live": return "There is no session running.";
    case "already_live": return "A session is already running here.";
    case "not_host": return "Only the host can do that.";
    case "host_here": return "The host is still here.";
    case "not_here": return "That person has left the session.";
    case "only_looks": return "That person can only look here, so they cannot run the session.";
    default: return "That did not go through. Try again.";
  }
}

/** Who has a hand up, as a sentence. Empty when nobody has. */
export function liveHandsText(hands: Pick<LivePersonLike, "name" | "me">[]): string {
  const names = hands.map((h) => (h.me ? "You" : h.name));
  if (names.length === 0) return "";
  if (names.length === 1) return hands[0].me ? "You have a hand up" : `${names[0]} has a hand up`;
  if (names.length === 2) return `${names[0]} and ${names[1]} have hands up`;
  return `${names.length} hands up: ${names.join(", ")}`;
}

// ---------------------------------------------------------------- hooks

/** Follow a live session: re-renders whenever its snapshot changes. null while there is no session to follow. */
export function useLiveSession(session: LiveSessionLike | null | undefined): LiveSnapshotLike | null {
  const [, bump] = useState(0);
  const snap = session ? session.snapshot() : null;
  const drawn = useRef(snap);
  drawn.current = snap;
  useEffect(() => {
    if (!session) return;
    // Anything that changed between the render and the subscription is picked up here.
    if (session.snapshot() !== drawn.current) bump((n) => n + 1);
    return session.subscribe(() => bump((n) => n + 1));
  }, [session]);
  return snap;
}

/**
 * The time, kept current while `active`: a countdown and an elapsed clock need a tick of their own. The tick stops
 * while the frame is hidden (parked by the shell or in a hidden window) and catches up at once when it is shown.
 */
export function useLiveNow(active: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let t: ReturnType<typeof setInterval> | undefined;
    const follow = (hidden: boolean) => {
      if (hidden) { clearInterval(t); t = undefined; return; }
      if (t !== undefined) return;
      setNow(Date.now());
      t = setInterval(() => setNow(Date.now()), everyMs);
    };
    follow(frameHidden());
    const off = onFrameHidden(follow);
    return () => { off(); clearInterval(t); };
  }, [active, everyMs]);
  return now;
}

/**
 * What a screen reader should hear without being asked: the countdown ending, and, for the host, a hand going up.
 * Reactions are left out on purpose, since a room full of them would talk over the session.
 */
function useLiveAnnouncement(snap: LiveSnapshotLike, timeUp: boolean): string {
  const [text, setText] = useState("");
  const before = useRef<Set<string> | null>(null);
  const wasUp = useRef(timeUp);
  useEffect(() => {
    const ids = new Set(snap.hands.map((h) => h.id));
    const seen = before.current;
    before.current = ids;
    if (!seen || !snap.canControl) return;
    const fresh = snap.hands.filter((h) => !h.me && !seen.has(h.id));
    if (fresh.length > 0) setText(`${fresh.map((h) => h.name).join(", ")} raised a hand`);
    else if (ids.size < seen.size) setText("");
  }, [snap]);
  useEffect(() => {
    if (timeUp && !wasUp.current) setText("Time is up");
    wasUp.current = timeUp;
  }, [timeUp]);
  return text;
}

// ---------------------------------------------------------------- the bar

export interface LiveBarProps {
  session: LiveSessionLike;
  /** The app's own word for each kind of session ({ brainstorm: "Brainstorm" }). A kind without one is shown as written. */
  kindLabels?: Record<string, string>;
  /** Countdown lengths the host can pick, in minutes. */
  timers?: readonly number[];
  /** Given when the app keeps its list of people out of sight: the raised-hands count then opens it. */
  onPeople?: () => void;
  /** Keep a quiet line on screen after the session has ended, saying how long it ran. */
  showEnded?: boolean;
  /** The time to draw. Left out, the bar keeps its own clock. */
  now?: number;
}

/**
 * The strip a live session shows to everyone in it: what is running and who hosts, the countdown, raised hands and
 * passing reactions, my own hand and reactions, and, for the host, the countdown and the end of the session.
 * Draws nothing while no session is running: starting one is the app's business, since only it knows what a
 * session is about.
 */
export function LiveBar(p: LiveBarProps): JSX.Element | null {
  const { session, kindLabels, timers = LIVE_TIMERS } = p;
  const snap = useLiveSession(session)!;
  const { state } = snap;
  const live = snap.phase === "live" && state !== null;
  const ticking = useLiveNow(live && p.now === undefined);
  const now = p.now ?? ticking;
  const [notice, setNotice] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const timerBtn = useRef<HTMLSpanElement>(null);
  // The five reactions wait behind one "React" button, so the bar stays inside the Simple First budget of about six
  // controls (docs/dev/SIMPLE_FIRST.md). The button wears the last reaction sent, so sending it again is one step more.
  const [reacting, setReacting] = useState<{ x: number; y: number } | null>(null);
  const [lastReaction, setLastReaction] = useState<LiveReactionLike>("agree");
  const reactBtn = useRef<HTMLSpanElement>(null);
  // Never more than the countdown's own length: this clock may be a moment behind the one that
  // started it, and a five minute countdown must not open on 5:01.
  const left = live && state.timer
    ? Math.max(0, Math.min(state.timer.endsAt - now, state.timer.endsAt - state.timer.startedAt))
    : null;
  const timeUp = left === 0;
  const said = useLiveAnnouncement(snap, timeUp);

  // Host controls belong to the host: whatever was half-open closes when the session or the role changes.
  useEffect(() => {
    if (!snap.canControl) { setEnding(false); setMenu(null); }
  }, [snap.canControl]);
  useEffect(() => { if (!live) { setNotice(null); setReacting(null); } }, [live]);

  if (!state) return null;

  if (!live) {
    if (snap.phase !== "ended" || !p.showEnded || state.endedAt === null) return null;
    return (
      <section class="live-bar" data-phase="ended" aria-label="Last live session">
        <div class="live-bar-what">
          <Icon name="history" size={14} />
          <span class="live-bar-title">{state.title}</span>
          <span class="live-bar-meta">Ended · ran {liveSpan(state.endedAt - state.startedAt)}</span>
        </div>
      </section>
    );
  }

  const run = (action: Promise<LiveResultLike>): void => {
    void action.then(
      (r) => setNotice(r.ok ? null : liveRefusalText(r.reason)),
      () => setNotice(liveRefusalText("failed")),
    );
  };
  const openMenu = (): void => {
    const r = timerBtn.current?.getBoundingClientRect();
    setMenu(menu ? null : { x: r?.left ?? 8, y: (r?.bottom ?? 8) + 4 });
  };
  const pick = (minutes: number): void => { setMenu(null); run(session.setTimer(minutes)); };
  const openReactions = (): void => {
    const r = reactBtn.current?.getBoundingClientRect();
    setReacting(reacting ? null : { x: r?.left ?? 8, y: (r?.bottom ?? 8) + 4 });
  };
  const react = (kind: LiveReactionLike): void => { setReacting(null); setLastReaction(kind); session.react(kind); };

  const kind = kindLabels?.[state.kind] ?? state.kind;
  const host = snap.canControl ? "You are hosting" : snap.hostHere ? `Hosted by ${state.host.name}` : "The host has left";
  const timerName = state.timer?.label.trim() || "Timer";
  const hands = liveHandsText(snap.hands);

  return (
    <section class="live-bar" data-phase="live" aria-label={`Live session: ${state.title}`}>
      <div class="live-bar-what">
        <Pill kind="ok" dot>Live</Pill>
        <span class="live-bar-title">{state.title}</span>
        <span class="live-bar-meta">
          {kind} · <span role="timer" aria-label={`Running for ${liveSpan(now - state.startedAt)}`}>{liveClock(now - state.startedAt)}</span>
        </span>
        <span class="live-bar-meta" data-host={snap.hostHere ? "here" : "left"}>{host}</span>
        {snap.canTakeOver && <Button size="sm" onClick={() => run(session.takeOver())}>Take over as host</Button>}
      </div>

      {left !== null && (
        <span class="live-timer" role="timer" data-done={timeUp ? "true" : undefined}
          aria-label={timeUp ? `${timerName}: time is up` : `${timerName}: ${liveClock(left, "up")} left`}>
          <Icon name="clock" size={13} />
          <span>{timerName}</span>
          <span>{timeUp ? "Time is up" : liveClock(left, "up")}</span>
        </span>
      )}

      {snap.hands.length > 0 && (p.onPeople
        ? <Button size="sm" kind="ghost" icon="hand" class="live-hands" label={`${hands}. Show people`} title={hands} onClick={p.onPeople}>{snap.hands.length}</Button>
        : <span class="live-hands" role="img" aria-label={hands} title={hands}><Icon name="hand" size={14} />{snap.hands.length}</span>)}

      {snap.bursts.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul role="list" class="live-bursts" aria-label="Reactions">
          {snap.bursts.map((b) => (
            <li key={b.key} class="live-burst" data-peer-hue={b.hue === null ? undefined : peerHue(b.hue)}>
              <span aria-hidden="true">{LIVE_REACTION_MARKS[b.kind].glyph}</span>
              <span>{b.me ? "You" : b.name}</span>
              <span class="sr-only">: {LIVE_REACTION_MARKS[b.kind].label}</span>
            </li>
          ))}
        </ul>
      )}

      <div class="live-bar-group" role="group" aria-label="Your hand and reactions">
        <Button size="sm" icon="hand" class="live-hand" pressed={snap.me.hand} onClick={() => { session.raiseHand(!snap.me.hand); }}>Raise hand</Button>
        <span ref={reactBtn} class="live-bar-anchor">
          <Button size="sm" class="live-react-open" label="React" haspopup="menu" expanded={reacting !== null} onClick={openReactions}>
            <span aria-hidden="true">{LIVE_REACTION_MARKS[lastReaction].glyph}</span> React
          </Button>
        </span>
      </div>

      {snap.canControl && (
        <div class="live-bar-group" role="group" aria-label="Host controls">
          {ending ? (
            <>
              <span class="live-bar-meta">End for everyone?</span>
              <Button size="sm" kind="danger" onClick={() => { setEnding(false); run(session.end()); }}>End session</Button>
              <Button size="sm" onClick={() => setEnding(false)}>Keep going</Button>
            </>
          ) : (
            <>
              <span ref={timerBtn} class="live-bar-anchor">
                <Button size="sm" icon="clock" haspopup="menu" expanded={menu !== null} onClick={openMenu}>Timer</Button>
              </span>
              <Button size="sm" kind="danger" onClick={() => setEnding(true)}>End</Button>
            </>
          )}
        </div>
      )}

      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label="Countdown" onClose={() => setMenu(null)}>
          {timers.map((m) => (
            <MenuItem key={m} icon="clock" onClick={() => pick(m)}>{m === 1 ? "1 minute" : `${m} minutes`}</MenuItem>
          ))}
          {state.timer && (
            <>
              <MenuSep />
              <MenuItem icon="x" onClick={() => { setMenu(null); run(session.clearTimer()); }}>Clear the countdown</MenuItem>
            </>
          )}
        </Popover>
      )}

      {reacting && (
        <Popover x={reacting.x} y={reacting.y} width={180} label="Reactions" onClose={() => setReacting(null)}>
          {REACTIONS.map((r) => (
            <MenuItem key={r} onClick={() => react(r)}>
              <span aria-hidden="true">{LIVE_REACTION_MARKS[r].glyph}{"\u00a0"}</span>{LIVE_REACTION_MARKS[r].label}
            </MenuItem>
          ))}
        </Popover>
      )}

      {notice && <p class="live-bar-note" role="alert">{notice}</p>}
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

// ---------------------------------------------------------------- the people

export interface LivePeopleProps {
  session: LiveSessionLike;
  /** The app's name for what a person is looking at (a `focus` id). Return null to say nothing. */
  focusLabel?: (id: string) => string | null;
  /**
   * Doorway (doorway.tsx): people unfold into the list when it opens, newcomers slide in a beat apart, someone who leaves
   * stays a moment as "left" before the list closes up, a return pulses once, and anyone the order moves (a raised
   * hand, a new host) travels to their new place. Off: the list as it was.
   */
  doorway?: boolean;
}

/**
 * Everyone in the room, in the session's order: the host, then raised hands (earliest first), then the rest.
 * The host can hand the session to anyone else who is here.
 */
export function LivePeople({ session, focusLabel, doorway = false }: LivePeopleProps): JSX.Element {
  const snap = useLiveSession(session)!;
  const [notice, setNotice] = useState<string | null>(null);
  const door = useDoorway(snap.people);
  // Ghosts keep the place they had, between the people the session still lists.
  const lastIndex = useRef(new Map<string, number>());
  const rows: { person: LivePersonLike; phase?: DoorPlace["phase"]; since?: number; delay?: number }[] = snap.people.map((person) => {
    const it = doorway ? door.items.find((i) => i.key === person.id) : undefined;
    return { person, phase: it?.phase, since: it?.since, delay: it?.delay };
  });
  if (doorway) {
    for (const it of door.items) {
      if (it.phase !== "leaving") continue;
      const at = Math.min(lastIndex.current.get(it.key) ?? rows.length, rows.length);
      rows.splice(at, 0, { person: it.peer, phase: "leaving", since: it.since, delay: 0 });
    }
  }
  // Remember where everyone was drawn. Someone the session has just dropped keeps their old place until the model makes
  // them a ghost (a render later), so their place is only forgotten once the model has let them go too.
  useLayoutEffect(() => {
    const keep = new Set([...rows.map((r) => r.person.id), ...door.items.map((i) => i.key)]);
    const next = new Map([...lastIndex.current].filter(([k]) => keep.has(k)));
    for (const [i, r] of rows.entries()) next.set(r.person.id, i);
    lastIndex.current = next;
  });
  const bind = useDoorMotion(doorway ? rows.map((r) => ({ key: r.person.id, phase: r.phase, since: r.since, delay: r.delay })) : [], { enter: { x: -14 } });
  // One stable callback, so a row that did not change is not drawn again (a hundred rows, one reaction).
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pass = useCallback((id: string): void => {
    void sessionRef.current.passHost(id).then(
      (r) => setNotice(r.ok ? null : liveRefusalText(r.reason)),
      () => setNotice(liveRefusalText("failed")),
    );
  }, []);
  return (
    <div class="live-people-wrap">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="live-people" aria-label={snap.phase === "live" ? "People in this session" : "People here"}>
        {rows.map(({ person, phase, since }) => (
          <LivePersonRow
            key={person.id} person={person} phase={phase} since={since} doorway={doorway} canControl={snap.canControl}
            looking={person.focus === null || phase === "leaving" ? null : focusLabel?.(person.focus) ?? null}
            bindRef={doorway || phase === "leaving" ? bind(person.id) : undefined} onPass={pass}
          />
        ))}
      </ul>
      {notice && <p class="live-bar-note" role="alert">{notice}</p>}
      {doorway && <span class="sr-only" role="status" aria-live="polite">{door.said}</span>}
    </div>
  );
}

interface LivePersonRowProps {
  person: LivePersonLike;
  phase?: DoorPlace["phase"];
  since?: number;
  doorway: boolean;
  canControl: boolean;
  /** What the person is looking at, already in the app's words. */
  looking: string | null;
  bindRef?: (el: HTMLElement | null) => void;
  onPass: (id: string) => void;
}

/** Each snapshot brings new person objects; a row is the same while what it shows is. */
function samePerson(a: LivePersonLike, b: LivePersonLike): boolean {
  return a === b || (a.id === b.id && a.name === b.name && a.hue === b.hue && a.me === b.me && a.host === b.host && a.hand === b.hand && a.reaction === b.reaction && a.focus === b.focus && a.onlyLooks === b.onlyLooks);
}

function sameRow(a: LivePersonRowProps, b: LivePersonRowProps): boolean {
  return samePerson(a.person, b.person) && a.phase === b.phase && a.since === b.since && a.doorway === b.doorway && a.canControl === b.canControl
    && a.looking === b.looking && a.bindRef === b.bindRef && a.onPass === b.onPass;
}

const LivePersonRow = memo(function LivePersonRow({ person, phase, since, doorway, canControl, looking, bindRef, onPass }: LivePersonRowProps) {
  // A personal workspace has nobody signed in, so its one person arrives without a name.
  const given = person.name.trim();
  const name = given || (person.me ? "You" : "Someone");
  if (phase === "leaving") {
    return (
      <li ref={bindRef} data-door="leaving" aria-hidden="true">
        <span class="peer-chip" data-peer-hue={person.hue === null ? undefined : peerHue(person.hue)}>
          {person.hue !== null && <span class="peer-glyph">{peerShape(person.hue)}</span>}
          <span>{peerInitials(name)}</span>
        </span>
        <span class="live-person-name">{name}</span>
        <span class="live-person-left">left</span>
      </li>
    );
  }
  return (
    <li ref={bindRef} data-door={doorway ? phase : undefined} data-me={person.me ? "true" : undefined}>
      <span class="peer-chip door-chip" data-peer-hue={person.hue === null ? undefined : peerHue(person.hue)} aria-hidden="true">
        {person.hue !== null && <span class="peer-glyph">{peerShape(person.hue)}</span>}
        <span>{peerInitials(name)}</span>
        {doorway && (phase === "enter" || phase === "back") && <span key={since} class="door-bloom" />}
      </span>
      <span class="live-person-name">{name}{person.me && given !== "" && <span class="live-bar-meta"> (you)</span>}</span>
      {looking && <span class="live-person-focus">Looking at {looking}</span>}
      {person.reaction && (
        <span class="live-person-react" role="img" aria-label={LIVE_REACTION_MARKS[person.reaction].label} title={LIVE_REACTION_MARKS[person.reaction].label}>
          {LIVE_REACTION_MARKS[person.reaction].glyph}
        </span>
      )}
      {person.hand !== null && <Pill kind="warn" icon="hand">Hand up</Pill>}
      {person.host && <Pill kind="neutral" icon="star">Host</Pill>}
      {canControl && !person.me && !person.onlyLooks && (
        <Button size="sm" kind="ghost" label={`Make ${name} the host`} onClick={() => onPass(person.id)}>Make host</Button>
      )}
    </li>
  );
}, sameRow);
