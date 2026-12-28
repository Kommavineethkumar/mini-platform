// Moving an app to another workspace (docs/design/builder-carry.md, "Moving"): it is there before it goes from here, everything it had
// stays kept, Undo brings it back, and asking twice does nothing twice.
import { describe, expect, it } from "vitest";
import { commit, snapshotSha, withApp } from "../src/core/app/history";
import { sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { copiesOf, type KvAll, parcelOf, takeApp, type TakeInput } from "../src/core/carry";
import { bringBack, type MoveInput, movedApps, moveStep } from "../src/core/carryMove";
import { AWAY_KEY, AWAY_WORDS, Store } from "../src/core/persist";
import type { Draft, SentTo } from "../src/core/types";
import worker from "../src/worker";

const place = () => {
  const kept = new Map<string, unknown>(), fail = { all: "" };
  const kv: KvAll = {
    get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); },
    setAll: async (all) => { if (fail.all) throw new Error(fail.all); for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); },
  };
  return { kept, kv, fail, store: new Store(kv), names: async () => (await new Store(kv).projects()).map((p) => p.name) };
};
const page = (words: string) => sanitize(`<!doctype html><html><head><title>Tally</title></head><body><h1>${words}</h1></body></html>`).html;
const header = { name: "Tally", description: "Counts things.", icon: "list", permissions: [] };
async function made(out?: SentTo[]): Promise<Draft & { projectId: string }> {
  const app = await commit(await commit(undefined, { html: page("First"), header, ask: "A tally", status: "done" }), { html: page("Tally"), ask: "Shorter", status: "done" });
  const d = { ...withApp(draftOf("focus"), app), projectId: "p1", id: "com.acme.project1", name: "Tally", notes: ["my own note"] };
  return out ? { ...d, id: "org.acme.tally-a1b2c3", version: "1.0.2", sent: [{ version: "1.0.2", turn: app.turns[1]?.id ?? "", sha: await snapshotSha(app.html), out }] } : d;
}
const T = "token0000000000a", U = "token0000000000b";
async function parcel(d: Draft, workspace: string, over: Partial<TakeInput> = {}): Promise<TakeInput> {
  const p = await parcelOf(d);
  if (!p) throw new Error("no parcel");
  return { from: { workspace, app: p.project, number: p.number, version: p.version }, name: p.name, header: p.header, html: p.html, token: T, ...(p.origin ? { origin: p.origin.app } : {}), ...over };
}
/** Home with the app, and Garden with the one that the move made. */
async function moved(out?: SentTo[]) {
  const home = place(), garden = place(), d = await made(out);
  await home.store.save(d);
  const input = await parcel(d, "home"), took = await takeApp(garden.kv, input), version = input.from.version;
  const left = await moveStep(home.kv, { step: "leave", app: "p1", token: T, version });
  const own = left.was ? await moveStep(garden.kv, { step: "own", app: took.project, token: T, was: left.was }) : undefined;
  return { home, garden, d, took, left, own, version, mark: own?.mark ?? took.mark };
}
const step = (kv: KvAll, i: MoveInput) => moveStep(kv, i);

describe("leaving", () => {
  it("takes only its row out of the list, and Builder opens on something else", async () => {
    const { home, left } = await moved();
    expect(left).toEqual({ done: true });
    expect(await home.names()).toEqual([]);
    expect(home.kept.get("project:p1")).toMatchObject({ name: "Tally", notes: ["my own note"] });
    expect(home.kept.get("builder:current")).toBe("focus");
    // Not opened by an old link: its next save would put it in the list again.
    await expect(home.store.project("p1")).rejects.toThrow(AWAY_WORDS);
    expect(await movedApps(home.kv)).toMatchObject([{ app: "p1", name: "Tally" }]);
  });
  it("is done once, however often it is asked, and `only` never begins it", async () => {
    const home = place(), d = await made(["mini"]), version = (await parcelOf(d))?.version ?? "";
    await home.store.save(d);
    expect(await step(home.kv, { step: "leave", app: "p1", token: T, version, only: true })).toEqual({ done: false });
    expect(await home.names()).toEqual(["Tally"]);
    const first = await step(home.kv, { step: "leave", app: "p1", token: T, version });
    expect(await step(home.kv, { step: "leave", app: "p1", token: T, version, only: true })).toEqual(first);
    expect(home.kept.get(AWAY_KEY)).toHaveLength(1);
  });
  it("stays when it was changed meanwhile, when other people have it, and when storage fails", async () => {
    const home = place(), d = await made();
    await home.store.save(d);
    await expect(step(home.kv, { step: "leave", app: "p1", token: T, version: "0".repeat(64) })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("stays here too") });
    home.fail.all = "The disk is full.";
    await expect(step(home.kv, { step: "leave", app: "p1", token: T, version: (await parcelOf(d))?.version ?? "" })).rejects.toThrow("The disk is full.");
    expect(await home.names()).toEqual(["Tally"]);
    for (const to of ["shared", "file", "asked"] as const) {
      const there = place(), given = await made([to]);
      await there.store.save(given);
      expect(await parcelOf(given)).toMatchObject({ given: true });
      await expect(step(there.kv, { step: "leave", app: "p1", token: T, version: (await parcelOf(given))?.version ?? "" })).rejects.toMatchObject({ code: "conflict" });
    }
    await expect(step(home.kv, { step: "leave", app: "gone", token: T, version: "x" })).rejects.toMatchObject({ code: "not_found" });
    for (const bad of [null, {}, { step: "leave", app: "p1" }, { step: "leave", app: "p1", token: 3 }, { step: "x", app: "p1", token: T }]) await expect(moveStep(home.kv, bad)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("the app that Mini has", () => {
  it("goes along, so publishing from there goes on with it, and is only one of the two", async () => {
    const { garden, took, own } = await moved(["mini"]);
    expect(own?.done).toBe(true);
    expect(await garden.store.project(took.project)).toMatchObject({ id: "org.acme.tally-a1b2c3", version: "1.0.2", sent: [{ version: "1.0.2", out: ["mini"] }] });
    expect(await garden.store.projectOf("org.acme.tally-a1b2c3")).toBe(took.project);
  });
  it("is left alone where that one was published by itself already", async () => {
    const garden = place(), other = { ...(await made(["mini"])), id: "org.acme.other-ffffff" };
    await garden.store.save(other);
    expect(await step(garden.kv, { step: "own", app: "p1", token: T, was: { id: "org.acme.tally-a1b2c3", version: "1.0.2", sent: other.sent ?? [] } })).toEqual({ done: false });
    expect((await garden.store.project("p1")).id).toBe("org.acme.other-ffffff");
  });
});

describe("the same press asked again", () => {
  it("finds the copy it made, and another press makes another", async () => {
    const garden = place(), input = await parcel(await made(), "home");
    const first = await takeApp(garden.kv, input);
    expect(await takeApp(garden.kv, input)).toEqual(first);
    expect(await garden.names()).toEqual(["Tally"]);
    expect((await takeApp(garden.kv, { ...input, token: U })).project).not.toBe(first.project);
  });
});

describe("Undo", () => {
  it("brings it back as it was, and takes away what was made there", async () => {
    const { home, garden, took, left, mark, d } = await moved(["mini"]);
    expect(await step(home.kv, { step: "back", app: "p1", token: T })).toEqual({ done: true });
    expect(await step(home.kv, { step: "back", app: "p1", token: T })).toEqual({ done: true });
    expect(await home.store.project("p1")).toMatchObject({ id: d.id, version: "1.0.2", notes: ["my own note"], app: { turns: [{}, {}] } });
    expect(await step(garden.kv, { step: "untake", app: took.project, token: T, mark, was: left.was })).toEqual({ done: true });
    expect(await garden.names()).toEqual([]);
    expect(garden.kept.get(`project:${took.project}`)).toBeNull();
    expect((await copiesOf(garden.kv, { workspace: "home", app: "p1" })).copies).toEqual([]);
  });
  it("keeps what was changed or used there, as an app of its own", async () => {
    const { garden, took, left, mark } = await moved(["mini"]), there = await garden.store.project(took.project);
    await garden.store.save(withApp(there, await commit(there.app, { html: page("Changed"), ask: "Mine", status: "done" })));
    expect(await step(garden.kv, { step: "untake", app: took.project, token: T, mark, was: left.was })).toEqual({ done: false });
    const kept = await garden.store.project(took.project);
    expect(kept.app?.html).toContain("Changed");
    expect(kept.id).not.toBe("org.acme.tally-a1b2c3");
    expect(kept.sent).toBeUndefined();

    const tried = await moved();
    tried.garden.kept.set(`builder:trial:${tried.took.project}:empty`, { v: 1 });
    expect(await step(tried.garden.kv, { step: "untake", app: tried.took.project, token: T, mark: tried.mark })).toEqual({ done: false });
    expect(await tried.garden.names()).toEqual(["Tally"]);
  });
  it("is not said to work when the app can't come back", async () => {
    await expect(step(place().kv, { step: "back", app: "p1", token: T })).rejects.toMatchObject({ code: "not_found" });
  });
  it("goes one version back in an app that was there before, and leaves one alone that nothing was added to", async () => {
    const garden = place(), d = await made(), { project } = await takeApp(garden.kv, await parcel(d, "home"));
    const later = { ...d, ...withApp(d, await commit(d.app, { html: page("Newest"), ask: "More", status: "done" })) };
    const up = await takeApp(garden.kv, await parcel(later, "home", { onto: project, token: U }));
    expect(await step(garden.kv, { step: "untake", app: project, token: U, keep: true })).toEqual({ done: true });
    expect((await garden.store.project(project)).app?.html).toContain("Newest");
    expect(await step(garden.kv, { step: "untake", app: project, token: U, mark: up.mark })).toEqual({ done: true });
    expect((await garden.store.project(project)).app).toMatchObject({ head: 0, html: page("Tally") });
  });
});

describe("moving it back", () => {
  it("finds the first one, with its chat and versions, and Undo puts that away again", async () => {
    const { home, garden, took } = await moved(["mini"]);
    const there = await garden.store.project(took.project), later = { ...withApp(there, await commit(there.app, { html: page("Better"), ask: "Better", status: "done" })), projectId: took.project };
    await garden.store.save(later);
    const input = await parcel(later, "garden", { token: U });
    const p = await parcelOf(later);
    const [row] = (await copiesOf(home.kv, { workspace: "garden", app: took.project, origin: "p1", version: p?.version, took: p?.took, since: p?.since })).copies;
    expect(row).toMatchObject({ project: "p1", source: true, away: true, changed: false, news: true });
    const back = await takeApp(home.kv, { ...input, onto: "p1", at: row?.at });
    expect(await home.names()).toEqual(["Tally"]);
    expect((await home.store.project("p1")).app?.turns).toHaveLength(3);
    expect(await movedApps(home.kv)).toEqual([]);
    const left = await step(garden.kv, { step: "leave", app: took.project, token: U, version: input.from.version });
    const own = await step(home.kv, { step: "own", app: "p1", token: U, was: left.was });
    expect((await home.store.project("p1")).id).toBe("org.acme.tally-a1b2c3");

    await step(garden.kv, { step: "back", app: took.project, token: U });
    expect(await step(home.kv, { step: "untake", app: back.project, token: U, mark: own.mark, was: left.was })).toEqual({ done: true });
    expect(await home.names()).toEqual([]);
    expect(await movedApps(home.kv)).toMatchObject([{ app: "p1" }]);
    expect((await garden.store.project(took.project)).id).toBe("org.acme.tally-a1b2c3");
  });
  it("can be brought back from Start later, as an app of its own", async () => {
    const { home } = await moved(["mini"]);
    expect(await bringBack(home.kv, "p1")).toBe("Tally");
    expect(await home.names()).toEqual(["Tally"]);
    const d = await home.store.project("p1");
    expect(d.app?.turns).toHaveLength(2);
    expect(d.sent).toBeUndefined();
    expect(d.id).not.toBe("org.acme.tally-a1b2c3");
    await expect(bringBack(home.kv, "p1")).rejects.toMatchObject({ code: "not_found" });
  });
});

it("only the person may ask", async () => {
  const { home } = await moved(), cap = async (_c: string, _o: string, a: { key: string }) => ({ value: await home.kv.get(a.key) });
  const run = (actor: unknown) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)["builder.app.move.v1"]?.({ step: "leave", app: "p1", token: T, only: true }, { cap, actor });
  for (const actor of [{ kind: "app", appId: "dev.mini.builder" }, { kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "external", agentId: "x", name: "x" }, { kind: "system" }, undefined]) await expect(run(actor)).rejects.toMatchObject({ code: "forbidden" });
  expect(await run({ kind: "user" })).toEqual({ done: true });
});
