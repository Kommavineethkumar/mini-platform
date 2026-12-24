// Code help (Labs, `labsCode`): what a language program says about a name, as elements. It is another program's text about code
// from anywhere: types go in as text with the Editor's own colours, and the rest through the Editor's Markdown (markdown.ts),
// which makes no HTML of anything and a link only of http, https and mailto addresses, opened by the Editor's own rule.
import { render } from "preact";
import { highlightTree } from "@lezer/highlight";
import type { Language, LanguageSupport } from "@codemirror/language";
import { highlight } from "../cm";
import { loadLang } from "../lang";
import { renderMarkdown } from "../markdown";
import type { Lang } from "../paths";
import type { Hover } from "./types";

type Part = Hover["parts"][number];
const LONGEST = 12_000;
const cut = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text);
const LANGS: Record<string, Lang> = { typescript: "typescript", ts: "typescript", typescriptreact: "tsx", tsx: "tsx", javascript: "javascript", js: "javascript", javascriptreact: "jsx", jsx: "jsx", rust: "rust", rs: "rust", json: "json", css: "css", html: "html" };

/** `text` in `el`, with colours once the language has loaded. */
export function codeInto(el: HTMLElement, text: string, lang: string, onDrawn?: () => void): void {
  el.textContent = text;
  const known = LANGS[lang.toLowerCase()];
  if (!known) return;
  void loadLang(known).then((ext) => {
    const language: Language | undefined = (ext as LanguageSupport | null)?.language;
    if (!language) return;
    const pieces: Node[] = [];
    let at = 0;
    highlightTree(language.parser.parse(text), highlight, (from, to, cls) => {
      if (from > at) pieces.push(document.createTextNode(text.slice(at, from)));
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text.slice(from, to);
      pieces.push(span);
      at = to;
    });
    pieces.push(document.createTextNode(text.slice(at)));
    el.replaceChildren(...pieces);
    onDrawn?.();
  }, () => { /* plain text is fine */ });
}

/** The parts in a box; `destroy` lets go of what Preact drew. */
export function docsBox(parts: readonly Part[], cls: string, onLink: (href: string) => void, onDrawn?: () => void): { dom: HTMLElement; destroy(): void } {
  const dom = document.createElement("div"), drawn: HTMLElement[] = [];
  dom.className = cls;
  for (const part of parts) {
    if (part.kind === "code") {
      const pre = dom.appendChild(document.createElement("pre"));
      pre.className = "ed-code-type";
      codeInto(pre, cut(part.text), part.lang, onDrawn);
    } else {
      const box = dom.appendChild(document.createElement("div"));
      box.className = "md ed-code-words";
      if (part.kind === "text") { const p = box.appendChild(document.createElement("p")); p.className = "ed-code-plain"; p.textContent = cut(part.text); }
      else { render(renderMarkdown(cut(part.text), { onLink }), box); drawn.push(box); }
    }
  }
  return { dom, destroy: () => { for (const box of drawn) render(null, box); } };
}
