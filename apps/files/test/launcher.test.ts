// "Search files" in Mini's launcher: the manifest's command, what it finds, and what a row can do.
import { describe, expect, it, vi } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem, type LauncherSection } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { collabScopeKey } from "@mini/types";
import { RECENT_KEY } from "../src/core";
import { LAUNCHER_FILES } from "../src/launcherScreen";
import { dayOf } from "../src/shelf/asks";
import { newToken, type SharedFile } from "../src/shelf/shelf";
import { notePlace, SHARED_SHOWN } from "../src/shelf/teamHere";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const search = async (f: ReturnType<typeof fakeCtx>, query?: string) => {
  const s = await worker["files.launcher.search.v1"](query === undefined ? undefined : { query }, f.ctx) as unknown as { sections: LauncherSection[]; empty: { title: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  const items = s.sections.flatMap((x) => x.items);
  for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return { items, empty: s.empty.title };
};
const pathOf = (i: LauncherItem) => { const a = i.actions?.[0]; return a?.do === "open" ? a.params?.path : undefined; };

describe("Files in the launcher", () => {
  it("declares a search", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["search", "screen", "files.launcher.search.v1"]]);
  });

  it("finds files by name, the nearest first, and never a hidden, secret, trashed or generated one", async () => {
    const f = fakeCtx({ "src/deep/plan-b.md": "x", "Plan A.md": "x", "notes.txt": "the plan", ".plan": "x", "plan.pem": "x", ".git/plan": "x", "node_modules/plan/index.js": "x", "node_modules/plan.js": "x" });
    expect((await search(f, "plan")).items.map(pathOf)).toEqual(["Plan A.md", "src/deep/plan-b.md"]);
    expect((await search(f, "deep/ b")).items.map(pathOf)).toEqual(["src/deep/plan-b.md"]);
    expect((await search(f, "zebra")).empty).toBe("No files match");
    // Names only: it runs as the person types, so no file is read.
    expect(f.calls.some((c) => c.op === "read")).toBe(false);
  });

  it("shows recent files first, and a trashed one is gone after the refresh", async () => {
    const f = fakeCtx({ "a/report.pdf": "x" });
    expect((await search(f)).empty).toBe("No recent files");
    f.store.set(RECENT_KEY, [{ path: "a/report.pdf", size: 2048, mtime: 1 }]);
    const [row] = (await search(f)).items;
    expect(row).toMatchObject({ title: "report.pdf", subtitle: "a", icon: "reader" });
    expect(row?.actions?.map((a) => a.title)).toEqual(["Open file", "Copy path", "Type the path where I was", "Rename file", "Save a checkpoint", "Move to Trash"]);
    await worker["files.trash.v1"]({ path: "a/report.pdf" }, f.ctx);
    expect((await search(f)).items).toEqual([]);
  });

  it("says why when the workspace has no folder", async () => {
    const f = fakeCtx();
    const cap = f.ctx.cap;
    f.ctx.cap = async (capability, op, args) => { if (capability === "host.fs") throw new Error("This workspace has no folder."); return cap(capability, op, args); };
    await expect(search(f, "plan")).rejects.toThrow("This workspace has no folder.");
  });

  it("stays a screen Mini can draw whole with long names in any script", async () => {
    const f = fakeCtx(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${"漢".repeat(230)}/${"字".repeat(230)}plan\t${i}.md`, "x"])));
    expect((await search(f, "plan")).items).toHaveLength(LAUNCHER_FILES);
  });
});

describe("the team's shared files in the launcher", () => {
  const DAY = 86_400_000, scope = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "w1" }), room = `collab/v1/t/${scope}/shelf`;
  /** This device's own copy of the list, as the SDK keeps it, and who the person is there. */
  async function device(names: string[], { files = {} as Record<string, string>, on = true, opened = Date.now() } = {}) {
    const f = fakeCtx(files);
    f.ctx.settings = { labsShelf: on };
    f.ctx.context = { account: "acc", org: "org", workspace: "w1" };
    const cap = f.ctx.cap;
    f.ctx.cap = (async (capability: string, op: string, args: { keys?: string[]; prefix?: string }) => {
      if (capability === "storage.kv" && (op === "getMany" || op === "getPrefix")) f.calls.push({ capability, op, args });
      if (op === "getMany") return { values: Object.fromEntries((args.keys ?? []).map((k) => [k, f.store.get(k) ?? null])) };
      if (op === "getPrefix") return { entries: [...f.store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value })) };
      return cap(capability, op, args);
    }) as typeof cap;
    await notePlace({ get: async (k) => f.store.get(k), set: async (k, v) => f.store.set(k, v) }, "w1", scope, { id: "u-amy", name: "Acme" }, opened);
    f.store.set(`${room}/meta`, { seq: 1 });
    const put = (name: string, over: Partial<SharedFile> = {}, by = "u-ben") => {
      const id = newToken(), value: SharedFile = { v: 1, id, name, size: 10, by: { id: "u-ben", name: "Ben" }, at: opened - DAY, updatedAt: opened - DAY, version: 1, sha256: "a".repeat(64), pieces: 1, copy: newToken(), ...over };
      f.store.set(`${room}/e/${id}`, { value, seq: 1, by, at: opened - DAY });
      return id;
    };
    return { f, ids: names.map((n) => put(n)), put };
  }
  const open = (i?: LauncherItem) => { const a = i?.actions?.[0]; return a?.do === "open" ? a.params : undefined; };

  it("come under the person's own, by name, and open on the shelf", async () => {
    const { f, ids, put } = await device(["Team plan.md", "budget.csv"], { files: { "plan.md": "x" } });
    const mine = put("My plan.md", { by: { id: "u-amy", name: "Amy" } }, "u-amy");
    // What teammates' Minis would refuse too: a lie about the writer, and a name that is a path.
    put("Forged plan.md", {}, "u-mallory");
    put("../plan.md");
    const { items } = await search(f, "plan");
    expect(items.map((i) => [i.title, i.subtitle]).slice(0, 1)).toEqual([["plan.md", "Workspace folder"]]);
    expect(items.slice(1).map((i) => [i.title, i.subtitle]).sort()).toEqual([["My plan.md", "Shared by you"], ["Team plan.md", "Shared by Ben"]]);
    expect(items.slice(1).map(open)).toEqual(expect.arrayContaining([{ sharedItem: ids[0] }, { sharedItem: mine }]));
    // Whose name it is does not count, only the file's.
    expect((await search(f, "ben")).items).toEqual([]);
  });

  it("are there without a folder too, and only a few of them", async () => {
    const { f } = await device(Array.from({ length: 30 }, (_, i) => `plan ${i}.md`));
    const cap = f.ctx.cap;
    f.ctx.cap = async (capability, op, args) => { if (capability === "host.fs") throw new Error("This workspace has no folder."); return cap(capability, op, args); };
    expect((await search(f, "plan")).items).toHaveLength(SHARED_SHOWN);
    await expect(search(f, "zebra")).rejects.toThrow("This workspace has no folder.");
  });

  it("read nothing with the switch off, in a personal workspace, or before anything is typed", async () => {
    const reads = (f: ReturnType<typeof fakeCtx>) => f.calls.filter((c) => c.op === "getMany" || c.op === "getPrefix").length;
    const off = await device(["plan.md"], { on: false });
    expect((await search(off.f, "plan")).items).toEqual([]);
    const alone = await device(["plan.md"]);
    alone.f.ctx.context = { workspace: "w1" };
    expect((await search(alone.f, "plan")).items).toEqual([]);
    const idle = await device(["plan.md"]);
    await search(idle.f);
    expect([reads(off.f), reads(alone.f), reads(idle.f)]).toEqual([0, 0, 0]);
  });

  it("say from which day they are, and nothing after a month or once access was removed", async () => {
    const f = (await device(["plan.md"], { opened: Date.now() - 3 * DAY })).f;
    const s = await worker["files.launcher.search.v1"]({ query: "plan" }, f.ctx) as unknown as { sections: LauncherSection[] };
    expect(s.sections.map((x) => x.title)).toEqual([expect.stringMatching(/^Shared in Acme, as of [A-Z][a-z]{2} \d+$/)]);
    expect((await search((await device(["plan.md"], { opened: Date.now() - 31 * DAY })).f, "plan")).items).toEqual([]);
    const gone = await device(["plan.md"]);
    gone.f.store.set(`${room}/access-removed`, true);
    expect((await search(gone.f, "plan")).items).toEqual([]);
  });

  it("notes the place once a day", async () => {
    const set = vi.fn(async () => {}), store = new Map<string, unknown>(), kv = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); await set(); } };
    const now = Date.now();
    for (const at of [now, now, now + DAY]) await notePlace(kv, "w1", scope, { id: "u-amy", name: "Acme" }, at);
    expect(set).toHaveBeenCalledTimes(2);
    expect([...store.values()]).toEqual([{ v: 1, id: "u-amy", name: "Acme", on: dayOf(now + DAY) }]);
  });
});
