// Build an app together (Labs: Creative `labsTogether`; together.ts, docs/design/creative-build-together.md). One
// band above the lanes of a build session, mounted once:
//
// - The bench row: who builds ("Builds on Ana's Builder", the app's name once Builder gave one), the faces of the people here
//   with a soft ring around the one who steers ("Kenji is steering"), and the steerer's Pass. With nobody on the bench, one calm
//   invitation, "Build on my Builder"; when the bench person left, "Ana's Builder left" and the same offer to everyone else.
// - The steerer's line: the To build card with the most votes is Up next (its card carries a small ribbon), Send to build puts it
//   on the stage and moves the card to Building; another card, or the steerer's own words, are one press away.
// - On the bench person's device only: a sheet slides up for each ask ("Kenji sends: … · Build it · Not this one"). Nothing goes
//   to Builder without that press. Build it asks Builder over the `work.together.builder` link; when Builder is not open, Open
//   Builder beside opens it in a pane and the build goes once the link is up. The same device mirrors what Builder publishes
//   into the session (`tg:live`, at most once a second, at once on a change of phase), and when a build is done it moves the
//   card to Done, keeps the turn in the log and passes the wheel on.
// - The stage, for everyone, from `tg:live`: the planned steps as small tickets, one line of what Builder is changing beside a
//   small pointer, a sketch of the screen in page order whose new parts glow in and whose gone parts fold away, and the phase in
//   words. Stop is there for the bench person only, while Builder builds. The stage folds to one line on request.
// - Point at a part to change it: where the person can write, each part of the sketch is a button that starts a card about it in
//   To build, exactly as Trail's sketch does (Session's `startAbout`, aboutPart.ts); the part keeps a dashed outline while that
//   card is being written. A numbered pin on a part says how many cards still to build are about it, popping in when it
//   appears or changes. The part Builder is changing now breathes a soft ring of its own, the pin beside it, never on it. An ask
//   from a card about a part shows that part's chip, goes to Builder as "On “Save”: …", and once built, rings that part once.
// - Made together: once a turn is built, a quiet line under the app's name says who made it ("Made together by Ana, Kenji and
//   Jun", creditsOf). The bench person or the steerer can press Finish (`tg:done`); everyone then sees the finish moment, the
//   app's name, the sketch of its last screen and the faces of everyone credited arriving one by one, then the credits, and the
//   stage settles to a small "Finished" with Keep building. Only on the bench person's own press of Finish, and only when their
//   Builder offers it (work.together 1.1's "credit"), the names go to Builder to keep with the app.
//
// How it moves (docs/design/creative-build-together.md "How it moves"): every moment is decided once, from what changed while
// the band was on screen (`useMoment`), and marked on the element it moves (`data-tg-move`, or a class), so a redraw neither
// replays nor drops it and nothing already there when the band opened moves at all. The springy ones play on the kit's springs
// (togetherMotion.ts); the rest are CSS (together.css) on the kit's tokens. With reduced motion, Mini's or the system's, no
// moment is decided, no mark is set and nothing plays: the ring is at its face, parts simply appear, nothing leaves a picture.
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, MenuItem, Popover, type SpringAnimator, springAnimator, useFlip } from "@mini/kit";
import { madeTogetherText, mini, togetherBusy, togetherTurn, WORK_TOGETHER_CREDIT, workTogetherSource, type TogetherState, type WorkTogetherSource } from "@mini/sdk";
import type { Board, CardAbout, Entry, Item, Kind, Person } from "./model";
import { AboutChip, AboutLab } from "./AboutChip";
import { aboutCountText, aboutKey, aboutOf, PART_WORD, writeAboutLabel } from "./aboutPart";
import { onDevice } from "./kept";
import type { Room } from "./rooms";
import { sendTo } from "./handoff";
import {
  askOpen, askWords, benchHere, benchText, BUILDING_LANE, builtKey, canFinish, CREDIT_NAMES, creditNames, creditsOf, DONE_LANE, doingKey, doneOf, firstName,
  joinOrder, liveOf, logWith, newAsk, nextSteerer, NOTE_TEXT, phaseText, pinCounts, stageDiff, steeringText, TG, TO_BUILD, togetherLab, togetherOf,
  TOGETHER_LIMITS, upNextOf, yourTurnText, type Ask, type Bench, type Credits, type Live, type Log, type Together,
} from "./together";
import { doingWords, doneSteps, flyFrom, leaveInPlace, motionFull, newlyDone, nudgeFrames, play, type RingMoment, ringMoment, springFrames, springIn, staggerDelay, TG_MOTION, TG_SPRINGS } from "./togetherMotion";
import "./together.css";

/** The More menu row's words, and the band's name. */
export const TOGETHER_LABEL = "Build an app together";
/** The longest a mirrored stage waits before it is written again, so the room hears at most one stage a second. */
export const MIRROR_MS = 1000;
/** How long the bench waits before passing on the wheel of someone who left (a dropped connection often comes back). */
const LEFT_WAIT_MS = 4000;
/** How many faces the bench row shows; the rest are said in words. */
const FACES = 6;
/** How many faces the finish moment brings in, one by one; the rest are said as "+3". */
const FINISH_FACES = 8;
/** The finish moment: how long it holds once the last face is in and the credits are said, before it settles. */
export const FINISH_HOLD_MS = 2600;
/** The beat between two faces arriving (together.css `--tg-beat`), and when the first one comes. */
const FACE_BEAT_MS = 110;
const FACES_AT_MS = 420;

/** Creative's `labsTogether` setting, followed live; off when Creative is not hosted. */
export function useTogetherLab(): boolean {
  const [on, setOn] = useState(() => { try { return togetherLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(togetherLab(s))); } catch { return undefined; } }, []);
  return on;
}

// The More menu row opens the band from anywhere in the session, without a prop path through the board.
const openers = new Set<() => void>();
/** Open the band (and its stage) on this screen. */
export function openTogether(): void { for (const f of openers) f(); }

/** The More menu row: in a build session with the lab on, it opens the band. Nothing otherwise. */
export function TogetherMenuRow({ kind, onPick }: { kind: Kind; onPick: () => void }) {
  const on = useTogetherLab();
  if (!on || kind !== "build") return null;
  return <MenuItem icon="users" onClick={() => { onPick(); openTogether(); }}>{TOGETHER_LABEL}</MenuItem>;
}

const KEY = (session: string) => `creative.together.${session}`;
function readHidden(session: string): boolean { return onDevice.getItem(KEY(session)) === "0"; }
function keepHidden(session: string, hidden: boolean): void { if (hidden) onDevice.setItem(KEY(session), "0"); else onDevice.removeItem(KEY(session)); }

export interface BuildTogetherProps {
  room: Room<Item>;
  entries: readonly Entry<Item>[];
  /** The board as this person sees it (veiled while the votes are hidden, so Up next gives no count away). */
  board: Board;
  kind: Kind;
  me: Person;
  /** The other people here now. */
  peers: readonly { id: string; name: string; role?: string }[];
  session: string;
  title: string;
  readOnly: boolean;
  /**
   * Point at a part to change it: start a card about this part in To build, as a press on Trail's sketch does (Session's
   * `startAbout`). Left out where the person cannot write, so the sketch is only a picture.
   */
  onPart?: (about: CardAbout) => void;
  /** The part the card being written in To build is about, while it is being written. */
  pointing?: CardAbout;
}

/** Builder's answers, in plain words for the sheet. */
const REFUSED: Record<"busy" | "off" | "refused", string> = {
  busy: "Your Builder is busy with another build. Try again when it is done.",
  off: "Build together is off in your Builder. Turn it on in Settings › Advanced › Labs, then try again.",
  refused: "Builder could not take this ask. Nothing changed.",
};

/**
 * A moment, decided once when `sig` changes and kept until it changes again, so a redraw neither replays it nor drops it. On the
 * first look nothing is decided (what is already there is simply drawn), unless `first` asks for a decision then too.
 */
function useMoment<V, M>(sig: string, value: V, decide: (prev: V | undefined) => M | null, first = false): M | null {
  const at = useRef<{ sig: string; value: V; m: M | null } | null>(null);
  if (!at.current) at.current = { sig, value, m: first ? decide(undefined) : null };
  else if (at.current.sig !== sig) at.current = { sig, value, m: decide(at.current.value) };
  return at.current.m;
}

type LeaveHow = "fade" | "back";
/**
 * One part of the band that comes and goes (the steerer's line, the stage, the bench sheet). It opens its slot to its height when
 * it arrives while you watch, and when it goes, a still picture of it backs away while its slot closes (`leave` says how, read as
 * it goes; null leaves none), so the board below eases instead of jumping.
 */
function Piece({ arrive, leave, children }: { arrive: boolean; leave: () => LeaveHow | null; children: ComponentChildren }) {
  const [opened] = useState(arrive);
  const at = useRef<HTMLDivElement>(null);
  const how = useRef(leave);
  how.current = leave;
  useLayoutEffect(() => () => { const h = how.current(); if (h) leaveInPlace(at.current, h); }, []);
  return <div ref={at} class={`tg-piece${opened ? " tg-open" : ""}`}>{children}</div>;
}

export function BuildTogether(props: BuildTogetherProps) {
  const lab = useTogetherLab();
  if (!lab || props.kind !== "build") return null;
  // Cards about a part are this band's own: their chips show here whatever Trail says.
  return <AboutLab.Provider value={true}><Band {...props} /></AboutLab.Provider>;
}

function Band({ room, entries, board, me, peers, session, title, readOnly, onPart, pointing }: BuildTogetherProps) {
  const tg = useMemo(() => togetherOf(entries), [entries]);
  const here = useMemo(() => {
    const list: Person[] = [{ id: me.id, name: me.name }];
    for (const p of peers) if (p.id && !list.some((x) => x.id === p.id)) list.push({ id: p.id, name: p.name });
    return list;
  }, [me.id, me.name, peers]);
  const hereIds = useMemo(() => new Set(here.map((p) => p.id)), [here]);
  // Who can steer: whoever can only look could neither send anything to build nor pass the wheel on.
  const hands = useMemo(() => {
    const looking = new Set(peers.flatMap((p) => (p.role === "viewer" && p.id !== me.id ? [p.id] : [])));
    return here.filter((p) => (p.id === me.id ? !readOnly : !looking.has(p.id)));
  }, [here, peers, me.id, readOnly]);
  const handIds = useMemo(() => new Set(hands.map((p) => p.id)), [hands]);
  // The order people first came, as this screen saw it: the wheel goes round in it.
  const order = useRef<string[]>([]);
  order.current = joinOrder(order.current, here.map((p) => p.id));
  const known = useRef(new Map<string, Person>());
  for (const p of here) known.current.set(p.id, p);

  const isBench = tg.bench?.by.id === me.id;
  const benchIn = benchHere(tg.bench, hereIds);
  const steering = tg.wheel?.who.id === me.id;
  const canWrite = !readOnly;
  const live = tg.live;
  const busy = live !== null && togetherBusy(live.phase) && tg.ask?.turn === live.turn;
  const up = useMemo(() => (tg.bench ? upNextOf(board.lanes) : null), [tg.bench, board]);
  const finished = tg.done !== null;
  const built = (tg.log?.turns.length ?? 0) > 0;
  const credits = useMemo(() => creditsOf(entries, tg.log, tg.bench), [entries, tg.log, tg.bench]);
  const mayFinish = canFinish(tg, me.id, readOnly);
  const todo = useMemo(() => board.lanes.find((l) => l.lane.id === TO_BUILD)?.cards ?? [], [board]);

  // ---------------------------------------------------------------- how it moves

  // Moments play only while motion is full and the band has been on screen: what is there when it opens is simply drawn.
  const full = motionFull();
  const watching = useRef(false);
  useEffect(() => { watching.current = true; }, []);
  const arrive = full && watching.current;
  // The bench settles in when someone takes it (or another person does), and the invitation when it is free again.
  const benchId = tg.bench?.by.id ?? "";
  const benchMove = useMoment(benchId, benchId, (prev) => (full && prev !== benchId ? "settle" : null));
  // The new steerer's face gives a tiny lift as the ring arrives.
  const steerer = tg.wheel?.who.id ?? null;
  const lift = useMoment(steerer ?? "", steerer, (prev) => (full && prev && steerer && prev !== steerer ? steerer : null));
  // Where the words the steerer sent were, so the ask can travel from there to the stage.
  const fly = useRef<Flight | null>(null);
  const finishedNow = useRef(finished);
  finishedNow.current = finished;

  const [hidden, setHidden] = useState(() => readHidden(session));
  const [folded, setFolded] = useState(false);
  const [note, setNote] = useState("");
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const open = () => {
      setHidden(false); keepHidden(session, false); setFolded(false);
      setTimeout(() => root.current?.querySelector<HTMLElement>("button")?.focus(), 0);
    };
    openers.add(open);
    return () => { openers.delete(open); };
  }, [session]);

  // ---------------------------------------------------------------- writing

  const failed = useCallback(() => setNote("That did not reach the session. Try again."), []);
  const put = useCallback((id: string, value: unknown) => { room.update(id, value as Item).catch(failed); }, [room, failed]);
  const drop = useCallback((id: string) => { room.batch([{ op: "del" as const, id }]).catch(failed); }, [room, failed]);
  const moveCard = useCallback((id: string, lane: string) => {
    const e = room.get(id);
    if (e?.value.t !== "card" || e.value.lane === lane) return;
    room.patch(id, { lane }, e.value).catch(failed);
  }, [room, failed]);
  // What the bench's callbacks from Builder read: the session as it is now, not as it was when they were made.
  const now = useRef({ tg, handIds, me, bench: tg.bench });
  now.current = { tg, handIds, me, bench: tg.bench };

  const passTo = useCallback((who: Person, turned: boolean) => {
    const w = now.current.tg.wheel;
    put(TG.wheel, { t: TG.wheel, who, by: now.current.me, at: Date.now(), turns: (w?.turns ?? 0) + (turned ? 1 : 0) });
  }, [put]);

  const takeBench = () => {
    const at = Date.now();
    put(TG.bench, { t: TG.bench, by: me, at } satisfies Bench);
    if (!tg.wheel || !handIds.has(tg.wheel.who.id)) put(TG.wheel, { t: TG.wheel, who: me, by: me, at, turns: tg.wheel?.turns ?? 0 });
    setNote("");
  };
  const leaveBench = () => { drop(TG.bench); setNote(""); };

  // ---------------------------------------------------------------- finishing

  // The finish moment plays on every screen that sees the app finished while it is open (not for a session already finished
  // when it opened, which simply shows Finished). The stage unfolds for it.
  const doneKey = tg.done ? `${tg.done.turn}:${tg.done.at}` : "";
  const seenDone = useRef(doneKey);
  const [moment, setMoment] = useState<string | null>(null);
  useEffect(() => {
    if (doneKey && doneKey !== seenDone.current) { setMoment(doneKey); setFolded(false); }
    if (!doneKey) setMoment(null);
    seenDone.current = doneKey;
  }, [doneKey]);

  const finish = async () => {
    const done = doneOf(now.current.tg.log, me, Date.now());
    if (!done || !mayFinish || askOpen(now.current.tg.ask)) return;
    put(TG.done, done);
    setNote("");
    // The credit goes into the app only from the bench person's own device, on their own press, and only to a Builder that
    // offers it (work.together 1.1). A 1.0 Builder, or none open, simply gets no credit.
    if (!isBench) return;
    const s = source.current;
    const names = creditNames(credits);
    if (!s?.up || !s.has(WORK_TOGETHER_CREDIT) || !names.length) return;
    const r = await s.credit({ turn: done.turn, names });
    if (r.ok) setNote("The app in your Builder now says who made it.");
  };
  const keepBuilding = () => { if (mayFinish) { drop(TG.done); setMoment(null); setNote(""); } };

  const send = (text: string, card?: string, about?: CardAbout, from?: Element | null) => {
    if (!tg.bench || askOpen(tg.ask) || !text.trim()) return;
    const turn = togetherTurn();
    fly.current = full && from ? { turn, from: from.getBoundingClientRect() } : null;
    put(TG.ask, newAsk({ turn, text, ...(card !== undefined ? { card } : {}), ...(about ? { about } : {}), fresh: !tg.bench.app, by: me, at: Date.now() }));
    if (card !== undefined) moveCard(card, BUILDING_LANE);
    setNote(isBench ? "" : `Sent to ${firstName(tg.bench.by.name)}'s Builder. It builds once they say yes.`);
  };

  // ---------------------------------------------------------------- the bench's device: Builder's link

  const source = useRef<WorkTogetherSource | null>(null);
  const [linkUp, setLinkUp] = useState(false);
  const started = useRef(new Set<string>());
  const settled = useRef(new Set<string>());
  const mirror = useRef<(s: TogetherState | null) => void>(() => {});
  const last = useRef({ at: 0, phase: "", turn: "" });
  const pending = useRef<TogetherState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const writeLive = useCallback((s: TogetherState) => {
    const at = Date.now();
    last.current = { at, phase: s.phase, turn: s.turn ?? "" };
    pending.current = null;
    const { me: self, bench } = now.current;
    put(TG.live, liveOf(s, self, at));
    if (bench && bench.by.id === self.id && s.app && s.app !== bench.app) put(TG.bench, { ...bench, app: s.app.slice(0, TOGETHER_LIMITS.app) });
  }, [put]);

  mirror.current = (s) => {
    if (!s || s.phase === "idle" || !s.turn) return;
    const t = Date.now();
    if (s.phase !== last.current.phase || s.turn !== last.current.turn || t - last.current.at >= MIRROR_MS) writeLive(s);
    else {
      pending.current = s;
      if (!timer.current) timer.current = setTimeout(() => { timer.current = null; if (pending.current) writeLive(pending.current); }, MIRROR_MS - (t - last.current.at));
    }
    // The ask's turn came to an end on this Builder: the board follows, once.
    const ask = now.current.tg.ask;
    if (!ask || s.turn !== ask.turn || settled.current.has(ask.turn) || !(ask.state === "building" || started.current.has(ask.turn))) return;
    if (s.phase === "done") {
      settled.current.add(ask.turn);
      const at = Date.now();
      if (ask.card) moveCard(ask.card, DONE_LANE);
      put(TG.log, logWith(now.current.tg.log, { turn: ask.turn, text: ask.text, who: ask.by, ...(ask.card ? { card: ask.card } : {}), ...(ask.about ? { about: ask.about } : {}), at }, now.current.me, at));
      drop(TG.ask);
      const next = nextSteerer(order.current, now.current.handIds, now.current.tg.wheel?.who.id ?? ask.by.id);
      const who = next ? known.current.get(next) : undefined;
      if (who) passTo(who, true);
    } else if (s.phase === "stopped" || s.phase === "failed") {
      settled.current.add(ask.turn);
      if (ask.card) moveCard(ask.card, TO_BUILD);
      put(TG.ask, { ...ask, state: s.phase } satisfies Ask);
    }
  };

  useEffect(() => {
    if (!isBench) return;
    let link: Parameters<typeof workTogetherSource>[0] = null;
    try { link = mini.link; } catch { link = null; /* a host without links: Builder is never there */ }
    const s = workTogetherSource(link);
    source.current = s;
    setLinkUp(s.up);
    const offs = [s.onStatus(setLinkUp), s.onState((st) => mirror.current(st))];
    return () => {
      for (const off of offs) off();
      s.close();
      source.current = null;
      setLinkUp(false);
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
  }, [isBench]);

  // The wheel of someone who left, or who can only look now, goes on after a short wait, from the bench's device, unless a build is on.
  const wheelWho = tg.wheel?.who.id ?? null;
  const wheelGone = isBench && wheelWho !== null && !handIds.has(wheelWho) && !askOpen(tg.ask);
  useEffect(() => {
    if (!wheelGone) return;
    const t = setTimeout(() => {
      const next = nextSteerer(order.current, now.current.handIds, wheelWho);
      const who = next ? known.current.get(next) : undefined;
      if (who) passTo(who, false);
    }, LEFT_WAIT_MS);
    return () => clearTimeout(t);
  }, [wheelGone, wheelWho, passTo]);

  // ---------------------------------------------------------------- the bench's sheet

  const asked = isBench && tg.ask?.state === "sent" ? tg.ask : null;
  const [sheet, setSheet] = useState<{ turn: string; busy: boolean; needBuilder: boolean; waiting: boolean; said: string } | null>(null);
  const sheetFor = asked && sheet?.turn === asked.turn ? sheet : asked ? { turn: asked.turn, busy: false, needBuilder: false, waiting: false, said: "" } : null;
  const buildIt = useCallback(async () => {
    const ask = now.current.tg.ask;
    if (ask?.state !== "sent") return;
    const turn = ask.turn;
    const s = source.current;
    if (!s?.up) { setSheet({ turn, busy: false, needBuilder: true, waiting: false, said: "" }); return; }
    setSheet({ turn, busy: true, needBuilder: false, waiting: false, said: "" });
    const r = await s.build({ turn, ask: askWords(ask), session: title, by: firstName(ask.by.name), fresh: !now.current.bench?.app });
    if (r.ok) {
      started.current.add(turn);
      const latest = now.current.tg.ask;
      if (latest?.turn === turn && latest.state === "sent") put(TG.ask, { ...latest, state: "building" } satisfies Ask);
      setSheet(null);
      return;
    }
    if (r.reason === "unavailable") setSheet({ turn, busy: false, needBuilder: true, waiting: false, said: "" });
    else setSheet({ turn, busy: false, needBuilder: false, waiting: false, said: REFUSED[r.reason] });
  }, [put, title]);
  const notThis = () => {
    if (!asked) return;
    put(TG.ask, { ...asked, state: "declined" } satisfies Ask);
    if (asked.card) moveCard(asked.card, TO_BUILD);
    setSheet(null);
  };
  const openBuilder = async () => {
    if (!asked) return;
    const turn = asked.turn;
    const sent = await sendTo("builder", {}, {
      request: (m, path) => mini.request(m, path),
      openView: (o) => mini.ui.openView({ ...o, slot: "pane" } as Parameters<typeof mini.ui.openView>[0]),
    });
    setSheet(sent.ok ? { turn, busy: false, needBuilder: true, waiting: true, said: "" } : { turn, busy: false, needBuilder: true, waiting: false, said: sent.message });
  };
  // Builder opened beside after the person pressed Build it: the build goes as soon as the link is up.
  const waiting = sheetFor?.waiting === true;
  useEffect(() => { if (waiting && linkUp) void buildIt(); }, [waiting, linkUp, buildIt]);

  const stop = async () => {
    const turn = live?.turn;
    if (!turn || !source.current) return;
    const ok = await source.current.stop(turn);
    if (!ok) setNote("Builder could not stop. It may have just finished.");
  };

  // ---------------------------------------------------------------- the cards' marks (Up next, Built together, a quiet note)

  const marks = useMemo(() => {
    const m = new Map<string, { text: string; kind: string }>();
    if (!tg.bench) return m;
    for (const turn of tg.log?.turns ?? []) if (turn.card) m.set(turn.card, { text: "Built together", kind: "built" });
    const quiet = tg.ask?.card ? NOTE_TEXT[tg.ask.state] : undefined;
    if (quiet && tg.ask?.card) m.set(tg.ask.card, { text: quiet, kind: "note" });
    if (up && !askOpen(tg.ask) && !finished) m.set(up.id, { text: "Up next", kind: "next" });
    return m;
  }, [tg.bench, tg.log, tg.ask, up, finished]);
  useCardMarks(root, marks);

  // ---------------------------------------------------------------- drawing

  if (hidden && !tg.bench) return null;
  const turnNo = live?.turn ? (tg.log?.turns.findIndex((x) => x.turn === live.turn) ?? -1) + 1 || (tg.log?.turns.length ?? 0) : 0;
  const showStage = live !== null || askOpen(tg.ask) || finished;
  const appName = live?.app ?? tg.bench?.app;
  const otherBench = tg.bench !== null && !isBench;
  const pins = pinCounts(board.lanes, live?.screen);
  return (
    <section ref={root} class={`tg${showStage ? " staged" : ""}`} aria-label={TOGETHER_LABEL}>
      <div class="tg-row">
        {tg.bench
          ? (
            <BenchWho sig={benchId} move={benchMove}>
              <Faces here={here} bench={tg.bench} steerer={steerer} order={order.current} lift={lift} />
              <p class="tg-words">
                {benchIn && <><strong>{benchText(tg.bench, me.id)}</strong>{tg.bench.app && <span class="tg-app"> · {tg.bench.app}</span>}</>}
                {!benchIn && <strong>{`${firstName(tg.bench.by.name)}'s Builder left`}</strong>}
                {tg.wheel && <span class="tg-steer muted"> · {steeringText(tg.wheel.who, me.id)}</span>}
              </p>
            </BenchWho>
          )
          : <Invite sig={benchId} move={benchMove} />}
        <span class="grow" />
        {canWrite && steering && tg.bench && hands.length > 1 && !askOpen(tg.ask) && !finished && <PassButton here={hands} me={me.id} onPass={(p) => passTo(p, false)} />}
        {canWrite && (!tg.bench || (otherBench && !benchIn)) && <Button size="sm" kind={tg.bench ? "" : "primary"} icon="code" onClick={takeBench}>Build on my Builder</Button>}
        {canWrite && isBench && !askOpen(tg.ask) && <Button size="sm" kind="ghost" onClick={leaveBench} title="Stop building this session's app on your Builder">Leave</Button>}
        {!tg.bench && <Button size="sm" kind="ghost" onClick={() => { setHidden(true); keepHidden(session, true); }}>Not now</Button>}
        {showStage && <Button size="sm" kind="ghost" icon={folded ? "down" : "up"} expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? "Show stage" : "Hide stage"}</Button>}
      </div>
      {canWrite && steering && tg.bench && benchIn && !askOpen(tg.ask) && !finished && (
        <Piece arrive={arrive} leave={() => "fade"}><SteerLine up={up} todo={todo} onSend={send} yourTurn={yourTurnText(tg.wheel, me)} /></Piece>
      )}
      {!folded && showStage && moment !== null && finished && (
        <FinishMoment key={moment} app={appName} screen={live?.screen} credits={credits} meId={me.id} onSettle={() => setMoment(null)} />
      )}
      {!folded && showStage && moment === null && finished && (
        <Finished app={appName} credits={credits} canReopen={mayFinish} onReopen={keepBuilding} />
      )}
      {!folded && showStage && !finished && (
        <Piece arrive={arrive} leave={() => (finishedNow.current ? null : "fade")}>
          <Stage live={live} ask={tg.ask} log={tg.log} turnNo={turnNo} meId={me.id} canStop={isBench && busy} onStop={() => { void stop(); }} benchName={tg.bench ? firstName(tg.bench.by.name) : ""}
            pins={pins} onPart={canWrite ? onPart : undefined} pointing={canWrite ? pointing : undefined}
            credits={built ? credits : null} canFinish={mayFinish && built && !busy && !askOpen(tg.ask)} onFinish={() => { void finish(); }}
            full={full} fly={fly.current} />
        </Piece>
      )}
      {note && <p class="tg-note muted" role="status">{note}</p>}
      {asked && sheetFor && (
        <Piece key={asked.turn} arrive={arrive} leave={() => "back"}>
          <BenchSheet ask={asked} meId={me.id} title={title} fresh={!tg.bench?.app} state={sheetFor} rise={arrive} onBuild={() => { void buildIt(); }} onNotThis={notThis} onOpenBuilder={() => { void openBuilder(); }} />
        </Piece>
      )}
    </section>
  );
}

/** Where the steerer's words were when they sent them: the ask travels from there to the stage. */
interface Flight { turn: string; from: DOMRect }

/** The bench's faces and words. They settle in when someone takes the bench, and fold out softly when that person leaves. */
function BenchWho({ sig, move, children }: { sig: string; move: "settle" | null; children: ComponentChildren }) {
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (move) springIn(at.current, { x: -6, scale: 0.97, opacity: 0 }); }, [sig]);
  useLayoutEffect(() => () => { leaveInPlace(at.current, "fold"); }, []);
  return <span ref={at} class="tg-who" data-tg-move={move ?? undefined}>{children}</span>;
}

/** The invitation, while nobody is on the bench: it settles in when the bench is free again. */
function Invite({ sig, move }: { sig: string; move: "settle" | null }) {
  const at = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { if (move) springIn(at.current, { x: 6, opacity: 0 }); }, [sig]);
  return (
    <p ref={at} class="tg-words" data-tg-move={move ?? undefined}>
      <strong>{TOGETHER_LABEL}</strong><span class="muted"> · One person's Builder builds while everyone watches.</span>
    </p>
  );
}

/**
 * The faces of the people here, the bench person first, with one soft ring around whoever steers. When the wheel turns the ring
 * glides along the row from the old face to the new one on a kit spring (measured where each face is drawn, so a face joining
 * or leaving on the way only bends its path), and the new steerer's face gives a tiny lift. Faces that move up or down the row
 * slide there (the kit's FLIP). Reduced motion: the ring is simply at its face.
 */
function Faces({ here, bench, steerer, order, lift }: { here: readonly Person[]; bench: Bench; steerer: string | null; order: readonly string[]; lift: string | null }) {
  const sorted = [...here].sort((a, b) => (a.id === bench.by.id ? -1 : b.id === bench.by.id ? 1 : order.indexOf(a.id) - order.indexOf(b.id)));
  const shown = sorted.slice(0, FACES);
  const ids = shown.map((p) => p.id);
  const ring = steerer === null ? -1 : ids.indexOf(steerer);
  const more = sorted.length - shown.length;
  const box = useRef<HTMLSpanElement>(null);
  const ringEl = useRef<HTMLSpanElement>(null);
  const glide = useRef<{ el: HTMLElement; spring: SpringAnimator } | null>(null);
  useFlip(ids, box, { selector: ".tg-face" });
  const faceAt = (i: number) => (i >= 0 ? box.current?.querySelectorAll<HTMLElement>(".tg-face")[i] : undefined);
  useLayoutEffect(() => {
    const r = ringEl.current;
    const face = faceAt(ring);
    if (!r || !face) { glide.current?.spring.stop(); glide.current = null; return; }
    const x = face.offsetLeft;
    if (glide.current?.el !== r) {
      glide.current?.spring.stop();
      const draw = (v: readonly number[]) => { r.style.transform = `translate(${v[0] ?? 0}px, -50%)`; };
      glide.current = { el: r, spring: springAnimator([x], TG_SPRINGS.glide, draw, { tolerance: [0.25] }) };
      draw([x]);
    } else if (glide.current.spring.targets[0] !== x) glide.current.spring.to([x]);
  });
  useEffect(() => () => { glide.current?.spring.stop(); }, []);
  useLayoutEffect(() => {
    const face = lift ? faceAt(ids.indexOf(lift)) : undefined;
    if (face) play(face.firstElementChild, nudgeFrames("y", -TG_MOTION.liftPx, TG_SPRINGS.pop, 0.06));
  }, [lift]);
  return (
    <span ref={box} class="tg-faces" style={{ "--n": shown.length } as JSX.CSSProperties}>
      {shown.map((p) => (
        <span key={p.id} class={`tg-face${p.id === steerer ? " steering" : ""}`} data-flip-key={p.id} data-tg-move={p.id === lift ? "lift" : undefined} title={p.name}>
          <Avatar name={p.name} size={24} />
        </span>
      ))}
      {ring >= 0 && <span ref={ringEl} class="tg-ring" aria-hidden="true" />}
      {more > 0 && <span class="tg-more muted">+{more}</span>}
    </span>
  );
}

function PassButton({ here, me, onPass }: { here: readonly Person[]; me: string; onPass: (p: Person) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const others = here.filter((p) => p.id !== me);
  return (
    <>
      <Button size="sm" kind="ghost" haspopup="menu" expanded={at !== null} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>Pass</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={220} label="Pass the wheel to" onClose={() => setAt(null)}>
          {others.map((p) => <MenuItem key={p.id} icon="user" onClick={() => { setAt(null); onPass(p); }}>{p.name}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** The steerer's line: Up next and Send to build, and one press away, another card or their own words. */
function SteerLine({ up, todo, onSend, yourTurn }: {
  up: { id: string; text: string; about?: CardAbout } | null; todo: readonly { id: string; card: { text: string; about?: CardAbout } }[];
  /** Where the words were sent from (the ask travels from there to the stage). */
  onSend: (text: string, card?: string, about?: CardAbout, from?: Element | null) => void;
  /** "Your turn to steer, Jun", when the wheel came to this person. */
  yourTurn: string | null;
}) {
  const [other, setOther] = useState(false);
  const [words, setWords] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const chosen = (pick && todo.find((c) => c.id === pick)) || null;
  // Opening the choices and leaving them each take away the button that was pressed: the keyboard goes to the first choice,
  // and back to that button.
  const line = useRef<HTMLDivElement>(null);
  const was = useRef(other);
  useEffect(() => {
    if (was.current === other) return;
    was.current = other;
    line.current?.querySelector<HTMLElement>(other ? "input, textarea" : ".tg-other")?.focus();
  }, [other]);
  const upWords = useRef<HTMLSpanElement>(null);
  return (
    <div ref={line} class="tg-steer-line">
      {!other && (
        <>
          <p class="tg-words">
            {yourTurn && <span class="tg-your-turn">{yourTurn}. </span>}
            {up ? <><span class="muted">Up next: </span><span ref={upWords}>{up.text}</span></> : <span class="muted">Nothing in To build yet. Write what to build next.</span>}
          </p>
          {up && <AboutChip about={up.about} />}
          <span class="grow" />
          {up && <Button size="sm" kind="primary" icon="send" onClick={() => onSend(up.text, up.id, up.about, upWords.current)}>Send to build</Button>}
          <Button size="sm" kind="ghost" class="tg-other" onClick={() => setOther(true)}>{up ? "Choose another" : "Write it"}</Button>
        </>
      )}
      {other && (
        <form class="tg-choose" onSubmit={(e) => {
          e.preventDefault();
          const box = line.current;
          if (chosen) onSend(chosen.card.text, chosen.id, chosen.card.about, box?.querySelector("input:checked + span"));
          else if (words.trim()) onSend(words, undefined, undefined, box?.querySelector("textarea"));
        }}>
          {todo.length > 0 && (
            <fieldset class="tg-cards">
              <legend class="muted">A card from To build</legend>
              {todo.slice(0, 5).map((c) => (
                <label key={c.id} class="tg-card-pick">
                  <input type="radio" name="tg-pick" checked={pick === c.id} onChange={() => { setPick(c.id); setWords(""); }} />
                  <span>{c.card.text}</span>
                  <AboutChip about={c.card.about} />
                </label>
              ))}
            </fieldset>
          )}
          <label class="tg-own">
            <span class="muted">Or your own words</span>
            <textarea class="inp" rows={2} maxLength={TOGETHER_LIMITS.ask} value={words} onInput={(e) => { setWords((e.currentTarget as HTMLTextAreaElement).value); setPick(null); }} />
          </label>
          <span class="tg-choose-acts">
            <Button size="sm" kind="primary" icon="send" type="submit" disabled={!chosen && !words.trim()}>Send to build</Button>
            <Button size="sm" kind="ghost" onClick={() => { setOther(false); setPick(null); setWords(""); }}>Cancel</Button>
          </span>
        </form>
      )}
    </div>
  );
}

/** What everyone sees: the steps, what Builder is changing, the screen as it grows, and the phase in words. */
function Stage({ live, ask, log, turnNo, meId, canStop, onStop, benchName, pins, onPart, pointing, credits, canFinish: finishable, onFinish, full, fly }: {
  live: Together["live"]; ask: Ask | null; log: Log | null; turnNo: number; meId: string; canStop: boolean; onStop: () => void; benchName: string;
  /** Motion is full: the stage's moments may play. */
  full: boolean;
  /** Where the words this person just sent were, for the ask's travel to the stage. */
  fly: Flight | null;
  /** Who made the app so far, once a turn is built; null before. */
  credits: Credits | null;
  /** The bench person or the steerer, with a turn built and nothing building: Finish shows. */
  canFinish: boolean;
  onFinish: () => void;
  /** How many cards still to build are about each part (`pinCounts`). */
  pins: ReadonlyMap<string, number>;
  onPart?: (about: CardAbout) => void;
  pointing?: CardAbout;
}) {
  // The stage shows the app as Builder last showed it: the turn building now, or the last one while the next ask waits.
  const current = live;
  const screen = current?.screen;
  const screenKey = screen ? screen.map((p) => `${p.k}:${p.t}`).join("\u0001") : "";
  // The sketch as this screen last drew it: what is new since then glows in, what is gone folds away. A sketch already there
  // when the band opened is simply drawn.
  const seen = useRef<{ key: string; screen: typeof screen }>({ key: screenKey, screen });
  const rows = useMemo(() => (screen ? stageDiff(seen.current.key === screenKey ? screen : seen.current.screen, screen) : []), [screenKey]);
  const groupedFeedbackId = useId();
  const repeated = new Set(rows.filter((r) => r.state !== "gone" && !r.key.endsWith(":0")).map(aboutKey));
  useLayoutEffect(() => { seen.current = { key: screenKey, screen }; }, [screenKey]);
  const phase = current?.phase ?? "idle";
  const moving = togetherBusy(phase) && ask !== null && ask.turn === current?.turn;
  const steps = current?.steps ?? [];
  const step = current?.step ?? -1;
  // The part Builder is changing now, the part a built turn was about, the part a card is being written about.
  const changing = moving ? doingKey(current?.doing, screen) : null;
  const rung = builtKey(current, log);
  const pointed = pointing ? aboutKey(pointing) : null;
  const words = ask && ask.state === "sent"
    ? (ask.by.id === meId ? `You sent this. Waiting for ${benchName} to say yes.` : `${firstName(ask.by.name)} sent this. Waiting for ${benchName} to say yes.`)
    : phaseText(phase, turnNo);

  // ---- how the stage moves (each moment decided once, from what changed while it was on screen)
  // The turn ends: built, stopped or failed, one moment each.
  const turn = current?.turn;
  const rang = useMoment<{ phase: typeof phase; turn?: string }, RingMoment>(`${phase}:${turn ?? ""}`, { phase, turn }, (prev) => (full ? ringMoment(prev ?? null, { phase, turn }) : null));
  // The ask: the one this person just sent travels from their line; one from someone else arrives softly.
  const askSig = ask && askOpen(ask) ? ask.turn : "";
  const askMove = useMoment<string, "fly" | "arrive">(askSig, askSig, (prev) => {
    if (!full || !askSig) return null;
    if (fly?.turn === askSig) return "fly";
    return prev !== undefined && prev !== askSig ? "arrive" : null;
  }, true);
  const askEl = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = askEl.current;
    if (!el || !askMove) return;
    if (askMove === "fly" && fly && flyFrom(el, fly.from)) return;
    springIn(el, { y: 6, opacity: 0 });
  }, [askSig]);
  // What Builder is changing: only a change of the words moves the line, never a publish that repeats them.
  const said = moving ? doingWords(current?.doing) : "";
  const doingMove = useMoment<string, { was: string }>(said, said, (prev) => (full && said && prev !== undefined && prev !== said ? { was: prev } : null));
  // The sketch: what arrives at once comes one short beat apart, the whole stagger capped.
  const freshCount = full ? rows.filter((r) => r.state === "fresh").length : 0;
  let freshAt = 0;
  return (
    <div class={`tg-stage${moving ? " moving" : ""}${askMove === "fly" ? " flying" : ""}`} data-phase={phase}>
      {ask && askOpen(ask) && (
        <p ref={askEl} class="tg-ask" data-tg-move={askMove ?? undefined}>
          <span class="muted">{ask.by.id === meId ? "You asked: " : `${firstName(ask.by.name)} asked: `}</span>{ask.text}
        </p>
      )}
      {ask && askOpen(ask) && <AboutChip about={ask.about} />}
      <div class="tg-stage-head">
        {current?.app && <strong class="tg-stage-app">{current.app}</strong>}
        {words && <span key={`${phase}:${turn ?? ""}`} class={`tg-phase${rang ? ` rung-${rang}` : ""}`} role="status">{words}</span>}
        <span class="grow" />
        {canStop && <Button size="sm" icon="stop" onClick={onStop}>Stop</Button>}
        {finishable && !canStop && <Button size="sm" kind="ghost" icon="check" title="Finish the app and show who made it" onClick={onFinish}>Finish</Button>}
      </div>
      {credits && <CreditLine credits={credits} />}
      {steps.length > 0 && <Steps steps={steps} step={step} phase={phase} moving={moving} turn={turn} full={full} />}
      {said && (
        <p class="tg-doing">
          <span class="tg-pointer" aria-hidden="true" />
          <span class="tg-doing-say">
            {doingMove?.was && <span key={`was:${doingMove.was}`} class="tg-doing-words was" aria-hidden="true">{doingMove.was}</span>}
            <span key={said} class="tg-doing-words" data-tg-move={doingMove ? "in" : undefined}>{said}</span>
          </span>
        </p>
      )}
      {repeated.size > 0 && <p id={groupedFeedbackId} class="tg-note muted">Feedback is grouped when parts have the same type and label.</p>}
      {rows.length > 0 && (
        // With no part to press in it, the sketch itself takes focus so the keyboard can scroll it.
        <ol class="tg-sketch" tabIndex={onPart ? undefined : 0} aria-label={current?.app ? `Sketch of ${current.app}` : "Sketch of the app"} aria-describedby={repeated.size ? groupedFeedbackId : undefined}>
          {rows.map((r) => {
            // With reduced motion nothing is new or gone to the eye: parts are simply there, and gone ones are not drawn at all.
            if (!full && r.state === "gone") return null;
            const state = full ? r.state : "same";
            const gone = state === "gone";
            const delay = state === "fresh" ? staggerDelay(freshAt++, freshCount) : 0;
            const key = aboutKey(r);
            // One pin per part words, on the first part with them: a card is about a part's kind and words, not one of its copies.
            const n = !gone && r.key.endsWith(":0") ? pins.get(key) ?? 0 : 0;
            const marks = gone ? "" : `${changing === key ? " now" : ""}${rung === key ? " changed" : ""}${pointed === key ? " pointed" : ""}`;
            const cls = `tg-part ${r.k} ${state}${marks}`;
            const about = onPart && !gone ? aboutOf(r) : null;
            const fresh = r.state === "fresh" ? ", new" : "";
            return (
              <li key={r.key} class={`tg-slot ${r.k}${state === "same" ? "" : ` ${state}`}`} aria-hidden={gone ? "true" : undefined}
                style={delay ? ({ "--d": `${delay}ms` } as JSX.CSSProperties) : undefined}
                onAnimationEnd={gone ? (e) => { if (e.target === e.currentTarget) (e.currentTarget as HTMLElement).hidden = true; } : undefined}>
                {about
                  ? <button type="button" class={cls} aria-label={`${writeAboutLabel(about)}${fresh}`} aria-describedby={repeated.has(key) ? groupedFeedbackId : undefined} title={writeAboutLabel(about)} onClick={() => onPart?.(about)}>{r.t}</button>
                  : (
                    <span class={cls}>
                      <span class="sr-only">{`${PART_WORD[r.k]}: `}</span>{r.t}{fresh && <span class="sr-only">{fresh}</span>}
                    </span>
                  )}
                {n > 0 && <span key={`pin:${n}`} class="tg-pin" title={aboutCountText(n)}><span aria-hidden="true">{n}</span><span class="sr-only">{`, ${aboutCountText(n)}`}</span></span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * The planned steps as small tickets. One light sits under the ticket in progress and glides to the next as Builder moves on
 * (a kit spring carries its place and width), and a ticket ticked while you watch draws its check. Reduced motion: the light is
 * simply on its ticket, the checks simply there.
 */
function Steps({ steps, step, phase, moving, turn, full }: {
  steps: readonly string[]; step: number; phase: Live["phase"]; moving: boolean; turn: string | undefined; full: boolean;
}) {
  const done = doneSteps(steps.length, step, phase);
  const ticked = useMoment<{ turn?: string; done: number[] }, number[]>(`${turn ?? ""}|${done.join(",")}`, { turn, done }, (prev) => (full ? newlyDone(prev ?? null, { turn, done }) : null));
  const lit = moving && step >= 0 && step < steps.length ? step : -1;
  const wrap = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  const glide = useRef<SpringAnimator | null>(null);
  useLayoutEffect(() => {
    const l = light.current;
    const t = lit >= 0 ? wrap.current?.querySelectorAll<HTMLElement>(".tg-ticket")[lit] : undefined;
    if (!l) return;
    if (!t) { l.removeAttribute("data-on"); glide.current?.stop(); glide.current = null; return; }
    const place = [t.offsetLeft, t.offsetTop, t.offsetWidth, t.offsetHeight];
    if (!glide.current || !l.hasAttribute("data-on")) {
      // The light comes on where it is needed (fading in), and from then on glides.
      glide.current?.stop();
      const draw = (v: readonly number[]) => { l.style.transform = `translate(${v[0] ?? 0}px, ${v[1] ?? 0}px)`; l.style.width = `${v[2] ?? 0}px`; l.style.height = `${v[3] ?? 0}px`; };
      glide.current = springAnimator(place, TG_SPRINGS.glide, draw, { tolerance: [0.25, 0.25, 0.25, 0.25] });
      draw(place);
      l.setAttribute("data-on", "");
    } else if (glide.current.targets.some((v, i) => v !== place[i])) glide.current.to(place);
  });
  useEffect(() => () => { glide.current?.stop(); }, []);
  return (
    <div ref={wrap} class="tg-steps-wrap">
      <span ref={light} class="tg-light" aria-hidden="true" />
      <ol class="tg-steps" aria-label="Steps">
        {steps.map((s, i) => {
          const isDone = done.includes(i);
          const now = i === lit;
          return (
            <li key={`${i}:${s}`} class={`tg-ticket${isDone ? " done" : ""}${now ? " now" : ""}${ticked?.includes(i) ? " ticked" : ""}`} aria-current={now ? "step" : undefined}>
              {isDone && <Icon name="check" size={10} />}<span>{s}</span>{isDone && <span class="sr-only">, done</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** "Made together by Ana, Kenji and Jun", a quiet line; every name in its title and label when it says "and 3 more". */
function CreditLine({ credits }: { credits: Credits }) {
  const names = credits.people.map((p) => p.short);
  if (!names.length) return null;
  const all = madeTogetherText(names, names.length);
  const shown = madeTogetherText(names, CREDIT_NAMES);
  // When the line says "and 3 more", a screen reader hears every name instead.
  return <p class="tg-credit muted" title={all}>{shown === all ? all : <><span aria-hidden="true">{shown}</span><span class="sr-only">{all}</span></>}</p>;
}

/** "Built on Ana's Builder", or on yours. */
const builtOnText = (c: Credits, me: string): string => (c.bench ? (c.bench.id === me ? "Built on your Builder" : `Built on ${c.bench.short}'s Builder`) : "");

/**
 * The finish moment, the same on every screen: the app's name, large; the sketch of its last screen; the faces of everyone
 * credited arriving one by one into a row; then "Made together by …". It holds a moment and settles into Finished. Motion is
 * CSS only (together.css): springs on transform and opacity, one soft bloom behind the faces. With reduced motion it is simply
 * there, still, and settles the same way.
 */
function FinishMoment({ app, screen, credits, meId, onSettle }: {
  app: string | undefined; screen: Live["screen"]; credits: Credits; meId: string; onSettle: () => void;
}) {
  const faces = credits.people.slice(0, FINISH_FACES);
  const more = credits.people.length - faces.length;
  const names = credits.people.map((p) => p.short);
  const said = names.length ? madeTogetherText(names, names.length) : "";
  const builtOn = builtOnText(credits, meId);
  const settle = useRef(onSettle);
  settle.current = onSettle;
  useEffect(() => {
    const t = setTimeout(() => settle.current(), FACES_AT_MS + faces.length * FACE_BEAT_MS + FINISH_HOLD_MS);
    return () => clearTimeout(t);
  }, [faces.length]);
  const parts = (screen ?? []).slice(0, 8);
  return (
    <div class="tg-finish" style={{ "--n": faces.length } as JSX.CSSProperties}>
      <p class="sr-only" role="status">{[`Finished: ${app ?? "the app"}.`, said && `${said}.`, builtOn && `${builtOn}.`].filter(Boolean).join(" ")}</p>
      <div class="tg-finish-show" aria-hidden="true">
        <p class="tg-finish-kicker"><Icon name="check" size={12} />Finished</p>
        <p class="tg-finish-app">{app ?? "Your app"}</p>
        {parts.length > 0 && (
          <ol class="tg-finish-sketch">
            {parts.map((p, i) => <li key={`${i}:${p.k}:${p.t}`} class={`tg-finish-part ${p.k}`} style={{ "--i": i } as JSX.CSSProperties}>{p.t}</li>)}
          </ol>
        )}
        {faces.length > 0 && (
          <ul class="tg-finish-faces">
            {faces.map((p, i) => <li key={p.id} class="tg-finish-face" style={{ "--i": i } as JSX.CSSProperties} title={p.name}><Avatar name={p.name} size={32} /></li>)}
            {more > 0 && <li class="tg-finish-face tg-finish-more" style={{ "--i": faces.length } as JSX.CSSProperties}>+{more}</li>}
          </ul>
        )}
        {said && <p class="tg-finish-credit" title={said}>{madeTogetherText(names, CREDIT_NAMES)}</p>}
        {builtOn && <p class="tg-finish-bench muted">{builtOn}</p>}
      </div>
    </div>
  );
}

/** After the moment: a small Finished on the stage, who made it, and Keep building for the bench person or the steerer. */
function Finished({ app, credits, canReopen, onReopen }: { app: string | undefined; credits: Credits; canReopen: boolean; onReopen: () => void }) {
  return (
    <div class="tg-stage tg-finished" data-phase="finished">
      <div class="tg-stage-head">
        {app && <strong class="tg-stage-app">{app}</strong>}
        <span class="tg-finished-mark"><Icon name="check" size={12} />Finished</span>
        <span class="grow" />
        {canReopen && <Button size="sm" kind="ghost" icon="edit" title="Open the app again for more turns" onClick={onReopen}>Keep building</Button>}
      </div>
      <CreditLine credits={credits} />
    </div>
  );
}

/** On the bench person's device: the ask, and their yes or no. */
function BenchSheet({ ask, meId, title, fresh, state, rise: arriving, onBuild, onNotThis, onOpenBuilder }: {
  ask: Ask; meId: string; title: string; fresh: boolean; state: { busy: boolean; needBuilder: boolean; waiting: boolean; said: string };
  /** It arrived while the band was watched: it slides up on a spring. */
  rise: boolean;
  onBuild: () => void; onNotThis: () => void; onOpenBuilder: () => void;
}) {
  const head = ask.by.id === meId ? "You send" : `${firstName(ask.by.name)} sends`;
  const contextId = useId();
  const [rise] = useState(arriving);
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (rise) play(at.current, springFrames({ y: 16, scale: 0.98, opacity: 0 }, {}, TG_SPRINGS.glide)); }, []);
  return (
    <div ref={at} class="tg-sheet" role="dialog" aria-modal="false" aria-label={`${head} an ask to your Builder`} aria-describedby={contextId} data-tg-move={rise ? "rise" : undefined}>
      <p class="tg-sheet-ask"><span class="muted">{head}: </span>{ask.text}</p>
      <AboutChip about={ask.about} />
      <p id={contextId} class="tg-sheet-said muted" style={{ overflowWrap: "anywhere" }}>
        In {title}. {fresh ? "Ask Builder to start a new draft." : "Ask Builder to continue the last draft it built together, or start a new one if that draft is unavailable."}
      </p>
      {state.needBuilder && <p class="tg-sheet-said muted" role="status">{state.waiting ? "Opening Builder. The build starts as soon as it is ready." : state.said || "Builder is not open on this device."}</p>}
      {!state.needBuilder && state.said && <p class="tg-sheet-said" role="alert">{state.said}</p>}
      <span class="tg-sheet-acts">
        {state.needBuilder && !state.waiting
          ? <Button size="sm" kind="primary" icon="beside" onClick={onOpenBuilder}>Open Builder beside</Button>
          : <Button size="sm" kind="primary" icon="play" busy={state.busy || state.waiting} disabled={state.busy || state.waiting} onClick={onBuild}>Build it</Button>}
        <Button size="sm" kind="ghost" onClick={onNotThis}>Not this one</Button>
      </span>
    </div>
  );
}

/**
 * The board's cards carry this band's marks without the board knowing of it: a `data-tg` attribute on the card (its words, drawn
 * by together.css as a small ribbon), set again whenever the lanes redraw a card.
 */
function useCardMarks(root: { current: HTMLElement | null }, marks: ReadonlyMap<string, { text: string; kind: string }>) {
  useEffect(() => {
    const main = root.current?.closest("main") ?? null;
    if (!main) return;
    const apply = () => {
      for (const el of main.querySelectorAll<HTMLElement>(".card[data-tg]")) {
        if (!marks.has(el.dataset.card ?? "")) { el.removeAttribute("data-tg"); el.removeAttribute("data-tg-kind"); }
      }
      for (const [id, m] of marks) {
        const el = main.querySelector<HTMLElement>(`.card[data-card="${CSS.escape(id)}"]`);
        if (!el || (el.dataset.tg === m.text && el.dataset.tgKind === m.kind)) continue;
        el.dataset.tg = m.text;
        el.dataset.tgKind = m.kind;
      }
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(main, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      for (const el of main.querySelectorAll<HTMLElement>(".card[data-tg]")) { el.removeAttribute("data-tg"); el.removeAttribute("data-tg-kind"); }
    };
  }, [root, marks]);
}
