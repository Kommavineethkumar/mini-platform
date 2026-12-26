// Boxes, formulas and diagrams as text for a file: a web page and paper show them drawn; a mail or a document they are pasted
// into takes only what those keep, a quote with its name in bold, a formula in ordinary letters and a diagram as a picture. Pure.
import { BOX_KINDS, boxName, boxSays, boxTitle, type BoxHead } from "./box";
import { columnsCss } from "../columns/html";
import { drawDiagram } from "./diagram";
import { CannotDraw, esc, markup } from "./el";
import { mathOf } from "./mathml";
import { saidOrWritten } from "./said";
import { readTex } from "./tex";

export interface Mail {
  /** Diagrams as pictures, by their text (raster.ts). One that is not among them is written out in words. */
  pictures?: ReadonlyMap<string, { data: string; w: number; h: number }>;
  /** How the lines inside a box are written there. */
  blocks?: (markdown: string) => string;
}

const why = (what: string, reason: string, text: string): string => `<figure class="written"><pre><code>${esc(text)}</code></pre><figcaption>This ${what} can’t be drawn. ${esc(reason)}</figcaption></figure>`;
const drawn = (draw: () => string, what: string, text: string): string => { try { return draw(); } catch (e) { if (e instanceof CannotDraw) return why(what, e.message, text); throw e; } };

export function formulaHtml(tex: string, block: boolean, mail?: Mail): string {
  if (mail) {
    if (block) { try { readTex(tex); } catch (e) { if (e instanceof CannotDraw) return why("formula", e.message, tex); throw e; } }
    // What was written goes along unseen, so it comes back as a formula where it is pasted into a note.
    const said = saidOrWritten(tex, true);
    return block ? `<p style="text-align:center"><span data-tex-block="${esc(tex)}">${said}</span></p>` : `<span data-tex="${esc(tex)}">${said}</span>`;
  }
  if (block) return drawn(() => `<div class="formula">${markup(mathOf(tex, true, true))}</div>`, "formula", tex);
  try { return markup(mathOf(tex, false, true)); } catch (e) { if (e instanceof CannotDraw) return `<code title="${esc(`This formula can’t be drawn. ${e.message}`)}">$${esc(tex)}$</code>`; throw e; }
}

export function diagramHtml(source: string, mail?: Mail): string {
  if (!mail) return drawn(() => { const d = drawDiagram(source); return `<figure class="diagram" data-mermaid="${esc(source)}">${markup(d.svg)}${d.left ? `<figcaption>${esc(d.left)}</figcaption>` : ""}</figure>`; }, "diagram", source);
  return drawn(() => {
    const d = drawDiagram(source), picture = mail.pictures?.get(source), says = d.says.join(" ");
    return picture ? `<p><img src="${esc(picture.data)}" width="${picture.w}" height="${picture.h}" alt="${esc(`${d.kind}. ${says}`)}" data-mermaid="${esc(source)}"></p>`
      : `<p data-mermaid="${esc(source)}"><strong>${esc(d.kind)}.</strong> ${esc(says)}</p>`;
  }, "diagram", source);
}

/** Its colours on white and on black, for a page that has none of Mini's. */
const INKS: Record<string, [light: string, dark: string]> = { note: ["#1d55c4", "#8fb0ff"], tip: ["#0b6478", "#4fd3e8"], important: ["#5b3fc4", "#b3a2fb"], question: ["#8d1a99", "#eb92f7"], done: ["#126333", "#6ee79a"], warning: ["#7f5300", "#f2c14e"], danger: ["#a62027", "#ff8a85"] }; // style-ok: the exported page stands alone, without Mini's tokens

const mark = (look: string): string => { const k = BOX_KINDS.find((b) => b.id === look); return k ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${k.draw.map((d) => `<path d="${d}"/>`).join("")}</svg>` : ""; };

export function boxHtml(head: BoxHead, title: string, body: string, mail?: Mail): string {
  if (mail) {
    const ink = INKS[head.look]?.[0] ?? "#555555", says = head.look === "details" ? title || esc(boxTitle(head)) : title ? `${esc(boxName(head))}: ${title}` : esc(boxSays(head)); // style-ok: a mail has none of Mini's tokens
    return `<blockquote data-box="${esc(head.word)}" data-fold="${head.fold}" data-title="${esc(head.title)}" style="margin:0 0 1em;padding:.2em 0 .2em 1em;border-left:3px solid ${head.look === "details" ? "#bbbbbb" : ink}"><p><strong style="color:${head.look === "details" ? "inherit" : ink}">${says}</strong></p>${body}</blockquote>`; // style-ok: a mail has none of Mini's tokens
  }
  // What it is written with goes along, for a note it is pasted into.
  const says = `${mark(head.look)}<span>${title || esc(boxTitle(head))}</span>`, cls = `box ${head.look}`, data = ` data-box="${esc(head.word)}" data-fold="${head.fold}" data-title="${esc(head.title)}"`;
  if (head.fold) return `<details class="${cls}"${head.fold === "+" ? " open" : ""}${data}><summary>${says}</summary>\n${body}\n</details>`;
  return `<section class="${cls}"${data} aria-label="${esc(boxName(head))}"><p class="box-title">${says}</p>\n${body}\n</section>`;
}
/** On paper nothing can be pressed: every part is open. What a note says is escaped, so no words of its own are met here. */
export const opened = (html: string): string => html.replace(/<details class="box ([a-z]+)" data/g, '<details class="box $1" open data');

const tints = (dark: boolean): string => Object.entries(INKS).map(([k, c]) => `.box.${k}{--ink:${c[dark ? 1 : 0]}}`).join("");
/** The look of what is in `html`: a page without any of this gets nothing more. */
export function richCss(html: string, on: "page" | "paper"): string {
  const css: string[] = [columnsCss(html, on)], paper = on === "paper";
  if (html.includes('class="box ')) css.push(
    `.box{--ink:${paper ? "#444" : "CanvasText"};margin:0 0 1em;padding:.65em .9em;border-radius:10px;background:color-mix(in srgb,var(--ink) 9%,transparent);border:1px solid color-mix(in srgb,var(--ink) 28%,transparent)}${paper ? ".box{break-inside:avoid}" : ""}`, // style-ok: the exported page stands alone, without Mini's tokens
    tints(false), paper ? "" : `@media(prefers-color-scheme:dark){${tints(true)}}`,
    ".box>:last-child{margin-bottom:0}.box>.box-title,.box>summary{margin:0 0 .4em;font-weight:650;color:var(--ink)}.box>.box-title:last-child,.box:not([open])>summary{margin-bottom:0}.box-title>svg,summary>svg{vertical-align:-.16em;margin-inline-end:.45em}.box>summary{cursor:pointer}", // style-ok: the exported page stands alone, without Mini's tokens
    ".box.details{padding:0;border:0;background:none;border-radius:0}.box.details[open]>:not(summary){margin-inline-start:1.1em}", paper ? ".box>summary{list-style:none}.box>summary::-webkit-details-marker{display:none}" : "", // style-ok: the exported page stands alone, without Mini's tokens
  );
  if (html.includes('class="formula"')) css.push(".formula{margin:0 0 1em;overflow-x:auto;font-size:1.1em}"); // style-ok: the exported page stands alone, without Mini's tokens
  if (html.includes('class="diagram"') || html.includes('class="written"')) css.push(`figure{margin:0 0 1em}figure>pre{margin:0}figcaption{font-size:.85em;opacity:.8;margin-top:.3em}.diagram{overflow-x:auto${paper ? ";break-inside:avoid" : ""}}.diagram>svg{display:block;margin:0 auto${paper ? ";min-width:0!important;max-height:230mm" : ""}}`); // style-ok: the exported page stands alone, without Mini's tokens
  return css.join("");
}
