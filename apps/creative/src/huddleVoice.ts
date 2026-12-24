// Huddle (Labs, huddle.ts): what people say in the huddle, as short clips.
//
// While I hold Talk, Creative records through Mini (huddleMic.ts). When I let go, the clip is cut into parts and put in the
// session's voice room (`v.<session>`, never the session itself); everyone else in the huddle hears it, one clip after
// another, in the order they were said, while the speaker's face rings with the sound. I remove my clips two minutes after
// saying them; anyone clears clips left behind for ten minutes by a window that closed first.
//
// Only people in the huddle open the voice room, so only they hear it. A clip is never played twice, never to its own
// speaker, and never when it arrives so late it would come out of nowhere. When the window may not play sound until it is
// pressed, the clips wait and the dock offers to play them.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Room } from "./rooms";
import { useRoom } from "./rooms";
import {
  ALLOW_MIC, CANT_RECORD, CLIP_CAPPED, CLIP_KEEP_MS, CLIP_LATE_MS, CLIP_MAX_MS, CLIP_NOT_SENT, CLIP_STALE_MS, CLIP_TOO_BIG, LISTEN_ONLY, MIC_FAILED, NO_SOUND,
  newClipId, partsBefore, splitClip, validClipPart, voiceRoomOf, wholeClips, type ClipPart, type WholeClip,
} from "./huddle";
import { MicError, startMic, type MicPort, type MicTake } from "./huddleMic";

/** A clip being heard: who said it and about which card, and how loud it is right now (0 to 1). */
export interface Heard { by: string; on: string | null; lv: number }

/** What plays a clip: an audio element in the app, a fake in tests. Resolves when it ends; rejects when the window may not play sound yet. */
export type PlayClip = (clip: WholeClip, onLevel: (v: number) => void) => Promise<void>;

export interface HuddleVoice {
  /** Start recording for a hold of Talk. */
  begin(on: string | null): void;
  /** Talk let go: send what was said. */
  end(): void;
  /** Talk let go without wanting it heard (the window went away). */
  drop(): void;
  heard: Heard | null;
  /** Speakers of clips that wait for a press because the window may not play sound yet. */
  waiting: string[];
  /** Play the waiting clips (from a press). */
  playWaiting(): void;
  /** A line for the dock's caption, and whether it offers to allow the microphone. */
  note: { text: string; allow: boolean } | null;
  clearNote(): void;
  /** How loud I am while I talk, 0 to 1. */
  level: number;
}

const noNote = null;

export function useHuddleVoice(o: {
  session: string;
  inNow: boolean;
  me: string;
  /** I stopped talking because the clip reached its longest. */
  onCapped: () => void;
  /** Share how loud I am, in tenths, while I talk. */
  onLevel: (v: number) => void;
  play?: PlayClip;
  port?: MicPort;
}): HuddleVoice {
  const { room, error } = useRoom<ClipPart>(o.inNow ? voiceRoomOf(o.session) : null, validClipPart, 0);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [note, setNote] = useState<{ text: string; allow: boolean } | null>(noNote);
  const [level, setLevel] = useState(0);
  const latest = useRef(o);
  latest.current = o;

  // ---- hearing

  const seen = useRef<Set<string> | null>(null);
  const queue = useRef<WholeClip[]>([]);
  const playing = useRef(false);
  const blocked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const pump = useCallback(() => {
    if (playing.current || blocked.current) return;
    const next = queue.current.shift();
    if (!next) { setHeard(null); return; }
    playing.current = true;
    setHeard({ by: next.by, on: next.on, lv: 0 });
    let last = 0;
    const play = latest.current.play ?? playAudio;
    play(next, (v) => {
      const now = performance.now();
      if (now - last < 60 || !mounted.current) return;
      last = now;
      setHeard((h) => (h && h.by === next.by ? { ...h, lv: v } : h));
    }).then(
      () => { playing.current = false; if (mounted.current) pump(); },
      () => {
        // The window may not play sound until it is pressed: keep this clip first and wait for the press.
        playing.current = false;
        blocked.current = true;
        queue.current.unshift(next);
        if (mounted.current) { setHeard(null); setWaiting(queue.current.map((c) => c.by)); }
      },
    );
  }, []);

  const playWaiting = useCallback(() => {
    blocked.current = false;
    setWaiting([]);
    pump();
  }, [pump]);

  useEffect(() => {
    if (!room) { seen.current = null; queue.current = []; blocked.current = false; setWaiting([]); setHeard(null); return; }
    const look = () => {
      const entries = room.entries();
      const clips = wholeClips(entries);
      // What was already in the room when I came in was said before I could hear it.
      if (seen.current === null) { seen.current = new Set(clips.map((c) => c.clip)); return; }
      const now = Date.now();
      let added = false;
      for (const c of clips) {
        if (seen.current.has(c.clip)) continue;
        seen.current.add(c.clip);
        if (c.by === latest.current.me || Math.abs(now - c.at) > CLIP_LATE_MS) continue;
        queue.current.push(c);
        added = true;
      }
      if (!added) return;
      if (blocked.current) setWaiting(queue.current.map((c) => c.by));
      else pump();
    };
    look();
    const off = room.subscribe("change", look);
    // Clear up: my own clips from an earlier visit, and anyone's left behind for long.
    if (!room.readOnly) {
      const entries = room.entries();
      const now = Date.now();
      const gone = new Set([...partsBefore(entries, now - CLIP_KEEP_MS, latest.current.me), ...partsBefore(entries, now - CLIP_STALE_MS)]);
      if (gone.size) room.batch([...gone].map((id) => ({ op: "del" as const, id }))).catch(() => { /* someone else cleared them, or may not */ });
    }
    return off;
  }, [room, pump]);

  // ---- talking

  const take = useRef<{ p: Promise<MicTake | null>; on: string | null; ended: boolean } | null>(null);
  const trouble = useRef<"unsupported" | null>(null);
  const toldListen = useRef(false);
  const removals = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of removals.current) clearTimeout(t); }, []);

  const send = useCallback((r: Room<ClipPart>, audio: string, mime: string, ms: number, on: string | null) => {
    const parts = splitClip(newClipId(Date.now()), audio, mime, ms, on);
    if (!parts) { setNote({ text: CLIP_TOO_BIG, allow: false }); return; }
    r.batch(parts.map((p) => ({ op: "set" as const, id: p.id, value: p.value }))).then(
      () => {
        const t = setTimeout(() => {
          removals.current.delete(t);
          r.batch(parts.map((p) => ({ op: "del" as const, id: p.id }))).catch(() => { /* cleared already */ });
        }, CLIP_KEEP_MS);
        removals.current.add(t);
      },
      () => { if (mounted.current) setNote({ text: CLIP_NOT_SENT, allow: false }); },
    );
  }, []);

  const finish = useCallback((keep: boolean) => {
    const t = take.current;
    if (!t || t.ended) return;
    t.ended = true;
    take.current = null;
    setLevel(0);
    latest.current.onLevel(0);
    void t.p.then(async (m) => {
      if (!m) return;
      if (!keep) { m.cancel(); return; }
      const clip = await m.stop();
      const r = room;
      if (!clip || !r || r.readOnly || clip.ms < 400) return;
      send(r, clip.audio, clip.mime, clip.ms, t.on);
    });
  }, [room, send]);

  const begin = useCallback((on: string | null) => {
    if (take.current || trouble.current) return;
    if (!room) {
      // A Mini that cannot open the voice room: the huddle shows who is talking and stays silent.
      if (error && !toldListen.current) { toldListen.current = true; setNote({ text: NO_SOUND, allow: false }); }
      return;
    }
    if (room.readOnly) {
      if (!toldListen.current) { toldListen.current = true; setNote({ text: LISTEN_ONLY, allow: false }); }
      return;
    }
    const mine = { p: Promise.resolve<MicTake | null>(null), on, ended: false };
    take.current = mine;
    mine.p = startMic({
      maxMs: CLIP_MAX_MS,
      port: latest.current.port,
      onLevel: (v) => {
        if (mine.ended) return;
        setLevel(v);
        latest.current.onLevel(v);
      },
      onEnd: () => {
        // The clip reached its longest: send it, and stop talking.
        if (mine.ended) return;
        setNote({ text: CLIP_CAPPED, allow: false });
        finish(true);
        latest.current.onCapped();
      },
    }).catch((e: unknown) => {
      if (take.current === mine) { take.current = null; mine.ended = true; }
      const kind = e instanceof MicError ? e.trouble : "failed";
      if (kind === "unsupported") { trouble.current = "unsupported"; setNote({ text: CANT_RECORD, allow: false }); }
      else if (kind === "not_allowed") setNote({ text: ALLOW_MIC, allow: true });
      else setNote({ text: MIC_FAILED, allow: false });
      setLevel(0);
      latest.current.onLevel(0);
      return null;
    });
  }, [room, error, finish]);

  // Leaving the huddle or the session never sends a half-said clip.
  useEffect(() => { if (!o.inNow) finish(false); }, [o.inNow, finish]);
  useEffect(() => () => finish(false), [finish]);

  return {
    begin,
    end: () => finish(true),
    drop: () => finish(false),
    heard,
    waiting,
    playWaiting,
    note,
    clearNote: () => setNote(null),
    level,
  };
}

// ---------------------------------------------------------------- playing a clip

function bytesOf(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let ctx: AudioContext | null = null;

/** Play a clip through an audio element, with its loudness from an analyser while it plays. */
export const playAudio: PlayClip = (clip, onLevel) => new Promise<void>((resolve, reject) => {
  const url = URL.createObjectURL(new Blob([bytesOf(clip.audio)], { type: clip.mime }));
  const el = new Audio(url);
  let frame = 0;
  let done = false;
  const end = (ok: boolean) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    el.pause();
    URL.revokeObjectURL(url);
    onLevel(0);
    if (ok) resolve();
    else reject(new Error("blocked"));
  };
  el.addEventListener("ended", () => end(true));
  el.addEventListener("error", () => end(true));
  try {
    const Ctx = typeof AudioContext === "undefined" ? undefined : AudioContext;
    if (Ctx) {
      ctx ??= new Ctx();
      void ctx.resume().catch(() => undefined);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaElementSource(el).connect(an);
      an.connect(ctx.destination);
      const buf = new Float32Array(an.fftSize);
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const x of buf) sum += x * x;
        onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
  } catch { /* no analyser: it still plays, the face rings evenly */ }
  // A clip that never ends (a broken file) does not hold up the ones after it.
  const guard = setTimeout(() => end(true), CLIP_MAX_MS + 5_000);
  el.addEventListener("ended", () => clearTimeout(guard));
  el.play().catch((e: unknown) => {
    clearTimeout(guard);
    if (e instanceof Error && e.name === "NotAllowedError") end(false);
    else end(true);
  });
});
