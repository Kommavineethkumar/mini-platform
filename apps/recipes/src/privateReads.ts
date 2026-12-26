// Steps that read something an app gives to recipes only once the person turned that on there, and only for a run they started
// themselves. The switch is the app's own, pressed in its settings: Recipes says what to turn on and opens it (ui/AskToRead.tsx).
//
// The app decides, and refuses before it reads. It knows from the host that Recipes is asking and whether an agent is behind it,
// but not who started a routine or where a recipe came from: that is said here, as `startedBy` at every call, over whatever the
// step itself says. Left unsaid it is not the person's, so a new way to start a run reads nothing until it says who began it.
//
// Schedule's Only me events are older and work another way (ui/OnlyMe.tsx): they come back without words, and are not refused.
//
// Pure: no DOM, nothing stored, nothing called.
import type { Creator, Recipe } from "./core";

export interface PrivateApp {
  app: string;
  /** Tells Recipes whether the switch is on: `{ on }`. */
  allowed: string;
  /** The switch's key in the app's settings. */
  row: string;
  /** What is asked for, under the app's name. */
  needs: string;
  say: string;
  button: string;
}

const ARTICLES: PrivateApp = {
  app: "dev.mini.articles", allowed: "articles.recipes.allowed.v1", row: "recipesReadSaved",
  needs: "Needs your OK in Articles",
  say: "Turn on “Let recipes and routines read my saved pages and highlights” in Articles’ settings.",
  button: "Open Articles’ settings",
};
const READS: Readonly<Record<string, PrivateApp>> = { "articles.recipes.unread.v1": ARTICLES, "articles.recipes.highlights.v1": ARTICLES };

export const isPrivateRead = (action: string): boolean => Object.hasOwn(READS, action);
/** The apps with a switch that a recipe's own steps need, each once. */
export const privateAppsOf = (r: Pick<Recipe, "steps">): PrivateApp[] => [...new Set(r.steps.flatMap((s) => READS[s.action] ?? []))];
/** The one step for a run that met a switch that is off: its settings. The app's own sentence names the switch. */
export const switchFor = (action: string, reason: string): PrivateApp | undefined => (isPrivateRead(action) && /\bTurn on “/.test(reason) ? READS[action] : undefined);

export const STARTED_BY_PERSON = { startedBy: "person" } as const;
/** The input of a private read, with who started the run as Recipes knows it. */
export const saidWho = (input: Record<string, unknown>, mine: boolean): Record<string, unknown> => ({ ...input, startedBy: mine ? "person" : "other" });

/**
 * Did the person start `recipes.run.v1` themselves: Mini or the command line as them, or Recipes' own view? Not an agent's run, not
 * another app, the Agent's own included, and not a step of another recipe (`alone`), whose own start is not known here.
 */
export const personStarted = (ctx: { actor: { kind: string; appId?: string }; task?: string | undefined }, alone: unknown): boolean =>
  !ctx.task && alone !== true && (ctx.actor.kind === "user" || (ctx.actor.kind === "app" && ctx.actor.appId === "dev.mini.recipes"));
/** The same for a routine: made by the person, and started by them, their schedule or what they chose for it to follow (`by`). */
export const personsRoutine = (by: Creator, alone: boolean, note: boolean): boolean => by === "you" && !alone && !note;

/** What a run keeps of such a step, and of Recipes' own text steps after it: how many. Agents and apps may list a routine's runs. */
export const countOnly = (output: unknown): { count?: number } => {
  const n = (output as { count?: unknown } | null | undefined)?.count;
  return typeof n === "number" ? { count: n } : {};
};
