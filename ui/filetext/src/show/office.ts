// The words, lists, tables and pictures of a Word, Excel or PowerPoint file, in its order. Not its layout, and the page says so.
//
// It is read in a worker of its own, which is ended when the file is closed or has taken `TIME_MS`, and drawn a little at a time: a file
// of any length opens while the app goes on answering.
import { OFFICE_ERRORS, readOfficeFile } from "../office";
import type { Stage } from "./index";
import type { Asked, SentPart, Told } from "./officeWorker";

/** The source of officeWorker.ts, put here as it is built (tools/build-esbuild.mjs). */
declare const MINI_OFFICE_WORKER: string;

/** Characters that are shown: past this a page is slow to scroll, and Save gives the rest. */
const MOST = 200_000;
/** Paragraphs, rows and pictures that are shown, for the same reason. */
const PIECES = 20_000;
const TIME_MS = 20_000;
/** How long drawing goes on before the page has its turn. */
const SLICE_MS = 10;
const NUMBER = /^[-+(]?[^\p{L}\d]{0,4}\d[\d.,\s\u00a0\u202f'’]*\)?\s?(?:%|\p{Sc}|[A-Z]{3})?$/u;

/** The picture's kind from its own first bytes. Anything a browser cannot show, or would run (SVG), is left out. */
export function pictureType(b: Uint8Array): string {
  const at = (i: number, s: string) => [...s].every((c, n) => b[i + n] === c.charCodeAt(0));
  return at(1, "PNG\r\n") ? "image/png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : at(0, "GIF8") ? "image/gif" : at(0, "RIFF") && at(8, "WEBP") ? "image/webp" : at(0, "BM") ? "image/bmp" : "";
}

interface Read { kind: "word" | "sheet" | "slides"; cut: boolean; parts: SentPart[]; picture(at: number): Promise<Uint8Array> }

/** The page reads it itself: only where no worker starts. */
async function readHere(name: string, bytes: Uint8Array): Promise<Read> {
  const parts: SentPart[] = [], pictures: (() => Promise<Uint8Array>)[] = [];
  let left = false;
  const { kind, cutFrom } = await readOfficeFile({ name, size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.slice().buffer) }, MOST, undefined, (p) => {
    if (parts.length >= PIECES) left = true;
    else parts.push(p.is === "picture" ? { is: "picture", alt: p.alt, at: pictures.push(p.read) - 1 } : p);
  });
  return { kind, cut: left || Boolean(cutFrom), parts, picture: (at) => pictures[at]?.() ?? Promise.resolve(new Uint8Array()) };
}

/** The file as its worker reads it. */
function readApart({ atEnd }: Stage, name: string, bytes: Uint8Array): Promise<Read> {
  if (typeof MINI_OFFICE_WORKER === "undefined") return readHere(name, bytes);
  const url = URL.createObjectURL(new Blob([MINI_OFFICE_WORKER], { type: "text/javascript" }));
  atEnd(() => URL.revokeObjectURL(url));
  let port: Worker;
  try { port = new Worker(url); } catch { return readHere(name, bytes); }
  return new Promise<Read>((ready, no) => {
    const wanted = new Map<number, (bytes: Uint8Array) => void>();
    let here = false, timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => { clearTimeout(timer); port.terminate(); for (const give of wanted.values()) give(new Uint8Array()); wanted.clear(); no(new Error(OFFICE_ERRORS.damaged)); };
    atEnd(end);
    const hurry = () => { clearTimeout(timer); timer = setTimeout(() => { no(new Error(OFFICE_ERRORS.unpackedBig)); end(); }, TIME_MS); };
    const ask = (asked: Asked) => { hurry(); port.postMessage(asked); };
    // One that never started leaves the file to the page. One that broke on the file does not: the page would break on it too.
    port.addEventListener("error", (e) => { e.preventDefault(); if (here) return end(); port.terminate(); clearTimeout(timer); readHere(name, bytes).then(ready, no); }, { once: true });
    port.addEventListener("message", ({ data }: MessageEvent<Told>) => {
      if (data.is === "here") { here = true; return; }
      clearTimeout(timer);
      if (data.is === "failed") { no(new Error(data.words)); end(); }
      else if (data.is === "picture") { wanted.get(data.at)?.(data.bytes); wanted.delete(data.at); }
      else {
        ready({ kind: data.kind, cut: data.cut, parts: data.parts, picture: (at) => new Promise((give) => { wanted.set(at, give); ask({ picture: at }); }) });
        if (!data.parts.some((p) => p.is === "picture")) end();
      }
    });
    ask({ name, bytes: bytes.slice(), chars: MOST, pieces: PIECES });
  });
}

export async function showOffice(stage: Stage, name: string, bytes: Uint8Array): Promise<void> {
  const { into, el, on, atEnd, ready } = stage;
  const read = await readApart(stage, name, bytes);
  if (!on()) return;
  const sheet = read.kind === "sheet", doc = el("div", "doc");
  // Read one after the other, when they come near: a file can hold many large ones.
  const wanted = new Map<Element, () => Promise<void>>();
  let turn = Promise.resolve();
  const near = new IntersectionObserver((seen) => { for (const s of seen) { const load = s.isIntersecting && wanted.get(s.target); if (load) { wanted.delete(s.target); near.unobserve(s.target); turn = turn.then(load, load); } } }, { root: into, rootMargin: "600px" });
  atEnd(() => near.disconnect());
  const picture = (p: SentPart & { is: "picture" }) => {
    const img = document.createElement("img");
    img.alt = p.alt || "Picture";
    img.style.minHeight = "48px";
    wanted.set(img, async () => {
      if (!on()) return;
      const got = await read.picture(p.at).catch(() => new Uint8Array()), type = pictureType(got);
      if (!type || !on()) return img.remove();
      const url = URL.createObjectURL(new Blob([got as Uint8Array<ArrayBuffer>], { type }));
      atEnd(() => URL.revokeObjectURL(url));
      img.onload = () => { img.style.minHeight = ""; };
      img.onerror = () => img.remove();
      img.src = url;
    });
    near.observe(img);
    return img;
  };
  const paper = (title: string) => {
    const box = el("section", sheet ? "paper wide" : "paper");
    if (title) box.setAttribute("aria-label", title);
    return box;
  };
  /** Draws pieces into `box`, and lets the page have its turn as it goes. `opens`: a slide starts a box of its own. */
  const draw = async (parts: readonly SentPart[], start: HTMLElement | null, opens: (title: string) => HTMLElement) => {
    let box = start, list: HTMLElement | null = null, table: HTMLElement | null = null, until = performance.now() + SLICE_MS;
    for (const p of parts) {
      if (performance.now() > until) {
        await new Promise((go) => setTimeout(go));
        if (!on()) return;
        until = performance.now() + SLICE_MS;
      }
      if (p.is === "part") {
        box = opens(p.text);
        box.append(el("p", "no", p.text));
        list = table = null;
        continue;
      }
      const to: HTMLElement = box ??= opens("");
      if (p.is !== "item") list = null;
      if (p.is !== "row") table = null;
      if (p.is === "row") {
        if (p.first || !table) { const grid = el("div", "grid"); table = el("table"); grid.append(table); to.append(grid); }
        const tr = el("tr"), head = table.childElementCount === 0;
        for (const c of p.cells) tr.append(el(head ? "th" : "td", !head && NUMBER.test(c) ? "n" : sheet && c.length < 24 ? "s" : "", c));
        table.append(tr);
      } else if (p.is === "item") {
        if (!list) { list = el("ul"); list.setAttribute("role", "list"); to.append(list); }
        const li = el("li");
        li.style.setProperty("--in", String(p.level));
        li.append(el("span", "", p.mark), el("span", "", p.text));
        list.append(li);
      } else if (p.is === "picture") to.append(picture(p));
      else to.append(el(p.is === "title" ? "h3" : "p", p.is === "note" ? "note" : p.is === "more" ? "end" : "", p.is === "note" ? `Notes: ${p.text}` : p.text));
    }
  };
  ready();
  into.append(doc);
  if (sheet) {
    const sheets: { name: string; box: HTMLElement; parts: SentPart[]; drawn: boolean }[] = [];
    for (const p of read.parts) if (p.is === "part") sheets.push({ name: p.text, box: paper(p.text), parts: [], drawn: false }); else sheets[sheets.length - 1]?.parts.push(p);
    const tabs = el("div", "tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Sheets");
    // A sheet is drawn when it is picked: twenty of them at once are a hundred thousand cells.
    const pick = (n: number) => sheets.forEach((s, i) => {
      s.box.hidden = i !== n;
      tabs.children[i]?.setAttribute("aria-pressed", String(i === n));
      if (i === n && !s.drawn) { s.drawn = true; void draw(s.parts, s.box, () => s.box); }
    });
    if (sheets.length > 1) {
      sheets.forEach((s, i) => { const b = el("button", "", s.name) as HTMLButtonElement; b.type = "button"; b.title = s.name; b.addEventListener("click", () => pick(i)); tabs.append(b); });
      doc.append(tabs);
    }
    doc.append(...sheets.map((s) => s.box));
    pick(0);
  } else await draw(read.parts, null, (title) => { const box = paper(title); doc.append(box); return box; });
  if (on()) doc.append(el("p", "end", read.cut ? "This is the beginning. Save the file to see it all." : sheet ? "Save the file to see it with its own layout and charts." : "Shown without the file's own layout. Save it to see it as it was made."));
}
