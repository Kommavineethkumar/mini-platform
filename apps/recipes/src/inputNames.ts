// What a recipe asks at each run, for the person writing one: they give the question and the kind of answer in plain words, and the
// name a step uses for it (`{{pageAddress}}`) is made here from the question. The name follows the question only while nothing
// depends on it: once a step uses it, or the recipe was saved with it (a routine keeps its answers by name), it stays. Pure.
import type { InputType, RecipeInput } from "./core";
import { dateVars } from "./core";
import { pathsIn } from "./stepWords";

/** The kinds of answer, in the order they are offered. */
export const KINDS: readonly { value: InputType; label: string }[] = [
  { value: "text", label: "Some text" }, { value: "day", label: "A day" }, { value: "note", label: "One of my notes" }, { value: "folder", label: "A folder" },
  { value: "choice", label: "One of a few choices" }, { value: "url", label: "A web address" }, { value: "path", label: "A file" }, { value: "task", label: "A task on the Board" }, { value: "event", label: "An event on my Schedule" },
];

const MOST = 32;
/** Words a template already means something by. */
const TAKEN: ReadonlySet<string> = new Set([...Object.keys(dateVars(0, 0)), "steps", "inputs", "item", "itemNumber", "input", "event"]);
/** A name nobody chose: what a new question has until it says something. */
const BLANK = /^input\d+$/;

/** "Which page?" → "whichPage". A question with no Latin letters gets a number. */
export function nameFrom(label: string, others: readonly string[]): string {
  const words = label.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/['’]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 4);
  const made = words.map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("").replace(/^\d+/, "").replace(/^[A-Z]/, (c) => c.toLowerCase()).slice(0, MOST - 2);
  const free = (n: string) => !others.includes(n) && !TAKEN.has(n);
  if (made && free(made)) return made;
  const base = made || "input";
  for (let n = made ? 2 : others.length + 1; ; n++) if (free(`${base}${n}`)) return `${base}${n}`;
}

/** Is this input used in any of these: the steps' own text, what they look at, the text for the agent? */
export const usesInput = (name: string, texts: unknown): boolean => pathsIn(texts).some((p) => p === name || p.startsWith(`${name}.`) || p === `inputs.${name}` || p.startsWith(`inputs.${name}.`));

/** The input with another question, and the name that goes with it. `keep`: its name has to stay. */
export function asking<T extends Pick<RecipeInput, "name" | "label">>(input: T, label: string, others: readonly string[], keep: boolean): T {
  const follows = !keep && (BLANK.test(input.name) || input.name === nameFrom(input.label, others));
  return { ...input, label, ...(follows ? { name: nameFrom(label, others) } : {}) };
}
