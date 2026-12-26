// The turned note (turn.ts) as each way out writes it: a Markdown file, a web page or paper, formatted text for the clipboard,
// and an organisation's page. Pure: whoever draws the Markdown hands in how, so every way keeps the look it has.
import { inlineHtml } from "../portable";
import { PLACES, type Mark, type Turned } from "./turn";

export const NOTES_HEAD = "Notes", LIST_HEAD = "References";

/** The body with each mark written by `write`. `after` is what stands right before it. */
const filled = (t: Turned, write: (m: Mark, before: string) => string, body = t.body): string =>
  body.replace(PLACES, (_, i: string, at: number, all: string) => { const m = t.marks[Number(i)]; return m ? write(m, all.slice(Math.max(0, at - 2100), at)) : ""; });

/** An address goes on until a space, so a mark right after one would become a part of it. */
const gap = (before: string): string => (/https?:\/\/\S*$/i.test(before) ? " " : "");
const listed = (t: Turned): string => (t.references.length || t.beside ? `\n\n## ${LIST_HEAD}\n\n${[t.references.map((l) => `- ${l}`).join("\n"), t.beside].filter(Boolean).join("\n\n")}` : "");

/** Markdown with footnotes as GitHub, Obsidian and Pandoc read them. */
export function markdownOf(t: Turned): string {
  // A label the note still has in its text (one that points nowhere) is not to be taken for one of these.
  const label = new Set([...t.body.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1]))), s = t.notes.some((_, i) => label.has(i + 1)) ? "s" : "";
  const body = filled(t, (m, before) => ("said" in m ? ` ${m.said}` : `${gap(before)}${m.notes.map((n) => `[^${s}${n}]`).join("")}`));
  return `${body}${listed(t)}${t.notes.length ? `\n\n${t.notes.map((n, i) => `[^${s}${i + 1}]: ${n}`).join("\n")}` : ""}`;
}

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const raised = (n: number): string => [...String(n)].map((d) => RAISED[Number(d)]).join("");
/** Markdown for a reader that knows no footnotes (the Portal's pages): the numbers are raised figures, and the notes a list. */
export function pageMarkdown(t: Turned): string {
  const body = filled(t, (m, before) => ("said" in m ? ` ${m.said}` : `${gap(before)}${m.notes.map(raised).join("\u2009")}`));
  return `${body}${listed(t)}${t.notes.length ? `\n\n## ${NOTES_HEAD}\n\n${t.notes.map((n, i) => `${i + 1}. ${n}`).join("\n")}` : ""}`;
}

const escaped = (s: string): string => s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
const RTL = /[\u0590-\u08FF\uFB1D-\uFDCF\uFDF0-\uFDFF\uFE70-\uFEFC]/;
/** With Arabic or Hebrew in the note each block reads from its own side, so a mark stands where its sentence ends. */
const sided = (t: Turned, html: string): string => (RTL.test(t.body) || t.notes.some((n) => RTL.test(n)) || t.references.some((n) => RTL.test(n)) ? html.replace(/<(p|h[1-6]|li|blockquote|t[dh])(?=[ >])/g, '<$1 dir="auto"') : html);

/**
 * The note as HTML. `draw` turns Markdown into HTML (portable.ts, or the clipboard's own). `linked`: a press on a number goes to
 * its note and back, for a page that stands alone; pasted elsewhere such a link would lead nowhere.
 */
export function htmlOf(t: Turned, draw: (markdown: string) => string, linked = false): string {
  const number = (n: number, first: boolean) => (linked ? `<a href="#note-${n}"${first ? ` id="mark-${n}"` : ""} aria-label="Note ${n}">${n}</a>` : String(n));
  const body = filled(t, (m) => ("said" in m ? ` <span class="cited">${escaped(m.said)}</span>` : `<sup class="cited">${m.notes.map((n) => number(n, m.first.includes(n))).join(", ")}</sup>`), draw(t.body));
  const notes = t.notes.map((n, i) => `<li${linked ? ` id="note-${i + 1}"` : ""}>${inlineHtml(n)}${linked ? ` <a href="#mark-${i + 1}" aria-label="Back to the text">↩\uFE0E</a>` : ""}</li>`).join("\n");
  return sided(t, [
    body,
    t.references.length || t.beside ? `<h2>${LIST_HEAD}</h2>` : "",
    t.references.length ? `<ul class="references">\n${t.references.map((r) => `<li>${inlineHtml(r)}</li>`).join("\n")}\n</ul>` : "",
    t.beside ? draw(t.beside) : "",
    notes ? `<h2>${NOTES_HEAD}</h2>\n<ol class="endnotes">\n${notes}\n</ol>` : "",
  ].filter(Boolean).join("\n"));
}

/** The same as HTML that says its words alone, for the clipboard's plain text: "[1]" in the text and before its note. */
export function wordsHtml(t: Turned, draw: (markdown: string) => string): string {
  const body = filled(t, (m, before) => escaped("said" in m ? ` ${m.said}` : `${gap(before.replace(/<[^>]*>/g, ""))}${m.notes.map((n) => `[${n}]`).join("")}`), draw(t.body));
  return [
    body,
    t.references.length || t.beside ? `<h2>${LIST_HEAD}</h2>` : "",
    ...t.references.map((r) => `<p>${inlineHtml(r)}</p>`),
    t.beside ? draw(t.beside) : "",
    t.notes.length ? `<h2>${NOTES_HEAD}</h2>` : "",
    ...t.notes.map((n, i) => `<p>[${i + 1}] ${inlineHtml(n)}</p>`),
  ].filter(Boolean).join("\n");
}

/** What a page with notes adds to the look it has. */
export const NOTES_CSS = "sup.cited{font-size:.72em;line-height:0;vertical-align:super}sup.cited a{text-decoration:none}.endnotes,.references{font-size:.9em}.endnotes li,.references li{margin:.3em 0;overflow-wrap:anywhere}.references{list-style:none;padding-inline-start:1.4em}.references li{text-indent:-1.4em}"; // style-ok: the exported page stands alone, without Mini's tokens
