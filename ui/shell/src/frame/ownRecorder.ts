// A recorder of Mini's own, for the web view of Linux (WebKitGTK): its MediaRecorder needs media plugins that a distribution does not
// install by itself, and with them it still hands over empty clips. The sound itself arrives, so it is taken from Web Audio as samples,
// and a clip is written here: Opus in Ogg by the engine's encoder, or a plain WAV where it has none. Every speech model takes both.

/** Samples a second. Speech models listen at this rate, whatever they are given. */
export const RATE = 16_000;

/** Whether this engine's MediaRecorder cannot be used: there is none, or it is WebKitGTK's. */
export function needsOwnRecorder(ua = typeof navigator === "undefined" ? "" : navigator.userAgent, has = typeof MediaRecorder !== "undefined"): boolean {
  return !has || (/Linux/.test(ua) && /AppleWebKit/.test(ua) && !/Chrom|Android/.test(ua));
}

export interface Clip { bytes: Uint8Array; mime: string }

/**
 * What writes a clip. One function that uses nothing from outside it, because a worker is started from its source (`fileOf`): anything
 * it needs belongs inside.
 */
function writer() {
  const RATE = 16_000, FRAME_US = 20_000;
  const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

  function joined(chunks: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  /** A WAV file: 16 bits, one channel. */
  function wavOf(samples: Float32Array, rate = RATE): Uint8Array {
    const out = new Uint8Array(44 + samples.length * 2), v = new DataView(out.buffer);
    out.set(ascii("RIFF"), 0); v.setUint32(4, 36 + samples.length * 2, true); out.set(ascii("WAVEfmt "), 8);
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    out.set(ascii("data"), 36); v.setUint32(40, samples.length * 2, true);
    samples.forEach((s, i) => { v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 0x7fff), true); });
    return out;
  }

  const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
  /** Ogg's checksum of a page (RFC 3533), whose own field is zero while it is worked out. */
  function oggCrc(page: Uint8Array): number {
    let c = 0;
    for (const b of page) c = ((c << 8) ^ (CRC[((c >>> 24) ^ b) & 0xff] ?? 0)) >>> 0;
    return c;
  }

  /** One Ogg page. `granule`: how many samples of 48 000 a second have been played at its end. `flags`: 2 the first page, 4 the last. */
  function oggPage(packets: readonly Uint8Array[], granule: number, serial: number, seq: number, flags: number): Uint8Array {
    const lacing = packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const head = new Uint8Array(27 + lacing.length), v = new DataView(head.buffer);
    head.set(ascii("OggS"), 0); head[5] = flags;
    v.setUint32(6, granule >>> 0, true); v.setUint32(10, Math.floor(granule / 2 ** 32), true);
    v.setUint32(14, serial, true); v.setUint32(18, seq, true); head[26] = lacing.length; head.set(lacing, 27);
    const page = joined([head, ...packets]);
    new DataView(page.buffer).setUint32(22, oggCrc(page), true);
    return page;
  }

  /** An Ogg Opus file (RFC 7845) of packets of 20 ms. `head` is the encoder's OpusHead; `length` is in samples of 48 000 a second. */
  function oggOpus(head: Uint8Array, packets: readonly Uint8Array[], length: number): Uint8Array {
    const serial = 0x6d696e69, skip = new DataView(head.buffer, head.byteOffset).getUint16(10, true);
    const vendor = ascii("Mini"), tags = new Uint8Array(16 + vendor.length);
    tags.set(ascii("OpusTags"), 0); new DataView(tags.buffer).setUint32(8, vendor.length, true); tags.set(vendor, 12);
    const pages = [oggPage([head], 0, serial, 0, 2), oggPage([tags], 0, serial, 1, 0)];
    // A page holds at most 255 lengths; 50 packets are one second, and a packet of speech takes one or two.
    for (let at = 0; at < packets.length; at += 50) {
      const last = at + 50 >= packets.length, end = Math.min(at + 50, packets.length) * 960;
      // The end says how much of the last packet is sound, so the silence that fills it up is not played.
      pages.push(oggPage(packets.slice(at, at + 50), last ? Math.min(end, skip + length) : end, serial, pages.length, last ? 4 : 0));
    }
    return joined(pages);
  }

  /** The samples as a file that a speech model takes and Mini plays. */
  async function clipOf(samples: Float32Array): Promise<Clip> {
    const wav = () => ({ bytes: wavOf(samples), mime: "audio/wav" });
    if (typeof AudioEncoder === "undefined" || typeof AudioData === "undefined" || !samples.length) return wav();
    const packets: Uint8Array[] = [];
    let head: Uint8Array | undefined, failed = false;
    try {
      const encoder = new AudioEncoder({
        output: (chunk, meta) => {
          const d = meta?.decoderConfig?.description;
          if (d && !head) head = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer, (d as ArrayBufferView).byteOffset, d.byteLength).slice();
          if (chunk.duration !== null && chunk.duration !== undefined && Math.abs(chunk.duration - FRAME_US) > 1000) failed = true;
          const b = new Uint8Array(chunk.byteLength);
          chunk.copyTo(b);
          packets.push(b);
        },
        error: () => { failed = true; },
      });
      encoder.configure({ codec: "opus", sampleRate: RATE, numberOfChannels: 1, bitrate: 32_000 });
      const step = (RATE * FRAME_US) / 1e6;
      for (let at = 0, n = 0; at < samples.length; at += step, n++) {
        const data = new Float32Array(step);
        data.set(samples.subarray(at, at + step));
        const frame = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: step, numberOfChannels: 1, timestamp: n * FRAME_US, data });
        encoder.encode(frame);
        frame.close();
      }
      await encoder.flush();
      encoder.close();
    } catch { failed = true; }
    // An encoder that lost some of it, or none that says how to play it: the plain file is larger and right.
    const whole = Math.ceil(samples.length / ((RATE * FRAME_US) / 1e6));
    if (failed || !head || ascii("OpusHead").some((c, i) => head?.[i] !== c) || packets.length < whole) return wav();
    return { bytes: oggOpus(head, packets, samples.length * (48_000 / RATE)), mime: "audio/ogg;codecs=opus" };
  }

  return { wavOf, oggCrc, oggOpus, clipOf };
}
export const { wavOf, oggCrc, oggOpus, clipOf } = writer();

/**
 * The clip, written in a worker, or here where there is none or it breaks. The engine hands over every 20 ms of sound as a task of its
 * own, and a page that draws gets about one of those in per frame: written on the page, a clip took as long as it had taken to say.
 */
export function fileOf(samples: Float32Array, waitMs = 10_000): Promise<Clip> {
  if (typeof Worker === "undefined") return clipOf(samples);
  return new Promise((ok) => {
    let worker: Worker | undefined, url = "", late: ReturnType<typeof setTimeout> | undefined, over = false;
    const end = (clip: Clip | Promise<Clip>) => { if (over) return; over = true; clearTimeout(late); worker?.terminate(); if (url) URL.revokeObjectURL(url); ok(clip); };
    try {
      url = URL.createObjectURL(new Blob([`const w=(${writer})();onmessage=(e)=>{w.clipOf(e.data).then((c)=>postMessage(c,[c.bytes.buffer]))}`], { type: "text/javascript" }));
      worker = new Worker(url);
      worker.onmessage = (e: MessageEvent<Clip>) => end(e.data);
      worker.onerror = () => end(clipOf(samples));
      worker.postMessage(samples);
      late = setTimeout(() => end({ bytes: wavOf(samples), mime: "audio/wav" }), waitMs);
    } catch { end(clipOf(samples)); }
  });
}

const TAP = `registerProcessor("mini-tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(1024); this.at = 0; this.port.onmessage = (e) => { this.port.postMessage(this.held.slice(0, this.at)); this.at = 0; this.port.postMessage(e.data); }; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (x) for (let i = 0; i < x.length; i++) { this.held[this.at++] = x[i]; if (this.at === 1024) { this.port.postMessage(this.held.slice()); this.at = 0; } }
    return true;
  }
});`;

/** Listens to `source` until `stop`. `cut` answers with what was heard since the last cut, and goes on listening. */
export async function tap(ctx: AudioContext, source: AudioNode): Promise<{ cut(): Promise<Float32Array>; stop(): void }> {
  const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
  try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
  const node = new AudioWorkletNode(ctx, "mini-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
  let chunks: Float32Array[] = [], asked = 0;
  const waiting = new Map<number, (heard: Float32Array) => void>();
  const take = () => {
    const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    chunks = [];
    return out;
  };
  node.port.onmessage = (e: MessageEvent<Float32Array | number>) => {
    if (typeof e.data !== "number") { chunks.push(e.data); return; }
    waiting.get(e.data)?.(take());
    waiting.delete(e.data);
  };
  source.connect(node);
  // A node that leads nowhere is not run by every engine. It puts out silence.
  node.connect(ctx.destination);
  return {
    // What the audio thread still holds comes first. One that does not answer (a sleeping computer) does not hold the clip back.
    cut: () => new Promise((ok) => {
      const n = ++asked, late = setTimeout(() => { if (waiting.delete(n)) ok(take()); }, 1000);
      waiting.set(n, (heard) => { clearTimeout(late); ok(heard); });
      node.port.postMessage(n);
    }),
    stop: () => { node.port.onmessage = null; source.disconnect(node); node.disconnect(); },
  };
}
