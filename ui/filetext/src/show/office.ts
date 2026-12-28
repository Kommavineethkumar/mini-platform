// The words, lists, tables and pictures of a Word, Excel or PowerPoint file, in its order. Not its layout, and the page says so.
import { readOfficeFile, type OfficePart } from "../office";
import type { Stage } from "./index";

/** Characters that are shown: past this a page is slow to scroll, and Save gives the rest. */
const MOST = 200_000;
/** Paragraphs, rows and pictures that are shown, for the same reason. */
const PIECES = 20_000;
const NUMBER = /^[-+(]?[^\p{L}\d]{0,4}\d[\d.,\s\u00a0\u202f'’]*\)?\s?(?:%|\p{Sc}|[A-Z]{3})?$/u;

/** The picture's kind from its own first bytes. Anything a browser cannot show, or would run (SVG), is left out. */
export function pictureType(b: Uint8Array): string {
  const at = (i: number, s: string) => [...s].every((c, n) => b[i + n] === c.charCodeAt(0));
  return at(1, "PNG\r\n") ? "image/png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : at(0, "GIF8") ? "image/gif" : at(0, "RIFF") && at(8, "WEBP") ? "image/webp" : at(0, "BM") ? "image/bmp" : "";
}

export async function showOffice({ into, el, on, atEnd }: Stage, name: string, bytes: Uint8Array): Promise<void> {
  const parts: OfficePart[] = [];
  const read = await readOfficeFile({ name, size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.slice().buffer) }, MOST, undefined, (p) => { if (parts.length <= PIECES) parts.push(p); });
  const cut = Boolean(read.cutFrom) || parts.length > PIECES;
  if (!on()) return;
  const sheet = read.kind === "sheet", doc = el("div", "doc"), papers: { name: string; box: HTMLElement }[] = [];
  let box: HTMLElement | null = null, list: HTMLElement | null = null, table: HTMLElement | null = null;
  const paper = (title: string) => {
    box = el("section", sheet ? "paper wide" : "paper");
    if (title) box.setAttribute("aria-label", title);
    papers.push({ name: title, box });
    return box;
  };
  // Read one after the other, when they come near: a file can hold many large ones.
  const wanted = new Map<Element, () => Promise<void>>();
  let turn = Promise.resolve();
  const near = new IntersectionObserver((seen) => { for (const s of seen) { const load = s.isIntersecting && wanted.get(s.target); if (load) { wanted.delete(s.target); near.unobserve(s.target); turn = turn.then(load, load); } } }, { root: into, rootMargin: "600px" });
  atEnd(() => near.disconnect());
  const picture = (p: OfficePart & { is: "picture" }) => {
    const img = document.createElement("img");
    img.alt = p.alt || "Picture";
    img.style.minHeight = "48px";
    wanted.set(img, async () => {
      if (!on()) return;
      const got = await p.read().catch(() => new Uint8Array()), type = pictureType(got);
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
  for (const p of parts) {
    if (p.is === "part") {
      const to = paper(p.text);
      if (!sheet) to.append(el("p", "no", p.text));
      list = table = null;
      continue;
    }
    const to: HTMLElement = box ?? paper("");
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
  if (sheet && papers.length > 1) {
    const tabs = el("div", "tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Sheets");
    const pick = (n: number) => papers.forEach((s, i) => { s.box.hidden = i !== n; tabs.children[i]?.setAttribute("aria-pressed", String(i === n)); });
    papers.forEach((s, i) => { const b = el("button", "", s.name) as HTMLButtonElement; b.type = "button"; b.title = s.name; b.addEventListener("click", () => pick(i)); tabs.append(b); });
    doc.append(tabs);
    pick(0);
  }
  doc.append(...papers.map((s) => s.box), el("p", "end", cut ? "This is the beginning. Save the file to see it all." : sheet ? "Save the file to see it with its own layout and charts." : "Shown without the file's own layout. Save it to see it as it was made."));
  into.append(doc);
}
