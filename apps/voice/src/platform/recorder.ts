// Microphone capture: a stream, a level meter (AnalyserNode) and a MediaRecorder. Browser-only; the controller reaches it through a Platform interface.
import { rms, smooth, toMeter } from "../core/level";
import type { PartsOptions, PartsRecording } from "./shellmic";

export interface Clip {
  /** MIME type of the recording, e.g. `audio/webm;codecs=opus`. */
  mime: string;
  durationMs: number;
  /** Highest raw RMS seen, to tell a silent recording from a quiet one. */
  peak: number;
  /** The recording as base64, ready for `model/transcribe`. */
  audio(): Promise<string>;
}
export interface Recording { stop(): Promise<Clip>; cancel(): void }
export interface Meter { stop(): void; peak(): number }
export interface InputDevice { id: string; label: string }

const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4"];

export const canRecordDirect = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

export function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return MIMES.find((m) => MediaRecorder.isTypeSupported(m));
}

/** Open the chosen microphone; if that device is gone, fall back to the system default instead of failing. */
export async function openMic(deviceId: string): Promise<MediaStream> {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) throw Object.assign(new Error("getUserMedia is not available"), { name: "unsupported" });
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (deviceId) {
    try { return await md.getUserMedia({ audio: { ...base, deviceId: { exact: deviceId } } }); } catch (e) {
      if ((e as { name?: string })?.name !== "OverconstrainedError" && (e as { name?: string })?.name !== "NotFoundError") throw e;
    }
  }
  return md.getUserMedia({ audio: base });
}

export async function listInputs(): Promise<InputDevice[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications").map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  } catch { return []; }
}

/** Level meter over a stream. Calls `onLevel` (0..1, smoothed) about 25 times a second until stopped. */
export function startMeter(stream: MediaStream, onLevel: (v: number) => void, onRaw?: (v: number) => void): Meter {
  const Ctx = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext | undefined;
  let peak = 0;
  if (!Ctx) return { stop() {}, peak: () => peak };
  const ctx = new Ctx();
  void ctx.resume().catch(() => {});
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  let shown = 0;
  const timer = window.setInterval(() => {
    analyser.getByteTimeDomainData(buf);
    const raw = rms(buf);
    if (raw > peak) peak = raw;
    onRaw?.(raw);
    shown = smooth(shown, toMeter(raw));
    onLevel(shown);
  }, 40);
  return { stop() { window.clearInterval(timer); void ctx.close().catch(() => {}); }, peak: () => peak };
}

/** Meter without a recording (the Web Speech engine owns its own capture). Null when the microphone cannot be opened a second time. */
export async function startMeterOnly(deviceId: string, onLevel: (v: number) => void, onRaw?: (v: number) => void): Promise<Meter | null> {
  try {
    const stream = await openMic(deviceId);
    const m = startMeter(stream, onLevel, onRaw);
    return { stop() { m.stop(); for (const t of stream.getTracks()) t.stop(); }, peak: m.peak };
  } catch { return null; }
}

export async function startRecording(o: { deviceId: string; onLevel: (v: number) => void; onRaw?: (v: number) => void; maxMs: number; onAutoStop: () => void }): Promise<Recording> {
  const stream = await openMic(o.deviceId);
  let meter: Meter | undefined;
  try {
    const mime = pickMime();
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    meter = startMeter(stream, o.onLevel, o.onRaw);
    const startedAt = Date.now();
    rec.start(250);
    const release = () => { window.clearTimeout(auto); meter?.stop(); for (const t of stream.getTracks()) t.stop(); };
    const auto = window.setTimeout(o.onAutoStop, o.maxMs);
    return {
      stop: () => new Promise<Clip>((resolve, reject) => {
        const finish = () => {
          const peak = meter?.peak() ?? 0;
          release();
          const type = (rec.mimeType || mime || "audio/webm").split(";")[0];
          const blob = new Blob(chunks, { type });
          resolve({ mime: rec.mimeType || mime || "audio/webm", durationMs: Date.now() - startedAt, peak, audio: () => blobToBase64(blob) });
        };
        if (rec.state === "inactive") return finish();
        rec.onstop = finish;
        rec.onerror = () => { release(); reject(new Error("The recording failed.")); };
        try { rec.stop(); } catch (e) { release(); reject(e); }
      }),
      cancel() {
        rec.ondataavailable = null; rec.onstop = null;
        try { if (rec.state !== "inactive") rec.stop(); } catch { /* already stopped */ }
        release();
      },
    };
  } catch (e) {
    meter?.stop();
    for (const t of stream.getTracks()) t.stop();
    throw e;
  }
}

const GONE = () => new Error("The microphone was disconnected. What was recorded before is kept. Plug it in, then go on recording.");
/** A recording in parts where this frame has the microphone itself: the next recorder starts on the same stream before the last one stops. */
export async function startPartsDirect(o: PartsOptions): Promise<PartsRecording> {
  const stream = await openMic(o.deviceId), mime = pickMime(), began = Date.now();
  const begin = () => {
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 }), chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(250);
    return { rec, chunks, at: Date.now(), peak: 0 };
  };
  const release = () => { for (const t of stream.getTracks()) t.stop(); };
  let now: ReturnType<typeof begin>;
  // A recorder that does not start must not leave the microphone on.
  try { now = begin(); } catch (e) { release(); throw e; }
  let order: Promise<void> = Promise.resolve(), over = false;
  const hand = (r: typeof now) => {
    const durationMs = Date.now() - r.at, type = r.rec.mimeType || mime || "audio/webm";
    const done = new Promise<void>((ok) => { r.rec.onstop = () => ok(); try { r.rec.stop(); } catch { ok(); } });
    order = order.then(async () => { await done; o.onPart({ mime: type, audio: await blobToBase64(new Blob(r.chunks, { type: type.split(";")[0] })), durationMs, peak: r.peak }); });
    return order;
  };
  const meter = startMeter(stream, () => {}, (raw) => {
    if (over) return;
    now.peak = Math.max(now.peak, raw);
    o.onRaw(raw);
    const long = Date.now() - now.at;
    if (Date.now() - began >= o.maxMs) end("max");
    // The microphone went (unplugged, or its system took it back): nothing more is recorded, so it must not look as if.
    else if (stream.getAudioTracks().some((t) => t.readyState === "ended") || now.rec.state === "inactive") end("error", GONE());
    else if (long >= o.partMs && (raw <= Math.max(0.006, now.peak * 0.12) || long >= o.partMs * 1.6)) {
      const was = now;
      try { now = begin(); } catch (e) { end("error", e as Error); return; }
      void hand(was);
    }
  });
  const end = (why: "stop" | "max" | "error", e?: Error) => {
    if (over) return;
    over = true;
    void hand(now).then(() => o.onEnd(why, e), (e) => o.onEnd("error", e as Error)).finally(() => { meter.stop(); release(); });
  };
  return { stop: () => end("stop") };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(r.error ?? new Error("Could not read the recording."));
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.readAsDataURL(blob);
  });
}

