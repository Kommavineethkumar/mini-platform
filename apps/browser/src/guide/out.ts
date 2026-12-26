// Make a how-to guide (Labs, `labsGuide`): what leaves the editor: a note, a task, a page of its own, plain text. Pure: no DOM, no SDK. The words in
// a step come from a web page and from the person, so nothing in them may turn into markup in either place.
import { MONTHS, sayDate } from "@mini/sdk/days";
import { BOARD_NOTES_MAX, BOARD_TITLE_MAX } from "../core/boardTask";
import { guideAddress, said, TITLE_MAX, type Guide } from "./steps";

export interface GuidePicture { mediaType: "image/png" | "image/jpeg"; data: string; w: number; h: number }
/** The page the guide began on, for the line that says where it is from. */
export interface From { url: string; title: string }

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
export const titleOf = (g: Guide): string => line(g.title).slice(0, TITLE_MAX) || "How to";
/** Steps that say something or show something, with their pictures (one per step of the guide, null for none). */
const kept = <P,>(g: Guide, pictures: readonly (P | null)[]) => g.steps.map((s, i) => ({ s, text: line(s.text), picture: pictures[i] ?? null })).filter((x) => x.text || x.picture);
/** A step's words around the ones that lead somewhere. */
function parts(text: string, link?: { words: string; url: string }): [string, { words: string; url: string } | null, string] {
  const at = link ? text.indexOf(link.words) : -1;
  return !link || at < 0 || !/^https?:\/\//.test(link.url) ? [text, null, ""] : [text.slice(0, at), link, text.slice(at + link.words.length)];
}

/**
 * Words as Notes shows them, exactly: Notes has no way to write a mark that means itself, so a word joiner, which nobody sees, goes
 * between the marks that would begin a link, a picture, code, a tag, a to-do or bold text.
 */
export function plainInNote(s: string): string {
  const J = "\u2060";
  return s.replace(/[*_`~#[]/g, (c) => c + J).replace(/\]\(/g, `]${J}(`).replace(/:\/\//g, `:${J}//`);
}
const noteAddress = (url: string) => url.replace(/[\s()<>[\]"`\\*_~]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : c === "*" ? "%2A" : c === "_" ? "%5F" : c === "~" ? "%7E" : encodeURIComponent(c)));
/** The Markdown address of a picture Files kept, the way Notes writes it (apps/notes/src/pictures/model.ts). */
const pictureLine = (say: string, path: string) => `![${say.replace(/[[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim()}](${path.replace(/[\s%()<>[\]#?"`|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c)))})`;

/** The note: its title, then a numbered line for each step with its picture under it. `paths`: where Files kept each step's picture. */
export function noteText(g: Guide, paths: readonly (string | null)[]): string {
  const steps = kept(g, paths).map(({ s, text, picture }, i) => {
    const [before, link, after] = parts(text, s.link);
    const words = `${plainInNote(before)}${link ? `[${link.words.replace(/[[\]]/g, " ")}](${noteAddress(link.url)})` : ""}${plainInNote(after)}`;
    return `${i + 1}. ${words || "Look here"}${picture ? `\n\n${pictureLine(`Step ${i + 1}`, picture)}` : ""}`;
  });
  return `# ${plainInNote(titleOf(g))}\n\n${steps.join("\n\n")}`;
}
/** What Notes is asked for: a plain note, with the page it is about under it. */
export function noteInput(g: Guide, paths: readonly (string | null)[], from: From) {
  const url = guideAddress(from.url);
  return { text: noteText(g, paths), kind: "note" as const, ...(url ? { url, sourceTitle: line(from.title).slice(0, 160) || new URL(url).host, app: "Browser" } : {}) };
}

/** The steps as text, to paste into a message. */
export function stepsText(g: Guide): string {
  return `${titleOf(g)}\n\n${kept(g, []).map(({ s, text }, i) => {
    const link = s.link && text.includes(s.link.words) ? s.link.url : "";
    return `${i + 1}. ${text}${link ? ` (${link})` : ""}`;
  }).join("\n")}\n`;
}

// ---------------------------------------------------------------- a task

export const TASK_TITLE_MAX = BOARD_TITLE_MAX, TASK_NOTES_MAX = BOARD_NOTES_MAX;
/** One line for a board, which refuses control characters; what turns the reading direction round, or half a character, has no place in it either. */
const boardLine = (s: string) => line(s.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, " "));
export const taskTitle = (g: Guide, typed: string): string => boardLine(typed.slice(0, TASK_TITLE_MAX)) || titleOf(g);
export interface TaskNotes {
  /** The page it is for: null when its address says nothing that may travel. */
  page: { title: string; address: string } | null;
  steps: { words: string; picture: string | null }[];
  notes: string;
  /** False when even the words are longer than one task holds. */
  fits: boolean;
  /** The pictures' lines had to stay out, to leave room for the words. */
  noRoom: boolean;
}
/**
 * The task's notes: the page it is for, then a line Board shows as a step to tick for each step, with its picture's place under it.
 * Board reads a step by the start of its line, and `boardLine` leaves a step one line, so nothing a page wrote can begin another, a
 * heading or a code block. The picture's line stands further in than its step, which is how Board keeps the two together.
 */
export function taskNotes(g: Guide, paths: readonly (string | null)[], from: From): TaskNotes {
  const address = guideAddress(from.url), page = address ? { title: said(from.title, 160) || new URL(address).host, address } : null;
  const write = (places: readonly (string | null)[]) => {
    const steps = kept(g, places).map(({ s, text, picture }) => {
      const [before, link, after] = parts(text, s.link);
      return { words: boardLine(`${before}${link ? `${link.words} (${link.url})` : ""}${after}`) || "Look at the picture", picture: picture && boardLine(picture) };
    });
    const list = steps.map((x) => `- [ ] ${x.words}${x.picture ? `\n  Picture: ${x.picture} in Files` : ""}`).join("\n");
    return { page, steps, notes: `${page ? `Page: ${page.title}\n${page.address}\n\n` : ""}${list}` };
  };
  const all = write(paths);
  if (all.notes.length <= TASK_NOTES_MAX) return { ...all, fits: true, noRoom: false };
  const words = paths.some((p) => p) ? write([]) : all;
  return { ...words, fits: words.notes.length <= TASK_NOTES_MAX, noRoom: words !== all };
}

const two = (n: number) => String(n).padStart(2, "0");
/** A name any disk takes. */
export const fileName = (g: Guide): string => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: characters a file name cannot hold
  const base = titleOf(g).replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").trim() || "How to";
  return base;
};
export const pictureNameFor = (g: Guide, n: number, type: GuidePicture["mediaType"]): string => `${fileName(g)}, step ${two(n)}.${type === "image/png" ? "png" : "jpg"}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const B64 = /^[A-Za-z0-9+/=]+$/;

/** The saved page stands alone, far from the kit, so it brings its own few colours and sizes. The remarks for the style check stay here. */
const STYLE = `
:root { color-scheme: light dark; --ink: #1c1d20; --soft: #63666e; --line: #dfe0e4; --ground: #fff; --num: #1c1d20; --on: #fff; } /* style-ok: the saved page */
@media (prefers-color-scheme: dark) { :root { --ink: #ececee; --soft: #a0a3ab; --line: #3a3c42; --ground: #18191b; --num: #ececee; --on: #18191b; } } /* style-ok: the saved page */
* { box-sizing: border-box; }
body { margin: 0; padding: clamp(24px, 6vw, 64px) clamp(16px, 5vw, 32px); background: var(--ground); color: var(--ink); font: 17px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; } /* style-ok: the saved page */
main { max-width: 720px; margin: 0 auto; } /* style-ok: the saved page */
h1 { margin: 0 0 6px; font-size: clamp(26px, 5vw, 36px); line-height: 1.15; letter-spacing: -.015em; text-wrap: balance; overflow-wrap: anywhere; } /* style-ok: the saved page */
.about { margin: 0 0 36px; color: var(--soft); font-size: 15px; overflow-wrap: anywhere; } /* style-ok: the saved page */
ol { margin: 0; padding: 0; list-style: none; counter-reset: step; }
li { counter-increment: step; position: relative; padding: 0 0 36px 44px; } /* style-ok: the saved page */
li::before { content: counter(step); position: absolute; left: 0; top: 0; width: 28px; height: 28px; border-radius: 50%; background: var(--num); color: var(--on); font-size: 14px; font-weight: 650; line-height: 28px; text-align: center; font-variant-numeric: tabular-nums; } /* style-ok: the saved page */
li p { margin: 0; padding-top: 1px; font-weight: 550; overflow-wrap: anywhere; } /* style-ok: the saved page */
a { color: inherit; text-underline-offset: 3px; } /* style-ok: the saved page */
img { display: block; max-width: 100%; height: auto; margin-top: 14px; border: 1px solid var(--line); border-radius: 8px; } /* style-ok: the saved page */
@media (max-width: 520px) { li { padding-left: 0; } li p { padding-left: 40px; min-height: 28px; } } /* style-ok: the saved page */
@media print { :root { --ink: #000; --soft: #444; --line: #bbb; --ground: #fff; --num: #000; --on: #fff; } body { padding: 0; font-size: 12pt; } li { break-inside: avoid; padding-bottom: 20pt; } li::before { print-color-adjust: exact; -webkit-print-color-adjust: exact; } img { max-height: 130mm; width: auto; } } /* style-ok: the saved page */
`.replace(/ ?\/\*.*?\*\//g, "");

/**
 * The guide as one file: its pictures inside, nothing fetched, no script (its own policy forbids both). It reads on a phone, in the dark
 * and on paper, where no step is cut in two.
 */
export function pageHtml(g: Guide, pictures: readonly (GuidePicture | null)[], from: From, now: Date): string {
  const title = esc(titleOf(g)), url = guideAddress(from.url), site = line(from.title).slice(0, 160);
  const steps = kept(g, pictures.map((p) => (p && B64.test(p.data) ? p : null))).map(({ s, text, picture }, i) => {
    const [before, link, after] = parts(text, s.link);
    const words = `${esc(before)}${link ? `<a href="${esc(link.url)}" rel="noopener noreferrer">${esc(link.words)}</a>` : ""}${esc(after)}`;
    return `<li><p>${words || "Look here"}</p>${picture ? `<img alt="Picture of step ${i + 1}" width="${Math.round(picture.w)}" height="${Math.round(picture.h)}" src="data:${picture.mediaType === "image/png" ? "image/png" : "image/jpeg"};base64,${picture.data}">` : ""}</li>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p class="about">${[url ? `For <a href="${esc(url)}" rel="noopener noreferrer">${esc(site || url)}</a>` : esc(site), `made ${esc(sayDate(now.getDate(), MONTHS[now.getMonth()] ?? "", now.getFullYear()))}`].filter(Boolean).join(", ")}</p>
<ol>
${steps.join("\n")}
</ol>
</main>
</body>
</html>
`;
}
