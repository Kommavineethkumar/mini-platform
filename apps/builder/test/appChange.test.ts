// What Mini's Agent can do about an app that is made already: find it, and leave a change for the person to read and send.
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { keepChange, listApps, MAX_CHANGE } from "../src/core/appChange";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { addDraft, changeKey, type KvLike, Store } from "../src/core/persist";
import { markedOut, withSent } from "../src/core/published";
import type { Draft } from "../src/core/types";
import worker from "../src/worker";

const memory = () => {
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); } };
  return { kept, kv };
};
async function app(name: string, projectId: string, id = `com.acme.${projectId}-a1b2c3`): Promise<Draft & { projectId: string }> {
  const made = await commit(undefined, { html: `<h1>${name}</h1>`, header: { name, description: `${name} for the team.`, icon: "list", permissions: [] }, ask: name, status: "done" });
  return { ...withApp(draftOf("focus"), made), projectId, id, name };
}
const published = (d: Draft & { projectId: string }) => ({ ...d, ...markedOut({ ...d, sent: withSent(undefined, { version: "1.0.1", turn: d.app?.turns[0]?.id ?? "" }) }, "1.0.1", "mini"), projectId: d.projectId });

describe("builder.apps.list.v1", () => {
  it("says which apps there are, whether people have them, and what is new since", async () => {
    const { kv } = memory();
    const leads = published(await app("Sales leads", "leads"));
    await addDraft(kv, { ...leads, app: await commit(leads.app, { html: "<h1>New</h1>", ask: "Change", status: "done" }) }, 2);
    await addDraft(kv, await app("Rota", "rota"), 1);
    expect((await listApps(kv, undefined)).apps).toEqual([
      { draftId: "leads", name: "Sales leads", about: "Sales leads for the team.", version: 2, published: true, unpublishedChanges: true },
      { draftId: "rota", name: "Rota", about: "Rota for the team.", version: 1, published: false, unpublishedChanges: false },
    ]);
    expect((await listApps(kv, { find: "ROTA" })).apps.map((a) => a.draftId)).toEqual(["rota"]);
  });
});

describe("builder.app.change.v1", () => {
  it("leaves the words with the app and changes nothing in it; Builder takes them once", async () => {
    const { kept, kv } = memory();
    await addDraft(kv, published(await app("Sales leads", "leads")));
    const before = structuredClone(kept.get("project:leads"));
    const out = await keepChange(kv, { app: "sales leads", change: "Add the city" });
    expect(out).toMatchObject({ draftId: "leads", published: true, waitingChange: "Add the city" });
    expect(out.next).toContain("Nothing has changed yet");
    expect(kept.get("project:leads")).toEqual(before);
    expect((await listApps(kv, {})).apps[0]?.waitingChange).toBe("Add the city");
    const store = new Store(kv);
    expect(await store.takeChange("leads")).toBe("Add the city");
    expect(await store.takeChange("leads")).toBeNull();
  });
  it("puts a second change under one that waits, and does not repeat one", async () => {
    const { kept, kv } = memory();
    await addDraft(kv, await app("Rota", "rota"));
    await keepChange(kv, { app: "rota", change: "Add the city" });
    expect((await keepChange(kv, { app: "rota", change: "Add the city" })).waitingChange).toBe("Add the city");
    expect((await keepChange(kv, { app: "com.acme.rota-a1b2c3", change: "Sort by name" })).waitingChange).toBe("Add the city\n\nSort by name");
    await expect(keepChange(kv, { app: "rota", change: "x".repeat(MAX_CHANGE) })).rejects.toMatchObject({ code: "invalid_input" });
    expect(kept.get(changeKey("rota"))).toMatchObject({ text: "Add the city\n\nSort by name" });
  });
  it("says what to do about an app it cannot change", async () => {
    const { kv } = memory();
    await addDraft(kv, await app("Rota", "a"));
    await addDraft(kv, await app("Rota", "b"));
    await addDraft(kv, { ...draftOf("focus"), projectId: "c", name: "Not made" });
    await expect(keepChange(kv, { app: "Rota", change: "x" })).rejects.toThrow("There are 2 apps called");
    await expect(keepChange(kv, { app: "Notes", change: "x" })).rejects.toThrow('Builder has no app called "Notes"');
    await expect(keepChange(kv, { app: "Not made", change: "x" })).rejects.toThrow("is not made yet");
    await expect(keepChange(kv, { app: "a" })).rejects.toThrow("Say what to change.");
  });
  it("is what the worker answers with", async () => {
    const { kv } = memory();
    await addDraft(kv, await app("Rota", "rota"));
    const ctx = { cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => (op === "get" ? { value: await kv.get(a.key) } : kv.set(a.key, a.value)) } as never;
    const actions = (worker as unknown as { actions?: Record<string, (i: unknown, c: never) => Promise<unknown>> }).actions ?? (worker as unknown as Record<string, (i: unknown, c: never) => Promise<unknown>>);
    expect(await actions["builder.app.change.v1"]?.({ app: "rota", change: "Sort" }, ctx)).toMatchObject({ draftId: "rota" });
    expect(await actions["builder.apps.list.v1"]?.(undefined, ctx)).toMatchObject({ apps: [{ waitingChange: "Sort" }] });
  });
});

describe("builder.launcher.apps.v1", () => {
  it("answers the launcher's search with the person's apps by name, each opening in Builder", async () => {
    const { kept, kv } = memory();
    await addDraft(kv, await app("Rota", "rota"), 1);
    await addDraft(kv, await app("Sales leads", "leads"), 2);
    const host = createTestHost({ manifest, kv: Object.fromEntries(kept) });
    const out = await host.run(worker, "builder.launcher.apps.v1", { query: "rota" });
    expect([launcherSearchOf(manifest)?.action, checkLauncherScreen(out)]).toEqual(["builder.launcher.apps.v1", null]);
    expect((out as { items: LauncherItem[] }).items.map((i) => [i.title, i.actions?.[0]])).toMatchObject([["Sales leads", { do: "open", view: "main", params: { project: "leads" } }], ["Rota", { params: { project: "rota" } }], ["Shift rota", { params: { ready: "rota" } }], ["Branch shifts", { params: { ready: "shifts" } }]]);
  });
});
