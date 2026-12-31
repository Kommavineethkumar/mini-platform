// What is copied from a note as it is read (the preview, an earlier version, a card). A link to a note and a tag are buttons there,
// and a browser copies no words of a button: "See Costs and #plan" was pasted as "See  and ". The marks of a list came along as words
// on lines of their own, and a box as nothing. So what is chosen is written out here as "Copy with formatting" writes a note.
import { saidOrWritten } from "../rich/said";
import { clipboardText, listHtml, type Item } from "./copyFormatted";

/** Set on a list's item for each level it stands in (markdown.tsx). */
const LEVEL_EM = 1.4;
/** What another program, or a note it is pasted in (insert/fromHtml.ts), reads, beside a class of its own. Anything else is how the page is drawn. */
const KEPT = new Set(["href", "alt", "colspan", "rowspan", "start", "open", "data-box", "data-fold", "data-title", "data-more", "data-tex", "data-tex-block", "data-mermaid", "data-lang", "data-wiki"]);
const BLOCK = "p,h1,h2,h3,h4,h5,h6,ul,ol,li,table,blockquote,pre,section,div,hr,details,figure";

/** Buttons that are words or a picture of the note. Any other is a tool beside them. */
const SAID = ".md-wiki, .md-tag, .md-foot-mark button, .rich-fold, .md-pic-open, .md-pic-small, .record-mention, .record-name, .part-name, .rt-source, .rt-n, .rec-chip";

const wordsIn = (doc: Document, words: string, wiki = false): Element => { const s = doc.createElement("span"); s.textContent = words; if (wiki) s.setAttribute("data-wiki", ""); return s; };

/** The chosen part of a drawn note as HTML of its own; null when the browser copies it as well by itself. */
export function chosenHtml(part: DocumentFragment, doc: Document = document): string | null {
  if (!part.querySelector("button, input, .md-marker, svg")) return null;
  const root = doc.createElement("div");
  root.append(part);
  for (const b of root.querySelectorAll("button")) {
    const words = b.textContent ?? "", to = b.getAttribute("data-to");
    // "Back" in a footnote leads up the page.
    if (!b.matches(SAID) || (to === null && b.matches(".md-foot *") && b.hasAttribute("aria-label"))) { b.remove(); continue; }
    const said = wordsIn(doc, words, to !== null && to === words.trim()), name = b.getAttribute("title") ?? "";
    if (b.childElementCount) said.replaceChildren(...b.childNodes);
    // A small picture has its name on the button alone.
    for (const img of said.querySelectorAll("img")) if (!img.getAttribute("alt")) img.setAttribute("alt", name);
    b.replaceWith(said);
  }
  for (const box of root.querySelectorAll(".rich-box")) {
    const title = box.querySelector(".rich-title")?.textContent?.trim(), head = box.querySelector(".rich-head");
    if (title) box.setAttribute("data-title", title);
    if (box.matches(".folds")) box.setAttribute("data-fold", box.matches(".closed") ? "-" : "+");
    if (head) { const p = doc.createElement("p"), strong = doc.createElement("strong"); strong.textContent = title || (head.textContent ?? "").trim(); p.append(strong); head.replaceWith(p); }
  }
  // A formula and a diagram as they were written, in letters any program shows.
  for (const el of root.querySelectorAll("[data-tex]")) {
    const tex = el.getAttribute("data-tex") ?? "", said = wordsIn(doc, saidOrWritten(tex));
    if (!el.matches(".rich-math-block")) { el.replaceChildren(...said.childNodes); continue; }
    const p = doc.createElement("p");
    said.setAttribute("data-tex-block", tex);
    p.append(said);
    el.replaceWith(p);
  }
  for (const el of root.querySelectorAll("[data-mermaid]")) { const pre = doc.createElement("pre"); pre.textContent = el.getAttribute("data-mermaid"); el.replaceChildren(pre); }
  for (const el of root.querySelectorAll("svg, .sr-only, .rich-tool, [aria-hidden=true]:not(.md-marker)")) el.remove();
  for (const img of root.querySelectorAll("img")) if (!/^(?:data:image\/|https?:)/.test(img.getAttribute("src") ?? "")) { const em = doc.createElement("em"); em.textContent = `[Picture: ${img.getAttribute("alt")?.trim() || "no name"}]`; img.replaceWith(em); }
  // Items chosen in one list come without it.
  const loose = [...root.children].filter((c) => c.tagName === "LI");
  if (loose[0]) { const list = doc.createElement("ul"); list.className = "md-list"; loose[0].before(list); list.append(...loose); }
  for (const list of root.querySelectorAll(".md-list")) {
    const items: Item[] = [...list.children].map((li) => {
      const marker = li.querySelector(":scope > .md-marker"), number = Number.parseInt(marker?.textContent ?? "", 10), task = li.matches(".md-task");
      marker?.remove();
      for (const input of li.querySelectorAll("input")) input.remove();
      for (const label of li.querySelectorAll("label")) label.replaceWith(...label.childNodes);
      bare(li);
      return { level: Math.round(Number.parseFloat((li as HTMLElement).style?.marginInlineStart || "0") / LEVEL_EM) || 0, number: task || !Number.isFinite(number) ? null : number, html: `${task ? (li.matches(".done") ? "☑ " : "☐ ") : ""}${li.innerHTML.trim()}` };
    });
    // A part that begins further in than it goes on is still one list.
    const least = Math.min(...items.map((it) => it.level)), lead = items.slice(0, items.findIndex((it) => it.level === least)), more = Math.min(...lead.map((it) => it.level)) - least;
    for (const it of lead) it.level -= more;
    const made = doc.createElement("div");
    made.innerHTML = listHtml(items);
    list.replaceWith(...made.childNodes);
  }
  for (const el of root.querySelectorAll(".md-marker, input")) el.remove();
  bare(root);
  if (!root.querySelector(BLOCK)) return `<span>${root.innerHTML}</span>`;
  // The page itself, chosen whole, is no part of it.
  const only = root.children.length === 1 && root.firstElementChild?.matches(".md") ? root.firstElementChild : root;
  return only.innerHTML;
}

function bare(root: Element): void {
  for (const el of root.querySelectorAll("*")) for (const { name, value } of [...el.attributes]) {
    if (name === "class") { const own = value.split(/\s+/).filter((c) => !c.startsWith("md-")).join(" "); if (own) el.className = own; else el.removeAttribute(name); continue; }
    if (KEPT.has(name) || (name === "src" && /^(?:data:image\/|https?:)/.test(value))) continue;
    if (name === "style") { const side = /text-align:\s*(center|right)/.exec(value)?.[0]; if (side) { el.setAttribute("style", side); continue; } }
    el.removeAttribute(name);
  }
}

/** What is chosen of a drawn note, or null when that is not where the selection is. */
function chosen(): DocumentFragment | null {
  const picked = window.getSelection();
  if (!picked || picked.isCollapsed || !picked.rangeCount) return null;
  const range = picked.getRangeAt(0), at = range.commonAncestorContainer, inside = (at.nodeType === 1 ? at as Element : at.parentElement)?.closest(".preview, .md");
  if (inside) return range.cloneContents();
  // Everything was chosen with the keyboard in the note's page: the page is meant, not the controls around it.
  const page = document.activeElement?.closest(".preview");
  if (!page || !at.contains(page) || !range.intersectsNode(page)) return null;
  const whole = document.createRange();
  whole.selectNodeContents(page);
  return whole.cloneContents();
}

/** Copying from a drawn note takes all its words, for as long as this runs. */
export function copyWhatIsRead(): () => void {
  const onCopy = (e: ClipboardEvent) => {
    if (e.defaultPrevented || !e.clipboardData || (e.target as Element | null)?.closest?.("input, textarea")) return;
    const part = chosen(), html = part && chosenHtml(part);
    if (!html) return;
    e.clipboardData.setData("text/html", html);
    e.clipboardData.setData("text/plain", clipboardText(html));
    e.preventDefault();
  };
  document.addEventListener("copy", onCopy);
  return () => document.removeEventListener("copy", onCopy);
}
