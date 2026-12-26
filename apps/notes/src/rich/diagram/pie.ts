// Parts of a whole (Mermaid's "pie"): each part a slice, and beside it its name and its share in words. Pure.
import { CannotDraw, el, type El } from "../el";
import { unread, type Row } from "./flow";
import { FONT, path, plainOf, pt, sheet, widest, words, type Drawing } from "./shapes";

const TINTS = ["#4f7fdc", "#d98a3d", "#4fa06a", "#a867c7", "#c9a227", "#3f9fb0", "#cf5f74", "#8a8f99"]; // style-ok: a file's own colours; on the page rich.css gives them Mini's
export function drawPie(rows: readonly Row[]): Drawing {
  const [first, ...rest] = rows, top = /^pie\b\s*(showData)?\s*(?:title\s+(.*))?$/.exec(first?.s ?? "");
  let title = plainOf(top?.[2] ?? ""), exact = !!top?.[1];
  const parts: { name: string; value: number }[] = [];
  for (const r of rest) {
    const t = /^title\s+(.*)$/.exec(r.s), m = /^"([^"]*)"\s*:\s*(\d+(?:\.\d+)?)$/.exec(r.s);
    if (t) title = plainOf(t[1] ?? "");
    else if (r.s === "showData") exact = true;
    else if (/^acc(?:Title|Descr)\b/.test(r.s)) continue;
    else if (m) parts.push({ name: plainOf(m[1] ?? ""), value: Number(m[2]) });
    else unread(r);
  }
  const whole = parts.reduce((s, p) => s + p.value, 0);
  if (!whole) throw new CannotDraw("It has no parts to share yet.");
  if (parts.length > 30) throw new CannotDraw("It has more than 30 parts, too many to tell apart.");
  const R = 78, y0 = title ? 34 : 4, share = (v: number) => { const p = (v / whole) * 100; return `${p >= 10 || Number.isInteger(p) ? Math.round(p) : p.toFixed(1)}%`; };
  const names = parts.map((p) => `${p.name}  ${share(p.value)}${exact ? ` (${p.value})` : ""}`), high = Math.max(2 * R, parts.length * 24), cx = R + 4, cy = y0 + high / 2, text = widest(names);
  let turn = -Math.PI / 2;
  const slices: El[] = parts.flatMap((p, i) => {
    if (!p.value) return [];
    const a = turn, b = (turn += (p.value / whole) * 2 * Math.PI), look = { class: `dg-part dg-part-${i % 8}`, fill: TINTS[i % 8], stroke: "none" };
    if (p.value === whole) return [el("circle", { cx, cy, r: R, ...look })];
    // A hair of room between two slices, so they part without a colour of the page.
    const gap = Math.min(0.012, (b - a) / 6), at = (t: number, r = R) => pt(cx + r * Math.cos(t), cy + r * Math.sin(t));
    return [path(`M${at((a + b) / 2, 1)}L${at(a + gap)}A${R} ${R} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b - gap)}Z`, look)];
  });
  const from = cy - ((parts.length - 1) * 24) / 2, lx = 2 * R + 32;
  const legend = parts.flatMap((_, i) => [el("rect", { x: lx, y: from + i * 24 - 6, width: 12, height: 12, rx: 3, class: `dg-part dg-part-${i % 8}`, fill: TINTS[i % 8] }), words([names[i] ?? ""], lx + 20, from + i * 24, { "text-anchor": "start", class: "dg-words" })]);
  const w = lx + 24 + text;
  return sheet("Pie chart", [...(title ? [`${title}.`] : []), ...parts.map((p) => `${p.name}: ${share(p.value)}.`)], w, y0 + high + 6, [...(title ? [words([title], w / 2, 13, { "font-weight": 600, "font-size": FONT + 1, class: "dg-title" })] : []), ...slices, ...legend]);
}
