// A recipe as a button (the Buttons tab, and a row of its own in Mini's command bar): the person gave it a colour, and one press
// runs it wherever they are. A button is not a second kind of thing. It is the recipe, so it asks, runs, is kept and is undone as
// every recipe is; its name and its icon are the recipe's own. Pure, shared by the worker and the view.
import type { Recipe, RecipeInput } from "./core";
import { QUESTION } from "./question";

export const BUTTON_TONES = ["blue", "teal", "green", "amber", "orange", "red", "pink", "violet"] as const;
export type ButtonTone = (typeof BUTTON_TONES)[number];
export const TONE_NAMES: Readonly<Record<ButtonTone, string>> = { blue: "Blue", teal: "Teal", green: "Green", amber: "Yellow", orange: "Orange", red: "Red", pink: "Pink", violet: "Violet" };

export interface RecipeButton { tone: ButtonTone; /** When it was made one (unix ms): the order they stand in. */ at: number }

const isTone = (v: unknown): v is ButtonTone => (BUTTON_TONES as readonly unknown[]).includes(v);

/** What a recipe keeps of being a button, read from anything: nothing when it is not one. */
export function readButton(v: unknown): RecipeButton | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { tone, at } = v as { tone?: unknown; at?: unknown };
  return { tone: isTone(tone) ? tone : "blue", at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

export type ButtonRecipe = Recipe & { button: RecipeButton };
export const isButton = (r: Recipe): r is ButtonRecipe => r.button !== undefined;
/** The buttons, the one made first at the front. */
export const buttonsOf = (recipes: readonly Recipe[]): ButtonRecipe[] => recipes.filter(isButton).sort((a, b) => a.button.at - b.button.at || a.title.localeCompare(b.title));

/** The next button's colour: the first that no button has yet, so they are easy to tell apart. */
export function nextTone(recipes: readonly Recipe[]): ButtonTone {
  const count = (t: ButtonTone) => recipes.filter((r) => r.button?.tone === t).length;
  return BUTTON_TONES.reduce((best, t) => (count(t) < count(best) ? t : best), BUTTON_TONES[0]);
}

export const asButton = (r: Recipe, tone: ButtonTone, at: number): Recipe => ({ ...r, button: { tone, at } });
export const notButton = ({ button: _, ...r }: Recipe): Recipe => r;

/** "Asks for a page and a day", on a tile. */
export function asksLine(inputs: readonly Pick<RecipeInput, "label">[]): string {
  const names = inputs.map((i) => i.label.replace(/[?？]\s*$/, "").trim()).filter(Boolean);
  if (!names.length) return "";
  return `Asks: ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`;
}

/** One step, for a window that shows a run: its words, the app it is in, and whether it waits for the person. */
export interface ButtonStep { label: string; app?: string; asks?: "first" | "question" }
/** A button as Mini's command bar needs it (`recipes.buttons.list.v1`). */
export interface ButtonInfo {
  id: string; title: string; description?: string; icon: string; tone: ButtonTone; inputs: RecipeInput[]; steps: ButtonStep[];
  /** It hands something to the agent after its steps. */
  agent?: true;
  /** The apps it needs that are not here, by name. */
  needs?: string[];
  /** The first of them, to get it. */
  get?: string;
}

export function buttonInfo(r: ButtonRecipe, stepName: (s: Recipe["steps"][number]) => string, appOf: (action: string) => string | undefined, needs: readonly string[], get?: string): ButtonInfo {
  return {
    id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}), icon: r.icon, tone: r.button.tone, inputs: r.inputs,
    steps: r.steps.map((s) => { const app = appOf(s.action); return { label: stepName(s), ...(app ? { app } : {}), ...(s.action === QUESTION ? { asks: "question" as const } : s.ask ? { asks: "first" as const } : {}) }; }),
    ...(r.prompt.trim() ? { agent: true as const } : {}), ...(needs.length ? { needs: [...needs], ...(get ? { get } : {}) } : {}),
  };
}
