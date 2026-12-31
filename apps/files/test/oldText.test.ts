// Text from older programs is read in the worker too, whose engine has no atob and a TextDecoder for UTF-8 only (docs/CONTRACT.md).
import { afterEach, expect, it, vi } from "vitest";
import { fromBase64, oldText } from "../src/oldText";

afterEach(() => { vi.unstubAllGlobals(); });
const Real = TextDecoder;
/** What Mini's own engine has. */
function asWorker(): void {
  vi.stubGlobal("atob", undefined);
  vi.stubGlobal("TextDecoder", class { constructor(label = "utf-8") { if (!/^utf-?8$/i.test(label)) throw new RangeError("TextDecoder supports utf-8 only"); } });
}
const wide = (text: string, big = false): Uint8Array => { const b = Buffer.from(`\ufeff${text}`, "utf16le"); return new Uint8Array(big ? b.swap16() : b); };

it("reads a Windows file as it was written, with what the worker has", () => {
  asWorker();
  expect(oldText(new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x3b, 0x80, 0x31, 0x32, 0x0d, 0x0a]))).toBe("Café;€12\r\n");
  for (const big of [false, true]) expect(oldText(wide("Größe\t😀\nहिन्दी", big))).toBe("Größe\t😀\nहिन्दी");
  expect(oldText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]))).toBeNull();
});

it("agrees with a page's TextDecoder on every letter, and on a long file", () => {
  const all = Uint8Array.from({ length: 128 }, (_, i) => i + 128), plain = new Uint8Array(200).fill(97);
  const bytes = new Uint8Array([...plain, ...all]);
  expect(oldText(bytes)).toBe(new Real("windows-1252").decode(bytes));
  const long = "añb😀 ".repeat(9000);
  for (const big of [false, true]) expect(oldText(wide(long, big))).toBe(long);
  // Cut in the middle of its last letter, and half of a pair alone: one such place is let pass.
  for (const cut of [wide("abc").slice(0, -1), new Uint8Array([0xff, 0xfe, 0x61, 0, 0x00, 0xd8, 0x62, 0])]) expect(oldText(cut)).toBe(new Real("utf-16le").decode(cut));
});

it("reads the base64 that the host hands over", () => {
  for (let n = 0; n < 9; n++) { const b = Uint8Array.from({ length: n }, (_, i) => (i * 91 + 200) & 255); expect([...fromBase64(Buffer.from(b).toString("base64"))]).toEqual([...b]); }
});
