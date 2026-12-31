// Excerpts leave the Reader (Labs, `labsStudy`): one card, a PDF's study or a set gathered from several PDFs, as a note, as
// context for the Agent, as stickies on a board, or as Markdown to paste. Every quote keeps where it came from, so Notes and the Agent can open the PDF
// at it again (docs/design/sources.md). Nothing is saved here: a note goes through Notes' own capture sheet, where the person
// presses Save, and the Agent's question is a draft they send. Pure: the view sends what these build.
import { toCsv } from "@mini/bring/csv";
import { localDay } from "@mini/sdk/days";
import { boardQuote, parseSource, type BoardNote, type BoardPutInput, type SessionCardsSend, type SourceRef } from "@mini/sdk";
import { NOTES_APP, passageSource, textWithWeb } from "../notesHandoff";
import { mapOrder, oneLine, studyMap, type Excerpt, type MapBranch } from "./model";

/** One PDF's excerpts as they are to be sent: under its chapters, in reading order. */
export interface ShareDoc { title: string; path: string; chapters: { title: string; excerpts: Excerpt[] }[]; /** The address on the web it came from, when known. */ web?: string }

export const SHARE_LIMITS = {
  /** Notes takes a selection of quotes this long, and a whole text this long (its capture.ts); a little is left for its citation. */
  quotes: 20_000, note: 95_000,
  /** The Agent takes this many attachments, each this long (its launch.ts). */
  attachments: 6, attachment: 38_000,
} as const;

const flat = (branches: readonly MapBranch[]): ShareDoc["chapters"] => branches.map((b) => ({ title: b.title, excerpts: mapOrder([b]) }));
/** What "This PDF" sends: the panel's own map, in the order it shows. */
export const mapDoc = (d: { title: string; path: string }, branches: readonly MapBranch[]): ShareDoc => ({ title: d.title, path: d.path, chapters: flat(branches) });
/** Some of a PDF's excerpts, where the PDF is not open to say what its chapters are: under the chapter each was kept with. */
export const shareDoc = (d: { title: string; path: string }, excerpts: readonly Excerpt[]): ShareDoc => mapDoc(d, studyMap({ excerpts: [...excerpts] }, []));

const all = (d: ShareDoc): Excerpt[] => d.chapters.flatMap((c) => c.excerpts);
export const countOf = (docs: readonly ShareDoc[]): number => docs.reduce((n, d) => n + all(d).length, 0);
export const excerptWords = (n: number): string => `${n} ${n === 1 ? "excerpt" : "excerpts"}`;

/** The title as a citation shows it: one line, with no bracket that would read as a link. */
const plainTitle = (t: string): string => oneLine(t).replace(/\[/g, "(").replace(/\]/g, ")");
/** The line Notes writes under a quote from a PDF (its capture.ts `docCitation`), which it reads back to open the passage. */
export const sourceLine = (d: { title: string; path: string; web?: string }, page: number): string => {
  const title = plainTitle(d.title);
  return `> — Source: ${[title && title !== d.path ? title : "", d.web ?? "", `${d.path}, page ${page}`, "via Reader"].filter(Boolean).join(" · ")}`;
};
/** The passage as one quote. Words that would read as a source line are put in quotation marks, so a PDF cannot forge one. */
const quoteLine = (q: string): string => { const s = oneLine(q); return `> ${/^[—–-]+\s*source:/i.test(s) ? `“${s}”` : s}`; };
const headingText = (t: string): string => oneLine(t).replace(/^#+\s*/, "");

/** The person's own words, then the passage. */
const cardText = (e: Excerpt): string => [e.note, quoteLine(e.quote)].filter(Boolean).join("\n\n");

/**
 * Excerpts as Markdown, stopping before the one that would pass `max`; `left` says how many that leaves out. `under` writes the
 * line below each quote. A PDF gets its own heading only when there are several.
 */
function markdown(docs: readonly ShareDoc[], under: (d: ShareDoc, e: Excerpt) => string, max: number, several = docs.length > 1): { text: string; count: number; left: number } {
  const out: string[] = [];
  let len = 0, count = 0, left = 0;
  for (const d of docs) {
    let waiting = several ? [`## ${headingText(d.title) || d.path}`] : [];
    for (const c of d.chapters) {
      const named = headingText(c.title);
      if (named) waiting = [...waiting.filter((w) => !w.startsWith(several ? "### " : "## ")), `${several ? "###" : "##"} ${named}`];
      for (const e of c.excerpts) {
        const parts = [...waiting, `${cardText(e)}${under(d, e)}`], size = parts.reduce((n, p) => n + p.length + 2, 0);
        if (left || len + size > max) { left++; continue; }
        out.push(...parts);
        len += size; count++; waiting = [];
      }
    }
  }
  return { text: out.join("\n\n"), count, left };
}

/** "Copy excerpts": the quotes with their PDF and page, for pasting anywhere. The file's path stays on this computer. */
export const excerptsMarkdown = (docs: readonly ShareDoc[]): string =>
  markdown(docs, (d, e) => `\n>\n> — ${plainTitle(d.title)}, p. ${e.page}`, Number.POSITIVE_INFINITY).text;

/** "Save as a file": the same under one title, so the file says what it is about on its own. */
export const excerptsFile = (docs: readonly ShareDoc[]): string => {
  const first = docs[0];
  return `# Excerpts from ${docs.length === 1 && first ? headingText(first.title) || first.path : `${docs.length} PDFs`}\n\n${excerptsMarkdown(docs)}\n`;
};

const colourWord = (hue: string): string => hue.charAt(0).toUpperCase() + hue.slice(1);
/** "Save as a table": a row for each excerpt, for a spreadsheet. Each says which PDF it is from by name, as its path is this computer's. */
export const excerptsTable = (docs: readonly ShareDoc[]): string =>
  toCsv([["Highlight", "Title", "Page", "Chapter", "Note", "Date", "Colour"], ...docs.flatMap((d) => d.chapters.flatMap((c) => c.excerpts.map((e) => [e.quote, plainTitle(d.title), e.page, c.title, e.note, e.at ? localDay(e.at) : "", colourWord(e.hue)])))]);

/** "Copy with source" on one card. */
export const excerptMarkdown = (title: string, e: Excerpt): string => excerptsMarkdown([{ title, path: "", chapters: [{ title: "", excerpts: [e] }] }]);

/** What the set is called: its PDF, or how many PDFs it is from. */
const setTitle = (docs: readonly ShareDoc[]): string => (docs.length > 1 ? `Excerpts from ${docs.length} PDFs` : oneLine(docs[0]?.title ?? "") || docs[0]?.path || "");

/** "Talk about these in a session": a card for each passage, in order, with its PDF and page. The person's own words stay. Null with nothing. */
export function sessionSend(docs: readonly ShareDoc[]): SessionCardsSend | null {
  const cards = docs.flatMap((d) => all(d).map((e) => { const from = passageSource(d, e.page, e.quote); return { text: oneLine(e.quote), ...(from ? { from } : {}) }; }));
  return cards.length ? { from: "reader", title: setTitle(docs), cards } : null;
}

export interface NotesTarget { app: string; view: "capture"; slot: "pane"; params: { capture: Record<string, unknown> } }

/**
 * "Send to Notes": Notes' capture sheet with one note. One excerpt is a quote whose source Notes writes itself; more are kept as
 * they are, each quote with its own source line. `named`: the title of a set that is about more than its PDFs (a project), so each
 * PDF has its heading, a single one too, and none is the note's own source. Null with nothing to send.
 */
export function notesCapture(docs: readonly ShareDoc[], named = ""): { target: NotesTarget; left: number } | null {
  const first = docs[0], n = countOf(docs);
  if (!first || !n) return null;
  const to = (capture: Record<string, unknown>): NotesTarget => ({ app: NOTES_APP, view: "capture", slot: "pane", params: { capture: { app: "Reader", ...capture } } });
  const title = (named ? oneLine(named) : setTitle(docs)).slice(0, 300);
  const only = n === 1 && !named ? docs.flatMap(all)[0] : undefined;
  if (only) return { target: to({ title, selection: cardText(only), quoted: true, path: first.path, page: only.page, ...(first.web ? { web: first.web } : {}), prefer: "clip" }), left: 0 };
  const md = markdown(docs, (d, e) => `\n\n${sourceLine(d, e.page)}`, SHARE_LIMITS.note, !!named || docs.length > 1);
  // The whole set is about one PDF, or about none in particular.
  const about = docs.length === 1 && !named ? { path: first.path, ...(first.web ? { web: first.web } : {}) } : {};
  // Notes keeps a selection already written as quotes as it is, up to its limit for one; a longer set goes as the whole text.
  const body = md.text.length <= SHARE_LIMITS.quotes ? { selection: md.text, quoted: true, prefer: "clip" } : { text: md.text, prefer: "page" };
  return { target: to({ title, ...body, ...about }), left: md.left };
}

interface Attachment { kind: "text"; title: string; text: string; from?: SourceRef }

/**
 * "Ask the Agent": the excerpts as context, one attachment for each PDF with the way back to it, and a first question for the
 * person to change or send. PDFs past the Agent's limit share the last attachment, each passage still named. Null with nothing.
 */
export function agentAsk(docs: readonly ShareDoc[]): { intent: "ask.agent"; data: { prompt: string; attachments: Attachment[] }; left: number } | null {
  const n = countOf(docs), first = docs[0];
  if (!first || !n) return null;
  const only = n === 1 ? docs.flatMap(all)[0] : undefined;
  const from = (d: ShareDoc, page?: number, quote?: string) => {
    const s = d.path ? parseSource({ kind: "document", path: d.path, title: d.title, page, quote }) : null;
    return s ? { from: s } : {};
  };
  if (only) {
    const text = only.note ? `${only.quote}\n\nMy own words on it: ${only.note}` : only.quote;
    return { intent: "ask.agent", data: { prompt: `Explain this passage from “${first.title}” (page ${only.page}).`, attachments: [{ kind: "text", title: `${first.title}, p. ${only.page}`, text: textWithWeb(text, first.web), ...from(first, only.page, only.quote) }] }, left: 0 };
  }
  const separate = docs.length <= SHARE_LIMITS.attachments ? docs : docs.slice(0, SHARE_LIMITS.attachments - 1), rest = docs.slice(separate.length);
  let left = 0;
  const body = (ds: readonly ShareDoc[]) => { const md = markdown(ds, (d, e) => `\n>\n> — ${plainTitle(d.title)}, p. ${e.page}`, SHARE_LIMITS.attachment); left += md.left; return md.text; };
  const attachments: Attachment[] = separate.map((d) => ({ kind: "text", title: `Excerpts from ${d.title}`, text: textWithWeb(body([d]), d.web), ...from(d) }));
  if (rest.length) attachments.push({ kind: "text", title: `Excerpts from ${rest.length} more PDFs`, text: body(rest) });
  const what = docs.length === 1 ? `“${first.title}”` : `${docs.length} PDFs`;
  return { intent: "ask.agent", data: { prompt: `Sum up what these ${n} excerpts from ${what} say, and name the ${docs.length === 1 ? "page" : "PDF and page"} for each point.`, attachments }, left };
}

/**
 * "Put on a board": a sticky for each excerpt, the person's own words first, with the PDF at its page as the source. One PDF
 * has a group for each chapter; several have one each. Null with nothing to send.
 */
export function boardInput(docs: readonly ShareDoc[]): BoardPutInput | null {
  const first = docs[0], n = countOf(docs);
  if (!first || !n) return null;
  const items = (d: ShareDoc, excerpts: readonly Excerpt[]): BoardNote[] => excerpts.map((e) => ({
    text: boardQuote(e.quote, { before: e.note }), from: { kind: "document", path: d.path, page: e.page, title: oneLine(d.title), quote: e.quote },
  }));
  const name = (d: ShareDoc) => oneLine(d.title) || d.path.split(/[\\/]/).pop() || "PDF";
  if (docs.length > 1) return { from: "reader", title: `Excerpts from ${docs.length} PDFs`, about: excerptWords(n), groups: docs.map((d) => ({ title: name(d), items: items(d, all(d)) })) };
  const chapters = first.chapters.filter((c) => c.excerpts.length > 0);
  const untitled = chapters.length > 1 ? "Before the first chapter" : name(first);
  return { from: "reader", title: name(first), about: excerptWords(n), groups: chapters.map((c) => ({ title: oneLine(c.title) || untitled, items: items(first, c.excerpts) })) };
}
