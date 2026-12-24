// A step's condition while it is edited (ui/OnlyIf.tsx): what is wrong with it and at which of its fields, and what it can look
// at. What each condition means is stepEach.ts; the check when a recipe is saved is its `stepExtras`, for whoever saves it.
//
// Pure.
import type { RecipeInput } from "./core";
import { numberIn } from "./compare";
import { type StepWhen, WHEN_WORDS, findsBefore, wholePath, withNumber, withWords } from "./stepEach";
import { type Offers, offersFor } from "./stepFields";
import { type WordsFor, pathProblem, pathWords, pathsIn } from "./stepWords";

/** `warn`: said beside it, and it can be saved all the same, as a step's own fields with such a name can. */
export interface WhenProblem { at: "value" | "than"; text: string; warn?: true }

/** What is wrong with the condition of step `at` (0-based), to follow "Step 2: ", or null. */
export function whenProblem(w: StepWhen, at: number, words: WordsFor): WhenProblem | null {
  const badIn = (field: WhenProblem["at"], text: string): WhenProblem | null => {
    for (const p of pathsIn(text)) {
      const each = /^item(?:\.|$)|^itemNumber$/.test(p) && !words.inputs.some((i) => i.name === p);
      const why = each ? "is asked once, before the step goes through its list, so it can’t look at each thing in it" : pathProblem(p, at, words);
      if (why) return { at: field, text: `its “Only if…” ${why}.`, ...(p.startsWith("steps.") ? {} : { warn: true as const }) };
    }
    return null;
  };
  if (!w.value.trim()) return { at: "value", text: "choose what “Only if…” looks at." };
  const bad = badIn("value", w.value);
  if (bad && !bad.warn) return bad;
  const than = String(w.than ?? "");
  if (withNumber(w.is) && (!than.trim() || (!pathsIn(than).length && numberIn(than) === undefined))) return { at: "than", text: `“Only if… ${WHEN_WORDS[w.is]}” needs a number.` };
  if (withWords(w.is) && !than.trim()) return { at: "than", text: `“Only if… ${WHEN_WORDS[w.is]}” needs some words.` };
  const compares = withNumber(w.is) || withWords(w.is);
  if (((compares && typeof w.than === "string") || w.otherwise) && !wholePath(w.value)) return { at: "value", text: "“Only if…” looks at one thing. Choose it from the list." };
  return bad ?? (compares ? badIn("than", than) : null);
}

type Before = readonly { action: string; each?: string }[];
const EACH_GIVES = { type: "object", properties: { items: { type: "array" }, count: { type: "integer" }, done: { type: "integer" } } };
/** What each step before says it gives; one that goes through a list gives what `runEach` puts together. */
export const givesBefore = (steps: Before, output: (action: string) => unknown): unknown[] => steps.map((s) => (s.each ? EACH_GIVES : output(s.action)));

/** What a condition can look at: the inputs, what each step before found and its text, and under "More…" the rest. Newest last, as Insert has them. */
export function whenOffers(steps: Before, at: number, words: WordsFor & { inputs: readonly RecipeInput[] }, output: (action: string) => unknown): Offers {
  const all = offersFor("", at, words, givesBefore(steps, output), true);
  const finds = findsBefore(steps, at, output);
  const results = all.results.flatMap((o, step) => {
    const found = finds.find((f) => f.step === step)?.value;
    const path = found && wholePath(found);
    return !path || path === o.path ? [o] : [...(/\.output$/.test(o.path) ? [] : [o]), { path, label: pathWords(path, words) }];
  });
  return { ...all, results, more: [...all.more, ...all.results].filter((o) => !results.some((r) => r.path === o.path)) };
}
