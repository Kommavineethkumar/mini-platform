import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import worker from "../src/worker";
import { MAX_ROWS, PROJECTS_KEY, draftsWidget, nextStep, projectRows, TEMPLATE_NAMES } from "../src/widgets";

function fakeKv(initial: Record<string, unknown> = {}, failMany = false) {
  const store = new Map(Object.entries(initial));
  const calls: string[] = [];
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("no"); },
    async cap(capability: string, op: string, args: any) {
      calls.push(`${capability}.${op}:${args.key ?? ""}`);
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if (op === "getMany") {
        if (failMany) throw new Error("storage is unavailable");
        // Like the host: keys with nothing stored are left out.
        return { values: Object.fromEntries((args.keys as string[]).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) };
      }
      if (op !== "get") throw new Error(`the widget may not ${op}`);
      return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null };
    },
  } as unknown as WorkerCtx;
  return { ctx, store, calls };
}

describe("Builder widget manifest", () => {
  it("is valid, none-effect, a subset of the app's capabilities, and its preview draws", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const caps = new Set(manifest.capabilities.map((c) => c.id));
    const actions = new Map(manifest.actions.map((a) => [a.id, a]));
    for (const w of manifest.widgets) {
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(actions.get(w.action)!.sideEffect).toBe("none");
      for (const n of w.needs) expect(caps.has(n)).toBe(true);
      expect(checkWidgetData(w.preview)).toBeNull();
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(w.privacy).toBe("private");
    }
  });
});

describe("Drafts widget shaping", () => {
  it("reads the stored list leniently, newest first", () => {
    expect(projectRows(null)).toEqual([]);
    expect(projectRows("x")).toEqual([]);
    expect(projectRows([{ id: "a", name: "A", blueprint: "b", updatedAt: 1 }, null, { id: "", name: "x", updatedAt: 2 }, { id: "c", name: 3, updatedAt: 3 }, { id: "d", name: "D", updatedAt: 9 }, { id: "e", name: "E", updatedAt: NaN }])).toEqual([{ id: "d", name: "D", updatedAt: 9 }, { id: "a", name: "A", updatedAt: 1 }]);
  });
  it("says what is next for a draft, and nothing for one that is not a draft", () => {
    const turn = (id: string, status = "done") => ({ id, status });
    const app = (head: number, ...turns: object[]) => ({ app: { head, turns } });
    expect(nextStep({ asked: "A tea timer" })).toMatch(/press Make it/);
    expect(nextStep({ visual: {}, asked: "x" })).toBe("Look it over, then add it");
    expect(nextStep({})).toBe("Look it over, then add it");
    expect(nextStep({ asked: "x", ...app(0, turn("t1")) })).toBe("Built. Add it to Mini");
    expect(nextStep({ ...app(0, turn("t1"), turn("t2", "failed")) })).toMatch(/failed/);
    expect(nextStep({ ...app(0, turn("t1"), turn("t2", "stopped")) })).toMatch(/was stopped/);
    expect(nextStep({ ...app(0, turn("t1")), sent: [{ version: "1", turn: "t1" }] })).toMatch(/^Up to date$/);
    expect(nextStep({ ...app(1, turn("t1"), turn("t2")), sent: [{ version: "1", turn: "t1" }] })).toBe("Changed since you added it");
    for (const bad of [null, "x", undefined]) expect(nextStep(bad)).toBe("");
    expect(nextStep({ app: "odd" })).toBe("Built. Add it to Mini");
  });
  it("takes a description, which only starts a draft", () => {
    for (const w of [draftsWidget([], {}), draftsWidget([{ id: "p", name: "Solo", updatedAt: 5 }], {})]) {
      expect(w.add).toMatchObject({ id: "builder.draft.create.v1", field: "sentence" });
      expect((w.add.done ?? "").length).toBeLessThanOrEqual(80);
    }
    expect(manifest.actions.find((a) => a.id === "builder.draft.create.v1")?.sideEffect).toBe("local");
  });
  it("is empty with a next step when there are no drafts", () => {
    const w = draftsWidget([], {});
    expect(w.kind).toBe("empty");
    expect(w.empty!.text).toMatch(/Say what you need/);
    expect(checkWidgetData(w)).toBeNull();
  });
  it("one draft, many drafts truncated, odd and long names", () => {
    const one = draftsWidget([{ id: "p", name: "Solo", updatedAt: 5 }], { p: { surfaces: ["main"], capabilities: [], version: "0.1.0" } }, 10);
    expect(one.items).toHaveLength(1);
    expect(one.items![0]).toMatchObject({ title: "Solo", subtitle: "Look it over, then add it", private: true, open: { app: "dev.mini.builder", view: "main", params: { project: "p" } } });
    expect(one.glance.text).toBe("1 draft");
    const rows = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: i === 0 ? "x".repeat(200) : i === 1 ? "   " : `<b>${i}</b>`, updatedAt: 100 - i }));
    const many = draftsWidget(rows, {});
    expect(many.items).toHaveLength(MAX_ROWS);
    expect(many.items![0].title.length).toBeLessThanOrEqual(60);
    expect(many.items![1].title).toBe("Untitled app");
    expect(many.footer!.text).toBe("4 more");
    expect(many.glance.text).toBe("9 drafts");
    expect(checkWidgetData(many)).toBeNull();
  });
});

describe("Drafts widget worker", () => {
  it("shows what Builder's own Store saved, reading only", async () => {
    const { ctx, store, calls } = fakeKv();
    // Builder's own Store writes the keys the widget reads: use it as the writer.
    const kv = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); } };
    const s = new Store(kv);
    const a = await s.create("Release tracker");
    await new Promise((r) => setTimeout(r, 3));
    const b = await s.create("Standup notes");
    const w = await worker["builder.widget.drafts.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.kind).toBe("list");
    expect(w.items!.map((i) => i.title)).toEqual(["Standup notes", "Release tracker"]);
    expect(w.items![0].id).toBe(b.projectId);
    expect(w.items![1].id).toBe(a.projectId);
    expect(w.items![0].subtitle).toMatch(/add it/);
    expect(calls.every((c) => c.startsWith("storage.kv.get"))).toBe(true);
    expect(JSON.stringify(w).length).toBeLessThan(50 * 1024);
  });
  it("leaves out a template that was only looked at, as Start does, and so do the lists of apps for the bar and the Agent", async () => {
    const { ctx, store } = fakeKv();
    const kv = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); } };
    const s = new Store(kv);
    // Starting an app from a template keeps what was open before it: the template itself, though nobody touched it.
    await s.save(draftOf("focus"));
    await s.create("Release tracker");
    expect((await s.projects()).map((p) => p.name)).toContain("Focus");
    const w = await worker["builder.widget.drafts.v1"](undefined, ctx);
    expect(w.items?.map((i) => i.title)).toEqual(["Release tracker"]);
    expect(w.glance?.text).toBe("1 draft");
    expect(JSON.stringify(await worker["builder.launcher.apps.v1"]({}, ctx))).not.toContain("legacy:");
    expect((await worker["builder.apps.list.v1"]({}, ctx)).apps.map((a) => a.name)).toEqual(["Release tracker"]);
    // One that was made into something by an earlier Builder is still theirs.
    await s.save({ ...draftOf("live"), name: "Packing" });
    expect((await worker["builder.widget.drafts.v1"](undefined, ctx)).items?.map((i) => i.title).sort()).toEqual(["Packing", "Release tracker"]);
    expect([...TEMPLATE_NAMES].sort()).toEqual(BLUEPRINTS.map((b) => b.draft.name).sort());
  });
  it("is empty on a fresh install and reads at most MAX_ROWS drafts", async () => {
    expect((await worker["builder.widget.drafts.v1"](undefined, fakeKv().ctx)).kind).toBe("empty");
    const init: Record<string, unknown> = { [PROJECTS_KEY]: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, blueprint: "b", updatedAt: i })) };
    const { ctx, calls } = fakeKv(init);
    const w = await worker["builder.widget.drafts.v1"](undefined, ctx);
    expect(calls).toEqual([`storage.kv.get:${PROJECTS_KEY}`, "storage.kv.getMany:"]); // the list, then the shown drafts in one call
    expect(w.items).toHaveLength(MAX_ROWS);
    expect(w.footer!.text).toBe("15 more");
  });
  it("survives a corrupt list and a draft that cannot be read", async () => {
    expect((await worker["builder.widget.drafts.v1"](undefined, fakeKv({ [PROJECTS_KEY]: { not: "a list" } }).ctx)).kind).toBe("empty");
    const { ctx } = fakeKv({ [PROJECTS_KEY]: [{ id: "p", name: "P", blueprint: "b", updatedAt: 1 }], "project:p": "garbage" });
    const w = await worker["builder.widget.drafts.v1"](undefined, ctx);
    expect(w.items![0]).toMatchObject({ title: "P" });
    expect(w.items![0].subtitle).toBeUndefined();
  });
  it("still lists the projects when the drafts cannot be read", async () => {
    const { ctx } = fakeKv({ [PROJECTS_KEY]: [{ id: "p", name: "P", blueprint: "b", updatedAt: 1 }], "project:p": draftOf("focus") }, true);
    const w = await worker["builder.widget.drafts.v1"](undefined, ctx);
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["P", undefined]]);
  });
});
