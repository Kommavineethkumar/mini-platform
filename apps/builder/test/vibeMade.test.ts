// What Mini's Agent can do about the vibe check of an app made here: run it, and have what it finds put right (core/vibe/made.ts).
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { commit, withApp } from "../src/core/app/history";
import { applyStyle, readStyle } from "../src/core/app/look";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import type { KvAll } from "../src/core/carry";
import { addDraft } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { checkMade, fixMade } from "../src/core/vibe/made";
import type { PlaceHost } from "../src/core/vibe/place";
import { restyled, STANDARD } from "../src/core/vibe/styles";
import worker from "../src/worker";

const HOUSE = { id: "house", name: "House", look: { accent: "teal" }, rules: ["Say technician, not user"] };
const page = (word: string) => applyStyle(`<!doctype html><html lang="en"><head><title>Rota</title></head><body><main><h1>Rota</h1><button type="button">${word}</button></main><script>document.querySelector("button").addEventListener("click", () => {});</script></body></html>`, restyled(null, STANDARD));
const memory = () => {
  const kept = new Map<string, unknown>();
  const kv: KvAll = {
    get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); },
    setAll: async (all) => { for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); },
  };
  return { kept, kv };
};
const rota = async (word = "Add user"): Promise<Draft & { projectId: string }> => ({
  ...withApp(draftOf("focus"), await commit(undefined, { html: page(word), header: { name: "Rota", description: "", icon: "list", permissions: [] }, ask: "A rota", status: "done" })), projectId: "rota", id: "com.acme.rota-a1b2c3", name: "Rota",
});
const place = (values: object | null): PlaceHost => ({ where: () => ({ account: "a", org: "o", workspace: "w" }), request: async () => { if (!values) throw new Error("offline"); return { values }; }, kv: { get: async () => null, set: async () => {} } });
const house = place({ styles: { items: [HOUSE] }, defaultStyle: "house", vibeCheck: { mode: "maker", mustPass: true } });
const model: HostModel = {
  complete: async function* (messages) {
    const all = messages.map((m) => String(m.content)).join("\n");
    yield { type: "text" as const, text: JSON.stringify({ answers: [all.includes(">Add user<") ? { n: 1, says: "off", where: "Add user", why: "Say technician." } : { n: 1, says: "ok" }] }) };
  },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};
const change = (word = "Add technician") => async (d: Draft, ask: string) => ({ draft: d.app ? withApp(d, await commit(d.app, { html: d.app.html.replace("Add user", word), ask, status: "done" })) : d, kept: true });

describe("builder.app.check.v1", () => {
  it("says what the app does not keep to, in the style of the place, and changes nothing", async () => {
    const { kv, kept } = memory();
    await addDraft(kv, await rota());
    const before = JSON.stringify([...kept]), r = await checkMade(kv, house, model, { app: "rota" });
    expect(r).toMatchObject({ draftId: "rota", version: 1, verdict: "look", style: "House", mustPass: true });
    expect(r.found[0]).toEqual({ rule: "Say technician, not user", why: "Say technician." });
    expect(JSON.stringify([...kept])).toBe(before);
  });

  it("does not guess where the styles can't be read, or which app is meant", async () => {
    const { kv } = memory();
    await addDraft(kv, await rota());
    await expect(checkMade(kv, place(null), model, { app: "rota" })).rejects.toMatchObject({ code: "unavailable" });
    await expect(checkMade(kv, house, model, { app: "Leads" })).rejects.toThrow("no app called");
  });
});

describe("builder.app.fix.v1", () => {
  it("keeps one new version that passes, and Undo has the one before", async () => {
    const { kv } = memory(), was = await rota();
    await addDraft(kv, was);
    const r = await fixMade(kv, house, model, change(), { app: "Rota" });
    expect(r).toMatchObject({ changed: true, verdict: "clear", found: [], version: 3 });
    expect(r.before.map((b) => b.rule)).toContain("Say technician, not user");
    expect(r.next).toContain("nobody has tried out yet");
    const now = (await kv.get("project:rota")) as Draft;
    expect(now.app?.html).toContain("Add technician"); expect(readStyle(now.app?.html ?? "")).toMatchObject({ accent: "teal", of: "house" });
    expect(now.app?.snapshots[was.app?.turns[0]?.sha ?? ""]).toBe(was.app?.html);
    expect(now.sent).toBeUndefined(); // nothing went out
    expect((await fixMade(kv, house, model, change(), { app: "Rota" })).changed).toBe(false);
  });

  it("what the person did meanwhile stays", async () => {
    const { kv } = memory(), was = await rota();
    await addDraft(kv, was);
    const slow = async (d: Draft, ask: string) => { await addDraft(kv, { ...was, app: await commit(was.app, { html: page("Mine"), ask: "Mine", status: "done" }) }); return change()(d, ask); };
    await expect(fixMade(kv, house, model, slow, { app: "rota" })).rejects.toMatchObject({ code: "conflict" });
    expect(((await kv.get("project:rota")) as Draft).app?.html).toContain("Mine");
  });

  it("a change that can't be made leaves the app as it was", async () => {
    const { kv, kept } = memory(), plain = place({ styles: { items: [{ ...HOUSE, look: {} }] }, defaultStyle: "house" });
    await addDraft(kv, { ...(await rota()), style: "house" });
    const before = JSON.stringify([...kept]), r = await fixMade(kv, plain, model, async (d) => ({ draft: d, kept: false }), { app: "rota" });
    expect(r).toMatchObject({ changed: false, verdict: "look" });
    expect(JSON.stringify([...kept])).toBe(before);
  });

  it("runs in the worker with Builder's own engine", async () => {
    const kv = Object.fromEntries(await (async () => { const m = memory(); await addDraft(m.kv, await rota()); return m.kept; })());
    const host = createTestHost({ manifest, kv, context: { account: "acc", org: "acme", workspace: "acc/w1", project: "p1" }, caps: {
      "portal.api": () => ({ status: 200, body: { values: { styles: { items: [HOUSE] }, defaultStyle: "house" } } }),
      model: (op, req: { system?: string; messages: { content: string }[] }) => {
        if (op === "models") return { models: [{ id: "m", default: true }] };
        const all = [req.system, ...req.messages.map((m) => m.content)].join("\n");
        return all.includes("You check whether a small app keeps")
          ? { text: JSON.stringify({ answers: [all.includes(">Add user<") ? { n: 1, says: "off", where: "Add user", why: "Say technician." } : { n: 1, says: "ok" }] }) }
          : { text: '@@SAY Done.\n<<<<<<< SEARCH\n<button type="button">Add user</button>\n=======\n<button type="button">Add technician</button>\n>>>>>>> REPLACE', stopReason: "end_turn" };
      },
    } });
    const at = { context: { account: "acc", org: "acme", workspace: "acc/w1", project: "p1" } };
    for (const [k, v] of Object.entries(kv)) host.kvFor("acc/w1").set(k, v);
    const out = await host.run(worker, "builder.app.fix.v1", { app: "Rota" }, at);
    expect([out, host.logs]).toMatchObject([{ changed: true, verdict: "clear", version: 3 }, []]);
    expect(host.calls.find((c) => c.capability === "portal.api")?.args).toEqual({ account: "acc", method: "GET", path: "orgs/acme/apps/dev.mini.builder/config", query: "workspace=w1&project=p1" });
    // It reads and writes Builder's own storage and nothing else.
    expect([...new Set(host.calls.map((c) => `${c.capability}.${c.op}`))].sort()).toEqual(["model.complete", "model.models", "portal.api.request", "storage.kv.get", "storage.kv.setMany"]);
    expect(host.invoked).toEqual([]);
  });
});
