// A chart as a PNG, to paste into a message or a slide: the drawing on screen, with the colours it has there written into it.
const LOOK = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "opacity", "font-family", "font-size", "font-weight", "text-anchor"] as const;
/** What follows the pointer, and is not part of the chart. */
const PASSING = ".mo-cross, .mo-tip, .mo-hit";
const EDGE = 16, SCALE = 2;

/** The chart's drawing on its own, `EDGE` of the pane's paper round it. Answers its text and size. */
export function pictureSvg(chart: SVGSVGElement, paper: string): { svg: string; width: number; height: number } {
  const copy = chart.cloneNode(true) as SVGSVGElement;
  const from = [chart, ...chart.querySelectorAll<SVGElement>("*")], to = [copy, ...copy.querySelectorAll<SVGElement>("*")];
  from.forEach((el, i) => {
    const look = getComputedStyle(el), style = LOOK.flatMap((p) => { const v = look.getPropertyValue(p); return v ? [`${p}:${v}`] : []; });
    to[i]!.setAttribute("style", style.join(";"));
  });
  for (const el of copy.querySelectorAll(PASSING)) el.remove();
  const [x = 0, y = 0, w = 560, h = 220] = (chart.getAttribute("viewBox") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
  const width = w + EDGE * 2, height = h + EDGE * 2;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("viewBox", `${x - EDGE} ${y - EDGE} ${width} ${height}`);
  copy.setAttribute("width", String(width * SCALE));
  copy.setAttribute("height", String(height * SCALE));
  copy.removeAttribute("class");
  const back = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  for (const [k, v] of Object.entries({ x: x - EDGE, y: y - EDGE, width, height, fill: paper })) back.setAttribute(k, String(v));
  copy.prepend(back);
  return { svg: new XMLSerializer().serializeToString(copy), width: width * SCALE, height: height * SCALE };
}

/** The colour behind the chart: the nearest one that is not see-through. */
export function paperOf(el: Element): string {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const c = getComputedStyle(at).backgroundColor;
    if (c && c !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return "Canvas";
}

export async function chartPng(chart: SVGSVGElement): Promise<Blob> {
  const { svg, width, height } = pictureSvg(chart, paperOf(chart));
  const img = new Image();
  await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("The chart could not be drawn.")); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.getContext("2d")?.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) throw new Error("The chart could not be drawn.");
  return blob;
}

/** A file name of the pane's own title, with nothing in it a computer refuses. A value nobody named ("Array(7)") is a "Chart". */
export const pictureName = (title: string): string => fileName(title, "Chart", "png");
export function fileName(title: string, unnamed: string, ext: string): string {
  const words = /^\w+\(\d+\)$/.test(title.trim()) ? "" : title.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim();
  return `${[...words].slice(0, 60).join("").trim() || unnamed}.${ext}`;
}

/** False when this window may not put a picture on the clipboard. The picture is passed as a promise, which keeps the press that asked for it. */
export async function copyChart(chart: SVGSVGElement): Promise<boolean> {
  const Item = globalThis.ClipboardItem;
  if (!Item || !navigator.clipboard?.write) return false;
  try { await navigator.clipboard.write([new Item({ "image/png": chartPng(chart) })]); return true; } catch { return false; }
}

export async function saveChart(chart: SVGSVGElement, title: string): Promise<boolean> {
  try { saveBlob(await chartPng(chart), pictureName(title)); return true; } catch { return false; }
}
/** To the person's downloads. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
