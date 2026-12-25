// Ready-made recipes for a page the person watches in the Browser (docs/design/recipes-page-change.md, "Ready-made ones"): what to do
// when it changes, offered where a recipe is chosen for that page (ui/PagePicks.tsx). One is kept as the person's own when they save it.
//
// Each says what it would write, made from its own step with what the page last said, so the line and the recipe can't come apart. What a
// page says is ticked for its answers here, by us, and shown as such in the sheet; a link from elsewhere cannot do that (../offer.ts).
// They need no AI, and nothing of the page's words decides where something goes (../pageWords.ts). Pure.
import { type Recipe, type RecipeInput, type RecipeStep, renderDeep, templateVars } from "../core";
import { PAGE_EVENT, fillFor } from "../events";
import type { RoutineStart } from "../offer";
import type { WatchRef, WatchedPage } from "../pageChange";
import type { PageWords } from "../pageWords";
import { exampleWords } from "../whenTry";

export interface PagePick { id: string; app: string; recipe: Recipe; eventInputs: Record<string, string>; /** What it writes, from its step's input as it would be. */ line: (input: Record<string, string>, day: string) => string; /** Why it would write nothing, when it would. */ nothing?: string }

const NAME: RecipeInput = { name: "name", label: "Page", type: "text", required: true }, URL: RecipeInput = { name: "url", label: "Page address", type: "url", required: true };
const NEWS: RecipeInput = { name: "news", label: "What is new", type: "text" }, DAY: RecipeInput = { name: "day", label: "Day", type: "text" };
const LINES: RecipeInput = { name: "lines", label: "What changed", type: "text", multiline: true };
const TAKES = { name: "title", url: "url", lines: "lines" };
/** What a recipe of the person takes: one kept before there were lines asks for `news`. Only what it asks for. */
const takes = (p: PagePick, recipe: Recipe): Record<string, string> => fillFor(PAGE_EVENT, recipe.inputs, { news: "news", ...p.eventInputs });
/** Several lines as one, for the line that says what it would write. */
const oneLine = (s: string): string => s.trim().replace(/^• /, "").replace(/\s*\n(?:• )?/g, " · ");
const pick = (id: string, app: string, r: Pick<Recipe, "title" | "description" | "icon" | "inputs"> & Partial<Pick<Recipe, "mode">>, step: RecipeStep, eventInputs: Record<string, string>, line: PagePick["line"], nothing?: string): PagePick =>
  ({ id, app, eventInputs, line, ...(nothing ? { nothing } : {}), recipe: { id, category: "browser", mode: "ask", prompt: "", ...r, apps: [app], actions: [step.action], steps: [step] } });

export const PAGE_PICKS: readonly PagePick[] = [
  pick("page-change-note", "dev.mini.notes", {
    title: "Write it in a note", description: "Adds to your “Page changes” note: the day, the page and which lines are new or gone. The latest is on top.", icon: "note", inputs: [NAME, URL, LINES],
  }, { label: "Write the line", action: "notes.append.v1", input: { title: "Page changes", at: "top", text: "- {{date}}, [{{name}}](<{{url}}>)\n{{lines}}" } }, TAKES, (i) => oneLine(i.text ?? "")),
  pick("page-change-todo", "dev.mini.notes", {
    title: "Add a to-do", description: "Adds a line to tick off in your To-dos note. If the news names a day, that is when it is due.", icon: "check", inputs: [NAME, URL, NEWS],
  }, { label: "Add the to-do", action: "notes.todo.add.v1", input: { text: "Look at [{{name}}](<{{url}}>): {{news}}" } }, { name: "title", url: "url", news: "news" }, (i) => i.text ?? ""),
  pick("page-change-board", "dev.mini.teamboard", {
    // Board is shared with a workspace, so adding to it by itself needs Full; the step below is all this recipe may do.
    title: "Make a task on Board", description: "Adds a task to the board of the workspace you are in. Everyone there sees it, with which lines are new or gone on the page.", icon: "kanban", inputs: [NAME, URL, LINES], mode: "full",
  }, { label: "Add the task", action: "teamboard.task.create.v1", input: { title: "Look at {{name}}", notes: "{{lines}}\n\n{{url}}" } }, TAKES, (i) => `${i.title}: ${oneLine(i.notes?.split("\n\n")[0] ?? "")}`),
  pick("page-change-day", "dev.mini.schedule", {
    title: "Put its day in Schedule", description: "Adds the day that the news names as a whole day in Schedule, for you alone. When the news names no day, it adds nothing.", icon: "cal", inputs: [NAME, URL, LINES, DAY],
  }, {
    // The page chooses the day: one that Schedule does not take (more than a year ahead) is passed over, and does not pause the routine.
    label: "Add the day", action: "schedule.event.create.v1", input: { title: "{{name}}", date: "{{day}}", until: "{{day}}", notes: "{{lines}}\n\n{{url}}" }, when: { value: "{{day}}", is: "some" }, onFail: "carry",
  }, { ...TAKES, day: "date" }, (i, day) => `${day}: ${i.title}`, "Nothing this time: the news named no day."),
];

const inWords = (day: string): string => { const d = new Date(`${day}T12:00:00`); return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }); };
/** What one would write for this page, as it reads: from what the page last said, or made up when it had no news yet. */
export function pickLine(p: PagePick, page: Pick<WatchedPage, "title" | "url" | "last">, now: number, tz: number, kept?: Recipe): string {
  // One the person has already says what theirs would write, as long as it is still one step of the same kind.
  const recipe = kept?.steps.length === 1 && kept.steps[0]?.action === p.recipe.steps[0]?.action ? kept : p.recipe;
  const words: PageWords = page.last ?? exampleWords(now), of: Record<string, string | undefined> = { title: page.title, url: page.url, ...words };
  const fill = takes(p, recipe), values = Object.fromEntries(recipe.inputs.map((i) => [i.name, of[fill[i.name] ?? ""] ?? ""]));
  if (p.nothing && !values.day) return p.nothing;
  const input = renderDeep(recipe.steps[0]?.input ?? {}, templateVars(values, now, tz)) as Record<string, string>;
  return p.line(input, inWords(values.day ?? "")).replace(/^- /, "").replace(/\[([^\]]*)\]\(<[^>]*>\)/g, "$1");
}

/** The sheet it opens, filled in. Nothing is kept or runs until the person saves it. */
export const pageStart = (p: PagePick, watch: WatchRef, recipe = p.recipe): RoutineStart => ({ event: PAGE_EVENT, watch, eventInputs: takes(p, recipe), label: `${p.recipe.title}: ${watch.title}`.slice(0, 80) });
