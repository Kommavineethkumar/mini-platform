// The text selected in an app when the launcher opened, put into a note or a board task that is there already: a row in the
// Actions menu of a found note or task, and one row, "Add the selected text to a note or task…", that lists them to choose from
// by typing. Pure but for the two lists read on the press. The adding itself is one of the thing's actions (hitActions.ts), so
// hitMenu.ts asks what has to be asked and hitRun.ts runs it, says so and offers Undo. Not in the floating launcher: it has no selection.
import type { ActionInfo } from "@mini/types";
import { hitsFromNotes, hitsFromTasks, type CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import type { RowAction } from "../picker/Actions";
import type { BarSelection } from "./barRows";
import { named, type HitVerb } from "./hitActions";

const APPEND = "notes.append.v1", NOTES_LIST = "notes.list.v1", TASK_UPDATE = "teamboard.task.update.v1", TASK_GET = "teamboard.task.get.v1", TASKS_LIST = "teamboard.tasks.list.v1";
export const ADD_ID = "sel:add";
/** The newest notes and the open tasks listed at once. An older one is found by its name in the launcher and has the same action. */
const NOTES_MAX = 200, TASKS_MAX = 200;

type Reader = Pick<ActionInfo, "id">;
const has = (actions: readonly Reader[], ...ids: string[]) => ids.every((id) => actions.some((a) => a.id === id));
const notesOf = (out: unknown): string => {
  const notes = (out as { notes?: unknown } | null)?.notes;
  if (typeof notes !== "string") throw new Error("Mini could not read that task, so nothing was changed.");
  return notes;
};
/** Under what is there, one blank line between. */
const under = (there: string, text: string): string => (there.trim() ? `${there.trimEnd()}\n\n${text}` : text);

/** What adds `text` to `h`, or null for a thing that text cannot be added to. */
export function addVerb(h: CrossHit | null | undefined, text: string, actions: readonly Reader[]): HitVerb | null {
  if (!h?.ref || !text.trim() || h.facts?.private || h.facts?.readOnly) return null;
  const id = h.ref, name = named(h.title);
  if (h.kind === "note" && has(actions, APPEND)) return {
    id: "add-selected", title: "Add the selected text to this note", icon: "plus",
    // Notes answers with its own way back, which takes out only what was added.
    does: { do: "run", action: APPEND, input: { id, text, ...(h.workspace ? { expectedWorkspace: h.workspace } : {}) }, said: `Added the selected text to ${name}.`, question: `Add the selected text to ${name}?` },
  };
  if (h.kind !== "task" || !has(actions, TASK_UPDATE, TASK_GET)) return null;
  let before = "", after = "";
  return {
    id: "add-selected", title: "Add the selected text to this task", icon: "plus",
    does: {
      do: "run", action: TASK_UPDATE, input: { id }, said: `Added the selected text to the notes of ${name}.`, question: `Add the selected text to the notes of ${name}?`,
      first: { action: TASK_GET, input: { id }, add: (out) => { before = notesOf(out); after = under(before, text); return { notes: after }; } },
      // Its notes are put back only while they are as this left them: what somebody wrote since is not thrown away.
      backFrom: () => ({
        action: TASK_UPDATE, input: { id }, said: `Took the text out of ${name} again.`,
        first: { action: TASK_GET, input: { id }, add: (out) => { if (notesOf(out).trimEnd() !== after.trimEnd()) throw new Error("The task’s notes were changed since, so nothing was taken back."); return { notes: before }; } },
      }),
    },
  };
}

/** The one row for a note or task still to be chosen, or none when neither app can take it. */
export function addItems(sel: BarSelection | null, actions: readonly Reader[]): PaletteItem[] {
  const note = has(actions, APPEND, NOTES_LIST), task = has(actions, TASK_UPDATE, TASK_GET, TASKS_LIST);
  if (!sel || (!note && !task)) return [];
  return [{ id: ADD_ID, kind: "view", icon: "plus", title: `Add the selected text to a ${[note && "note", task && "task"].filter(Boolean).join(" or ")}…`, sub: "Choose which one by typing", keywords: ["append", "add to a note", "add to this task", "put in a note"] }];
}

export interface AddDeps {
  sel: BarSelection | null;
  actions: readonly ActionInfo[];
  /** Ask an action that only reads. */
  read: (id: string, input: Record<string, unknown>) => Promise<unknown>;
  workspace: string;
  act: (h: CrossHit, v: HitVerb) => void;
  menu: (m: { title: string; find: string; actions: RowAction[] }) => void;
  /** The launcher is still open with the same workspace in front. */
  live: () => boolean;
  notice: (text: string) => void;
}

/** Notes and open tasks that text can be added to, the newest first. */
async function places(d: AddDeps): Promise<CrossHit[]> {
  const from = async (id: string, input: Record<string, unknown>, make: (out: unknown, appId: string) => CrossHit[]): Promise<CrossHit[]> => {
    const a = d.actions.find((x) => x.id === id && x.sideEffect === "none");
    return a ? make(await d.read(id, input), a.appId) : [];
  };
  const asked = await Promise.allSettled([
    has(d.actions, APPEND) ? from(NOTES_LIST, { limit: NOTES_MAX }, (o, app) => hitsFromNotes(o, "", app, NOTES_MAX)) : [],
    has(d.actions, TASK_UPDATE, TASK_GET) ? from(TASKS_LIST, { limit: TASKS_MAX }, (o, app) => hitsFromTasks(o, "", app, TASKS_MAX)) : [],
  ]);
  if (asked.every((r) => r.status === "rejected")) throw new Error("Notes and Board did not answer. Try again.");
  const done = (h: CrossHit) => { const c = h.facts?.columns ?? [], last = h.facts?.reviewed ?? c.at(-1)?.id; return h.kind === "task" && c.length > 1 && h.facts?.column === last; };
  return asked.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).filter((h) => !done(h)).map((h) => ({ ...h, workspace: d.workspace }));
}

export function addTo(d: AddDeps) {
  const text = d.sel?.text ?? "";
  return {
    /** The row of a found note or task's own menu. */
    row: (h: CrossHit | null | undefined): RowAction | null => { const v = d.sel ? addVerb(h, text, d.actions) : null; return v && h ? { id: v.id, title: v.title, icon: v.icon, run: () => d.act(h, v) } : null; },
    /** Lists where it can go. True when `it` is the row that does. */
    run: (it: PaletteItem | undefined): boolean => {
      if (it?.id !== ADD_ID) return false;
      void places(d).then((all) => {
        if (!d.live()) return;
        const actions = all.flatMap((h): RowAction[] => {
          const v = addVerb(h, text, d.actions);
          return v ? [{ id: h.id.replace(/[^\w:.-]/g, "_"), title: h.kind === "task" ? `Task: ${h.title}` : h.title, icon: h.kind === "task" ? "kanban" : "note", section: h.kind, keywords: [h.kind], run: () => d.act(h, v) }] : [];
        });
        if (actions.length) d.menu({ title: "Add the selected text to", find: "Find a note or a task", actions }); else d.notice("There is no note or open task to add it to yet.");
      }, (e) => { if (d.live()) d.notice(e instanceof Error ? e.message : "Notes and Board did not answer. Try again."); });
      return true;
    },
  };
}
