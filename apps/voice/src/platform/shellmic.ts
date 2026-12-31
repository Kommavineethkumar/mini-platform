// Microphone through the shell. App frames are sandboxed without `allow-same-origin`, so their origin is opaque and Chrome refuses
// `getUserMedia` there with "SecurityError: Invalid security origin", whatever the iframe's `allow` attribute says. The shell page is
// not sandboxed, so it records on the app's behalf and the app talks to it over the bridge (proposed in docs/CHANGE_REQUESTS.md, V2):
//
//   app → shell   mic.start {id, deviceId?, maxMs?, levelHz?}   mic.stop {id}   mic.cancel {id}   mic.devices {id}
//   shell → app   mic.pending {re}        at once, so an app can tell a slow permission prompt from a shell without the bridge
//                 mic.started {re, mime}  recording; then unsolicited  mic.level {value}  (raw RMS 0..1; 25 a second, or `levelHz` up to 60 on a shell that understands it)
//                 mic.clip {re, mime, audio (base64), durationMs, peak}   after mic.stop, or by itself at maxMs
//                 mic.part {re, n, mime, audio, durationMs, peak}         with `partMs` in mic.start: a finished part of a recording that goes on
//                 mic.devices {re, devices:[{id,label}]}      mic.error {re, name, message}
//
// Every message carries `mini: 1`, like the rest of the bridge.
import { smooth, toMeter } from "../core/level";
import type { Clip, InputDevice, Recording } from "./recorder";

/** The meter drives the orb on the island, so ask for a rate close to the display's. A shell without `levelHz` ignores it and sends 25 a second. */
const LEVEL_HZ = 60;

type Msg = { mini: 1; type: string; re?: string; [k: string]: unknown };

let seq = 0;
let listening = false;
const waiters = new Map<string, (m: Msg) => void>();
let onLevel: ((raw: number) => void) | null = null;

function ensureListener() {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (e) => {
    const m = e.data as Msg | null;
    if (e.source !== window.parent || !m || m.mini !== 1 || typeof m.type !== "string" || !m.type.startsWith("mic.")) return;
    if (m.type === "mic.level") { if (typeof m.value === "number") onLevel?.(m.value); return; }
    if (m.re) waiters.get(m.re)?.(m);
  });
}

const post = (type: string, payload: Record<string, unknown>) => window.parent.postMessage({ ...payload, mini: 1, type }, "*");

function micError(m: Msg): Error {
  return Object.assign(new Error(String(m.message ?? "The microphone failed.")), { name: typeof m.name === "string" ? m.name : "Error" });
}

/** The shell never answered: this Mini build has no microphone bridge. */
const unsupported = () => Object.assign(new Error("This version of Mini cannot give Voice the microphone yet."), { name: "unsupported" });

function ask(type: string, id: string, payload: Record<string, unknown>, ackMs: number, doneMs: number, final: string[]): Promise<Msg> {
  ensureListener();
  return new Promise<Msg>((resolve, reject) => {
    // Nobody waits for it any more. A microphone that opens later, once the person has answered the system's question, would stay on for nobody.
    const giveUp = (e: Error) => { waiters.delete(id); if (type === "mic.start") post("mic.cancel", { id }); reject(e); };
    const ackTimer = window.setTimeout(() => giveUp(unsupported()), ackMs);
    let doneTimer = 0;
    waiters.set(id, (m) => {
      if (m.type === "mic.pending") {
        window.clearTimeout(ackTimer);
        doneTimer = window.setTimeout(() => giveUp(Object.assign(new Error("The microphone did not answer in time."), { name: "AbortError" })), doneMs);
      } else if (m.type === "mic.error") { window.clearTimeout(ackTimer); window.clearTimeout(doneTimer); waiters.delete(id); reject(micError(m)); }
      else if (final.includes(m.type)) { window.clearTimeout(ackTimer); window.clearTimeout(doneTimer); waiters.delete(id); resolve(m); }
    });
    post(type, { ...payload, id });
  });
}

export async function startShellRecording(o: { deviceId: string; onLevel: (v: number) => void; onRaw?: (v: number) => void; maxMs: number; onAutoStop: () => void }): Promise<Recording> {
  const id = `mic${++seq}`;
  let peak = 0;
  let shown = 0;
  const level = (raw: number) => { if (raw > peak) peak = raw; o.onRaw?.(raw); shown = smooth(shown, toMeter(raw)); o.onLevel(shown); };
  onLevel = level;
  // Only its own: another recording may have begun before this one is let go.
  const quiet = () => { if (onLevel === level) onLevel = null; };
  // After `mic.started` the same id carries exactly one `mic.clip` (or `mic.error`), asked for or at maxMs.
  const started = await ask("mic.start", id, { deviceId: o.deviceId || undefined, maxMs: o.maxMs, levelHz: LEVEL_HZ }, 1500, 60_000, ["mic.started"]).catch((e) => { quiet(); throw e; });
  let clipMsg: Msg | undefined;
  let clipErr: Error | undefined;
  let settled = false;
  let waitClip: ((m: Msg) => void) | undefined;
  waiters.set(id, (m) => {
    if (m.type === "mic.clip") { clipMsg = m; settled = true; waiters.delete(id); quiet(); waitClip?.(m); if (!stopped) o.onAutoStop(); }
    else if (m.type === "mic.error") { clipErr = micError(m); settled = true; waiters.delete(id); quiet(); waitClip?.(m); if (!stopped) o.onAutoStop(); }
  });
  let stopped = false;
  const toClip = (m: Msg): Clip => {
    const audio = String(m.audio ?? "");
    return { mime: String(m.mime ?? started.mime ?? "audio/webm"), durationMs: Number(m.durationMs ?? 0), peak: Math.max(peak, Number(m.peak ?? 0)), audio: async () => audio };
  };
  return {
    stop() {
      stopped = true;
      if (!settled) post("mic.stop", { id });
      return new Promise<Clip>((resolve, reject) => {
        const finish = (m: Msg) => (clipErr ? reject(clipErr) : resolve(toClip(m)));
        if (settled) return finish(clipMsg ?? ({} as Msg));
        const t = window.setTimeout(() => { waiters.delete(id); quiet(); reject(Object.assign(new Error("The recording did not come back from Mini."), { name: "AbortError" })); }, 15_000);
        waitClip = (m) => { window.clearTimeout(t); finish(m); };
      });
    },
    cancel() {
      stopped = true;
      quiet();
      waiters.delete(id);
      post("mic.cancel", { id });
    },
  };
}

export interface PartClip { mime: string; audio: string; durationMs: number; peak: number }
/** Why a recording in parts is over. `max`: it is as long as one may be. `hidden`: Mini went to the background. `user`: the person pressed "Mic in use". `lost`: the microphone was unplugged. */
export type PartsEnd = "stop" | "max" | "hidden" | "user" | "lost" | "error";
export interface PartsOptions { deviceId: string; partMs: number; maxMs: number; onRaw(v: number): void; /** A finished part, in order; the last one comes before `onEnd`. */ onPart(p: PartClip): void; onEnd(why: PartsEnd, e?: Error): void }
export interface PartsRecording { stop(): void }

/** A long recording, handed over part by part (`mic.part`). A shell that knows no parts gives all of it at the end, two minutes at most. */
export async function startShellParts(o: PartsOptions): Promise<PartsRecording> {
  const id = `mic${++seq}`, level = (raw: number) => o.onRaw(raw);
  onLevel = level;
  let late = 0, over = false;
  const quiet = () => { over = true; waiters.delete(id); if (onLevel === level) onLevel = null; };
  const started = await ask("mic.start", id, { deviceId: o.deviceId || undefined, maxMs: o.maxMs, partMs: o.partMs, levelHz: 25 }, 1500, 60_000, ["mic.started"]).catch((e) => { quiet(); throw e; });
  waiters.set(id, (m) => {
    if (m.type === "mic.error") { window.clearTimeout(late); quiet(); o.onEnd("error", micError(m)); return; }
    if (m.type !== "mic.part" && m.type !== "mic.clip") return;
    o.onPart({ mime: String(m.mime ?? started.mime ?? "audio/webm"), audio: String(m.audio ?? ""), durationMs: Number(m.durationMs ?? 0), peak: Number(m.peak ?? 0) });
    if (m.type === "mic.clip") { window.clearTimeout(late); quiet(); o.onEnd(m.reason === "max" || m.reason === "hidden" || m.reason === "user" || m.reason === "lost" ? m.reason : "stop"); }
  });
  return {
    stop() {
      // Once: a second wait would outlive the last part, and end whatever is being recorded by then.
      if (over || late) return;
      post("mic.stop", { id });
      late = window.setTimeout(() => { quiet(); o.onEnd("error", Object.assign(new Error("The last seconds did not come back from Mini."), { name: "AbortError" })); }, 15_000);
    },
  };
}

/** Mini says that there is no microphone at all. No answer, or a refusal, says nothing about that. */
export const noShellInput = (): Promise<boolean> => ask("mic.devices", `mic${++seq}`, {}, 1200, 5000, ["mic.devices"]).then((m) => Array.isArray(m.devices) && m.devices.length === 0, () => false);

export async function listShellInputs(): Promise<InputDevice[]> {
  try {
    const m = await ask("mic.devices", `mic${++seq}`, {}, 1200, 5000, ["mic.devices"]);
    const list = Array.isArray(m.devices) ? (m.devices as { id?: unknown; label?: unknown }[]) : [];
    return list.filter((d) => typeof d.id === "string").map((d, i) => ({ id: String(d.id), label: typeof d.label === "string" && d.label ? d.label : `Microphone ${i + 1}` }));
  } catch { return []; }
}
