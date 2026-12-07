import { describe, expect, it } from "vitest";
import { encodeWav, fromBase64, mixDown, toBase64, toWav } from "../src/platform/wav";

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

describe("wav", () => {
  it("writes a mono 16-bit header and clips loud samples", () => {
    const b = encodeWav(new Float32Array([0, 1, -1, 2, -2, 0.5]), 16000);
    const v = new DataView(b.buffer);
    expect(text(b, 0, 4)).toBe("RIFF");
    expect(text(b, 8, 8)).toBe("WAVEfmt ");
    expect(text(b, 36, 4)).toBe("data");
    expect(b.length).toBe(44 + 12);
    expect(v.getUint32(4, true)).toBe(36 + 12);
    expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)]).toEqual([1, 1, 16000, 32000, 2, 16]);
    expect(v.getUint32(40, true)).toBe(12);
    expect([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767, -32768, 16384]);
  });

  it("averages channels and passes one through", () => {
    const one = new Float32Array([0.25, -0.5]);
    expect(mixDown([one])).toBe(one);
    expect(Array.from(mixDown([new Float32Array([1, 0]), new Float32Array([0, -1])]))).toEqual([0.5, -0.5]);
    expect(mixDown([]).length).toBe(0);
  });

  it("round-trips base64 for a long recording", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    expect(Array.from(fromBase64(toBase64(big)))).toEqual(Array.from(big));
  });

  it("decodes at 16 kHz and falls back when the browser refuses that rate", async () => {
    const rates: number[] = [];
    class Ctx {
      constructor(_c: number, _l: number, public rate: number) {
        rates.push(rate);
        if (rate === 16000) throw new Error("rate not supported");
      }
      async decodeAudioData() { return { numberOfChannels: 1, sampleRate: this.rate, getChannelData: () => new Float32Array([0, 0.5]) }; }
    }
    const out = fromBase64(await toWav({ OfflineAudioContext: Ctx } as unknown as Window, toBase64(new Uint8Array([1, 2, 3]))));
    expect(rates).toEqual([16000, 44100]);
    expect(new DataView(out.buffer).getUint32(24, true)).toBe(44100);
    expect(out.length).toBe(48);
  });

  it("says so when the recording cannot be decoded, or the browser has no decoder", async () => {
    class Bad { async decodeAudioData(): Promise<never> { throw new Error("bad data"); } }
    await expect(toWav({ webkitOfflineAudioContext: Bad } as unknown as Window, "AAAA")).rejects.toThrow(/could not be converted.*bad data/);
    await expect(toWav({} as Window, "AAAA")).rejects.toThrow(/cannot convert/);
  });
});
