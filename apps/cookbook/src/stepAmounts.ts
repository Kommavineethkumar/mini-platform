// What goes in at each step: "Add the onion and half of the oil" needs the onion, and a part of the oil. Read from the words of the
// steps, and only ever a help: the whole list of ingredients stays beside it. Pure.
import { amountText } from "./amount";
import { alike, foodKey, foodWords } from "./food";
import { readIngredient, scaleIngredient } from "./ingredient";

/** `n`: its place in the list of ingredients. `part`: not all of it goes in now, or it is what an earlier step left. `half`: exactly
 *  half of it, so that its amount can be said. */
export interface Need { n: number; part?: true; half?: true }

/** Words that end many names and say little alone: "the sauce" of a step is rarely the soy sauce. */
const VAGUE = new Set(["sauce", "paste", "powder", "seed", "leaf", "juice", "zest", "mix", "piece", "fruit", "vegetable", "extract", "water"]);
/** A cut or a form: "chicken thighs" are "the chicken" in a step, and "cumin seeds" the cumin. */
const CUTS = new Set(["thigh", "breast", "fillet", "leg", "wing", "drumstick", "mince", "seed", "leaf", "powder", "clove", "stick", "bulb", "root", "floret", "steak", "chop", "chunk", "piece", "wedge", "cube", "sprig", "stalk", "slice"]);
/** Said just before a name: only some of it. */
const PART = /(?:^|\s)(?:half|rest|remaining|remainder|most|some|third|quarter|part|little|bit|pinch|splash|drizzle|handful|few|spoonful|extra|more)(?: of)?(?: (?:the|that|your|this))?(?: (?!and |or )\p{L}+)?$/u;
const HALF = /(?:^|\s)half(?: of)?(?: (?:the|that|your|this))?(?: (?!and |or )\p{L}+)?$/u;
const ALL = /\ball (?:of )?(?:the |your )?(?:other |remaining )?ingredients\b|\b(?:rest of the|remaining|other) ingredients\b/i;
const MOST_WORDS = 4;

/** A name as its words, each as one of it. "Salt and pepper" is two names. */
const namesOf = (item: string): string[][] => item.split(/\s+(?:and|or|&)\s+|\s*\/\s*/i).map((name) => foodWords(foodKey(name))).filter((w) => w.length > 0);

/** How well `said` names the thing: 3 by its whole name, 2 by its last words, 1 by what it is a cut of, 0 not at all. */
function closeness(said: string, name: readonly string[]): 0 | 1 | 2 | 3 {
  const whole = name.join(" "), last = name.at(-1) ?? "";
  if (said === whole) return 3;
  if (whole.endsWith(` ${said}`) && !VAGUE.has(said)) return 2;
  if (name.length > 1 && CUTS.has(last)) { const of = name.slice(0, -1).join(" "); if (said === of || of.endsWith(` ${said}`)) return 1; }
  return 0;
}

interface Found { n: number; part: boolean; half: boolean }

function foundIn(sentence: string, names: readonly { n: number; words: string[] }[]): Found[] {
  const raw = sentence.toLowerCase().match(/[\p{L}\p{M}\p{N}'’]+/gu) ?? [], one = raw.map((w) => foodWords(w)[0] ?? w), out: Found[] = [];
  // From the end, so that "sesame oil" is taken whole before "oil" is looked at.
  for (let end = one.length; end > 0;) {
    let took = 0;
    for (let len = Math.min(MOST_WORDS, end); len > 0 && !took; len--) {
      const said = foodWords(alike(one.slice(end - len, end).join(" "))).join(" ");
      let best = 0, hits: number[] = [];
      for (const { n, words } of names) { const f = closeness(said, words); if (f > best) { best = f; hits = [n]; } else if (f && f === best && !hits.includes(n)) hits.push(n); }
      if (!best) continue;
      took = len;
      const lead = raw.slice(Math.max(0, end - len - 5), end - len).join(" "), part = PART.test(lead), half = HALF.test(lead);
      for (const n of hits) out.push({ n, part, half });
    }
    end -= took || 1;
  }
  return out.reverse();
}

/** For each step the ingredients it names, in the order it names them. What went in whole before is not said again. */
export function needsOf(steps: readonly string[], ingredients: readonly { item: string; heading: boolean }[]): Need[][] {
  const names = ingredients.flatMap((i, n) => (i.heading ? [] : namesOf(i.item).map((words) => ({ n, words }))));
  /** What was named so far, and whether some of it may be left. */
  const before = new Map<number, { left: boolean }>();
  return steps.map((step) => {
    const here = new Map<number, Need>();
    for (const sentence of step.split(/[.;!?](?=\s|$)/)) {
      for (const { n, part, half } of foundIn(sentence, names)) {
        const was = before.get(n), had = here.get(n);
        if (had) { if (part) { had.part = true; delete had.half; } continue; }
        if (was && !was.left && !part) continue;
        here.set(n, { n, ...(part || was ? { part: true as const } : {}), ...(half && !was ? { half: true as const } : {}) });
      }
    }
    if (ALL.test(step)) ingredients.forEach((i, n) => { if (!i.heading && !before.has(n) && !here.has(n)) here.set(n, { n }); });
    for (const { n, part } of here.values()) before.set(n, { left: !!part });
    return [...here.values()];
  });
}

// ------------------------------------------------------------------ how one reads

/** One thing for a step: how much of it stands out, then what it is, then how it is cut or how much of it is meant. */
export interface NeedText { amount: string; item: string; note: string }
/** `text`: the line of the dish, for as many as they cook for. */
export function needText({ part, half }: Need, text: string): NeedText {
  const all = readIngredient(text), i = half ? scaleIngredient(all, 0.5) : all;
  if (!i.amount) return { amount: "", item: i.item, note: i.note ?? "" };
  const amount = amountText(i.amount, i.unit, i.size);
  if (half) return { amount, item: i.item, note: "half of it" };
  return part ? { amount: "", item: i.item, note: `some of the ${amount}` } : { amount, item: i.item, note: i.note ?? "" };
}
