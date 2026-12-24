// Huddle (Labs, huddle.ts): what the board draws when the lab is on.
//
//   - HuddleDock: at the foot of the board, the faces of everyone in the huddle in the order they came, each ringed in
//     their colour. A face that is talking lifts and rings ripple out of it as loud as they are; a face being heard glows
//     with the sound of its clip; a muted face wears a slashed microphone. Under it, one caption: who is talking or being
//     heard, and about which card. My own Talk (hold it, or hold the Space bar anywhere on the board) records a clip
//     everyone else hears when I let go (huddleVoice.ts); Mute and Leave sit beside it. When I am not in and others are,
//     the dock is one small invitation.
//   - HuddleHalos: the card each talker is on, ringed in their colour with their name, on everyone's board. Takes no
//     pointer.
//   - joinHuddle / leaveHuddle: for the session's More menu.
//
// Under reduced motion nothing ripples or lifts: a talking face keeps a thick still ring and the caption says it. A screen
// reader hears who comes, who goes and who starts talking, once each.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Icon, motionLevel, peerHue, peerInitials } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import { setLiveExtra } from "./liveExtra";
import {
  countText, FACES_MAX, faceLabel, hearingText, HOW_TO_TALK, HUDDLE_KEY, huddleLab, huddleNews, huddleOf, inviteText, level10, MUTED_TALK, TALK_MAX_MS,
  talkingText, typingIn, waitingText, type HuddlePeer, type HuddleSignal, type Huddler,
} from "./huddle";
import { useHuddleVoice, type PlayClip } from "./huddleVoice";
import type { MicPort } from "./huddleMic";
import "./huddle.css";

/** Whether the Huddle lab is on, kept up to date as Settings change. */
export function useHuddleLab(): boolean {
  const [on, setOn] = useState(() => { try { return huddleLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(huddleLab(s))); } catch { return undefined; } }, []);
  return on;
}

// ---------------------------------------------------------------- my own huddle, one per live session

interface Mine { signal: HuddleSignal | null; stop: ReturnType<typeof setTimeout> | null; subs: Set<() => void> }
const held = new WeakMap<LiveSession, Mine>();
const mineOf = (live: LiveSession): Mine => {
  let m = held.get(live);
  if (!m) { m = { signal: null, stop: null, subs: new Set() }; held.set(live, m); }
  return m;
};
function put(live: LiveSession, signal: HuddleSignal | null) {
  const m = mineOf(live);
  m.signal = signal;
  if (signal?.talk === undefined && m.stop) { clearTimeout(m.stop); m.stop = null; }
  setLiveExtra(live, HUDDLE_KEY, signal);
  for (const cb of [...m.subs]) cb();
}

/** Whether I am in the huddle of this session. */
export const inHuddle = (live: LiveSession): boolean => mineOf(live).signal !== null;

/** Step into the huddle, unmuted and not talking. */
export function joinHuddle(live: LiveSession): void {
  if (inHuddle(live)) return;
  put(live, { v: 1, since: Date.now(), muted: false });
}

/** Step out of the huddle. */
export function leaveHuddle(live: LiveSession): void {
  if (!inHuddle(live)) return;
  put(live, null);
}

function setMuted(live: LiveSession, muted: boolean) {
  const s = mineOf(live).signal;
  if (!s || s.muted === muted) return;
  put(live, { v: 1, since: s.since, muted });
}

/** Start talking, or move the talk to another card. False while muted or out of the huddle. */
function talk(live: LiveSession, on: string | null): boolean {
  const m = mineOf(live);
  const s = m.signal;
  if (!s || s.muted) return false;
  const at = s.talk ?? Date.now();
  if (s.talk !== undefined && (s.on ?? null) === on) return true;
  put(live, { v: 1, since: s.since, muted: false, talk: at, ...(on ? { on } : {}), ...(s.talk !== undefined && s.lv ? { lv: s.lv } : {}) });
  // A key that never comes back up (the window lost it) does not keep me talking for ever.
  if (!m.stop) m.stop = setTimeout(() => { m.stop = null; hush(live); }, TALK_MAX_MS);
  return true;
}

/** How loud I am while I talk, shared in tenths so a level that barely moves sends nothing. */
function setLevel(live: LiveSession, v: number) {
  const s = mineOf(live).signal;
  if (!s || s.talk === undefined) return;
  const lv = level10(v);
  if ((s.lv ?? 0) === lv) return;
  const { lv: _was, ...rest } = s;
  put(live, lv > 0 ? { ...rest, lv } : rest);
}

function hush(live: LiveSession) {
  const s = mineOf(live).signal;
  if (!s || s.talk === undefined) return;
  put(live, { v: 1, since: s.since, muted: s.muted });
}

function useMine(live: LiveSession): HuddleSignal | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const m = mineOf(live);
    const cb = () => bump((n) => n + 1);
    m.subs.add(cb);
    return () => { m.subs.delete(cb); };
  }, [live]);
  return mineOf(live).signal;
}

// ---------------------------------------------------------------- who is in

/** The part of a room the huddle reads: who is here and what they share for the moment. */
export interface HuddleRoom {
  presence(): HuddlePeer[];
  subscribe(type: "presence", cb: () => void): () => void;
}

function useHuddlers(live: LiveSession, room: HuddleRoom, self: { id: string; name: string }): Huddler[] {
  const mine = useMine(live);
  const [peers, setPeers] = useState<HuddlePeer[]>(() => room.presence());
  useEffect(() => { setPeers(room.presence()); return room.subscribe("presence", () => setPeers(room.presence())); }, [room]);
  const [now, setNow] = useState(() => Date.now());
  const list = useMemo(() => huddleOf(peers, self, mine, now), [peers, self.id, self.name, mine, now]);
  // A talk that froze is let go by the clock, so look again now and then while anyone is talking.
  const anyTalk = list.some((h) => h.talk !== null);
  useEffect(() => {
    if (!anyTalk) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [anyTalk]);
  return list;
}

// ---------------------------------------------------------------- the card I am on

/** The card under the pointer, or with the keyboard, inside `host`. */
function cardUnder(host: HTMLElement | null, el: EventTarget | null): string | null {
  const node = el instanceof Element ? el.closest<HTMLElement>("[data-card]") : null;
  return node && host?.contains(node) ? node.dataset.card ?? null : null;
}

// ---------------------------------------------------------------- the dock

export interface HuddleDockProps {
  live: LiveSession;
  room: HuddleRoom;
  me: { id: string; name: string };
  /** The lanes: where the cards are. */
  host: RefObject<HTMLElement>;
  /** A card's words, short, for "talking about “…”". */
  cardLabel: (id: string) => string | null;
  /** The session, whose voice room (`v.<session>`) carries the clips. */
  session: string;
  /** Tests: how a clip plays, and the microphone's messages. */
  play?: PlayClip;
  micPort?: MicPort;
}

/** Open Creative's page in the Library, where the person can allow the microphone with their own press. */
function allowMic() {
  try { void mini.ui.openView({ app: "core", view: "library", params: { appId: "dev.mini.creative", section: "granted" } }); } catch { /* not hosted */ }
}

export function HuddleDock({ live, room, me, host, cardLabel, session, play, micPort }: HuddleDockProps) {
  const people = useHuddlers(live, room, me);
  const mine = mineOf(live).signal;
  const inNow = mine !== null;
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const before = useRef<Huddler[] | null>(null);
  const pointed = useRef<string | null>(null);
  const keyTalk = useRef(false);
  const told = useRef(false);
  const voice = useHuddleVoice({
    session, inNow, me: me.id, play, port: micPort,
    onCapped: () => { keyTalk.current = false; hush(live); },
    onLevel: (v) => setLevel(live, v),
  });

  // The dock going away (the lab turned off, the session closed) takes me out of the huddle.
  useEffect(() => () => { try { leaveHuddle(live); } catch { /* the session is already gone */ } }, [live]);

  // What a screen reader hears: others coming, going and starting to talk.
  useEffect(() => {
    const news = huddleNews(before.current, people);
    before.current = people;
    if (news.length) setSaid((was) => ({ seq: (was?.seq ?? 0) + 1, text: news.join(". ") }));
  }, [people]);

  // The first time I step in, one quiet line says how talking works.
  useEffect(() => {
    if (!inNow || told.current) return;
    told.current = true;
    setNote(HOW_TO_TALK);
    const t = setTimeout(() => setNote((n) => (n === HOW_TO_TALK ? null : n)), 9000);
    return () => clearTimeout(t);
  }, [inNow]);

  // Which card I mean: the last one under my pointer, or the one with the keyboard. While I talk, moving to another card
  // moves the talk with me.
  useEffect(() => {
    const el = host.current;
    if (!el || !inNow) return;
    const over = (e: Event) => {
      const id = cardUnder(el, e.target);
      if (id === pointed.current) return;
      pointed.current = id;
      if (mineOf(live).signal?.talk !== undefined) talk(live, id);
    };
    el.addEventListener("pointerover", over);
    el.addEventListener("focusin", over);
    return () => { el.removeEventListener("pointerover", over); el.removeEventListener("focusin", over); };
  }, [host, live, inNow]);

  const startTalk = (fromKey: boolean) => {
    const s = mineOf(live).signal;
    if (!s) return;
    if (s.muted) { setNote(MUTED_TALK); return; }
    const focused = fromKey ? cardUnder(host.current, document.activeElement) : null;
    const fresh = s.talk === undefined;
    const on = focused ?? pointed.current;
    if (talk(live, on) && fresh) voice.begin(on);
    if (note === MUTED_TALK || note === HOW_TO_TALK) setNote(null);
  };
  // Letting go sends what was said.
  const stopTalk = () => { hush(live); voice.end(); };

  // Hold the Space bar anywhere but a field, a button or a menu to talk; let go to stop. Losing the window stops too.
  useEffect(() => {
    if (!inNow) return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (typingIn(e.target as HTMLElement | null)) return;
      e.preventDefault();
      if (e.repeat || keyTalk.current) return;
      keyTalk.current = true;
      startTalk(true);
    };
    const up = (e: KeyboardEvent) => {
      if ((e.code !== "Space" && e.key !== " ") || !keyTalk.current) return;
      keyTalk.current = false;
      e.preventDefault();
      stopTalk();
    };
    const away = () => { if (!keyTalk.current && mineOf(live).signal?.talk === undefined) return; keyTalk.current = false; stopTalk(); };
    const hidden = () => { if (document.visibilityState === "hidden") away(); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", away);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [live, inNow]);

  const others = people.filter((h) => !h.me);
  if (!inNow && others.length === 0) return <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>;

  const talkers = people.filter((h) => h.talk !== null);
  const heard = voice.heard;
  const heardBy = heard ? people.find((h) => h.id === heard.by) : undefined;
  const caption = talkingText(talkers, cardLabel) || (heard ? hearingText(heardBy?.name ?? "someone", heard.on ? cardLabel(heard.on) : null) : "");
  const waitingNames = voice.waiting.map((id) => people.find((h) => h.id === id)?.name ?? "Someone");
  const quiet = voice.note ?? (note ? { text: note, allow: false } : null);
  const shown = people.slice(0, FACES_MAX);
  const more = people.length - shown.length;
  const meTalking = mine?.talk !== undefined;
  const still = motionLevel() !== "full";

  return (
    <section class={`huddle${inNow ? " in" : " invite"}${talkers.length ? " talking" : ""}`} aria-label="Huddle" data-still={still ? "" : undefined}>
      <ul class="huddle-faces" aria-label={inNow ? countText(people.length) : inviteText(others.map((h) => h.name))}>
        {shown.map((h) => (
          <li key={h.id} class="huddle-face" data-peer-hue={h.hue === null ? undefined : peerHue(h.hue)} data-me={h.me ? "" : undefined}
            data-talking={h.talk !== null ? "" : undefined} data-heard={heard?.by === h.id && !h.me ? "" : undefined} data-muted={h.muted ? "" : undefined}
            style={{ "--lv": (h.me ? voice.level : heard?.by === h.id ? heard.lv : h.lv).toFixed(2) }}
            role="img" aria-label={faceLabel(h)} title={faceLabel(h)}>
            <span class="huddle-ripples" aria-hidden="true"><i /><i /><i /></span>
            <span class="huddle-chip" aria-hidden="true">{peerInitials(h.me ? me.name || "You" : h.name)}</span>
            {h.muted && <span class="huddle-muted" aria-hidden="true"><Icon name="mic" size={10} /></span>}
          </li>
        ))}
        {more > 0 && <li class="huddle-more" aria-label={`${more} more`}>+{more}</li>}
      </ul>
      {inNow ? (
        <div class="huddle-acts">
          <button type="button" class="huddle-talk" aria-pressed={meTalking} aria-disabled={mine?.muted ? "true" : undefined}
            title={mine?.muted ? MUTED_TALK : "Hold to talk, or hold the Space bar"}
            onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); startTalk(false); }}
            onPointerUp={stopTalk} onPointerCancel={stopTalk} onLostPointerCapture={() => { if (mineOf(live).signal?.talk !== undefined) stopTalk(); }}
            onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); startTalk(false); } }}
            onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); stopTalk(); } }}>
            <Icon name="mic" size={14} /><span>{meTalking ? "Talking" : "Hold to talk"}</span>
          </button>
          <button type="button" class="huddle-icon" aria-pressed={mine?.muted ?? false} aria-label={mine?.muted ? "Unmute" : "Mute"} title={mine?.muted ? "Unmute" : "Mute"}
            onClick={() => { if (!mine?.muted) voice.drop(); setMuted(live, !mine?.muted); setNote(null); }}>
            <Icon name="mic" size={14} />{mine?.muted && <span class="huddle-slash" aria-hidden="true" />}
          </button>
          <button type="button" class="huddle-icon" aria-label="Leave the huddle" title="Leave the huddle" onClick={() => leaveHuddle(live)}>
            <Icon name="logout" size={14} />
          </button>
        </div>
      ) : (
        <div class="huddle-acts">
          <span class="huddle-invite">{inviteText(others.map((h) => h.name))}</span>
          <button type="button" class="huddle-join" onClick={() => joinHuddle(live)}>Join</button>
        </div>
      )}
      {inNow && waitingNames.length > 0 && !caption ? (
        <p class="huddle-caption huddle-wait">
          <span>{waitingText(waitingNames)}</span>
          <button type="button" class="huddle-play" onClick={voice.playWaiting}><Icon name="play" size={12} />Play</button>
        </p>
      ) : caption ? (
        <p class="huddle-caption" data-heard={!talkers.length && heard ? "" : undefined}>{caption}</p>
      ) : quiet ? (
        <p class="huddle-caption" data-note="">
          <span>{quiet.text}</span>
          {quiet.allow && <button type="button" class="huddle-play" onClick={() => { allowMic(); voice.clearNote(); }}>Allow the microphone</button>}
        </p>
      ) : null}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </section>
  );
}

// ---------------------------------------------------------------- the rings on the cards being talked about

interface Halo { id: string; name: string; hue: number | null; me: boolean; card: string; x: number; y: number; w: number; h: number }

/** Each talker's card, ringed in their colour with their name, over the lanes. Draws nothing while nobody talks about a card. */
export function HuddleHalos({ live, room, me, host }: Pick<HuddleDockProps, "live" | "room" | "me" | "host">) {
  const people = useHuddlers(live, room, me);
  const on = people.filter((h) => h.talk !== null && h.on);
  const key = on.map((h) => `${h.id}:${h.on}`).join("|");
  const [halos, setHalos] = useState<Halo[]>([]);
  const frame = useRef(0);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el || on.length === 0) { setHalos([]); return; }
    // Cards move (a drag, a stack opening, the board scrolling), so the rings follow them for as long as anyone talks.
    const place = () => {
      const box = el.getBoundingClientRect();
      const next: Halo[] = [];
      for (const h of on) {
        if (!h.on) continue;
        const card = el.querySelector<HTMLElement>(`[data-card="${CSS.escape(h.on)}"]`);
        const r = card?.getBoundingClientRect();
        if (!r || r.width === 0) continue;
        next.push({ id: h.id, name: h.me ? "You" : h.name, hue: h.hue, me: h.me, card: h.on, x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height });
      }
      setHalos((was) => (same(was, next) ? was : next));
      frame.current = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame.current);
  }, [host, key]);

  if (halos.length === 0) return null;
  return (
    <div class="huddle-halos" aria-hidden="true">
      {halos.map((h, i) => (
        <div key={`${h.id}:${h.card}`} class="huddle-halo" data-peer-hue={h.hue === null ? undefined : peerHue(h.hue)} data-me={h.me ? "" : undefined}
          style={{ transform: `translate(${h.x}px, ${h.y}px)`, width: `${h.w}px`, height: `${h.h}px`, "--i": i }}>
          <span class="huddle-halo-who"><Icon name="mic" size={10} />{h.name}</span>
        </div>
      ))}
    </div>
  );
}

const same = (a: readonly Halo[], b: readonly Halo[]): boolean =>
  a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return !!y && x.id === y.id && x.card === y.card && Math.abs(x.x - y.x) < 0.5 && Math.abs(x.y - y.y) < 0.5 && Math.abs(x.w - y.w) < 0.5 && Math.abs(x.h - y.h) < 0.5;
  });
