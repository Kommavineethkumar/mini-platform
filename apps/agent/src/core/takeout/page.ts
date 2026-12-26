// A document as a web page that stands alone: one file with its look in it, nothing to fetch and nothing that runs (its own policy
// says so too). The same words are kept once more as data, so Mini can bring the chat back (readBack.ts): only what is on the page.
// Also the plainer HTML that goes on the clipboard. Pure.
import type { ChatDoc, DocTurn } from "./document";
import { messagesWord, timeWords } from "./document";
import { type Look, PAPER, SHEET, styleSheet, SANS } from "./styles";
import { readChart } from "../pieces/chart";
import { chartSvg, type Paints, SERIES_DARK, SERIES_LIGHT } from "../pieces/draw";
import { type DrawChart, type DrawMath, escapeHtml, HIDDEN_MARK, typedHtml, wordsHtml } from "./words";

export interface PageHow { look: Look; times?: boolean; math?: DrawMath; /** What the agent did is unfolded: paper has nothing to press. */ open?: boolean }

/** The colours of a chart on a page of this look. */
export const chartPaints = (look: Look): Paints => ({ paper: look.card || look.page[0], ink: look.ink, soft: look.soft, grid: look.hair, accent: look.accent, rest: look.soft, series: look.id === "night" ? SERIES_DARK : SERIES_LIGHT, font: SANS });
const chartIn = (look: Look): DrawChart => (code) => {
  const { chart } = readChart(code, true);
  return chart ? `<figure class="chart">${chartSvg(chart, chart.type, { width: look.id === "bubbles" ? 420 : 560, height: 240 }, chartPaints(look), { heading: true }).svg}</figure>` : undefined;
};
const words = (t: Pick<DocTurn, "who" | "text">, math?: DrawMath, look?: Look): string => (t.who === "you" ? typedHtml(t.text) : wordsHtml(t.text, math, look && chartIn(look)));
const says = (s: string): string => escapeHtml(s).replaceAll(HIDDEN_MARK, '<span class="hid">hidden</span>');
/** One source as the person reads it, without the paragraph around it. */
const source = (md: string): string => wordsHtml(md).replace(/^<p>|<\/p>$/g, "");

function turnHtml(t: DocTurn, how: PageHow): string {
  const at = how.times && t.at ? `<time datetime="${new Date(t.at).toISOString()}">${escapeHtml(timeWords(t.at))}</time>` : "";
  return [
    `<section class="turn ${t.who}"><h2 class="who">${says(t.name)}${at}</h2>`,
    t.steps.length ? `<details class="did"${how.open ? " open" : ""}><summary>${t.steps.length === 1 ? "1 step" : `${t.steps.length} steps`}</summary><ol>${t.steps.map((s) => `<li>${says(s.text)}</li>`).join("")}</ol></details>` : "",
    t.text ? `<div class="words">${words(t, how.math, how.look)}</div>` : "",
    t.attached.length ? `<p class="kept">Attached: ${says(t.attached.join(", "))}</p>` : "",
    t.sources.length ? `<div class="from"><b>Sources</b><ol>${t.sources.map((s) => `<li>${source(s)}</li>`).join("")}</ol></div>` : "",
    "</section>",
  ].join("");
}

/** The document's own part of the page. `most`: only its first turns, for a preview of a long one. */
export function documentHtml(doc: ChatDoc, how: PageHow, most = Number.POSITIVE_INFINITY): string {
  const about = [doc.day, messagesWord(doc.turns.length)].filter(Boolean).join(" · ");
  return `<div class="mini-chat s-${how.look.id}"><main><header class="top"><h1>${says(doc.title)}</h1><p class="when">${escapeHtml(about)}</p></header>${doc.turns.slice(0, most).map((t) => turnHtml(t, how)).join("\n")}<footer class="foot">Saved from Mini</footer></main></div>`;
}

export const DATA_ID = "mini-chat";
/** What Mini reads back, in the shape its "Export all chats" uses. `key` tells this very selection of the chat from another one. */
export function documentData(doc: ChatDoc, key: string): Record<string, unknown> {
  const date = (at: number | undefined) => (at && Number.isFinite(at) ? { created_at: new Date(at).toISOString() } : {});
  return {
    mini: 1, uuid: key, name: doc.title, ...date(doc.startedAt), ...(Number.isFinite(doc.lastAt) ? { updated_at: new Date(doc.lastAt).toISOString() } : {}),
    chat_messages: doc.turns.filter((t) => t.text).map((t) => ({ sender: t.who === "you" ? "human" : "assistant", text: t.text, ...date(t.at) })),
  };
}

/** The whole file. */
export function pageFile(doc: ChatDoc, how: PageHow, key: string): string {
  // "<" never stands in the data as itself, so nothing said in the chat can end the element it is kept in.
  const data = JSON.stringify(documentData(doc, key)).replace(/</g, "\\u003c");
  return [
    "<!doctype html>", '<html lang="">', "<head>", '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
    '<meta name="robots" content="noindex">', '<meta name="referrer" content="no-referrer">', '<meta name="generator" content="Mini">', `<meta name="theme-color" content="${how.look.page[0]}">`,
    `<title>${escapeHtml(doc.title)}</title>`, `<style>html,body{margin:0;height:100%}${styleSheet(how.look)}${SHEET(how.look)}${PAPER(how.look)}</style>`, "</head>",
    "<body>", documentHtml(doc, how), `<script type="application/json" id="${DATA_ID}">${data}</script>`, "</body>", "</html>", "",
  ].join("\n");
}

/** The document for a mail or a word processor: headings, lists, links and tables, with no look of its own but the table's lines. */
export function clipboardPage(doc: ChatDoc, o: { times?: boolean; math?: DrawMath } = {}): string {
  const one = (t: DocTurn): string => [
    doc.turns.length > 1 ? `<p><strong>${says(t.name)}</strong>${o.times && t.at ? ` ${escapeHtml(timeWords(t.at))}` : ""}</p>` : "",
    t.steps.length ? `<ul>${t.steps.map((s) => `<li>${says(s.text)}</li>`).join("")}</ul>` : "", words(t, o.math),
    t.attached.length ? `<p><em>Attached: ${says(t.attached.join(", "))}</em></p>` : "",
    t.sources.length ? `<p><strong>Sources</strong></p><ol>${t.sources.map((s) => `<li>${source(s)}</li>`).join("")}</ol>` : "",
  ].join("");
  const html = `${doc.turns.length > 1 ? `<h1>${says(doc.title)}</h1>` : ""}${doc.turns.map(one).join("")}`;
  // Programs that take formatted text know no classes: what the look would have said is said by the elements themselves.
  return html.replaceAll('<span class="hid">hidden</span>', escapeHtml(HIDDEN_MARK)).replaceAll("<table>", '<table border="1" cellpadding="6" style="border-collapse:collapse">')
    .replace(/<li class="task[^"]*"><span class="box">(.)<\/span><div>([\s\S]*?)<\/div><\/li>/g, "<li>$1 $2</li>");
}
