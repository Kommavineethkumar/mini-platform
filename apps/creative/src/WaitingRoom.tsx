// Waiting room (Labs; model in lobby.ts): a live session before it starts, drawn as a table people sit down at.
//
// The people here sit on the inner ring, the event's host is marked, and the people the event invited who have not come
// in yet wait on the outer ring. When one of them comes in, their seat moves in to the table. In the middle, the time:
// a figure counting down and a ring that closes over the last quarter of an hour. Pressing someone's seat waves at them;
// "I'm ready" puts a check on yours. When the host starts, the seats gather to the middle and the room opens into the
// board. Under reduced motion nothing moves: seats are simply where they are, and the room fades.
//
// Someone who opens a session that is already running gets one line instead (LateIn): who started it and when, who is
// here, the timer and the card on screen.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { LiveSession } from "@mini/sdk";
import { Button, Icon, IconButton, motionLevel, peerHue, peerInitials, Spinner, useLiveSession } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import type { Opening } from "./model";
import {
  arrivalsSaid, countdownOf, firstName, inviteOf, lateInOf, LOBBY_KEY, lobbySignalOf, nextCountdownTick, readyWords, roomWords, tableOf,
  WAVE_GAP_MS, WAVE_MS, waveSaid, type LobbySignal, type Seat, type Table,
} from "./lobby";
import "./WaitingRoom.css";

type Snap = NonNullable<ReturnType<typeof useLiveSession>>;

/** The part of a room the waiting room reads: who is here and what they say. */
export interface LobbyRoom {
  presence(): CollabPeer[];
  subscribe(type: "presence", cb: () => void): () => void;
}

/** How long the room takes to open into the board when the host starts, with full motion and without. */
export const OPENING_MS = 900;
export const OPENING_REDUCED_MS = 160;

/** The lines the waiting room says. */
export const LOBBY_TITLE = "Waiting room";
export const READY_LABEL = "I'm ready";
export const TIME_SAID = "It's time to start.";

/** People's presence, refreshed when it changes. */
function usePresence(room: LobbyRoom | null): CollabPeer[] {
  const [peers, setPeers] = useState<CollabPeer[]>(() => room?.presence() ?? []);
  useEffect(() => {
    if (!room) { setPeers([]); return; }
    setPeers(room.presence());
    return room.subscribe("presence", () => setPeers(room.presence()));
  }, [room]);
  return peers;
}

/** The time, moved on each time the countdown's words change. */
function useCountdownNow(starts: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      const at = Date.now();
      setNow(at);
      const wait = nextCountdownTick(starts, at);
      if (wait !== null) t = setTimeout(step, Math.min(wait, 2 ** 31 - 1));
    };
    step();
    return () => clearTimeout(t);
  }, [starts]);
  return now;
}

/** A wave shown on a seat: on the waver's seat when someone waves at me, on theirs when I wave at someone. */
interface Wave { key: string; on: string; at: number }

/**
 * Where a seat sits: here on the inner ring, evenly; on the way on the outer ring, between them. Angles start at the top
 * and go clockwise. A seat that changes ring keeps its element (keyed by id), so its move in is one transition.
 */
function seatPlaces(t: Table): Map<string, { a: number; ring: "in" | "out"; i: number }> {
  const out = new Map<string, { a: number; ring: "in" | "out"; i: number }>();
  const n = Math.max(1, t.here.length);
  t.here.forEach((s, i) => {
    out.set(s.id, { a: (360 * i) / n, ring: "in", i });
  });
  const m = Math.max(1, t.coming.length);
  t.coming.forEach((s, i) => {
    out.set(s.id, { a: (360 * (i + 0.5)) / m + 12, ring: "out", i: t.here.length + i });
  });
  return out;
}

function seatWords(s: Seat): string {
  return [s.me ? `${s.name} (you)` : s.name, s.host ? "host" : "", s.state === "here" ? "here" : "on the way", s.ready ? "ready" : ""].filter(Boolean).join(", ");
}

/**
 * The waiting room, while the session has not started, and for a moment after the host starts it (the opening). Null
 * otherwise. `onStart` starts the session; `readonly` is a person who may only look.
 */
export function Lobby({ live, room, opening, readonly, onStart }: {
  live: LiveSession; room: LobbyRoom | null; opening: Opening; readonly: boolean; onStart: () => unknown;
}) {
  const snap = useLiveSession(live);
  const phase = snap?.phase ?? "idle";
  // The opening plays when this room saw the session start; a page opened on a running session never shows the room.
  const [openingAt, setOpeningAt] = useState<number | null>(null);
  const sawIdle = useRef(false);
  useLayoutEffect(() => {
    if (phase === "idle") { sawIdle.current = true; setOpeningAt(null); return; }
    if (phase === "live" && sawIdle.current) {
      sawIdle.current = false;
      setOpeningAt(Date.now());
      const t = setTimeout(() => setOpeningAt(null), motionLevel() === "full" ? OPENING_MS : OPENING_REDUCED_MS);
      return () => clearTimeout(t);
    }
    // Ended (or anything else) is never the waiting room, and never the end of an opening that was still playing.
    setOpeningAt(null);
    return undefined;
  }, [phase]);
  if (!snap) return null;
  if (phase !== "idle" && openingAt === null) return null;
  return <Room snap={snap} live={live} room={room} opening={opening} readonly={readonly} onStart={onStart} openingNow={openingAt !== null} />;
}

function Room({ snap, live, room, opening, readonly, onStart, openingNow }: {
  snap: Snap; live: LiveSession; room: LobbyRoom | null; opening: Opening; readonly: boolean; onStart: () => unknown; openingNow: boolean;
}) {
  const peers = usePresence(room);
  const invite = useMemo(() => inviteOf(opening), [opening]);
  const now = useCountdownNow(opening.starts);
  const clock = countdownOf(opening.starts, now);
  const meId = snap.me.id;

  // What I say in the room: ready, and my last wave. Withdrawn when the room goes (the session started, or I left).
  const [mine, setMine] = useState<LobbySignal>({});
  const lastWave = useRef(0);
  // Only once I have said something, and withdrawn only then: setLive replaces the whole of my live extras, so a room I
  // never spoke in leaves them alone.
  const published = useRef(false);
  useEffect(() => {
    const has = Object.keys(mine).length > 0;
    if (!has && !published.current) return;
    published.current = has;
    live.setLive?.(has ? { [LOBBY_KEY]: mine } : null);
  }, [live, mine]);
  useEffect(() => () => { if (published.current) live.setLive?.(null); }, [live]);

  // Who said they are ready, by person (any of their windows), and the waves heard: each one once.
  const ready = useMemo(() => {
    const out = new Set<string>();
    for (const p of peers) if (lobbySignalOf(p.live).ready) out.add(p.id);
    if (mine.ready) out.add(meId);
    return out;
  }, [peers, mine.ready, meId]);
  const heard = useRef(new Map<string, number>());
  const [waves, setWaves] = useState<Wave[]>([]);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const fresh: Wave[] = [];
    let toMe: { from: string; me: boolean } | null = null;
    const sessions = new Set<string>();
    for (const p of peers) {
      sessions.add(p.session);
      const w = lobbySignalOf(p.live).wave;
      if (!w || p.id === meId) continue;
      const before = heard.current.get(p.session);
      heard.current.set(p.session, w.at);
      // The first time a person is heard, their old wave is not news.
      if (before === undefined || before === w.at) continue;
      fresh.push({ key: `${p.session}:${w.at}`, on: p.id, at: Date.now() });
      if (w.to === meId || w.to === null) toMe = { from: p.name, me: w.to === meId };
    }
    for (const k of [...heard.current.keys()]) if (!sessions.has(k)) heard.current.delete(k);
    if (fresh.length) setWaves((ws) => [...ws.filter((w) => Date.now() - w.at < WAVE_MS), ...fresh]);
    if (toMe) setSaid(waveSaid(toMe.from, toMe.me));
  }, [peers, meId]);
  useEffect(() => {
    if (!waves.length) return;
    const t = setTimeout(() => setWaves((ws) => ws.filter((w) => Date.now() - w.at < WAVE_MS)), WAVE_MS);
    return () => clearTimeout(t);
  }, [waves]);

  const table = useMemo(() => tableOf({ here: snap.people, host: invite.host, invited: invite.invited, ready }), [snap.people, invite, ready]);
  const places = useMemo(() => seatPlaces(table), [table]);
  const words = roomWords(table, { host: invite.host, meId, clock: clock.clock });

  // Someone coming in is said once; so is the start time arriving.
  const lastTable = useRef<Table | null>(null);
  useEffect(() => {
    const line = arrivalsSaid(lastTable.current, table);
    lastTable.current = table;
    if (line) setSaid(line);
  }, [table]);
  const lastClock = useRef(clock.clock);
  useEffect(() => {
    if (lastClock.current !== "now" && clock.clock === "now") setSaid(TIME_SAID);
    lastClock.current = clock.clock;
  }, [clock.clock]);

  const iHost = !!invite.host && invite.host.id === meId;
  const scheduledHost = invite.host && !iHost ? invite.host : undefined;
  const canStart = snap.canStart && !readonly;
  // Starting: the scheduled host, or anyone in a session with no host named, gets the main button. Someone else may still
  // start once it's time and the host has not come, so a room is never stuck waiting.
  const startMain = canStart && !scheduledHost;
  const startInstead = canStart && !!scheduledHost && !table.hostHere && (clock.clock === "now" || clock.clock === "late" || clock.clock === "none");
  const offerReady = !readonly && !!scheduledHost;
  const [starting, setStarting] = useState(false);
  const begin = () => {
    if (starting) return;
    setStarting(true);
    void Promise.resolve(onStart()).finally(() => setStarting(false));
  };
  const wave = (s: Seat) => {
    const t = Date.now();
    if (t - lastWave.current < WAVE_GAP_MS) return;
    lastWave.current = t;
    setMine((m) => ({ ...m, wave: { to: s.id, at: t } }));
    setWaves((ws) => [...ws, { key: `me:${t}`, on: s.id, at: t }]);
    setSaid(`You waved at ${s.name}.`);
  };
  const readyLine = iHost || startMain ? readyWords(table) : "";
  const seats = [...table.here, ...table.coming];
  const waving = new Set(waves.map((w) => w.on));

  return (
    <section class="lobby" aria-label={LOBBY_TITLE} data-clock={clock.clock} data-opening={openingNow ? "" : undefined}
      style={{ "--share": clock.share.toFixed(3) }}>
      <div class="lobby-table" aria-hidden={openingNow ? "true" : undefined}>
        <span class="lobby-ring out" aria-hidden="true" />
        <span class="lobby-ring in" aria-hidden="true" />
        <div class="lobby-clock" aria-hidden="true">
          {clock.clock === "none"
            ? <span class="lobby-figure small"><Icon name="users" size={20} /></span>
            : <>
              <span key={clock.figure} class={clock.figure.length > 4 ? "lobby-figure wide" : "lobby-figure"}>{clock.figure}</span>
              {clock.unit && <span class="lobby-unit">{clock.unit}</span>}
            </>}
        </div>
        <ul class="lobby-seats" aria-label="People in the waiting room">
          {seats.map((s) => {
            const at = places.get(s.id) ?? { a: 0, ring: "in" as const, i: 0 };
            const hue = s.hue === null ? undefined : peerHue(s.hue);
            const canWave = s.state === "here" && !s.me && !openingNow;
            const chip = (
              <>
                <span class="lobby-chip" aria-hidden="true">{peerInitials(s.name)}</span>
                {s.ready && <span class="lobby-ready" aria-hidden="true"><Icon name="check" size={10} /></span>}
                {waving.has(s.id) && <span key={waves.filter((w) => w.on === s.id).at(-1)?.key} class="lobby-wave" aria-hidden="true"><Icon name="hand" size={14} /></span>}
                {s.host && <span class="lobby-host" aria-hidden="true">Host</span>}
                <span class="sr-only">{seatWords(s)}</span>
              </>
            );
            return (
              <li key={s.id} class="lobby-seat" data-state={s.state} data-ring={at.ring} data-me={s.me ? "" : undefined} data-host={s.host ? "" : undefined}
                data-peer-hue={hue} style={{ "--a": `${at.a}deg`, "--i": at.i }}>
                {canWave
                  ? <button type="button" class="lobby-seat-btn" title={`Wave at ${s.name}`} onClick={() => wave(s)}>{chip}</button>
                  : <span class="lobby-seat-btn" title={s.me ? "You" : s.state === "coming" ? `${s.name} is on the way` : s.name}>{chip}</span>}
              </li>
            );
          })}
          {table.more > 0 && <li class="lobby-more" aria-label={`${table.more} more`}>+{table.more}</li>}
        </ul>
      </div>
      <div class="lobby-side">
        <span class="lobby-kicker">{openingNow ? "Starting" : LOBBY_TITLE}</span>
        <strong class="lobby-when">{openingNow ? `${firstName(snap.state?.host.name ?? "") || "The host"} started the session` : clock.text || opening.title}</strong>
        <p class="lobby-line">{words.line}</p>
        <p class="lobby-count muted">{words.count}{readyLine && <> · {readyLine}</>}</p>
        {!openingNow && (startMain || startInstead || offerReady) && (
          <div class="lobby-actions">
            {startMain && (
              <Button kind="primary" class="lobby-start" busy={starting} disabled={starting} onClick={begin}>
                {starting ? <Spinner size={14} color="currentColor" /> : <Icon name="play" size={14} />}{starting ? "Starting…" : "Start session"}
              </Button>
            )}
            {offerReady && (
              <Button kind={mine.ready ? undefined : "primary"} class="lobby-readyBtn" pressed={!!mine.ready}
                onClick={() => setMine((m) => (m.ready ? { ...(m.wave ? { wave: m.wave } : {}) } : { ...m, ready: true }))}>
                <Icon name={mine.ready ? "check" : "hand"} size={14} />{mine.ready ? "Ready" : READY_LABEL}
              </Button>
            )}
            {startInstead && (
              <Button kind="ghost" class="lobby-instead" busy={starting} disabled={starting} onClick={begin}>
                {starting ? "Starting…" : `Start without ${firstName(scheduledHost?.name ?? "the host")}`}
              </Button>
            )}
          </div>
        )}
        {!openingNow && !readonly && <p class="lobby-hint muted">You can add cards while you wait. Press someone's face to wave.</p>}
      </div>
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

/**
 * Walking in late: one quiet line under the live bar for someone who opens a session that is already running, saying who
 * started it and when, who is here, and what is happening now. It stays until they close it; it never shows for the host
 * or for someone who was here when it started.
 */
export function LateIn({ live, onScreen }: { live: LiveSession; onScreen: string | null }) {
  const snap = useLiveSession(live);
  const [shown, setShown] = useState<boolean | null>(null);
  useEffect(() => {
    if (shown !== null || !snap) return;
    // Decided on the first snapshot: a running session this person did not see start.
    setShown(snap.phase === "live" && !snap.me.host);
  }, [snap, shown]);
  if (!shown || !snap?.state || snap.phase !== "live") return null;
  const now = Date.now();
  const timer = snap.state.timer ? Math.max(0, snap.state.timer.endsAt - now) : null;
  const late = lateInOf({
    host: snap.state.host.name, startedAt: snap.state.startedAt, now, people: snap.people.length,
    timerLeft: timer, onScreen, hands: snap.hands.length, meHost: snap.me.host,
  });
  if (!late) return null;
  return (
    <div class="late-in" role="status">
      <span class="late-in-icon" aria-hidden="true"><Icon name="clock" size={14} /></span>
      <p><strong>{late.lead}</strong> {late.rest}</p>
      <IconButton icon="x" label="Close" onClick={() => setShown(false)} />
    </div>
  );
}
