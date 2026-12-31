// Mini's own recorder for Linux's web view: which engines get it, and that what it writes is a real WAV or Ogg Opus file.
import { afterEach, expect, it, vi } from "vitest";
import { clipOf, fileOf, needsOwnRecorder, oggCrc, oggOpus, wavOf } from "./ownRecorder";

afterEach(() => { vi.unstubAllGlobals(); });
const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.slice(at, at + n));
const HEAD = Uint8Array.from([..."OpusHead"].map((c) => c.charCodeAt(0)).concat([1, 1, 0x38, 0x01, 0x80, 0x3e, 0, 0, 0, 0, 0])); // 312 samples to skip

it("is for Linux's own web view, and for an engine with no recorder", () => {
  const gtk = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
  expect(needsOwnRecorder(gtk, true)).toBe(true);
  expect(needsOwnRecorder("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", true)).toBe(false);
  expect(needsOwnRecorder("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", true)).toBe(false);
  expect(needsOwnRecorder("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", true)).toBe(false);
  expect(needsOwnRecorder("Mozilla/5.0 (Macintosh)", false)).toBe(true);
});

it("writes a WAV of 16 bits, and keeps what is too loud within it", () => {
  const w = wavOf(Float32Array.from([0, 0.5, -1, 2])), v = new DataView(w.buffer);
  expect([text(w, 0, 4), text(w, 8, 8), text(w, 36, 4)]).toEqual(["RIFF", "WAVEfmt ", "data"]);
  expect([v.getUint32(4, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint32(40, true), w.length]).toEqual([44, 16_000, 32_000, 8, 52]);
  expect([44, 46, 48, 50].map((at) => v.getInt16(at, true))).toEqual([0, 16_384, -32_767, 32_767]);
});

/** The pages of an Ogg file, each with its checksum found right. */
function pages(b: Uint8Array) {
  const out: { flags: number; granule: number; seq: number; packets: number[] }[] = [];
  for (let at = 0; at < b.length;) {
    expect(text(b, at, 4)).toBe("OggS");
    const v = new DataView(b.buffer, b.byteOffset + at), n = b[at + 26] ?? 0, lacing = [...b.slice(at + 27, at + 27 + n)];
    const packets: number[] = [];
    let size = 0;
    for (const l of lacing) { size += l; if (l < 255) { packets.push(size); size = 0; } }
    const end = at + 27 + n + lacing.reduce((x, y) => x + y, 0), page = b.slice(at, end);
    new DataView(page.buffer).setUint32(22, 0, true);
    expect(oggCrc(page)).toBe(v.getUint32(22, true));
    out.push({ flags: b[at + 5] ?? 0, granule: v.getUint32(6, true), seq: v.getUint32(18, true), packets });
    at = end;
  }
  return out;
}

it("writes an Ogg Opus file whose end says how long the sound is, not how long its last packet", () => {
  const packets = Array.from({ length: 120 }, (_, i) => new Uint8Array(i === 7 ? 255 : 80));
  const p = pages(oggOpus(HEAD, packets, 100_000));
  expect(p.map((x) => x.flags)).toEqual([2, 0, 0, 0, 4]);
  expect(p.map((x) => x.seq)).toEqual([0, 1, 2, 3, 4]);
  expect(p.map((x) => x.granule)).toEqual([0, 0, 48_000, 96_000, 100_312]);
  expect(p.slice(2).flatMap((x) => x.packets)).toEqual(packets.map((x) => x.length));
});

/** An engine's encoder: one packet for each frame of 20 ms, or fewer than it was given. */
function encoder(o: { loses?: number; head?: Uint8Array | null; breaks?: boolean } = {}) {
  vi.stubGlobal("AudioData", class { constructor(readonly init: { numberOfFrames: number }) {} close() {} });
  vi.stubGlobal("AudioEncoder", class {
    n = 0;
    constructor(readonly cb: { output(c: unknown, m?: unknown): void; error(e: unknown): void }) {}
    configure() {}
    encode() {
      if (++this.n <= (o.loses ?? 0)) return;
      this.cb.output({ byteLength: 3, duration: 20_000, copyTo: (b: Uint8Array) => b.set([1, 2, 3]) }, o.head === null ? undefined : { decoderConfig: { description: o.head ?? HEAD } });
    }
    async flush() { if (o.breaks) this.cb.error(new Error("no")); }
    close() {}
  });
}

it("is Opus where the engine has an encoder, and the plain file where it has none, loses some or breaks", async () => {
  const second = new Float32Array(16_100);
  expect((await clipOf(second)).mime).toBe("audio/wav");
  encoder();
  const clip = await clipOf(second);
  expect(clip.mime).toBe("audio/ogg;codecs=opus");
  expect(pages(clip.bytes).at(-1)?.granule).toBe(312 + 48_300);
  for (const bad of [{ loses: 1 }, { head: null }, { head: new Uint8Array(19) }, { breaks: true }]) { encoder(bad); expect((await clipOf(second)).mime).toBe("audio/wav"); }
});

it("writes in a worker, and still hands the sound over when the worker breaks or never answers", async () => {
  let act: (w: { onmessage?(e: unknown): void; onerror?(): void }) => void = () => {};
  const gone = vi.fn();
  vi.stubGlobal("Worker", class { onmessage?: (e: unknown) => void; onerror?: () => void; postMessage() { act(this); } terminate() { gone(); } });
  const samples = new Float32Array(320);
  act = (w) => w.onmessage?.({ data: { bytes: new Uint8Array(3), mime: "audio/ogg;codecs=opus" } });
  expect(await fileOf(samples)).toEqual({ bytes: new Uint8Array(3), mime: "audio/ogg;codecs=opus" });
  act = (w) => w.onerror?.();
  expect((await fileOf(samples)).bytes.length).toBe(44 + 640);
  act = () => {};
  expect((await fileOf(samples, 5)).mime).toBe("audio/wav");
  act = () => { throw new Error("no"); };
  expect((await fileOf(samples)).mime).toBe("audio/wav");
  expect(gone).toHaveBeenCalledTimes(4);
});
