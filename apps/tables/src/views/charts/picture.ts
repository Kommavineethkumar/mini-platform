// A chart as a picture of its own: its name, its legend and the drawing with the colours it has on screen, on a solid ground, at twice
// the size. The drawing is copied with every look written into it, for a picture outside the page has no style sheet.
const LOOKS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "font-size", "font-weight", "text-anchor", "font-variant-numeric"] as const;
const PAD = 20, TWICE = 2;

function plain(svg: SVGSVGElement, font: string): string {
  const copy = svg.cloneNode(true) as SVGSVGElement, from = [svg, ...svg.querySelectorAll("*")], to = [copy, ...copy.querySelectorAll("*")];
  from.forEach((el, i) => {
    const s = getComputedStyle(el), out = to[i] as SVGElement;
    out.removeAttribute("class"); out.removeAttribute("style");
    for (const k of LOOKS) { const v = s.getPropertyValue(k); if (v) out.setAttribute(k, v); }
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("font-family", font);
  return new XMLSerializer().serializeToString(copy);
}
const load = (svg: string): Promise<HTMLImageElement> => new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error("not drawn")); i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });

/** The card's drawing as a PNG, or null where this device can't make one. */
export async function pictureOf(card: HTMLElement, title: string): Promise<Blob | null> {
  try {
    const svg = card.querySelector<SVGSVGElement>(".ch-svg");
    if (!svg) return null;
    const look = getComputedStyle(card), font = look.fontFamily.replace(/"/g, "'"), ground = getComputedStyle(document.documentElement).getPropertyValue("--ground-solid").trim(), ink = look.color, w = svg.width.baseVal.value, h = svg.height.baseVal.value, signs = [...card.querySelectorAll<HTMLElement>(".ch-legend li")];
    const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
    if (!g) return null;
    const words = (text: string, room: number): string[] => { const out = [""]; for (const word of text.split(/\s+/)) { const next = `${out[out.length - 1]} ${word}`.trim(); if (g.measureText(next).width <= room || !out[out.length - 1]) out[out.length - 1] = next; else out.push(word); } return out.slice(0, 4); };
    const big = `600 15px ${font}`, small = `12px ${font}`;
    g.font = big;
    const heads = words(title, w), items: { x: number; y: number; text: string; svg: SVGSVGElement | null }[] = [];
    g.font = small;
    let x = 0, y = 0;
    for (const li of signs) { const text = li.textContent ?? "", wide = g.measureText(text).width + 34; if (x && x + wide > w) { x = 0; y += 20; } items.push({ x, y, text, svg: li.querySelector("svg") }); x += wide; }
    const head = heads.length * 20 + 8, legend = items.length ? y + 28 : 0;
    canvas.width = (w + PAD * 2) * TWICE; canvas.height = (head + legend + h + PAD * 2) * TWICE;
    g.scale(TWICE, TWICE);
    // The legend's textures live in the drawing, so a sign is drawn with them beside it.
    const defs = svg.querySelector("defs"), pictures = await Promise.all(items.map(async (i) => { if (!i.svg) return null; const own = i.svg.cloneNode(true) as SVGSVGElement; if (defs) own.prepend(defs.cloneNode(true)); card.append(own); const text = plain(own, font); own.remove(); return load(text); }));
    const drawn = await load(plain(svg, font));
    // A see-through window has no ground of its own, and words need one under them.
    g.fillStyle = ground && ground !== "transparent" ? ground : document.documentElement.classList.contains("dark") ? "black" : "white"; // style-ok: see above
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = ink; g.textBaseline = "middle"; g.font = big;
    heads.forEach((t, i) => { g.fillText(t, PAD, PAD + 10 + i * 20); });
    g.font = small;
    items.forEach((i, k) => { const p = pictures[k]; if (p) g.drawImage(p, PAD + i.x, PAD + head + i.y + 3); g.fillText(i.text, PAD + i.x + (p?.width ?? 10) + 6, PAD + head + i.y + 8.5); });
    g.drawImage(drawn, PAD, PAD + head + legend, w, h);
    return await new Promise((done) => { canvas.toBlob(done, "image/png"); });
  } catch { return null; }
}
export async function copyPicture(card: HTMLElement, title: string): Promise<boolean> {
  try {
    // Safari wants the item within the press, so it is handed the picture that is still being drawn.
    const png = pictureOf(card, title).then((b) => { if (!b) throw new Error("no picture"); return b; });
    png.catch(() => { /* said by the answer */ });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return true;
  } catch { return false; }
}
export const canCopyPicture = (): boolean => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
/** A file name out of a chart's name. */
export const pictureName = (title: string): string => `${title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim() || "Chart"}.png`;
