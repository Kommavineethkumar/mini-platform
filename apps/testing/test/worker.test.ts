import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { practiceSet } from "../src/core/practice";
import { newCollection, newReq } from "../src/core/request";
import { saveCollection, saveOrder } from "../src/core/store";
import type { Wire } from "../src/core/types";
import worker from "../src/worker";
import { fakeKv, json } from "./fakeHost";

const PERSON = { kind: "user" }, AGENT = { kind: "agent", runId: "r", appId: "dev.mini.agent" }, OUTSIDE = { kind: "external", agentId: "x", name: "X" }, OTHER = { kind: "app", appId: "dev.mini.recipes" }, SELF = { kind: "app", appId: "dev.mini.testing" };
async function world() {
  const s = fakeKv(), sent: Wire[] = [], tea = practiceSet(), api = newCollection("Orders", [newReq({ name: "Read", url: "https://api.example.com/secret-path", checks: [{ id: "k", on: "status", op: "is", value: "200" }] })]);
  for (const c of [tea, api]) await saveCollection(s.cap, c);
  await saveOrder(s.cap, [tea.id, api.id]);
  const ctx = (actor: unknown, task?: string) => ({ actor, task, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}), cap: async (c: string, op: string, a: unknown) => { if (c === "net.fetch") { sent.push(a as Wire); return json({ error: "PRIVATE-ANSWER" }, 500); } return s.cap(c, op, a); } }) as unknown as WorkerCtx;
  return { ...s, sent, tea, api, ctx };
}

describe("who may ask", () => {
  it("refuses agents, connected agents, an app acting for one, and other apps, and sends nothing for them", async () => {
    const w = await world();
    for (const [actor, task] of [[AGENT], [OUTSIDE], [OTHER], [SELF, "run_1"], [PERSON, "run_1"]] as [unknown, string?][]) {
      const ctx = w.ctx(actor, task);
      await expect(worker["testing.run.v1"]({ collection: w.api.id }, ctx)).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/cannot run your tests yet/) });
      await expect(worker["testing.collections.v1"]({}, ctx)).rejects.toMatchObject({ code: "forbidden" });
      await expect(worker["testing.results.v1"]({}, ctx)).rejects.toMatchObject({ code: "forbidden" });
      await expect(worker["testing.launcher.sets.v1"]({}, ctx)).rejects.toMatchObject({ code: "forbidden" });
    }
    for (const [actor, task] of [[AGENT], [OUTSIDE], [SELF, "run_1"]] as [unknown, string?][]) expect((await worker["testing.widget.tests.v1"]({}, w.ctx(actor, task))).kind).toBe("empty");
    expect(w.sent).toEqual([]);
  });
});

describe("for the person", () => {
  it("runs a collection, says it in one sentence and keeps small facts", async () => {
    const w = await world(), before = w.writes.length;
    const out = await worker["testing.run.v1"]({ collection: w.api.id }, w.ctx(PERSON));
    expect(out).toEqual({ message: "Orders: 0 of 1 passed. Read failed: expected 200, got 500.", passed: 0, total: 1, ok: false, requests: [{ name: "Read", passed: false }] });
    expect(w.writes.slice(before).join("")).not.toMatch(/PRIVATE-ANSWER|secret-path/);
    const tea = await worker["testing.run.v1"]({ collection: w.tea.id }, w.ctx(SELF));
    expect(tea.message).toMatch(/^Tea shop: 3 of 4 passed\./);
    expect(w.sent).toHaveLength(1); // The tea shop is inside the app.
    await expect(worker["testing.run.v1"]({ collection: "gone" }, w.ctx(PERSON))).rejects.toMatchObject({ code: "not_found", message: "Tests found no single collection by that name. You have “Tea shop”, “Orders”." });
  });
  it("takes a collection by name, and never guesses between two", async () => {
    const w = await world();
    expect((await worker["testing.run.v1"]({ collection: "tea" }, w.ctx(PERSON))).message).toMatch(/^Tea shop: /);
    await saveCollection(w.cap, { ...w.api, name: "Tea orders" });
    await expect(worker["testing.run.v1"]({ collection: "tea" }, w.ctx(PERSON))).rejects.toMatchObject({ code: "not_found" });
    expect((await worker["testing.run.v1"]({ collection: "TEA SHOP" }, w.ctx(PERSON))).message).toMatch(/^Tea shop: /);
  });
  it("lists names and pass or fail, never an address or an answer", async () => {
    const w = await world();
    await worker["testing.run.v1"]({ collection: w.api.id }, w.ctx(PERSON));
    const all = JSON.stringify([await worker["testing.collections.v1"]({}, w.ctx(PERSON)), await worker["testing.results.v1"]({}, w.ctx(PERSON))]);
    expect(all).toContain('"name":"Read","passed":false');
    expect(all).not.toMatch(/secret-path|api\.example|PRIVATE-ANSWER/);
  });
  it("finds a collection and a request in the command bar by name, for the person alone, and shows no address", async () => {
    const w = await world(), s = await worker["testing.launcher.find.v1"]({ query: "read" }, w.ctx(PERSON));
    expect(checkLauncherScreen(s)).toBeNull();
    const items = (s as unknown as { items: { title: string; subtitle: string; actions: { do: string; params: object }[] }[] }).items, read = items.find((i) => i.title === "Read");
    expect(items.slice(0, 2).map((i) => i.title)).toEqual(["Tea shop", "Orders"]);
    expect(read).toMatchObject({ subtitle: "GET · Orders", actions: [{ do: "open", params: { request: w.api.requests[0]?.id } }] });
    expect(JSON.stringify(s)).not.toMatch(/secret-path|api\.example/);
    await expect(worker["testing.launcher.find.v1"]({ query: "read" }, w.ctx(AGENT))).rejects.toMatchObject({ code: "forbidden" });
  });
  it("draws a widget and a command screen that Mini accepts, the failing ones first", async () => {
    const w = await world();
    expect(checkWidgetData(await worker["testing.widget.tests.v1"]({}, w.ctx(PERSON)))).toBeNull();
    await worker["testing.run.v1"]({ collection: w.api.id }, w.ctx(PERSON));
    const data = await worker["testing.widget.tests.v1"]({}, w.ctx({ kind: "system" }));
    expect(checkWidgetData(data)).toBeNull();
    expect(data.kind === "list" && data.items.map((i) => [i.title, i.badge])).toEqual([["Orders", "1 failed"], ["Tea shop", undefined]]);
    expect(data.glance).toEqual({ text: "1 failing", icon: "warn", tint: "danger" });
    expect(checkLauncherScreen(await worker["testing.launcher.sets.v1"]({}, w.ctx(PERSON)))).toBeNull();
    const none = fakeKv();
    expect(checkWidgetData(await worker["testing.widget.tests.v1"]({}, { ...w.ctx(PERSON), cap: none.cap }))).toBeNull();
    expect(checkLauncherScreen(await worker["testing.launcher.sets.v1"]({}, { ...w.ctx(PERSON), cap: none.cap }))).toBeNull();
  });
});
