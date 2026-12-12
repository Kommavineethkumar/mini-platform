// Half-remembered, the sentence saying why (labs.recall; docs/design/mini-vision/command.html#recall: "The best match is
// restored in place with a sentence saying why"). Every result in Layouts I had, Things I had and the sketch already says
// which clues it fit and missed; once it is picked, that list is gone. So the toast that says what came back now carries
// the same reason as one sentence: "Brought back Browser, Notes from yesterday. It fit yesterday, with Browser for sure."
//
// The reason is worked out where the result was shown (the clue form, the sketch or a typed row, which may be the floating
// palette) and rides along on the command as `#` and the sentence, URI-encoded, so the main window that restores can say
// it. Nothing is kept, fetched or sent: it is the line the person was just shown, read back in a toast. A command whose
// tail is not such a sentence opens the same way and says no reason.
import type { RankedRecall } from "./layoutRecall";
import { describeWhen, type FuzzyRecallHit } from "./recallMatch";

/** What a result fit and missed, in the words its row used. */
export interface WhyParts {
  /** Clues it fit (maybe clues, or the row's reason, one phrase each). */
  fit?: readonly string[];
  /** The clues marked sure, all of which it fits. */
  sure?: readonly string[];
  /** Clues it missed ("no Notes", "not a PDF", "from Terminal, not you"). */
  missed?: readonly string[];
}

/** The longest sentence a toast carries; a longer one is cut at a word. */
export const WHY_MAX = 200;
/** Between a recall command and its sentence. URI-encoding never leaves one in the sentence. */
export const WHY_MARK = "#";

const and = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
// The words a row starts a phrase with that read lower case mid-sentence; app names, titles and weekdays keep theirs.
const LEAD = /^(Left|Right|Under|Above|Beside|Next|Yesterday|Today|Earlier|This|Last|From|Not|Close|A|An|The|Room|You)\b/;
const lowerLead = (s: string) => s.replace(LEAD, (w) => w.toLowerCase());

/**
 * One sentence (or two, with what it missed) saying why a result was picked: "It fit yesterday, with Browser for sure.",
 * "It fit left of Notes, Tuesday 3 PM. Missed: not a PDF." Empty when nothing was fit or missed (no clue was given).
 */
export function whySentence(p: WhyParts): string {
  const sure = (p.sure ?? []).filter(Boolean);
  const fit = (p.fit ?? []).filter((f) => f && !sure.includes(f)).map(lowerLead);
  const missed = (p.missed ?? []).filter(Boolean);
  const head = fit.length ? `It fit ${fit.join(", ")}${sure.length ? `, with ${and(sure)} for sure` : ""}.` : sure.length ? `It fit ${and(sure)} for sure.` : "";
  const tail = missed.length ? `Missed: ${missed.join("; ")}.` : "";
  return cut([head, tail].filter(Boolean).join(" "));
}

/** A result in the clue form (Layouts I had). */
export const clueWhy = (r: Pick<RankedRecall, "sure" | "maybeFits" | "maybeMisses">): string =>
  whySentence({ fit: r.maybeFits, sure: r.sure, missed: r.maybeMisses });

/**
 * A row's reason as phrases, without the moment it was there ("Yesterday 3 PM"): every reason ends with that, clue or not,
 * and the toast already says when it was from.
 */
function reasonParts(reason: string, at: number, now: number): string[] {
  const moment = describeWhen(at, now);
  return reason ? reason.split(", ").filter((p) => p !== moment) : [];
}

/** A row the palette found from typed words, a layout or a thing beside another: what it says under its title. */
export function typedWhy(h: Pick<FuzzyRecallHit, "reason" | "misses" | "howSure" | "sure" | "maybeFits" | "maybeMisses" | "at">, now: number): string {
  if (h.howSure) return whySentence({ fit: h.maybeFits, sure: h.sure, missed: h.maybeMisses });
  return whySentence({ fit: reasonParts(h.reason, h.at, now), missed: h.misses });
}

/** A result in the sketch: its reason ("Left of Notes, Yesterday 3 PM"), the sure clues it fits and what it missed. */
export const sketchWhy = (h: { reason: string; at: number; sure: readonly string[]; misses: readonly string[] }, now: number): string =>
  whySentence({ fit: reasonParts(h.reason, h.at, now), sure: h.sure, missed: h.misses });

/** Carry `why` on a recall command, so the window that runs it can say it. */
export const withWhy = (command: string, why: string): string => (why ? `${command}${WHY_MARK}${encodeURIComponent(cut(why))}` : command);

/**
 * Take the sentence off a recall command. `why` is set only when the tail reads back as such a sentence (it starts "It fit"
 * or "Missed:"), with control and direction characters taken out and at most `WHY_MAX` long.
 */
export function splitWhy(name: string): { command: string; why?: string } {
  const at = name.indexOf(WHY_MARK);
  if (at < 0) return { command: name };
  const command = name.slice(0, at);
  let text = "";
  try { text = decodeURIComponent(name.slice(at + 1)); } catch { return { command }; }
  const plain = [...text].map((ch) => {
    const n = ch.codePointAt(0) ?? 0;
    return n <= 0x1f || (n >= 0x7f && n <= 0x9f) || (n >= 0x200b && n <= 0x200f) || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069) ? " " : ch;
  }).join("");
  const why = cut(plain.replace(/\s+/g, " ").trim());
  return /^(It fit |Missed: )/.test(why) ? { command, why } : { command };
}

function cut(s: string): string {
  if (s.length <= WHY_MAX) return s;
  const head = s.slice(0, WHY_MAX - 1);
  const sp = head.lastIndexOf(" ");
  return `${(sp > WHY_MAX / 2 ? head.slice(0, sp) : head).replace(/[,;:.\s]+$/, "")}…`;
}
