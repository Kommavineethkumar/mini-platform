// An app's manifest says beforehand which changes can be put back. Every one that says so is held to its app's code, which has to answer
// with an undo; and the few that the Agent knows without the manifest are still needed. Whether an undo works is each app's own test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hasWayBack, unsaid } from "../src/core/way-back";

const APPS = join(import.meta.dirname, "../..");
const code = (dir: string): string => readdirSync(dir).map((f) => {
  const at = join(dir, f);
  return statSync(at).isDirectory() ? code(at) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? readFileSync(at, "utf8") : "";
}).join("\n");
const actions = new Map<string, { id: string; sideEffect: "none" | "local" | "external" | "destructive"; app: string; output?: unknown }>();
for (const app of readdirSync(APPS)) {
  let m: { actions?: { id: string; sideEffect: "local"; output?: unknown }[] };
  try { m = JSON.parse(readFileSync(join(APPS, app, "manifest.json"), "utf8")); } catch { continue; }
  for (const a of m.actions ?? []) actions.set(a.id, { ...a, app });
}

const changes = [...actions.values()].filter((a) => a.sideEffect === "local" || a.sideEffect === "destructive");

it("goes by what the apps say, and their code names an undo", () => {
  const seen = new Map<string, string>(), said = changes.filter((a) => hasWayBack(a));
  expect(said.length).toBeGreaterThan(200);
  expect(said.map((a) => a.id)).toEqual(expect.arrayContaining(["flashcards.cards.update.v1", "files.tidy.move.v1", "schedule.event.create.v1", "platform.reminder.set.v1"]));
  const wrong = said.filter((a) => {
    if (!seen.has(a.app)) seen.set(a.app, code(join(APPS, a.app, "src")));
    return !/\bundo\b/.test(seen.get(a.app)!);
  });
  expect(wrong.map((a) => a.id)).toEqual([]);
});

it("keeps no name that its app's manifest says already", () => {
  expect(unsaid().filter((id) => !changes.some((a) => a.id === id) || hasWayBack({ ...actions.get(id)!, id: "x.y.v1" }))).toEqual([]);
});

it("never calls what goes out, or a command, something that can be put back", () => {
  expect(hasWayBack({ id: "mail.send.v1", sideEffect: "external" })).toBe(false);
  expect(hasWayBack({ id: "terminal.run.v1", sideEffect: "local" })).toBe(false);
  expect(hasWayBack({ id: "recipes.run.v1", sideEffect: "local", output: { properties: { undo: { type: "object" } } } })).toBe(false);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local" })).toBe(false);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local", output: { properties: { undo: { type: "string" } } } })).toBe(false);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local", output: { properties: { undo: { type: ["object", "null"] } } } })).toBe(true);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local", card: { undo: { state: "undoable", note: "Take it out again by hand" } } } as never)).toBe(false);
  expect(hasWayBack({ id: "notes.update.v1", sideEffect: "local" })).toBe(true);
});
