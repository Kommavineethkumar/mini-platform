import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { FILE_PREFIX, pathKey } from "../src/keep";
import worker from "../src/worker";

const folder: Record<string, { name: string; kind: string; size: number; mtime: number }[]> = {
  "${workspace}": [{ name: "old.csv", kind: "file", size: 20, mtime: 1 }, { name: "money", kind: "dir", size: 0, mtime: 0 }, { name: "a.txt", kind: "file", size: 1, mtime: 9 }],
  "${workspace}/money": [{ name: "Budget.xlsx", kind: "file", size: 2_300_000, mtime: 5 }],
};
const recent = (path: string, at: number, more = {}) => ({ [FILE_PREFIX + pathKey(path)]: { path, at, ...more } });
const make = (kv: Record<string, unknown> = {}) => createTestHost({ manifest, kv, actor: { kind: "user" }, caps: { "host.fs": (_op, a: { path: string }) => ({ entries: folder[a.path] ?? [] }) } });
type Screen = { sections: { title: string; items: LauncherItem[] }[] };
const screen = async (ctx: WorkerCtx): Promise<Screen> => {
  const s = await worker["tables.launcher.open.v1"](undefined, ctx);
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of (s as unknown as Screen).sections.flatMap((x) => x.items).flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s as unknown as Screen;
};

describe("Tables in the launcher", () => {
  it("is found by the words people use for such files", () => {
    const [c] = launcherCommandsOf(manifest);
    expect(c).toMatchObject({ id: "open", title: "Open a table", mode: "screen" });
    expect(c?.keywords).toEqual(expect.arrayContaining(["spreadsheet", "excel", "csv", "budget", "average"]));
  });

  it("lists the files opened lately, then the ones of the workspace, newest first", async () => {
    const { ctx } = make({ ...recent("gone/x.csv", 5), ...recent("old.csv", 9, { unsaved: 3 }) });
    const s = await screen(ctx);
    expect(s.sections.map((x) => [x.title, x.items.map((i) => i.title)])).toEqual([["Opened lately", ["old.csv", "x.csv"]], ["In this workspace", ["Budget.xlsx"]]]);
    const [old, x] = s.sections[0].items;
    expect([old?.tags, old?.actions?.map((a) => a.title), x?.actions?.map((a) => a.title)]).toEqual([[{ text: "3 changes not saved" }], ["Open table", "Copy path"], ["Open table", "Copy path", "Remove from this list"]]);
    expect(s.sections[1].items[0]?.actions?.[0]).toMatchObject({ do: "open", view: "main", params: { path: "money/Budget.xlsx" } });
  });

  it("answers an agent, a run and another app with an empty list", async () => {
    const h = make(recent("old.csv", 9));
    for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }] as const) {
      expect(JSON.stringify(await h.run(worker, "tables.launcher.open.v1", undefined, who))).not.toContain("old.csv");
    }
    expect(h.calls.filter((c) => c.capability === "host.fs")).toEqual([]);
  });
});

it("answers the launcher's search with the files opened here, without looking through a folder, and only for the person", async () => {
  const h = make({ ...recent("money/Budget.xlsx", 5), ...recent("old.csv", 9) });
  const out = await h.run(worker, "tables.launcher.find.v1", { query: "budget" }) as unknown as Screen;
  expect([launcherSearchOf(manifest)?.action, checkLauncherScreen(out)]).toEqual(["tables.launcher.find.v1", null]);
  expect(out.sections.flatMap((s) => s.items).map((i) => [i.title, i.actions?.[0]])).toMatchObject([["old.csv", { do: "open" }], ["Budget.xlsx", { do: "open", params: { path: "money/Budget.xlsx" } }]]);
  expect(h.calls.filter((c) => c.capability === "host.fs")).toEqual([]);
  expect(JSON.stringify(await h.run(worker, "tables.launcher.find.v1", {}, { task: "run_1" }))).not.toContain("old.csv");
});

it("takes a file off the list, but not one with changes that are not saved", async () => {
  const h = make({ ...recent("a.csv", 1), ...recent("b.csv", 2, { unsaved: 1 }) });
  expect(await h.run(worker, "tables.forget.v1", { path: "a.csv" })).toEqual({ forgotten: true });
  expect(await h.run(worker, "tables.forget.v1", { path: "b.csv" })).toEqual({ forgotten: false });
  expect([...h.kv.keys()]).toEqual([FILE_PREFIX + pathKey("b.csv")]);
});

it("declares an action for each handler, and none that answers with what is in a table", () => {
  expect(Object.keys(worker).sort()).toEqual(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort());
  expect(manifest.actions.map((a) => a.id).sort()).toEqual(["tables.ask.v1", "tables.choose.v1", "tables.find.v1", "tables.forget.v1", "tables.launcher.find.v1", "tables.launcher.open.v1", "tables.new.v1", "tables.open.v1"]);
});
