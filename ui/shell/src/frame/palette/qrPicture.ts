// A QR code drawn on this device, for the launcher's text tools. Loaded only once one is looked at (TextToolDetail.tsx).
import { encode } from "uqr";

/** The dark squares as an SVG path, with the quiet edge a reader needs around them. */
export function qrPath(text: string): { size: number; path: string } {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  return { size, path: data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("") };
}

/** The same as a PNG, black on white and at least this wide, so it stays sharp when printed or sent. */
const WIDE = 800;
export async function qrPng(text: string): Promise<Blob> {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const step = Math.ceil(WIDE / size), canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * step;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("No picture can be drawn here.");
  g.fillStyle = "white"; // style-ok: a picture a camera reads
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "black"; // style-ok: a picture a camera reads
  for (const [y, row] of data.entries()) for (const [x, dark] of row.entries()) if (dark) g.fillRect(x * step, y * step, step, step);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture came out empty."))), "image/png"));
}
