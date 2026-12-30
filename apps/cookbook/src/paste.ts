// A whole recipe pasted as one text, taken apart into the fields of a dish. It works from the headings most of them have, and
// without headings from what the lines look like. The person sees the result in the form and corrects it before saving. Pure.
import { readNumber } from "./amount";
import { cutTo, type DishFields, LIMITS, oneLine, readLink, readTags, tidyStep } from "./dish";
import { readIngredient, tidyLine } from "./ingredient";

/** `skip`: what a page puts after a recipe, up to the next heading. */
type Part = "top" | "ingredients" | "steps" | "notes" | "skip";

const HEADINGS: [RegExp, Part][] = [
  [/^(?:the )?ingredients?(?: list)?$|^(?:what )?you(?:'ll|’ll| will)? need$|^shopping list$/i, "ingredients"],
  [/^(?:the )?(?:method|directions?|instructions?|steps|preparation|procedure|how to make(?: it)?|to make|cooking (?:method|instructions?|steps))$/i, "steps"],
  [/^(?:(?:cook|chef|recipe)(?:'s|’s)? )?(?:notes?|tips?|serving suggestions?|storage|to store)$/i, "notes"],
];
/** "Tip: keeps 3 days in the fridge.": a note with its heading on the same line. */
const NOTE_LINE = /^(?:(?:cook|chef|recipe)(?:'s|’s)? )?(?:notes?|tips?|serving suggestions?|storage|to store)\s*:\s*\S/i;
/** Headings of what follows a recipe on a page and is no part of it. */
const AFTER = /^(?:nutrition(?:al)?(?: (?:facts?|information|info|values?))?(?: \(?per serving\)?)?|(?:\d+ )?(?:comments?|reviews?)|leave a (?:comment|reply)|did you make this(?: recipe)?\??|you (?:may|might) also like|(?:more|related) recipes?)$/i;
/** Lines a page puts around a recipe that say nothing about the food. */
const NOISE = /^(?:print|save|share|pin|jump to recipe|print recipe|rate this recipe|advertisement|equipment|nutrition.*|\d+(?:\.\d+)? (?:from|stars?|votes?|reviews?|comments?).*|(?:prep|preparation|cook|cooking|total|active|resting?) time|servings?|yields?|1x\s*2x\s*3x.*|us customary.*|metric)$/i;

const bare = (line: string): string => line.replace(/^#+\s*/, "").replace(/[*_]{2}/g, "").replace(/\s*:$/, "").trim();
const headingOf = (line: string): Part | null => { const t = bare(line); return HEADINGS.find(([r]) => r.test(t))?.[1] ?? null; };

/** "Serves 4", "Servings: 4 to 6", "Makes 12 pancakes", "4 servings". */
function servesIn(line: string): number | null {
  const m = /^(?:serves|servings?|makes|yields?|for|portions?)\s*:?\s*(?:about |approx\.? )?(\d{1,3})\b(?!\s*(?:g|kg|ml|l|cups?|min|hours?)\b)/i.exec(line) ?? /^(\d{1,3})\s*(?:servings?|portions?|people)\b/i.exec(line);
  const n = Number(m?.[1]);
  return line.length <= 60 && n >= 1 && n <= LIMITS.serves ? n : null;
}

/** "1 hour 15 minutes", "1h 15m", "45 min" as minutes. */
export function readMinutes(text: string): number | null {
  const h = /(\d+(?:[.,]\d+)?|\d+\s+\d\/\d|\d*\s?[½¼¾])\s*(?:h|hrs?|hours?)\b/i.exec(text), m = /(\d+)\s*(?:m|mins?|minutes?)\b/i.exec(text);
  const all = Math.round((h?.[1] ? readNumber(h[1]) ?? 0 : 0) * 60) + Number(m?.[1] ?? 0);
  return all >= 1 && all <= LIMITS.minutes ? all : null;
}

const TIME = /^(prep(?:aration)?|cook(?:ing)?|total|active|rest(?:ing)?|baking|ready in)?\s*(?:time)?\s*:?\s*(?=[\d½¼¾])/i;
/** A line that only says how long: the kind ("total", "prep" or "") and the minutes. */
function timeIn(line: string): { kind: string; minutes: number } | null {
  const m = TIME.exec(line), minutes = readMinutes(line);
  if (!m || !minutes || line.length > 50) return null;
  const left = line.slice(m[0].length).replace(/[\d½¼¾\s.,/]|hours?|hrs?|h\b|minutes?|mins?|m\b|and|to/gi, "");
  return left ? null : { kind: (m[1] ?? "").toLowerCase().replace(/^ready in$/, "total"), minutes };
}

const numbered = (line: string): boolean => /^\s*(?:step\s*)?\d{1,2}\s*[.):]\s+\D/i.test(line);
/** "2. 10 minutes later, stir." */
const SECOND_NUMBER = /^\s*(?:step\s*)?\d{1,2}[.)]\s+\d/i;
const bulleted = (line: string): boolean => /^\s*(?:[-*•·◦▪●‣▢☐□]|\[[ xX]?\])\s*\S/u.test(line);

/** Whether a line reads like an ingredient, for texts without headings. */
function likeIngredient(line: string): boolean {
  const t = tidyLine(line);
  if (numbered(line) || t.length > 90 || /[.!?]$/.test(t) && !/\b(?:tbsp|tsp|oz|approx|pkt)\.$/i.test(t)) return false;
  const i = readIngredient(t);
  return !!i.head || !!i.amount || !!i.note && t.length <= 50 || bulleted(line) || t.split(" ").length <= 3;
}

/** Steps as they were pasted: a numbered step keeps its following lines, a number alone on a line belongs to the next one. */
function joinSteps(lines: readonly string[]): string[] {
  const begins = (line: string): boolean => numbered(line) || SECOND_NUMBER.test(line), hasNumbers = lines.filter(begins).length > 1, out: string[] = [];
  for (const line of lines) {
    if (/^\s*(?:step\s*)?\d{1,2}[.):]?\s*$/i.test(line)) { if (hasNumbers) continue; else { out.push(""); continue; } }
    const t = tidyStep(line);
    if (!t) continue;
    const last = out.length - 1;
    if ((hasNumbers && !begins(line) && last >= 0) || out[last] === "") out[last] = `${out[last]} ${t}`.trim(); else out.push(t);
  }
  return out.filter(Boolean);
}

export interface Pasted extends DishFields { name: string; ingredients: string[]; steps: string[]; tags: string[] }

/** Whether the first line that says something about the food can be a name: not a heading, an ingredient, a step or a sentence. */
function beginsWithName(lines: readonly string[]): boolean {
  const first = lines.map(oneLine).find((t) => t && !servesIn(bare(t)) && !timeIn(bare(t)) && !NOISE.test(bare(t)));
  return !!first && !headingOf(first) && !numbered(first) && !bulleted(first) && !readIngredient(first).amount && first.length <= LIMITS.name && !/[.!?:]$/.test(first);
}

/** `title`: a name known from elsewhere, for a text that does not begin with one (the part of a page with the ingredients). */
export function readWhole(text: string, title = ""): Pasted {
  const own = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[\t\u00a0]/g, " ").trimEnd());
  const lines = title && !beginsWithName(own) ? [title, "", ...own] : own;
  const out: Pasted = { name: "", ingredients: [], steps: [], tags: [] };
  const steps: string[] = [], notes: string[] = [], top: string[] = [], times: { kind: string; minutes: number }[] = [];
  const headed = lines.some((l) => headingOf(l) === "ingredients"), stepsHeaded = lines.some((l) => headingOf(l) === "steps");
  let part: Part = "top", gap = false;

  /** Whether the steps are over at this line: no numbered one follows, and where they have no numbers, nothing but more such notes. */
  const stepsOver = (from: number): boolean => {
    const rest = lines.slice(from).map(oneLine).filter(Boolean), end = rest.findIndex((l) => headingOf(l) || AFTER.test(bare(l))), left = end < 0 ? rest : rest.slice(0, end);
    return !left.some(numbered) && (steps.filter(numbered).length > 1 || left.every((l) => NOTE_LINE.test(bare(l))));
  };

  for (const [at, line] of lines.entries()) {
    const t = oneLine(line);
    if (!t) { gap = true; continue; }
    const heading = headingOf(t);
    if (heading) { part = heading; gap = false; continue; }
    if ((part === "steps" || part === "notes" || part === "skip") && AFTER.test(bare(t))) { part = "skip"; continue; }
    if (part === "skip") continue;
    if (part === "steps" && NOTE_LINE.test(bare(t)) && stepsOver(at)) part = "notes";
    // "Ingredients: 2 eggs, 100 g flour" on one line.
    const inline = /^ingredients?\s*:\s*(.+)$/i.exec(bare(t));
    if (inline?.[1]) { part = "ingredients"; out.ingredients.push(...inline[1].split(/,\s*(?=[\d½⅓⅔¼¾])|;\s*/).map(tidyLine).filter(Boolean)); continue; }
    const link = !out.source && /^(?:(?:source|from|link|recipe from)\s*:?\s*)?(https?:\/\/\S+)$/i.exec(t);
    const url = link ? readLink(link[1] ?? "") : null;
    if (url) { out.source = url; continue; }
    const tags = /^(?:tags?|keywords?|cuisine|course|category)\s*:\s*(.+)$/i.exec(t);
    if (tags?.[1]) { out.tags.push(...readTags(tags[1])); continue; }
    if (part !== "steps" && part !== "notes") {
      const serves = servesIn(bare(t)), time = timeIn(bare(t));
      // "Serves 4 | Prep: 10 min | Cook: 20 min" on one line.
      const pieces = t.split(/\s*[|·•]\s*/).map(bare);
      if (pieces.length > 1 && pieces.every((p) => servesIn(p) || timeIn(p))) {
        for (const p of pieces) { const s = servesIn(p), w = timeIn(p); if (s) out.serves ??= s; if (w) times.push(w); }
        continue;
      }
      if (serves) { out.serves ??= serves; continue; }
      if (time) { times.push(time); continue; }
      if (NOISE.test(bare(t))) continue;
    }
    if (part === "top") {
      if (!out.name) { out.name = cutTo(bare(t).replace(/^(?:title|name|recipe)\s*:\s*/i, ""), LIMITS.name); gap = false; continue; }
      if (!headed && likeIngredient(line)) part = "ingredients";
      else if (!headed && !stepsHeaded && numbered(line)) part = "steps";
      else { top.push(t); gap = false; continue; }
    }
    // The steps begin at the first line that is plainly not an ingredient, when nothing announces them.
    if (part === "ingredients" && !stepsHeaded && (numbered(line) || !likeIngredient(line) && (gap || /[.!?]$/.test(t) || t.length > 90))) part = "steps";
    if (part === "ingredients") { const i = tidyLine(line); if (i) out.ingredients.push(i); }
    else if (part === "steps") steps.push(line);
    else notes.push(tidyLine(line));
    gap = false;
  }

  out.steps = joinSteps(steps);
  const total = times.find((x) => x.kind === "total")?.minutes ?? times.reduce((n, x) => n + x.minutes, 0);
  if (total) out.minutes = Math.min(total, LIMITS.minutes);
  const about = cutTo([...top, ...notes].join("\n").trim(), LIMITS.notes);
  if (about) out.notes = about;
  out.tags = readTags(out.tags.join(",")).filter((x) => x.length <= LIMITS.tag).slice(0, LIMITS.tags);
  return out;
}
