// The words that keep the rest of an app as it is while one thing changes (docs/design/builder-keeps-the-rest.md): a short part
// of every change's prompt that lists what is there, the one request that has what was lost put back, and, for "put it back",
// what the page looked like before. Pure: no DOM.
import { andList } from "../andList";
import { lostForModel, type Lost, partsNow } from "./kept";
import { ACCENTS, DENSITIES, DISPLAYS, GROUNDS, SHAPES, type Style, styleLine } from "./look";
import { REVIEW_OK } from "./plan";

/** The most a reply that puts things back may take: a panel and its code, never the app. */
export const KEEP_MAX_TOKENS = 6000;

/** The part of a change's prompt about everything it is not about. `style`: the app's own, which one line changes. */
export function keepText(html: string, style?: Style): string {
  const parts = partsNow(html);
  return [
    "THE REST OF THE APP STAYS (people use it every day; Mini compares the file before and after this change)",
    ...(parts ? [`What it holds now:\n${parts}`] : []),
    "- Whatever the change does not name stays: every view, button and field above, what each one does, and the app's own CSS rules. When you replace a piece of markup or code, carry over everything in it that the change is not about.",
    "- Something new is made from what is there: the same classes, spacing, words and place for buttons as its nearest neighbour, and it is saved, edited, removed and undone the way the others are.",
    "- When the change takes a field or a list off the page, leave it in the tables, so what people saved is not lost. Take it out of the tables only when the person asks for the saved data to go too.",
    ...(style
      ? [`- A new look is one line before the blocks, and Mini rewrites the whole app's colours, sizes and headings from it: @@STYLE ${styleLine({ ...style, of: undefined })} is how it is now; change only the words that are asked for (${ACCENTS.join(", ")} or one #rrggbb; ${DENSITIES.join(", ")}; ${[DISPLAYS, ...(style.ground ? [GROUNDS, SHAPES] : [])].map((t) => t.join(", ")).join("; ")}). It can be the whole reply. Never write those colours or sizes into the CSS yourself.`]
      : []),
  ].join("\n");
}

/** Asked once, after a change that already works, when something went that the person did not ask to lose. */
export const lostText = (lost: readonly Lost[]): string =>
  [
    "The change works, but these were in the app before it and the change does not ask for them to go:",
    lostForModel(lost),
    "Put them back as they were in the file you were first given, with their code, and keep the change. They must work together with what is new.",
    `When the change cannot be made without losing them, or the person's words do ask for it, reply with one line and nothing else: ${REVIEW_OK}`,
  ].join("\n");

/** The ask behind "Put it back", for the chat box. */
export const putBackAsk = (gone: readonly string[]): string => `Put back ${andList(gone)}, as before. Keep everything else as it is now.`;

const PUTS_BACK = /\b(?:put|bring|get|add|give)\b.{0,80}\b(?:back|again)\b|\b(?:restore|reinstate)\b|\b(?:missing|disappeared|vanished|gone|went|lost)\b|\bused\s+to\b/i;
const MAX_BEFORE_CHARS = 9000;

/**
 * What an earlier change took out of the page, when the person asks for something back: only the current file goes to the model,
 * so without this it would have to make the part up again. `before`: the versions before this one, newest first; the newest
 * that had something the ask names is used, else the last one. "" when the ask is about something else.
 */
export function beforeText(ask: string, before: readonly string[], now: string): string {
  if (!PUTS_BACK.test(ask)) return "";
  const has = new Set(now.split("\n").map((l) => l.trim()));
  const gone = before.map((html) => goneLines(html, has)).filter((g) => g.length > 0);
  const words = (ask.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((w) => !PLAIN.has(w));
  const lines = gone.find((g) => words.some((w) => g.join("\n").toLowerCase().includes(w))) ?? gone[0];
  return lines ? `These lines were in the file before an earlier change and are not in it now. Use them for what is to come back, and leave out the rest:\n${lines.join("\n")}` : "";
}

const PLAIN = new Set(["back", "again", "keep", "everything", "else", "that", "this", "with", "were", "missing", "please", "restore", "bring", "from", "what", "part", "button", "field", "used", "have", "gone"]);

/** The lines of `html` that are not among `has`, with a mark where lines between them were left out. */
function goneLines(html: string, has: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let size = 0, skipped = false;
  for (const line of html.split("\n")) {
    if (!line.trim() || has.has(line.trim())) { skipped = out.length > 0; continue; }
    size += line.length + 1;
    if (size > MAX_BEFORE_CHARS) { out.push("(cut here)"); break; }
    if (skipped) out.push("…");
    out.push(line);
    skipped = false;
  }
  return out;
}
