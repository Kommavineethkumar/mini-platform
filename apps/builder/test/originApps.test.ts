// The apps an app's own things led to (builder.origin.apps.v1): what is kept of a hand-off, which apps are found, who may ask, and
// what never leaves.
import { describe, expect, it } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { HANDOFF_V, readBack, readPromptArrival } from "../src/core/handoff";
import { madeFrom, type MadeFrom, MAX_ORIGINS, ORIGINS_KEY, readOrigins, withOrigin } from "../src/core/madeFrom";
import { MAX_APPS, originApps } from "../src/core/originApps";
import { addDraft, type KvLike, Store } from "../src/core/persist";
import { markedOut, withSent } from "../src/core/published";
import type { Draft } from "../src/core/types";
import worker from "../src/worker";

const APP = "dev.mini.creative", BACK = { session: "s1", title: "Offsite", kind: "brainstorm" };
const from = (params: Record<string, string>, app = APP): MadeFrom => ({ app, params });
const memory = () => {
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); } };
  return { kept, kv };
};
async function app(name: string, projectId: string): Promise<Draft & { projectId: string }> {
  const made = await commit(undefined, { html: `<h1>${name}</h1>`, header: { name, description: "secret words", icon: "list", permissions: [] }, ask: "secret ask", status: "done" });
  return { ...withApp(draftOf("focus"), made), projectId, id: `com.acme.${projectId}`, name };
}
const published = (d: Draft & { projectId: string }) => ({ ...markedOut({ ...d, sent: withSent(undefined, { version: "1.0.1", turn: d.app?.turns[0]?.id ?? "" }) }, "1.0.1", "shared"), projectId: d.projectId });

describe("the way back of a hand-off", () => {
  it("names the one card, in the form Creative opens; one that is no card's id is no way back", () => {
    expect(readBack("creative", { ...BACK, card: "c1", more: 1 })).toEqual({ app: "creative", params: { ...BACK, card: "c1" } });
    expect(readBack("creative", { ...BACK, card: "l:ab_1-2" })?.params).toMatchObject({ card: "l:ab_1-2" });
    // An older Creative sends none.
    expect(readBack("creative", BACK)).toEqual({ app: "creative", params: BACK });
    for (const card of ["", "../x", 4, null, "x".repeat(81)]) expect(readBack("creative", { ...BACK, card }), String(card)).toBeUndefined();
    // The words are offered all the same.
    const h = { v: HANDOFF_V, id: "abc12345def", at: 1, from: "creative", title: "Offsite", prefill: "Words" };
    expect(readPromptArrival({ handoff: { ...h, back: { ...BACK, card: "../x" } } }, 1)).toEqual({ ok: true, value: { id: h.id, from: "creative", title: "Offsite", prefill: "Words" } });
  });

  it("is kept as ids alone", () => {
    expect(madeFrom({ app: "creative", params: BACK })).toEqual(from({ session: "s1" }));
    expect(madeFrom({ app: "creative", params: { ...BACK, card: "c1" } })).toEqual(from({ session: "s1", card: "c1" }));
    expect(madeFrom({ app: "canvas", params: { go: "f1:2", board: "b" } })).toEqual(from({ go: "f1:2", board: "b" }, "dev.mini.canvas"));
  });

  it("is read back strictly, one for a project, the newest last, without the projects that are gone", () => {
    const good = ["p1", from({ session: "s1" })];
    expect(readOrigins([good, null, "x", ["p2"], ["", from({ a: "1" })], ["p3", { app: 4, params: {} }], ["p4", { app: APP, params: { n: 3 } }]])).toEqual([good]);
    expect(readOrigins({ p1: 1 })).toEqual([]);
    const book = [["p1", from({ session: "s1" })], ["gone", from({ session: "s1" })], ["p2", from({ session: "s2" })]];
    expect(withOrigin(book, "p1", from({ session: "s3" }), (p) => p !== "gone")).toEqual([["p2", from({ session: "s2" })], ["p1", from({ session: "s3" })]]);
    const many = Array.from({ length: MAX_ORIGINS }, (_, i) => [`p${i}`, from({ session: "s1" })]);
    expect(withOrigin(many, "new", from({ session: "s1" }), () => true)).toHaveLength(MAX_ORIGINS);
  });

  it("stays beside the app: not in it, not in a copy, and there again when a delete is undone", async () => {
    const { kept, kv } = memory(), store = new Store(kv), d = await app("Tally", "p1");
    await store.save(d);
    await store.cameFrom("p1", from({ session: "s1", card: "c1" }));
    expect(kept.get(ORIGINS_KEY)).toEqual([["p1", from({ session: "s1", card: "c1" })]]);
    expect(JSON.stringify(kept.get("project:p1"))).not.toContain(APP);
    await store.save({ ...d, projectId: "p2", name: "Tally 2" });
    const ask = async () => (await originApps(kv, { app: APP, params: { session: "s1" } })).apps.map((a) => a.id);
    expect(await ask()).toEqual(["p1"]);
    await store.remove("p1");
    expect(await ask()).toEqual([]);
    await store.save(d);
    expect(await ask()).toEqual(["p1"]);
    // Nothing kept is no trouble for the app.
    await new Store(null).cameFrom("p1", from({ session: "s1" }));
    await new Store({ ...kv, set: async () => { throw new Error("full"); } }).cameFrom("p1", from({ session: "s1" }));
  });
});

describe("which apps", () => {
  const filled = async () => {
    const m = memory();
    await addDraft(m.kv, await app("Tally", "a"), 5);
    await addDraft(m.kv, published(await app("Rota", "b")), 1);
    await addDraft(m.kv, await app("Other", "c"), 3);
    await addDraft(m.kv, { ...draftOf("focus"), projectId: "d", name: "", wanted: "secret ask" }, 4);
    m.kept.set(ORIGINS_KEY, [["a", from({ session: "s1" })], ["c", from({ session: "s2" })], ["d", from({ session: "s1" })], ["gone", from({ session: "s1" })], ["n", from({ session: "s1" }, "dev.mini.notes")], ["b", from({ session: "s1", card: "c1" })]]);
    return m;
  };

  it("finds those of the thing and of its parts, the one made last first, and says nothing else of them", async () => {
    const { kv } = await filled();
    const out = await originApps(kv, { app: APP, params: { session: "s1" } });
    expect(out).toEqual({ apps: [
      { id: "b", name: "Rota", version: 1, published: true, appId: "com.acme.b", params: { session: "s1", card: "c1" } },
      { id: "a", name: "Tally", version: 1, params: { session: "s1" } },
    ] });
    expect(JSON.stringify(out)).not.toMatch(/secret|html|h1/);
    expect((await originApps(kv, { app: APP, params: { session: "s1", card: "c1" } })).apps.map((a) => a.id)).toEqual(["b"]);
    expect((await originApps(kv, { app: APP, params: { card: "c2" } })).apps).toEqual([]);
  });

  it("answers at most 20", async () => {
    const { kept, kv } = memory(), d = await app("Tally", "p"), ids = Array.from({ length: MAX_APPS + 3 }, (_, i) => `p${i}`);
    for (const id of ids) kept.set(`project:${id}`, { ...d, projectId: id });
    kept.set("builder:projects:v2", ids.map((id) => ({ id, name: id, blueprint: "focus", updatedAt: 1 })));
    kept.set(ORIGINS_KEY, ids.map((id) => [id, from({ session: "s1" })]));
    const { apps } = await originApps(kv, { app: APP, params: { session: "s1" } });
    expect([apps.length, apps[0]?.id]).toEqual([MAX_APPS, "p22"]);
  });

  it("refuses what is not an ask", async () => {
    const { kv } = memory(), five = { a: "1", b: "1", c: "1", d: "1", e: "1" };
    for (const bad of [undefined, {}, { app: 3, params: { session: "s1" } }, { app: APP }, { app: APP, params: {} }, { app: APP, params: five }, { app: APP, params: { session: 3 } }, { app: APP, params: { session: "" } }, { app: APP, params: { session: "x".repeat(257) } }, { app: APP, params: ["s1"] }]) {
      await expect(originApps(kv, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("the worker answers the app itself and the person, and no other app or assistant", async () => {
    const { kv } = await filled();
    const cap = async (_c: string, op: string, a: { key: string }) => { expect(op).toBe("get"); return { value: await kv.get(a.key) }; };
    const run = async (actor: unknown, more: object = {}) => worker["builder.origin.apps.v1"]({ app: APP, params: { session: "s1" } }, { cap, actor, settings: {}, ...more } as never);
    expect((await run({ kind: "app", appId: APP }) as { apps: unknown[] }).apps).toHaveLength(2);
    expect(await run({ kind: "user" })).toEqual(await run({ kind: "app", appId: APP }));
    for (const [actor, more] of [[{ kind: "app", appId: "dev.mini.notes" }], [{ kind: "agent" }], [null], [{ kind: "user" }, { task: "run_1" }], [{ kind: "app", appId: APP }, { task: "run_1" }]] as const) {
      await expect(run(actor, more)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});
