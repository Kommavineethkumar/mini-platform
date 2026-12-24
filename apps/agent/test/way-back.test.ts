// Every action that core/way-back.ts says Mini can put back is in its app, changes something in Mini, and its app's code answers with
// an undo. Whether that undo works is each app's own test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hasWayBack, waysBackByName } from "../src/core/way-back";

const APPS = join(import.meta.dirname, "../..");
const code = (dir: string): string => readdirSync(dir).map((f) => {
  const at = join(dir, f);
  return statSync(at).isDirectory() ? code(at) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? readFileSync(at, "utf8") : "";
}).join("\n");
const actions = new Map<string, { id: string; sideEffect: string; app: string }>();
for (const app of readdirSync(APPS)) {
  let m: { actions?: { id: string; sideEffect: string }[] };
  try { m = JSON.parse(readFileSync(join(APPS, app, "manifest.json"), "utf8")); } catch { continue; }
  for (const a of m.actions ?? []) actions.set(a.id, { ...a, app });
}

it("names only actions that exist, stay in Mini, and whose app names an undo", () => {
  const seen = new Map<string, string>();
  const wrong = waysBackByName().filter((id) => {
    const a = actions.get(id);
    if (!a || a.sideEffect === "none" || a.sideEffect === "external") return true;
    if (!seen.has(a.app)) seen.set(a.app, code(join(APPS, a.app, "src")));
    return !/\bundo\b/.test(seen.get(a.app)!) || !seen.get(a.app)!.includes(id);
  });
  expect(wrong).toEqual([]);
});

it("never calls what goes out, or a command, something that can be put back", () => {
  expect(hasWayBack({ id: "mail.send.v1", sideEffect: "external" })).toBe(false);
  expect(hasWayBack({ id: "terminal.run.v1", sideEffect: "local" })).toBe(false);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local" })).toBe(false);
  expect(hasWayBack({ id: "someapp.make.v1", sideEffect: "local", card: { undo: { state: "undoable" } } })).toBe(true);
  expect(hasWayBack({ id: "notes.update.v1", sideEffect: "local" })).toBe(true);
});
