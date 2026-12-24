// The microphone, recorded in another window of Mini. The main window may be hidden or covered, and nothing may listen in a window the
// person cannot see (state/mic.ts), so a talk in the menu bar window is recorded in that window: it is the one in front of them. Voice
// still asks the shell for the microphone and gets its levels and its clip the same way; only where the sound is taken is different.
//
//   main shell → window   `talk.mic {id, deviceId?, stop?}` in the glance model: open the microphone; with `stop`, hand over what it has
//   window → main shell   glance act `mic`: `open`, `level`, `clip` or `error`, each with that id
//
// Pure: glanceBoot.ts hands in where the request is published.
import type { MicCapture } from "./mic";

/** What the window is asked for. Gone from the model: let go of the microphone and keep nothing. */
export interface MicRequest { id: string; deviceId?: string; stop?: true }
export type MicSaid =
  | { op: "open"; mime: string }
  | { op: "level"; v: number }
  | { op: "clip"; mime: string; audio: string }
  | { op: "error"; name: string; message: string };

/** The person may have to answer the system's question first. */
export const MIC_OPEN_MS = 60_000;
/** A window that was asked for its recording and says nothing is gone. */
export const MIC_CLIP_MS = 8_000;

export interface MicElsewhereDeps {
  request: { value: MicRequest | null };
  newId(): string;
  after(ms: number, fn: () => void): () => void;
}
interface Held {
  id: string;
  mime: string;
  opened?: { ok(c: MicCapture): void; no(e: Error): void };
  clip?: { audio: string; mime: string };
  wait?: { ok(c: { audio: string; mime: string }): void; no(e: Error): void };
  failed?: Error;
  level: number;
  onLevel?(v: number): void;
  onEnd?(): void;
  cancel(): void;
}
const problem = (name: string, message: string) => Object.assign(new Error(message), { name });
const GONE = () => problem("AbortError", "The microphone was stopped.");

export function createMicElsewhere(d: MicElsewhereDeps) {
  let cur: Held | null = null;
  const drop = (h: Held) => { h.cancel(); if (cur === h) { cur = null; d.request.value = null; } };
  /** The recording is over without a clip. */
  const fail = (h: Held, e: Error) => {
    h.failed = e;
    drop(h);
    if (h.opened) h.opened.no(e); else if (h.wait) h.wait.no(e); else h.onEnd?.();
  };
  const capture = (h: Held): MicCapture => ({
    mime: h.mime, elsewhere: true,
    level: () => h.level,
    onLevel: (fn) => { h.onLevel = fn; },
    onEnd: (fn) => { h.onEnd = fn; if (h.clip || h.failed) fn(); },
    finish: () => new Promise((ok, no) => {
      if (h.clip) return ok(h.clip);
      if (h.failed) return no(h.failed);
      h.wait = { ok, no };
      h.cancel = d.after(MIC_CLIP_MS, () => fail(h, GONE()));
      d.request.value = { ...(d.request.value ?? { id: h.id }), stop: true };
    }),
    abort: () => drop(h),
  });
  return {
    open(deviceId: string): Promise<MicCapture> {
      if (cur) fail(cur, GONE());
      return new Promise((ok, no) => {
        const h: Held = { id: d.newId(), mime: "", level: 0, opened: { ok, no }, cancel: () => {} };
        h.cancel = d.after(MIC_OPEN_MS, () => fail(h, problem("AbortError", "The microphone did not answer in time.")));
        cur = h;
        d.request.value = { id: h.id, ...(deviceId ? { deviceId } : {}) };
      });
    },
    receive(id: string, m: MicSaid): void {
      const h = cur;
      if (!h || h.id !== id) return;
      if (m.op === "open") {
        if (!h.opened) return;
        const { ok } = h.opened;
        h.cancel(); h.cancel = () => {}; h.opened = undefined; h.mime = m.mime;
        ok(capture(h));
      } else if (m.op === "level") { h.level = m.v; h.onLevel?.(m.v); }
      else if (m.op === "error") fail(h, problem(m.name, m.message));
      else if (!h.opened) {
        h.clip = { audio: m.audio, mime: m.mime };
        drop(h);
        if (h.wait) h.wait.ok(h.clip); else h.onEnd?.();
      }
    },
    /** The window is gone. */
    close(): void { if (cur) fail(cur, GONE()); },
  };
}
export type MicElsewhere = ReturnType<typeof createMicElsewhere>;
