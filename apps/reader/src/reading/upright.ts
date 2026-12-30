// A page's words as a person reads them, whichever way they are set in the file. A wide table is often set along the page's side and the
// page turned to show it, a scan can be upside down in the file, and a page cut down to a part of its paper counts from the paper's
// corner. The reading model takes lines from left to right and from the top down, so the words are turned to that here. Words set
// another way than most of the page (a label up the side of a chart, a stamp in the margin, a mark across the page) come after the
// rest, one line of their own each, and never land in the middle of a sentence. Pure.
import type { PdfViewport } from "../pdf";
import type { PageInput, TextRun } from "./model";

/** Degrees that a line of a crooked scan may lean and still count as straight. */
const LEAN = 10;
/** How the run is set, in degrees against the clock: a quarter turn when it is near one, else as it is. */
function turnOf(t: readonly number[]): number {
  const [a = 1, b = 0] = t;
  if (!a && !b) return 0;
  const d = (Math.round((Math.atan2(b, a) * 180) / Math.PI) + 360) % 360, quarter = Math.round(d / 90) * 90;
  return Math.abs(d - quarter) <= LEAN ? quarter % 360 : d;
}
const turned = (x: number, y: number, by: number): [number, number] => {
  if (by === 0) return [x, y];
  if (by === 90) return [y, -x];
  if (by === 180) return [-x, -y];
  if (by === 270) return [-y, x];
  const r = (by * Math.PI) / 180;
  return [x * Math.cos(r) + y * Math.sin(r), y * Math.cos(r) - x * Math.sin(r)];
};

/** `view`: the page with a turn of its own in place of the file's (`getViewport`). The same object when there is nothing to turn. */
export function upright(page: PageInput, view: (rotation: number) => PdfViewport): PageInput {
  const turns = new Map<number, number>(), of = new Map<TextRun, number>();
  for (const it of page.items) {
    if (!Array.isArray(it.transform) || it.transform.length < 6 || !it.str?.trim()) continue;
    const d = turnOf(it.transform);
    of.set(it, d);
    turns.set(d, (turns.get(d) ?? 0) + it.str.trim().length);
  }
  const most = [...turns].reduce((best, [d, n]) => (d % 90 === 0 && n > best[1] ? [d, n] : best), [0, turns.get(0) ?? 0])[0];
  const others = [...turns.keys()].filter((d) => d !== most);
  let corner: [number, number], width: number, height: number;
  try {
    const v = view(most), [x, y] = v.convertToViewportRectangle([0, 0, 0, 0]);
    corner = [x, v.height - y]; ({ width, height } = v);
  } catch { return page; }
  if (!Number.isFinite(corner[0]) || !Number.isFinite(corner[1])) return page;
  if (!most && !others.length && !corner[0] && !corner[1]) return width === page.width && height === page.height ? page : { ...page, width, height };

  const put = (it: TextRun, by: number, dx: number, dy: number): TextRun => {
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = it.transform, at = turned(e, f, by);
    return { ...it, transform: [...turned(a, b, by), ...turned(c, d, by), at[0] + dx, at[1] + dy] };
  };
  // The rest, one way of setting after another, below the foot of the page.
  let foot = -height * 0.1;
  const below = new Map<number, [number, number]>();
  for (const d of others) {
    const at = page.items.filter((it) => of.get(it) === d).map((it) => ({ at: turned(it.transform[4] ?? 0, it.transform[5] ?? 0, d), h: Math.hypot(it.transform[2] ?? 0, it.transform[3] ?? 0) || 10 }));
    const top = Math.max(...at.map((p) => p.at[1] + p.h)), low = Math.min(...at.map((p) => p.at[1])), left = Math.min(...at.map((p) => p.at[0]));
    below.set(d, [-left, foot - top]);
    foot -= top - low + 40;
  }
  let last = most;
  const items = page.items.map((it) => {
    const by = of.get(it) ?? last; // white space goes with the words before it
    last = by;
    const [dx, dy] = by === most ? corner : below.get(by) ?? corner;
    return Array.isArray(it.transform) && it.transform.length >= 6 ? put(it, by, dx, dy) : it;
  });
  return { ...page, width, height, items };
}
