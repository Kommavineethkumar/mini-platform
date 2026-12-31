// Browser side of the microphone bridge: getUserMedia + MediaRecorder (ownRecorder.ts on Linux) + an analyser for the level meter.
// The shell page is not sandboxed, so it may record; app frames cannot (opaque origin). Logic lives in state/mic.ts.
import type { MicCapture } from "../state/mic";
import { fileOf, needsOwnRecorder, RATE, tap } from "./ownRecorder";

const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

async function openStream(deviceId: string): Promise<MediaStream> {
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (deviceId) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: deviceId } } }); }
    catch (e) { const n = (e as DOMException).name; if (n !== "OverconstrainedError" && n !== "NotFoundError") throw e; }
  }
  return navigator.mediaDevices.getUserMedia({ audio: base });
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function openCapture(deviceId: string): Promise<MicCapture> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("This browser cannot record audio."), { name: "NotSupportedError" });
  const stream = await openStream(deviceId);
  // Unplugged, or taken away in the system's settings. Letting go of it here does not say so.
  const onLost = (fn: () => void) => { for (const t of stream.getAudioTracks()) t.addEventListener("ended", fn, { once: true }); };
  const release = (ctx?: AudioContext) => { try { void ctx?.close(); } catch { /* closed */ } stream.getTracks().forEach((t) => { t.enabled = false; t.stop(); }); };
  let ctx: AudioContext | undefined;
  try {
    const own = needsOwnRecorder();
    ctx = new AudioContext(own ? { sampleRate: RATE } : undefined);
    await ctx.resume().catch(() => {});
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    const heard = ctx.createMediaStreamSource(stream);
    heard.connect(an);
    const buf = new Uint8Array(an.fftSize);
    const level = () => {
      an.getByteTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
      return Math.sqrt(s / buf.length);
    };
    if (own) {
      const listening = await tap(ctx, heard);
      let over = false;
      const end = () => { if (!over) { over = true; listening.stop(); release(ctx); } };
      const cut = async () => { const { bytes, mime } = await fileOf(await listening.cut()); return { audio: toBase64(bytes), mime }; };
      return {
        mime: "audio/ogg;codecs=opus", level, cut, abort: end, onLost,
        async finish() {
          // Heard to the end first; the microphone does not wait for the file to be written.
          const samples = await listening.cut();
          end();
          const { bytes, mime } = await fileOf(samples);
          return { audio: toBase64(bytes), mime };
        },
      };
    }
    const mime = MIMES.find((t) => MediaRecorder.isTypeSupported(t));
    const begin = () => {
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      rec.start(250);
      return { rec, chunks };
    };
    let now = begin();
    const type = now.rec.mimeType || mime || "audio/webm";
    let ended = false;
    const clipOf = async ({ rec, chunks }: typeof now) => {
      await new Promise<void>((ok) => { if (rec.state === "inactive") return ok(); rec.onstop = () => ok(); try { rec.stop(); } catch { ok(); } });
      const blob = new Blob(chunks, { type: type.split(";")[0] });
      return { audio: toBase64(new Uint8Array(await blob.arrayBuffer())), mime: type };
    };
    const end = () => { if (!ended) { ended = true; release(ctx); } };
    return {
      mime: type,
      level,
      onLost,
      async finish() {
        const clip = clipOf(now);
        await clip.catch(() => {});
        end();
        return clip;
      },
      // The next recorder listens to the same stream before this one stops, so nothing said in between is lost.
      cut() {
        const was = now;
        now = begin();
        return clipOf(was);
      },
      abort() {
        try { if (now.rec.state !== "inactive") now.rec.stop(); } catch { /* already stopped */ }
        end();
      },
    };
  } catch (e) { release(ctx); throw e; }
}

export async function listInputs(): Promise<{ id: string; label: string }[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d) => ({ id: d.deviceId, label: d.label }));
}

/**
 * A level meter on the chosen microphone, for Settings › Voice's mic test (SET-19). No MediaRecorder: nothing is recorded, and
 * `stop()` lets go of the microphone at once.
 */
export async function openLevelMeter(deviceId: string): Promise<{ level(): number; stop(): void }> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("This browser cannot use a microphone."), { name: "NotSupportedError" });
  const stream = await openStream(deviceId);
  let ctx: AudioContext | undefined;
  const stop = () => { try { void ctx?.close(); } catch { /* closed */ } stream.getTracks().forEach((t) => { t.enabled = false; t.stop(); }); };
  try {
    ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    return {
      level() {
        an.getByteTimeDomainData(buf);
        let s = 0;
        for (const b of buf) { const v = (b - 128) / 128; s += v * v; }
        return Math.sqrt(s / buf.length);
      },
      stop,
    };
  } catch (e) { stop(); throw e; }
}
