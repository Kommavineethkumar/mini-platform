// Playful sessions (Labs, play.ts): what the board draws when the lab is on.
//
//   - PlayAir: reactions rising from the card each person is on, each kind moving its own way, combos counting up on the
//     mark, and a Chorus when several people send the same reaction together. Over the lanes; takes no pointer.
//   - PlayTray: a small stack of notes at the foot of the screen: "Ben waved at you · Wave back", "Asha is here · Wave
//     hello", "You waved at everyone". Each goes by itself after a few seconds, stays while the pointer or the keyboard
//     is on it, and never takes the keyboard.
//   - sendWave: wave at one person or at everyone, for as long as a wave lasts.
//
// Under reduced motion nothing moves: the marks are not drawn (ReactionFloat's still line says who reacted), a chorus is
// one still line, and the notes appear and go without sliding. A screen reader hears each note and chorus once.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { LIVE_REACTION_MARKS, motionLevel, peerHue, peerInitials, useLiveSession, type LiveReactionLike } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import type { CollabPeer } from "@mini/types";
import { setLiveExtra } from "./liveExtra";
import { chorusCue, cue, fiveCue, reactionCue, waveCue } from "./playSound";
import {
  CHORUS_MS_SHOWN, playLab, CHORUS_REST_MS, chorusOf, chorusText, COMBO_MS, comboText, driftOf, FLOAT_MAX, FLOAT_MS, hereText, PLAY_KEY,
  SETTLE_MS, TRAY_MAX, WAVE_MS, waveOf, waveSaid, wavedText, type Chorus, type Heard, type Wave,
} from "./play";
import "./play.css";

/** The part of a room the play layer reads: who is here and what they share for the moment. */
export interface PlayRoom {
  presence(): Pick<CollabPeer, "id" | "name" | "hue" | "session" | "live">[];
  subscribe(type: "presence", cb: () => void): () => void;
}

/** Whether the Playful sessions lab is on, kept up to date as Settings change. */
export function usePlayLab(): boolean {
  const [on, setOn] = useState(() => { try { return playLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(playLab(s))); } catch { return undefined; } }, []);
  return on;
}

// ---------------------------------------------------------------- sending a wave

interface Sent { timer: ReturnType<typeof setTimeout> | null; at: Map<string | null, number>; subs: Set<(said: string) => void> }
const sent = new WeakMap<LiveSession, Sent>();
const sentOf = (live: LiveSession): Sent => {
  let s = sent.get(live);
  if (!s) { s = { timer: null, at: new Map(), subs: new Set() }; sent.set(live, s); }
  return s;
};

/**
 * Wave at the person with id `to` (named `toName`), or at everyone (`to` null). The wave is shared for WAVE_MS and then
 * taken down; a second wave before then replaces the first. Returns what this person sees ("You waved at Ben").
 */
export function sendWave(live: LiveSession, to: string | null, toName: string | null = null): string {
  const s = sentOf(live);
  const at = Date.now();
  const wave: Wave = { to, at };
  setLiveExtra(live, PLAY_KEY, { wave });
  s.at.set(to, at);
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => { s.timer = null; setLiveExtra(live, PLAY_KEY, null); }, WAVE_MS);
  const said = wavedText(to === null ? null : toName);
  for (const cb of [...s.subs]) cb(said);
  return said;
}

/** When I last waved at this person or at everyone, whichever was later; null when I have not. */
function mineAt(live: LiveSession, id: string): number | null {
  const s = sent.get(live);
  if (!s) return null;
  const a = s.at.get(id) ?? null;
  const b = s.at.get(null) ?? null;
  return a === null ? b : b === null ? a : Math.max(a, b);
}

// ---------------------------------------------------------------- the air above the lanes

interface Float { key: string; id: string; kind: LiveReactionLike; hue: number | null; name: string; x: number; y: number; n: number; seq: number; since: number }

/** Where a person's mark starts, in the lanes' own coordinates: the card they are on, else the foot of what shows. */
function originOf(host: HTMLElement, id: string, focus: string | null): { x: number; y: number } {
  const box = host.getBoundingClientRect();
  const card = focus ? host.querySelector<HTMLElement>(`[data-card="${CSS.escape(focus)}"]`) : null;
  const r = card?.getBoundingClientRect();
  const view = typeof window === "undefined" ? box.bottom : Math.min(box.bottom, window.innerHeight);
  if (r && r.height > 0 && r.bottom > box.top && r.top < view) {
    return { x: r.left - box.left + r.width * 0.78, y: r.top - box.top + Math.min(r.height * 0.4, 36) };
  }
  return { x: box.width / 2 + driftOf(id) * 3, y: Math.max(24, view - box.top - 32) };
}

/** Reactions in the air over the lanes, and a chorus when several people send the same one together. */
export function PlayAir({ live, host }: { live: LiveSession; host: RefObject<HTMLElement> }) {
  const snap = useLiveSession(live);
  const seen = useRef<Set<string> | null>(null);
  const heard = useRef<Heard[]>([]);
  const resting = useRef(new Map<LiveReactionLike, number>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const seq = useRef(0);
  const streak = useRef(new Map<string, { n: number; at: number }>());
  const [floats, setFloats] = useState<Float[]>([]);
  const [chorus, setChorus] = useState<(Chorus & { key: number; hues: (number | null)[]; still: boolean }) | null>(null);
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);

  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => { timers.current.delete(t); fn(); }, ms);
    timers.current.add(t);
  };

  const bursts = snap?.bursts;
  useLayoutEffect(() => {
    if (!bursts || !snap) return;
    const keys = new Set(bursts.map((b) => b.key));
    const before = seen.current;
    seen.current = keys;
    if (!before) return;
    const fresh = bursts.filter((b) => !before.has(b.key));
    if (fresh.length === 0) return;
    const now = Date.now();
    const full = motionLevel() === "full";
    const el = host.current;
    if (full && el) {
      setFloats((was) => {
        let next = [...was];
        for (const b of fresh) {
          const same = next.find((f) => f.id === b.id && f.kind === b.kind && now - f.since <= COMBO_MS);
          if (same) {
            next = next.map((f) => (f === same ? { ...f, n: f.n + 1, since: now, seq: ++seq.current } : f));
            continue;
          }
          const focus = snap.people.find((p) => p.id === b.id)?.focus ?? null;
          const { x, y } = originOf(el, b.id, focus);
          next.push({ key: b.key, id: b.id, kind: b.kind, hue: b.hue, name: b.name, x, y, n: 1, seq: ++seq.current, since: now });
        }
        return next.slice(-FLOAT_MAX);
      });
      // Each mark goes once it has floated FLOAT_MS without being sent again.
      later(FLOAT_MS + 50, () => setFloats((was) => was.filter((f) => Date.now() - f.since < FLOAT_MS)));
    }
    // The chorus: everyone who sent the same reaction within a breath, me included.
    heard.current = [...heard.current.filter((h) => now - h.at <= 10_000), ...fresh.map((b) => ({ id: b.id, kind: b.kind, at: now }))];
    const rest = new Set([...resting.current].filter(([, t]) => now - t < CHORUS_REST_MS).map(([k]) => k));
    const c = chorusOf(heard.current, now, snap.people.length, rest);
    // The streak of each person's same reaction, for the combo's climbing note.
    let n = 1;
    for (const b of fresh) {
      const k = `${b.id}:${b.kind}`;
      const was = streak.current.get(k);
      n = was && now - was.at <= COMBO_MS ? was.n + 1 : 1;
      streak.current.set(k, { n, at: now });
    }
    if (streak.current.size > 64) streak.current.clear();
    const lastFresh = fresh[fresh.length - 1];
    if (c) {
      resting.current.set(c.kind, now);
      const hues = c.ids.map((id) => snap.people.find((p) => p.id === id)?.hue ?? null);
      cue(chorusCue(hues));
      const key = ++seq.current;
      setChorus({ ...c, key, hues, still: !full });
      setFloats((was) => was.filter((f) => f.kind !== c.kind));
      setSaid((was) => ({ seq: (was?.seq ?? 0) + 1, text: chorusText(c, LIVE_REACTION_MARKS[c.kind].label) }));
      later(CHORUS_MS_SHOWN, () => setChorus((was) => (was?.key === key ? null : was)));
    } else if (lastFresh) cue(reactionCue(lastFresh.kind, lastFresh.hue, n));
  }, [bursts]);

  return (
    <>
      {(floats.length > 0 || chorus) && (
        <div class="play-air" aria-hidden="true">
          {floats.map((f) => (
            <span key={f.key} class="play-float" data-kind={f.kind} data-me={f.hue === null ? "" : undefined}
              data-peer-hue={f.hue === null ? undefined : peerHue(f.hue)} style={{ left: `${f.x}px`, top: `${f.y}px`, "--dx": `${driftOf(f.id)}px` }}>
              <span key={f.seq} class="play-float-run">
                <span class="play-float-mark">{LIVE_REACTION_MARKS[f.kind].glyph}</span>
                {f.n > 1 && <span class="play-combo">{comboText(f.n)}</span>}
              </span>
              <span class="play-float-who">{f.hue === null ? "You" : peerInitials(f.name)}</span>
            </span>
          ))}
          {chorus && (
            <span key={chorus.key} class="play-chorus" data-kind={chorus.kind} data-still={chorus.still ? "" : undefined}>
              <span class="play-chorus-ring">
                {chorus.hues.map((h, i) => (
                  <i key={i} data-peer-hue={h === null ? undefined : peerHue(h)} data-me={h === null ? "" : undefined}
                    style={{ "--a": `${(360 / chorus.hues.length) * i}deg` }} />
                ))}
              </span>
              <span class="play-chorus-mark">{LIVE_REACTION_MARKS[chorus.kind].glyph}</span>
              <span class="play-chorus-line">{`Chorus · ${chorus.ids.length}`}</span>
            </span>
          )}
        </div>
      )}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}

// ---------------------------------------------------------------- the tray of notes

interface Note { key: string; text: string; glyph: "wave" | "here" | "sent" | "five"; hue: number | null; act?: { label: string; to: string; name: string }; until: number }

const NOTE_MS = WAVE_MS;
const SENT_MS = 2400;

/** Waves that reach me, people I can wave hello to, and what I just waved, at the foot of the screen. */
export function PlayTray({ live, room, me }: { live: LiveSession; room: PlayRoom; me: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const notesNow = useRef(notes);
  notesNow.current = notes;
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const heard = useRef(new Map<string, number>());
  const known = useRef<Set<string> | null>(null);
  const opened = useRef(Date.now());
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = (text: string) => setSaid((was) => ({ seq: (was?.seq ?? 0) + 1, text }));
  const add = (n: Note) => setNotes((was) => [...was.filter((o) => o.key !== n.key), n].slice(-TRAY_MAX));

  // Notes go by themselves, but not while someone is reading or reaching for one.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (notes.length === 0) return;
    const next = Math.min(...notes.map((n) => n.until));
    timer.current = setTimeout(() => {
      timer.current = null;
      if (held.current) { setNotes((was) => was.map((n) => ({ ...n, until: Math.max(n.until, Date.now() + 1500) }))); return; }
      setNotes((was) => was.filter((n) => n.until > Date.now()));
    }, Math.max(50, next - Date.now()));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [notes]);

  useEffect(() => {
    const s = sentOf(live);
    const onSent = (text: string) => {
      add({ key: "sent", text, glyph: "sent", hue: null, until: Date.now() + SENT_MS });
      say(text);
    };
    s.subs.add(onSent);
    return () => { s.subs.delete(onSent); };
  }, [live]);

  useEffect(() => {
    const read = () => {
      const now = Date.now();
      const peers = room.presence().filter((p) => p.id !== me);
      const here = new Set<string>();
      for (const p of peers) {
        const key = p.session || p.id;
        here.add(key);
        const w = waveOf(p.live);
        if (!w || heard.current.get(key) === w.at) continue;
        const first = known.current === null;
        heard.current.set(key, w.at);
        if (first) continue; // a wave already up when I came in is not for me to answer
        const s = waveSaid(p.name, w, me, now, mineAt(live, p.id));
        if (!s) continue;
        add({
          key: `wave:${p.id}`, text: s.text, glyph: s.back ? "five" : "wave", hue: p.hue, until: now + NOTE_MS,
          act: s.back ? undefined : { label: "Wave back", to: p.id, name: p.name },
        });
        say(s.text);
        cue(s.back ? fiveCue(p.hue) : waveCue(p.hue), "wave");
      }
      for (const k of [...heard.current.keys()]) if (!here.has(k)) heard.current.delete(k);
      // Someone who comes in after I settled can be waved hello. One note per person, never for my own other windows.
      const ids = new Set(peers.map((p) => p.id));
      const before = known.current;
      known.current = ids;
      if (!before || now - opened.current < SETTLE_MS) return;
      for (const p of peers) {
        if (before.has(p.id) || notesNow.current.some((n) => n.key === `wave:${p.id}`)) continue;
        add({ key: `here:${p.id}`, text: hereText(p.name), glyph: "here", hue: p.hue, until: now + NOTE_MS, act: { label: "Wave hello", to: p.id, name: p.name } });
      }
    };
    read();
    return room.subscribe("presence", read);
  }, [room, me, live]);

  const press = (n: Note) => () => {
    if (!n.act) return;
    setNotes((was) => was.filter((o) => o.key !== n.key));
    sendWave(live, n.act.to, n.act.name);
  };
  const full = motionLevel() === "full";

  return (
    <>
      {notes.length > 0 && (
        <ul class="play-tray" data-still={full ? undefined : ""} aria-label="Waves"
          onPointerEnter={() => { held.current = true; }} onPointerLeave={() => { held.current = false; }}
          onFocusIn={() => { held.current = true; }} onFocusOut={() => { held.current = false; }}>
          {notes.map((n) => (
            <li key={n.key} class="play-note" data-glyph={n.glyph}>
              <span class="play-note-hand" data-peer-hue={n.hue === null ? undefined : peerHue(n.hue)} data-me={n.hue === null ? "" : undefined} aria-hidden="true">
                {n.glyph === "five"
                  ? <span key={n.until} class="play-note-five"><i>✋</i><i>✋</i></span>
                  : <span key={n.until} class="play-note-wave">👋</span>}
              </span>
              <span class="play-note-text">{n.text}</span>
              {n.act && <button type="button" class="play-note-act" onClick={press(n)}>{n.act.label}</button>}
            </li>
          ))}
        </ul>
      )}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}
