// The words under the fields people meet when they make a recipe come from the apps' manifests. The ones for the most used actions
// are written for a person; the agent reads the same ones, so what a value has to look like stays in them.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { valueWords } from "../src/stepWords";
import { fieldsOf } from "../src/stepFields";

const APPS = join(__dirname, "../..");
const ACTIONS = new Map(readdirSync(APPS).flatMap((dir) => {
  try { return (JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")).actions as { id: string; input?: unknown }[]).map((a) => [a.id, a.input] as const); } catch { return []; }
}));
const USED = ["notes.create.v1", "notes.append.v1", "notes.todos.open.v1", "notes.todos.ticked.v1", "notes.todos.dated.v1", "notes.list.v1", "notes.search.v1", "notes.unchanged.v1", "files.list.v1", "files.search.v1", "files.read.v1", "files.large.v1", "files.copy.v1", "files.move.v1", "browser.open.v1", "browser.read.v1", "browser.search.v1", "browser.bookmarks.list.v1", "browser.history.search.v1", "schedule.events.list.v1", "schedule.event.create.v1", "teamboard.report.v1", "teamboard.tasks.list.v1", "platform.notify.v1", "platform.reminder.set.v1", "platform.model.ask.v1"];

it.each(USED)("says what each field of %s is for in plain words", (id) => {
  const fields = fieldsOf(ACTIONS.get(id));
  expect(fields).not.toBeNull();
  for (const f of (fields ?? []).filter((x) => x.kind !== "other" && !["maxBytes", "includeGit", "tzOffsetMinutes"].includes(x.key))) {
    expect(`${f.label} ${f.hint ?? ""}`, f.key).not.toMatch(/millisecond|\.v\d|expected|workspace has changed|revision/i);
    // The name of the field in the code is not all there is to go by.
    expect(f.hint !== undefined || f.label !== valueWords(f.key), f.key).toBe(true);
  }
});
