// A web page file, or the page inside an Evernote note, as Markdown. The page is read in a document of its own where nothing
// runs and nothing is loaded, and only its words, headings, lists, boxes, links, quotes, code and tables are taken
// (insert/fromHtml.ts). Pictures leave their name. Needs DOMParser, so it runs in the window.
import { safeUrl } from "../core";
import { HTML_MAX, markdownOf } from "../insert/fromHtml";
import { fileWords, pictureHere, pictureWords, type Mentions } from "./links";

export const PAGE_MOST = HTML_MAX;

const styleOf = (el: Element): string => (el.getAttribute("style") ?? "").toLowerCase();
const pathIn = (address: string): string => {
  const path = address.split(/[?#]/)[0] ?? "";
  try { return decodeURIComponent(path); } catch { return path; }
};
const nameIn = (address: string): string => pathIn(address.split(/[?#]/)[0]?.split("/").pop() ?? "");

function box(doc: Document, ticked: boolean): Element {
  const input = doc.createElement("input");
  input.setAttribute("type", "checkbox");
  if (ticked) input.setAttribute("checked", "");
  return input;
}

/** Puts words where a page has things a note cannot hold, and boxes where Evernote has its own. */
function prepare(doc: Document, seen: Mentions & { locked?: number }): void {
  for (const img of doc.body.querySelectorAll("img,picture,svg")) {
    if (img.parentElement?.closest("picture,svg")) continue;
    const pic = img.matches("img") ? img : img.querySelector("img") ?? img, src = pic.getAttribute("src") ?? "";
    // One on the web is not fetched. Its address stays, as a link.
    const url = safeUrl(src), alt = pic.getAttribute("alt")?.trim() ?? "";
    if (url && /^https?:/i.test(url)) {
      seen.pictures++;
      seen.web = (seen.web ?? 0) + 1;
      const a = doc.createElement("a");
      a.setAttribute("href", url);
      a.textContent = alt || "Picture";
      img.replaceWith(a);
    } else {
      const data = /^data:/i.test(src);
      img.replaceWith(doc.createTextNode(` ${pictureHere(seen, data ? src : pathIn(src), alt, pictureWords(alt || (data ? "" : nameIn(src))))} `));
    }
  }
  for (const media of doc.body.querySelectorAll("en-media,video,audio,object,embed,iframe")) {
    const picture = /^image\//i.test(media.getAttribute("type") ?? "");
    if (!picture) seen.files++;
    media.replaceWith(doc.createTextNode(picture ? ` ${pictureHere(seen, media.getAttribute("hash") ?? "", media.getAttribute("alt") ?? "", "(Picture)")} ` : ` ${fileWords(nameIn(media.getAttribute("src") ?? media.getAttribute("data") ?? ""))} `));
  }
  for (const locked of doc.body.querySelectorAll("en-crypt")) {
    if (seen.locked !== undefined) seen.locked++;
    locked.replaceWith(doc.createTextNode(" (Locked words, left in Evernote) "));
  }
  // Evernote's boxes: an element of its own, or a list that says in its style that it is one.
  for (const todo of doc.body.querySelectorAll("en-todo")) {
    const ticked = todo.getAttribute("checked") === "true";
    todo.replaceWith(...(todo.closest("li") ? [box(doc, ticked)] : [doc.createTextNode(`- [${ticked ? "x" : " "}] `)]), ...todo.childNodes);
  }
  for (const list of doc.body.querySelectorAll('ul[style*="--en-todo"]')) {
    for (const li of list.children) if (li.tagName === "LI" && !li.querySelector(":scope > input")) li.prepend(box(doc, /--en-checked:\s*true/.test(styleOf(li))));
  }
  // A link to another file of the same export stays a link until every title is known (links.ts).
  for (const a of doc.body.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")?.trim() ?? "", words = (a.textContent ?? "").replace(/[[\]\s]+/g, " ").trim();
    if (/^[a-z][a-z0-9+.-]*:|^[#/]/i.test(href) || !/\.(md|html?|csv)([?#].*)?$/i.test(href)) continue;
    a.replaceWith(doc.createTextNode(`[${words}](<${href.replace(/[<>\n]/g, "")}>)`));
  }
}

/** The page's title and its words, or null when there are none. */
export function pageNote(html: string, seen: Mentions): { title: string; text: string } | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.body) return null;
  prepare(doc, seen);
  return { title: doc.title.replace(/\s+/g, " ").trim(), text: markdownOf(doc.body) };
}

/** The words of an Evernote note's own page. `enml` is XML, and is read as a page, so nothing it declares is ever resolved. */
export function enmlText(enml: string, seen: Mentions & { locked: number }): string {
  const page = enml.replace(/^\s*<\?xml[^>]*>/, "").replace(/^\s*<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/i, "")
    // A page has no elements that close themselves but its own few: `<en-todo/>` would swallow all that follows.
    .replace(/<([a-z][\w-]*)(?![\w-])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)\/>/gi, (all: string, tag: string, rest: string) => (/^(br|hr|img|input|col)$/i.test(tag) ? all : `<${tag}${rest}></${tag}>`));
  const doc = new DOMParser().parseFromString(page, "text/html");
  if (!doc.body) return "";
  prepare(doc, seen);
  return markdownOf(doc.body);
}
