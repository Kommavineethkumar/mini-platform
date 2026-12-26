// The QR reader against a real code: drawn as a site draws it, read back by jsQR, then understood as a setup link.
import { encode } from "uqr";
import jsQR from "jsqr";
import { expect, it } from "vitest";
import { readSetup } from "../src/otpauth";

/** The pixels of a QR code with its quiet zone, `scale` to a square. */
function pixels(text: string, scale: number, dark = 0): { data: Uint8ClampedArray; width: number } {
  const { data: squares } = encode(text, { border: 4 }), width = squares.length * scale, data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const on = squares[Math.floor(y / scale)]?.[Math.floor(x / scale)], value = on ? dark : 255 - dark, at = (y * width + x) * 4;
    data[at] = data[at + 1] = data[at + 2] = value;
  }
  return { data, width };
}
const link = "otpauth://totp/Harbor%20Bank:ava@mail.example?secret=JBSWY3DPEHPK3PXP&issuer=Harbor%20Bank&digits=8&period=60&algorithm=SHA256";
it.each([[3, 0], [8, 0], [5, 255]])("reads a setup code back exactly (%i pixels a square, dark %i)", (scale, dark) => {
  const { data, width } = pixels(link, scale, dark);
  const found = jsQR(data, width, width, { inversionAttempts: "attemptBoth" });
  expect(found?.data).toBe(link);
  expect(readSetup(found?.data ?? "")).toMatchObject({ ok: true, setup: { issuer: "Harbor Bank", account: "ava@mail.example", digits: 8, period: 60, algorithm: "SHA256" } });
});
