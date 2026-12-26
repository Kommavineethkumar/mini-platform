// Boxes, folding parts, formulas and diagrams in what was copied from a page: from Notes itself (rich/html.ts), GitHub, Obsidian,
// Wikipedia, and pages that set formulas with KaTeX or MathJax, which keep what was written in them. Only read, never run.
import { boxHead } from "./box";

export type Found = { k: "box"; word: string; fold: string; title: string; body: Element[] } | { k: "text"; text: string };

const lines = (s: string | null | undefined): string => (s ?? "").replace(/\r\n?/g, "\n").trim();
const writtenIn = (el: Element): string => lines(el.querySelector('annotation[encoding="application/x-tex"], annotation[encoding="TeX"]')?.textContent).replace(/^\{\\(?:displaystyle|textstyle) ?([\s\S]*)\}$/, "$1").trim();
const blockMath = (el: Element): boolean => el.matches('.katex-display, math[display="block"], [data-tex-block], .mwe-math-element-block, mjx-container[display="true"]');

/** What was written in the formula `el` is, or null when it is none, or does not say. */
export function formulaIn(el: Element): string | null {
  const own = el.getAttribute("data-tex");
  if (own !== null) return lines(own) || null;
  if (!el.matches("math, .katex, .mwe-math-element, mjx-container, .MathJax")) return null;
  return writtenIn(el) || lines(el.querySelector("math")?.getAttribute("alttext") ?? el.getAttribute("alttext")) || null;
}

/** The language a page says its code is in. */
export function langOf(pre: Element): string {
  const said = [pre, pre.querySelector("code")].map((e) => /(?:^|\s)(?:lang(?:uage)?-|highlight-source-)([\w+#.-]{1,20})/.exec(`${e?.className ?? ""}`)?.[1] ?? e?.getAttribute("data-lang")).find(Boolean) ?? "";
  return /^(?:plaintext|text|none|plain)$/i.test(said) ? "" : said;
}

const FOREIGN: Record<string, string> = { alert: "warning", secondary: "note", primary: "note", success: "done", error: "danger", caution: "danger" };
/** One of these blocks, when `el` is all of it; null for anything else. */
export function richIn(el: Element): Found | null {
  if (!el.matches("[data-box], [data-tex-block], [data-mermaid], .markdown-alert, .callout[data-callout], .admonition, details, .katex-display, math[display], .mwe-math-element-block, mjx-container[display], pre")) {
    // A paragraph that only holds one of them.
    const only = el.matches("p, div") && el.childElementCount === 1 ? el.firstElementChild : null, inside = only && only.matches("[data-tex-block], [data-mermaid], .katex-display, math[display]") && lines(el.textContent) === lines(only.textContent) ? only : null;
    return inside ? richIn(inside) : null;
  }
  const kids = [...el.children], own = el.getAttribute("data-box");
  if (own === "columns") {
    // A rule between one and the next is how a note writes them.
    const cols = [...el.querySelectorAll(":scope > .col, :scope > tr > td, :scope > tbody > tr > td")], more = /^[\d:]{1,20}$/.exec(el.getAttribute("data-more") ?? "")?.[0];
    return { k: "box", word: `columns${more ? `|${more}` : ""}`, fold: "", title: "", body: cols.flatMap((c, i) => { const div = el.ownerDocument.createElement("div"); div.append(...(c.cloneNode(true) as Element).childNodes); return i ? [rule(el), div] : [div]; }) };
  }
  if (own !== null) {
    const head = boxHead(`[!${own}]${el.getAttribute("data-fold") ?? ""}`);
    if (head) return { k: "box", word: own, fold: el.getAttribute("data-fold") ?? "", title: lines(el.getAttribute("data-title")), body: held(el, kids[0]) };
  }
  const source = el.getAttribute("data-mermaid") ?? (el.matches("pre") && (langOf(el) === "mermaid" || el.matches(".mermaid")) ? el.textContent : null);
  if (source !== null) { const text = (source ?? "").replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, ""); return { k: "text", text: text && `\`\`\`mermaid\n${text}\n\`\`\`` }; }
  if (el.matches("pre")) return null;
  if (blockMath(el)) {
    const tex = lines(el.getAttribute("data-tex-block")) || writtenIn(el);
    return tex ? { k: "text", text: `$$\n${tex.replace(/\n\s*\n/g, "\n")}\n$$` } : null;
  }
  if (el.matches("details")) {
    const top = kids.find((k) => k.tagName === "SUMMARY"), said = /\bbox ([a-z]+)\b/.exec(el.className)?.[1];
    return { k: "box", word: said ?? "details", fold: el.hasAttribute("open") ? "+" : "-", title: lines(top?.textContent).replace(/\s+/g, " ") || "Details", body: held(el, top) };
  }
  const title = el.querySelector(":scope > .markdown-alert-title, :scope > .callout-title, :scope > .admonition-title, :scope > .admonition-heading"), named = el.getAttribute("data-callout") ?? /(?:markdown-alert|admonition|alert--)[-\s]*(note|tip|info|important|warning|caution|danger|success|question|example|secondary|hint)\b/.exec(el.className.replace(/markdown-alert(?=\s)|\badmonition(?=\s)/, "$& "))?.[1];
  if (!named) return null;
  const says = lines(title?.textContent).replace(/\s+/g, " "), word = named.toLowerCase();
  return { k: "box", word: FOREIGN[word] ?? word, fold: "", title: says.toLowerCase() === word ? "" : says, body: held(el, title) };
}
const rule = (el: Element): Element => { const box = el.ownerDocument.createElement("div"); box.append(el.ownerDocument.createElement("hr")); return box; };
/** Everything of `el` but its title, words that stand loose in it too. */
function held(el: Element, title: Element | null | undefined): Element[] {
  const rest = el.cloneNode(true) as Element, at = title ? [...el.children].indexOf(title) : -1;
  if (at >= 0) rest.children[at]?.remove();
  const body = el.ownerDocument.createElement("div");
  body.append(...rest.childNodes);
  return [body];
}
