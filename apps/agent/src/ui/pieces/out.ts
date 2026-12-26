// The ways out of a table or a chart: the clipboard and a file. A picture is drawn anew at a good size, in the colours on screen.
import type { Chart, ChartType } from "../../core/pieces/chart";
import { chartSvg, type Paints } from "../../core/pieces/draw";
import { csvOf, type Rows } from "../../core/pieces/table";
import { fileBase } from "../../core/takeout/document";
import { saveBlob } from "../keepFile";
import { tsvRow } from "../tableText";
import { say } from "./host";

export const tsvOf = (t: Rows): string => [t.head, ...t.rows].map(tsvRow).join("\n");
export function saveCsv(name: string, t: Rows): void {
  const file = `${fileBase(name)}.csv`;
  // The mark at the start tells a spreadsheet that the letters are UTF-8.
  if (saveBlob(file, `\ufeff${csvOf(t)}`, "text/csv;charset=utf-8")) say(`Saved as ${file}`); else say("Could not save a file here. Use Copy instead.", true);
}

/** The colours a chart has on screen, worked out where it stands: a theme may have changed any of them. */
function paintsAt(el: Element): Paints {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.append(probe);
  const of = (v: string) => { probe.style.color = v; return getComputedStyle(probe).color; };
  try {
    return { paper: of("var(--pc-paper)"), ink: of("var(--ink)"), soft: of("var(--muted)"), grid: of("var(--pc-grid)"), accent: of("var(--pc-only)"), rest: of("var(--pc-rest)"), series: [0, 1, 2, 3, 4, 5].map((k) => of(`var(--pc-${k})`)), font: getComputedStyle(el).fontFamily };
  } finally { probe.remove(); }
}
export async function chartPng(el: Element, chart: Chart, type: ChartType, hidden: ReadonlySet<number>): Promise<Blob> {
  const { svg, width, height } = chartSvg(chart, type, { width: 760, height: 380 }, paintsAt(el), { hidden, heading: true, edge: 28 });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * 2; canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("no picture");
  return blob;
}
const nameOf = (c: Chart): string => `${fileBase(c.title || "Chart")}.png`;
export async function savePicture(el: Element, chart: Chart, type: ChartType, hidden: ReadonlySet<number>): Promise<void> {
  try {
    if (!saveBlob(nameOf(chart), await chartPng(el, chart, type, hidden), "image/png")) throw new Error("no file");
    say(`Saved as ${nameOf(chart)}`);
  } catch { say("Could not save the picture here.", true); }
}
export async function copyPicture(el: Element, chart: Chart, type: ChartType, hidden: ReadonlySet<number>): Promise<boolean> {
  try {
    if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") throw new Error("no clipboard");
    // The press has to be answered at once, so the clipboard is handed the promise of a picture.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": chartPng(el, chart, type, hidden) })]);
    say("Copied the picture");
    return true;
  } catch { say("Pictures can't be copied here. Save it as a file instead.", true); return false; }
}
