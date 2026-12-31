// "Copy with formatting": the note as a mail or a document takes it, with real headings, lists and links in place of the marks
// it is written with. Where only plain text goes, the words arrive without the marks.
import { TASK_LINE } from "../core";
import { inlineHtml, markdownHtml } from "../portable";
import { drawingsHere } from "../pictures/shown";
import type { Mail } from "../rich/html";
import { diagramPictures, type Pictures } from "../rich/raster";
import { saidOrWritten } from "../rich/said";
import { formulaAt, startsFormula } from "../rich/read";

const FENCE = /^\s*(`{3,}|~{3,})/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

/** The note's drawings as `data:` addresses, by path. */
type Drawn = ReadonlyMap<string, string> | undefined;

export interface Item { level: number; number: number | null; html: string }

function itemOf(line: string, mail: Mail, drawn: Drawn): Item | null {
  const m = RULE.test(line) ? null : ITEM.exec(line);
  if (!m) return null;
  const task = TASK_LINE.exec(line);
  // Mail and documents have no box to tick in a list, so a to-do says it with a character.
  const html = task ? `${task[2] === " " ? "☐" : "☑"} ${inlineHtml((task[3] ?? "").slice(1).trim(), mail, drawn)}` : inlineHtml(m[3] ?? "", mail, drawn);
  const number = task || !/\d/.test(m[2] ?? "") ? null : Number.parseInt(m[2] ?? "1", 10);
  return { level: Math.floor((m[1] ?? "").replace(/\t/g, "  ").length / 2), number, html };
}

/** Items as lists in lists, as every program that takes formatted text reads them. */
export function listHtml(items: readonly Item[]): string {
  let out = "", i = 0;
  while (i < items.length) {
    const first = items[i];
    if (!first) break;
    const tag = first.number === null ? "ul" : "ol";
    out += `<${tag}${first.number !== null && first.number !== 1 ? ` start="${first.number}"` : ""}>`;
    while (i < items.length) {
      const it = items[i];
      if (!it || it.level < first.level || (it.level === first.level && (it.number === null) !== (first.number === null))) break;
      let j = i + 1;
      while (j < items.length && (items[j]?.level ?? 0) > first.level) j++;
      out += `<li>${it.html}${listHtml(items.slice(i + 1, j))}</li>`;
      i = j;
    }
    out += `</${tag}>`;
  }
  return out;
}

/** The note's text as HTML for the clipboard: only words, their marks and safe links; whatever the note says is escaped. */
export function clipboardHtml(text: string, pictures?: Pictures, drawn?: Drawn): string {
  const mail: Mail = { pictures, blocks: (t) => clipboardHtml(t, pictures, drawn) }, lines = text.split(/\r\n|\r|\n/);
  const out: string[] = [];
  let plain: string[] = [], items: Item[] = [], fence = "";
  const endPlain = () => { if (plain.some((l) => l.trim())) out.push(markdownHtml(plain.join("\n"), drawn, mail)); plain = []; };
  const endItems = () => { if (items.length) out.push(listHtml(items)); items = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", formula = !fence && startsFormula(line) ? formulaAt((k) => lines[k], i) : null;
    // A row of a formula can start with "-" or "+" like an item.
    if (formula) { endItems(); plain.push(...lines.slice(i, formula.to)); i = formula.to - 1; continue; }
    const mark = FENCE.exec(line)?.[1] ?? "";
    const item = fence || mark ? null : itemOf(line, mail, drawn);
    if (item) { endPlain(); items.push(item); continue; }
    endItems();
    plain.push(line);
    if (!fence) fence = mark;
    else if (mark.startsWith(fence) && !line.trim().slice(mark.length)) fence = "";
  }
  endPlain(); endItems();
  return out.join("\n");
}

/** The same words without any marks, for a place that takes no formatting. */
export function clipboardText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const words = (n: Node): string => {
    if (n.nodeType !== 1) return n.textContent ?? "";
    const el = n as Element;
    if (el.tagName === "BR") return "\n";
    // A formula in letters that need no raising: "x²", not "x2".
    const tex = el.getAttribute("data-tex") ?? el.getAttribute("data-tex-block");
    if (tex !== null) return saidOrWritten(tex);
    if (el.tagName === "IMG") return el.getAttribute("alt") ?? "";
    const inner = [...el.childNodes].map(words).join("");
    const url = el.tagName === "A" ? el.getAttribute("href") ?? "" : "";
    return url && url !== inner ? `${inner} (${url.replace(/^mailto:/, "")})` : inner;
  };
  const list = (el: Element, indent: string): string[] => {
    let n = Number(el.getAttribute("start") ?? 1);
    return [...el.children].flatMap((li) => {
      const own = [...li.childNodes].filter((c) => !/^[OU]L$/.test(c.nodeName)).map(words).join("");
      const mark = el.tagName === "OL" ? `${n++}. ` : /^[☐☑]/.test(own) ? "" : "• ";
      return [`${indent}${mark}${own}`, ...[...li.children].filter((c) => /^[OU]L$/.test(c.tagName)).flatMap((c) => list(c, `${indent}  `))];
    });
  };
  const block = (el: Element): string => {
    if (/^[OU]L$/.test(el.tagName)) return list(el, "").join("\n");
    if (el.tagName === "TABLE") return [...el.querySelectorAll("tr")].map((r) => [...r.children].map(words).join("\t")).join("\n");
    if (el.tagName === "BLOCKQUOTE") return [...el.children].map(block).join("\n\n");
    if (el.tagName === "HR") return "";
    // A box or a page holds blocks of its own.
    if (/^(?:DIV|SECTION|DETAILS)$/.test(el.tagName) && [...el.children].some((c) => /^(?:P|[OU]L|TABLE|BLOCKQUOTE|PRE|DIV|SECTION|H[1-6])$/.test(c.tagName))) return [...el.children].map(block).filter(Boolean).join("\n\n");
    if (el.tagName === "FIGURE") return [...el.children].map(words).join("\n");
    return words(el);
  };
  return [...doc.body.children].map(block).filter(Boolean).join("\n\n");
}

/** Put the note on the clipboard with its formatting; false when the browser allows neither way. */
export const copyFormatted = (note: string): Promise<boolean> => {
  const drawn = drawingsHere(), html = clipboardHtml(note, undefined, drawn);
  return copyBoth(note.includes("mermaid") ? diagramPictures(note).then((p) => clipboardHtml(note, p, drawn)) : html, clipboardText(clipboardHtml(note)));
};

/** Put words on the clipboard with their formatting and without it, for whichever the place they are pasted in takes. A promise is waited for by the clipboard itself, so that this still starts within the press. */
export async function copyBoth(html: string | Promise<string>, text: string): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": typeof html === "string" ? new Blob([html], { type: "text/html" }) : html.then((h) => new Blob([h], { type: "text/html" })), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      return true;
    } catch { /* not allowed in this frame: the older way may be */ }
  }
  const rich = await html;
  let put = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/html", rich);
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    e.stopImmediatePropagation();
    put = true;
  };
  document.addEventListener("copy", onCopy, true);
  try { return document.execCommand("copy") && put; } catch { return false; } finally { document.removeEventListener("copy", onCopy, true); }
}
