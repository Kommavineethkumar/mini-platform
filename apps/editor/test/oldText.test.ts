import { expect, it } from "vitest";
import { isOldText, oldText } from "../src/oldText";

const bytes = (...b: number[]) => Uint8Array.from(b), of = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const wide = (s: string, big = false) => Uint8Array.from([...(big ? [0xfe, 0xff] : [0xff, 0xfe]), ...[...s].flatMap((c) => { const n = c.charCodeAt(0), pair = [n & 255, n >> 8]; return big ? pair.reverse() : pair; })]);

it("tells text in an older form from what is no text", () => {
  for (const b of [of("caf\xe9;1\r\n"), wide("Windows Registry\r\n"), wide("\u5148\u751f", true)]) expect(isOldText(b)).toBe(true);
  for (const b of [bytes(), of("\x89PNG\r\n\x1a\n\0\0"), of("PK\x03\x04\xe9"), bytes(0xff, 0xd8, 0xff, 0xe0, 0x20), wide("a\0b\x01")]) expect(isOldText(b)).toBe(false);
});
it("reads it the way it was written", () => {
  expect(oldText(of("\x80 5, caf\xe9"))).toBe("\u20ac 5, caf\u00e9");
  expect(oldText(wide("Hi \u5148"))).toBe("Hi \u5148");
  expect(oldText(wide("Hi \u5148", true))).toBe("Hi \u5148");
});
