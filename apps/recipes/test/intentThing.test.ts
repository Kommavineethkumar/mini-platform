import { checkManifest } from "@mini/sdk/vite";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ROOT, RUN_ON_INTENT, thingOf, withIntentThing } from "../src/ui/intentThing";

const file = { kind: "file", path: `${ROOT}/notes/plan.md`, title: "plan.md" };

describe("a file or folder handed over to run a recipe on", () => {
  it("is an intent Recipes declares, opening its main view", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.intents).toEqual([{ intent: RUN_ON_INTENT, title: "Run a recipe on it", view: "main" }]);
  });
  it("becomes the thing to run on, whatever else came with it", () => {
    expect(withIntentThing({ intent: RUN_ON_INTENT, data: { ...file, extra: "x" }, from: "dev.mini.files" })).toEqual({ forThing: file });
    expect(thingOf({ kind: "folder", path: ROOT, title: " " })).toEqual({ kind: "folder", path: ROOT, title: "Workspace" });
    expect(thingOf({ kind: "file", path: `${ROOT}/a.txt` })).toEqual({ kind: "file", path: `${ROOT}/a.txt`, title: "a.txt" });
    expect(thingOf({ ...file, title: `a\n${"b".repeat(400)}` })?.title).toHaveLength(200);
  });
  it("leaves the params of every other way in as they are", () => {
    const params = { recipeId: "daily-digest" };
    expect(withIntentThing(params)).toBe(params);
    const other = { intent: "share.url", data: file };
    expect(withIntentThing(other)).toBe(other);
  });
  it("takes only a file or folder inside the workspace, and otherwise just opens", () => {
    for (const bad of [
      undefined, "x", { ...file, kind: "note" }, { ...file, path: "/etc/passwd" }, { ...file, path: `${ROOT}/../x` }, { ...file, path: `${ROOT}x` },
      { ...file, path: `${ROOT}/a\u0000b` }, { ...file, path: 4 }, { ...file, path: ROOT }, { ...file, path: `${ROOT}/${"a".repeat(5000)}` },
    ]) {
      expect(thingOf(bad)).toBeUndefined();
      expect(withIntentThing({ intent: RUN_ON_INTENT, data: bad, recipeId: "sneaky" })).toEqual({});
    }
  });
  it("opens as a routine when it names a recipe of Mini's that takes it, and only that thing goes in", () => {
    const folder = { kind: "folder", path: `${ROOT}/Downloads`, title: "Downloads" };
    const ask = (data: Record<string, unknown>) => withIntentThing({ intent: RUN_ON_INTENT, data: { ...folder, ...data } });
    const routine = { onlyOne: true, label: "Tidy Downloads" };
    expect(ask({ recipeId: "tidy-folder", inputs: { by: "Kind", folder: "/etc" }, routine })).toEqual({ recipeId: "tidy-folder", inputs: { by: "Kind", folder: "Downloads" }, routine });
    // No recipe of Mini's, one that takes no folder, or no routine asked for: the person picks what to run on it, as before.
    for (const other of [{ recipeId: "mine", routine }, { recipeId: "checklist-again", routine }, { recipeId: "tidy-folder" }, { routine }]) expect(ask(other)).toEqual({ forThing: folder });
  });
  it("sets up a recipe of Mini's that needs no such thing, with only the choices it has", () => {
    const routine = { onlyOne: true };
    const ask = (data: Record<string, unknown>) => withIntentThing({ intent: RUN_ON_INTENT, data: { kind: "recipe", ...data } });
    expect(ask({ recipeId: "mini-size", inputs: { disk: "20 GB", memory: "1000 percent", other: "x" }, routine })).toEqual({ recipeId: "mini-size", inputs: { disk: "20 GB" }, routine });
    expect(ask({ recipeId: "daily-log", inputs: { text: "words from somewhere" }, routine })).toEqual({ recipeId: "daily-log", inputs: {}, routine });
    for (const bad of [{ recipeId: "mine", routine }, { recipeId: "mini-size" }, { routine }]) expect(ask(bad)).toEqual({});
  });
});
