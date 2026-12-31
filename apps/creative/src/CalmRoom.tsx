// Keep the room calm (Labs, calm.ts): the host's quiet tools, and what the people they touch see.
//
// - The host opens one panel ("Keep the room calm", from More, or from the small chip that shows only while something is
//   in effect). Everything there is a switch that turns back the way it came, so nothing needs a separate undo.
// - Everyone sees a paused board as a soft band that breathes slowly, not a red wall; a locked lane says so at its foot.
// - Only the person affected hears about their own pause or hidden card, in kind words, once.
// - Someone asked to leave, or arriving after the host closed the session, gets a calm screen of its own (App.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Segmented, Sheet, Toggle, useLiveSession } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import type { CardView, Entry, Item, Lane, Person } from "./model";
import { oneLine } from "./model";
import { roomNow } from "./roomClock";
import type { Room } from "./rooms";
import {
  askedOut, CALM_ID, CALM_TITLE, calmAny, calmCardId, calmLab, calmOf, calmPersonId, CLOSED_SUB, CLOSED_TITLE, effectCount, hiddenCard, hiddenText,
  inEffect, laneLocked, lockOf, mayJoin, NO_CALM, OUT_SUB, OUT_TITLE, PAUSED_SUB, PAUSED_TEXT, personWith, QUIET_TEXT, quietIds, roomEmpty, roomWith,
  withoutCalm, type Calm, type CalmItem, type Join,
} from "./calm";
import "./calm.css";

/** Creative's own `labsCalmRoom` setting, followed live. */
export function useCalmLab(): boolean {
  const [on, setOn] = useState(() => { try { return calmLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(calmLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How a lane reads to this person: locked, by whom, whether the whole board is paused, and whether they may still change
 *  it anyway (the host may). */
export interface LaneLock { by: string; board: boolean; free: boolean }

export type Away = "out" | "closed";

export interface CalmState {
  calm: Calm;
  /** A card's words, also of one that is hidden: the host's list of hidden cards says which is which. */
  textOf: (card: string) => string | null;
  /** This person may use the tools: the lab is on, they can write, and they host the session (or hosted it last). */
  canCalm: boolean;
  /** The people whose reactions are left out of what the live session hears (calmLive.ts). */
  quiet: ReadonlySet<string>;
  /** Why this person should not be in the session now, while it runs; null when they may be. */
  away: Away | null;
  lockFor(lane: string): LaneLock | undefined;
  /** The host's "Hide from everyone" on a card; absent for everyone else. */
  hide?: (c: CardView) => void;
  /** Leave out what the host has hidden or paused, from what the board is drawn from. */
  filter<T extends Item>(entries: readonly Entry<T>[]): readonly Entry<T>[];
  /** The last few things the host did from a card (a hidden card), to show with a way back. */
  said: { text: string; undo: () => void; key: number } | null;
  clearSaid(): void;
  write(id: string, value: CalmItem | null): void;
  failed: boolean;
}

type HostAndPhase = { host: string | null; running: boolean };
const NOBODY: HostAndPhase = { host: null, running: false };
function readHostAndPhase(live: LiveSession | null): HostAndPhase {
  const snap = live?.snapshot();
  const state = snap?.state ?? null;
  return state ? { host: state.host.id, running: snap?.phase === "live" } : NOBODY;
}
/** Who hosts the live session and whether it is running, changing only when one of those does. */
function useHostAndPhase(live: LiveSession | null): HostAndPhase {
  const [hp, setHp] = useState<HostAndPhase>(() => readHostAndPhase(live));
  useEffect(() => {
    const read = () => { const next = readHostAndPhase(live); setHp((was) => (was.host === next.host && was.running === next.running ? was : next)); };
    read();
    return live ? live.subscribe(read) : undefined;
  }, [live]);
  return hp;
}

/** Everything the session screen needs to keep the room calm, read from its room and its live session. */
export function useCalm({ room, entries, live, me, readOnly }: {
  room: Room<Item> | null; entries: readonly Entry<Item>[]; live: LiveSession | null; me: Person; readOnly: boolean;
}): CalmState {
  const labOn = useCalmLab();
  // Only who hosts and whether it runs: a reaction or a wave must not redraw the session screen (crowd-scale test).
  const { host, running } = useHostAndPhase(live);
  const calm = useMemo(() => calmOf(entries), [entries]);
  const canCalm = labOn && !!room && !readOnly && host !== null && host === me.id;
  const quiet = useMemo(() => quietIds(calm), [calm]);
  const away: Away | null = !running || host === me.id ? null : askedOut(calm, me.id) ? "out" : !mayJoin(calm, me.id, host) ? "closed" : null;
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState<CalmState["said"]>(null);

  const write = useCallback((id: string, value: CalmItem | null) => {
    if (!room) return;
    setFailed(false);
    const done = value === null ? room.remove(id) : room.update(id, value);
    done.catch(() => setFailed(true));
  }, [room]);

  const lockFor = useCallback((lane: string): LaneLock | undefined => {
    const l = lockOf(calm, lane);
    return l ? { ...l, free: canCalm } : undefined;
  }, [calm, canCalm]);

  const hide = useMemo(() => !canCalm ? undefined : (c: CardView) => {
    write(calmCardId(c.id), hiddenCard(c.id, c.card, me, roomNow()));
    setSaid({ text: `Hid "${oneLine(c.card.text, 32)}" from everyone.`, undo: () => write(calmCardId(c.id), null), key: Date.now() });
  }, [canCalm, write, me]);

  const filter = useCallback(<T extends Item>(e: readonly Entry<T>[]) => withoutCalm(e, calm), [calm]);
  const clearSaid = useCallback(() => setSaid(null), []);
  const textOf = useCallback((id: string) => { const v = entries.find((e) => e.id === id)?.value; return v?.t === "card" ? v.text : null; }, [entries]);
  return { calm, textOf, canCalm, quiet, away, lockFor, hide, filter, said, clearSaid, write, failed };
}

// ---------------------------------------------------------------- the host's chip

/** A small chip beside More, for the host only, while something is in effect: how many things, and the way to them. */
export function CalmChip({ state, onOpen }: { state: CalmState; onOpen: () => void }) {
  const n = state.canCalm ? effectCount(state.calm) : 0;
  // A new thing in effect rings the shield once.
  const last = useRef(n);
  const [ring, setRing] = useState(0);
  useEffect(() => { if (n > last.current) setRing((r) => r + 1); last.current = n; }, [n]);
  if (n === 0) return null;
  const lines = inEffect(state.calm, (id) => id);
  return (
    <button type="button" class="calm-chip" onClick={onOpen} aria-label={`${CALM_TITLE}: ${n} in effect`} title={lines.join(" · ")}>
      <span key={ring} class={`calm-chip-shield${ring ? " ring" : ""}`} aria-hidden="true"><Icon name="shield" size={14} /></span>
      <span class="calm-chip-n">{n}</span>
    </button>
  );
}

// ---------------------------------------------------------------- what everyone sees

/**
 * Under the live header: a paused board's band for everyone, and for this person alone a kind word when their reactions
 * are paused or one of their cards was hidden. The host also gets a moment to take back a card they just hid.
 */
export function CalmBand({ state, me }: { state: CalmState; me: string }) {
  const paused = state.calm.room?.paused === true;
  const quietMe = state.calm.people.get(me)?.quiet === true;
  const [quietSeen, setQuietSeen] = useState(false);
  useEffect(() => { if (!quietMe) setQuietSeen(false); }, [quietMe]);
  // Hidden cards this person wrote, told once each per visit.
  const told = useRef<Set<string>>(new Set());
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    let fresh = 0;
    for (const c of state.calm.cards.values()) if (c.writer === me && !told.current.has(c.card)) { told.current.add(c.card); fresh++; }
    if (fresh > 0 && !state.canCalm) setHidden((n) => n + fresh);
  }, [state.calm, me, state.canCalm]);
  const { said, clearSaid } = state;
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(clearSaid, 7000);
    return () => clearTimeout(t);
  }, [said, clearSaid]);
  return (
    <>
      {paused && (
        <section class="calm-band" role="status" aria-label="Board paused">
          <span class="calm-breath" aria-hidden="true"><Icon name="pause" size={14} /></span>
          <span class="calm-words"><strong>{PAUSED_TEXT}</strong><span class="muted"> {PAUSED_SUB}</span></span>
          <span class="calm-band-line" aria-hidden="true" />
        </section>
      )}
      {quietMe && !quietSeen && (
        <p class="calm-note" role="status">
          <Icon name="pause" size={12} /><span>{QUIET_TEXT}</span>
          <IconButton icon="x" label="Dismiss" onClick={() => setQuietSeen(true)} />
        </p>
      )}
      {hidden > 0 && (
        <p class="calm-note" role="status">
          <Icon name="eyeoff" size={12} /><span>{hiddenText(hidden)}</span>
          <IconButton icon="x" label="Dismiss" onClick={() => setHidden(0)} />
        </p>
      )}
      {said && (
        <p key={said.key} class="calm-note calm-said" role="status">
          <Icon name="eyeoff" size={12} /><span>{said.text}</span>
          <Button size="sm" kind="ghost" onClick={() => { said.undo(); clearSaid(); }}>Show again</Button>
        </p>
      )}
    </>
  );
}

/** At the foot of a locked lane, where its add field was. */
export function LaneLockLine({ lock }: { lock: LaneLock }) {
  return (
    <p class="calm-lane-lock muted" role="note">
      <span class="calm-lock-ic" aria-hidden="true"><Icon name="lock" size={12} /></span>
      {lock.free ? (lock.board ? "Paused for everyone else. You can still change it." : "Locked for everyone else. You can still change it.")
        : lock.board ? "Paused for now. You can still vote." : `${lock.by} locked this lane. You can still vote.`}
    </p>
  );
}

// ---------------------------------------------------------------- the host's panel

const PEOPLE_SHOWN = 6;

/** The host's one place for all of it. */
export function CalmPanel({ state, live, lanes, me, onClose }: {
  state: CalmState; live: LiveSession; lanes: readonly Lane[]; me: Person; onClose: () => void;
}) {
  const snap = useLiveSession(live);
  const { calm, write } = state;
  const [asking, setAsking] = useState<string | null>(null);
  const [allPeople, setAllPeople] = useState(false);
  const now = roomNow;
  const r = calm.room;
  const setRoom = (next: ReturnType<typeof roomWith>) => write(CALM_ID, roomEmpty(next) ? null : next);
  const others = (snap?.people ?? []).filter((p) => !p.me && !calm.people.get(p.id)?.out);
  const out = [...calm.people.values()].filter((p) => p.out);
  const shown = allPeople ? others : others.slice(0, PEOPLE_SHOWN);
  const lines = inEffect(calm, (id) => lanes.find((l) => l.id === id)?.title ?? id);
  const person = (p: Person, change: { quiet?: boolean; out?: boolean }) => write(calmPersonId(p.id), personWith(calm, p, change, me, now()));
  const join: Join = r?.join ?? "anyone";
  const everything = () => {
    if (r) write(CALM_ID, null);
    for (const p of calm.people.values()) write(calmPersonId(p.person.id), null);
    for (const c of calm.cards.values()) write(calmCardId(c.card), null);
  };
  return (
    <Sheet title={CALM_TITLE} sub="Only you see these. Each one turns back with one press." onClose={onClose} width={400}
      footer={calmAny(calm) ? <Button kind="ghost" size="sm" icon="refresh" onClick={everything}>Lift everything</Button> : undefined}>
      <div class="calm-panel">
        {state.failed && <p class="calm-failed" role="alert">That change did not save. Try it again.</p>}
        {lines.length > 0 && <p class="calm-now muted" aria-live="polite">{`In effect: ${lines.join(", ")}.`}</p>}

        <section class="calm-sec" aria-label="The board">
          <div class="calm-row">
            <span class="calm-row-words"><strong>Pause the board</strong><span class="muted">Nobody else adds, edits or moves cards. Votes and reactions still count.</span></span>
            <Toggle label="Pause the board" on={r?.paused === true} onChange={(on) => setRoom(roomWith(calm, { paused: on }, me, now()))} />
          </div>
          {!r?.paused && (
            <fieldset class="calm-lanes" aria-label="Lock one lane">
              {lanes.map((l) => {
                const locked = r?.lanes.includes(l.id) === true;
                return (
                  <button key={l.id} type="button" class={`calm-lane${locked ? " on" : ""}`} aria-pressed={locked}
                    onClick={() => setRoom(laneLocked(calm, l.id, !locked, me, now()))}>
                    <span class="calm-lock-ic" aria-hidden="true"><Icon name="lock" size={12} /></span>{locked ? `${l.title} locked` : `Lock ${l.title}`}
                  </button>
                );
              })}
            </fieldset>
          )}
        </section>

        <section class="calm-sec" aria-label="People here">
          <h3>People here</h3>
          {others.length === 0 && <p class="muted calm-empty">Nobody else is here right now.</p>}
          <ul class="calm-people">
            {shown.map((p) => {
              const quiet = calm.people.get(p.id)?.quiet === true;
              const who = { id: p.id, name: p.name };
              return (
                <li key={p.id} class={`calm-person${asking === p.id ? " asking" : ""}`} data-peer-hue={p.hue ?? undefined}>
                  <span class="calm-dot" aria-hidden="true" />
                  <span class="calm-name">{p.name}{p.host ? <span class="muted"> · hosting</span> : null}</span>
                  {asking === p.id ? (
                    <span class="calm-ask">
                      <span class="muted">Ask {p.name} to leave? What they wrote stays.</span>
                      <Button size="sm" kind="danger" onClick={() => { person(who, { out: true }); setAsking(null); }}>Ask to leave</Button>
                      <Button size="sm" kind="ghost" onClick={() => setAsking(null)}>Keep</Button>
                    </span>
                  ) : (
                    <span class="calm-acts">
                      <Button size="sm" kind="ghost" icon={quiet ? "play" : "pause"} pressed={quiet} label={`${quiet ? "Resume reactions" : "Pause reactions"} from ${p.name}`} onClick={() => person(who, { quiet: !quiet })}>
                        {quiet ? "Resume reactions" : "Pause reactions"}
                      </Button>
                      <IconButton icon="logout" label={`Ask ${p.name} to leave`} onClick={() => setAsking(p.id)} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {others.length > PEOPLE_SHOWN && (
            <Button size="sm" kind="ghost" onClick={() => setAllPeople(!allPeople)}>{allPeople ? "Show fewer" : `Show all ${others.length}`}</Button>
          )}
          {out.length > 0 && (
            <ul class="calm-people calm-out" aria-label="Asked to leave">
              {out.map((p) => (
                <li key={p.person.id} class="calm-person">
                  <span class="calm-dot" aria-hidden="true" />
                  <span class="calm-name">{p.person.name}<span class="muted"> · asked to leave</span></span>
                  <span class="calm-acts"><Button size="sm" kind="ghost" label={`Let back in: ${p.person.name}`} onClick={() => person(p.person, { out: false })}>Let back in</Button></span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section class="calm-sec" aria-label="Who can join">
          <h3>Who can join</h3>
          <Segmented<Join> label="Who can join" value={join}
            items={[{ value: "anyone", label: "Anyone with the session" }, { value: "here", label: "Only people here now" }]}
            onChange={(v) => setRoom(roomWith(calm, v === "here" ? { join: "here", allowed: (snap?.people ?? []).map((p) => p.id) } : { join: "anyone" }, me, now()))} />
          {join === "here" && <p class="muted calm-hint">Someone new who opens the session is told it is closed for now.</p>}
        </section>

        {calm.cards.size > 0 && (
          <section class="calm-sec" aria-label="Hidden cards">
            <h3>Hidden cards</h3>
            <ul class="calm-cards">
              {[...calm.cards.values()].map((c) => {
                const words = oneLine(state.textOf(c.card) ?? "", 60);
                return (
                  <li key={c.card}>
                    <Icon name="eyeoff" size={12} />
                    {words && <span class="calm-name">{words}</span>}
                    <span class={words ? "muted" : "calm-name muted"}>Hidden {timeAgo(c.at)}</span>
                    <Button size="sm" kind="ghost" label={words ? `Show again: ${words}` : undefined} onClick={() => write(calmCardId(c.card), null)}>Show again</Button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}

const timeAgo = (at: number): string => {
  const min = Math.round((roomNow() - at) / 60_000);
  return min < 1 ? "just now" : min === 1 ? "a minute ago" : min < 60 ? `${min} minutes ago` : "a while ago";
};

// ---------------------------------------------------------------- someone who is not in the session

/** The calm screen for someone the host asked to leave, or who arrived after the host closed the session. */
export function CalmAway({ why, title, onBack, onRetry }: { why: Away; title: string; onBack: () => void; onRetry: () => void }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, []);
  return (
    <main class="creative-app calm-away">
      <section class="calm-away-card" aria-labelledby="calm-away-title">
        <span class="calm-away-mark" aria-hidden="true"><Icon name={why === "out" ? "logout" : "lock"} size={22} /></span>
        <p class="muted calm-away-session">{title}</p>
        <h1 id="calm-away-title" ref={head} tabIndex={-1}>{why === "out" ? OUT_TITLE : CLOSED_TITLE}</h1>
        <p class="muted">{why === "out" ? OUT_SUB : CLOSED_SUB}</p>
        <div class="calm-away-acts">
          <Button kind="primary" icon="left" onClick={onBack}>All sessions</Button>
          <Button kind="ghost" icon="refresh" onClick={onRetry}>Try again</Button>
        </div>
      </section>
    </main>
  );
}

export { NO_CALM };
