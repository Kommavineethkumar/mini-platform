// Ready ideas for the apps a person made (docs/design/recipes-made-apps.md): found by the shape of a table (it has a stage, a date),
// never by its name. Each is a recipe and a routine filled in, shown before anything is saved; nothing runs until the person presses
// Save. They need no AI and change nothing in the app they start from. Pure.
import type { Recipe, RecipeInput, RecipeStep } from "./core";
import { type MadeTable, an, upper } from "./made";
import type { RoutineStart } from "./offer";
import { RECORD } from "./events";
import { AHEAD, type RecordStart, overIn, oversOf, recordStart, recordWhen } from "./recordStart";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", MINI = "dev.mini.platform";
const TASK = "teamboard.task.create.v1", APPEND = "notes.append.v1", TELL = "platform.notify.v1", LIST = "recipes.text.list.v1";

export interface MadeIdea { key: string; appId: string; app: string; /** "When a customer’s stage becomes “Won”, add a task to Board." */ says: string; recipe: Recipe; start: RoutineStart }

const input = (name: string, label: string, more: Partial<RecipeInput> = {}): RecipeInput => ({ name, label, type: "text", required: true, ...more });
const recipeOf = (r: Pick<Recipe, "title" | "description" | "icon" | "inputs" | "apps"> & Partial<Pick<Recipe, "mode">> & { steps: RecipeStep[] }): Recipe =>
  ({ id: "", category: "other", mode: "ask", prompt: "", actions: [...new Set(r.steps.map((s) => s.action))], ...r, title: r.title.slice(0, 80) });
const onRecord = (record: RecordStart, eventInputs: Record<string, string>): RoutineStart => ({ event: RECORD, record, eventInputs });

/** `has`: whether an action is there to be used. */
export function ideasFor(t: MadeTable, has: (action: string) => boolean): MadeIdea[] {
  const out: MadeIdea[] = [], add = (id: string, says: string, recipe: Recipe, start: RoutineStart) => out.push({ key: `${t.list} ${id}`, appId: t.appId, app: t.app, says, recipe, start });
  const one = upper(t.one), who = input("name", one), title = { name: t.title };

  const becomes = recordStart(t, "becomes");
  if (becomes && becomes.value && has(TASK) && t.fields.some((f) => f.name === becomes.field && f.type === "choice")) {
    add("follow", `When ${recordWhen(becomes)}, add a task to Board to follow up.`, recipeOf({
      title: `Follow up with ${an(t.one)}`, description: `Adds a task to Board for ${an(t.one)} in ${t.app}.`, icon: "kanban", apps: [t.appId, BOARD],
      inputs: [input("task", "Task", { default: "Follow up" }), who],
      // Board is shared with a workspace, so adding to it by itself needs Full; the step below is all this recipe may do.
      mode: "full", steps: [{ label: "Add a task to Board", action: TASK, input: { title: "{{task}}: {{name}}", notes: `From ${t.app}, {{today}}.` } }],
    }), onRecord(becomes, title));
  }

  const due = recordStart(t, "due"), when = t.fields.find((x) => x.name === due?.field);
  if (due?.field && when && AHEAD.test(when.words) && has(TELL)) {
    const f = when, day = { ...due, days: 1 };
    add("due", `When ${recordWhen(day)}, tell me.`, recipeOf({
      title: `Tell me about ${t.many} the day before`, description: `Shows a short message about ${an(t.one)} in ${t.app}.`, icon: "bell", apps: [t.appId, MINI],
      inputs: [who, input("day", upper(f.words))],
      steps: [{ label: "Show a message", action: TELL, input: { text: `{{name}}: ${f.words} on {{day}}` } }],
    }), onRecord(day, { ...title, day: due.field }));
  }

  const over = overIn(t);
  if (over && has(APPEND)) {
    const f = t.fields.find((x) => x.name === over.field), name = `${upper(t.many)} still open`;
    const extra = due?.field ? `{{item.${due.field}}}` : f?.type === "choice" ? `{{item.${f.name}}}` : "";
    add("open", `Every Friday, a note with the ${t.many} that are still open.`, recipeOf({
      title: name, description: `Lists the ${t.many} in ${t.app} that are not finished, in one note.`, icon: "note", apps: [t.appId, NOTES],
      inputs: [input("note", "Name of the note", { default: name })],
      steps: [
        { label: `Look at your ${t.many}`, action: t.list, input: { limit: 200, ...(due?.field ? { sort: due.field } : {}) } },
        { label: "Put the open ones in a list", action: LIST, input: { items: "{{steps.0.output.items}}", where: f?.type === "yesno" ? { field: over.field, is: "not", value: true } : oversOf(f).map((value) => ({ field: over.field, is: "not", value })), line: `- {{item.${t.title}}}${extra ? `, ${extra}` : ""}` } },
        { label: "Write them in one note", action: APPEND, input: { title: "{{note}}", heading: "The latest list", text: "Looked on {{today}}.\n\n{{steps.1.output.text}}", replace: true }, when: { value: "{{steps.1.output.count}}", is: "some" } },
      ],
    }), { schedule: { kind: "days", days: [5], at: "16:00" } });
  }

  if (!becomes && !t.fields.some((f) => f.type === "link") && has(TELL)) { // what belongs to another record is kept while looking at it
    const added = recordStart(t, "added");
    if (added) add("added", `When ${recordWhen(added)}, tell me.`, recipeOf({
      title: `Tell me about a new ${t.one}`, description: `Shows a short message when ${an(t.one)} is added to ${t.app}.`, icon: "bell", apps: [t.appId, MINI],
      inputs: [who], steps: [{ label: "Show a message", action: TELL, input: { text: `New ${t.one}: {{name}}` } }],
    }), onRecord(added, title));
  }
  return out;
}

/** The most that show, and of one table. */
export const IDEAS_MOST = 4;
/** A few ideas over all the apps: the table with the most to go on first, and none that the person has a recipe for already. */
export function madeIdeas(tables: readonly MadeTable[], has: (action: string) => boolean, recipes: readonly Pick<Recipe, "title">[]): MadeIdea[] {
  const there = new Set(recipes.map((r) => r.title));
  const each = tables.map((t) => ideasFor(t, has).filter((i) => !there.has(i.recipe.title))).sort((a, b) => b.length - a.length);
  // One of each app in turn, so a second app is not left out by the first one's tables.
  const apps = new Map<string, MadeIdea[]>();
  for (const i of each.flat()) apps.set(i.appId, [...(apps.get(i.appId) ?? []), i]);
  const out: MadeIdea[] = [];
  for (let n = 0; out.length < IDEAS_MOST && [...apps.values()].some((l) => l.length > n); n++) for (const l of apps.values()) if (l[n] && out.length < IDEAS_MOST) out.push(l[n] as MadeIdea);
  return out;
}
