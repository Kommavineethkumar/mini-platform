// Copy an app to another workspace (docs/design/builder-carry.md): what Builder hands over, and what the other workspace's Builder keeps.
import { describe, expect, it } from "vitest";
import { reviveIcon } from "../src/core/appIcon";
import { commit, MAX_SOURCE_BYTES, snapshotSha, undo, withApp } from "../src/core/app/history";
import { sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { carryOn, carryWord } from "../src/core/carried";
import { CARRIED_KEY, copiesOf, type KvAll, parcelOf, takeApp, type TakeInput } from "../src/core/carry";
import { revive } from "../src/core/edit";
import { movedTo } from "../src/core/naming";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import worker from "../src/worker";

const memory = (fail = "") => {
  const kept = new Map<string, unknown>();
  const kv: KvAll = {
    get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); },
    setAll: async (all) => { if (fail) throw new Error(fail); for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); },
  };
  return { kept, kv };
};
const page = (words: string, script = "") => sanitize(`<!doctype html><html><head><title>Tally</title></head><body><h1>${words}</h1><script>${script}</script></body></html>`).html;
const header = { name: "Tally", description: "Counts things.", icon: "list", permissions: [] };
async function made(html = page("Tally")): Promise<Draft> {
  const first = await commit(undefined, { html: page("Secret first idea"), header, ask: "A tally, please", say: "Here it is", reply: "raw reply", status: "done" });
  return { ...withApp(draftOf("focus"), await commit(first, { html, ask: "Make it private words", status: "done" })), projectId: "p1", id: "com.acme.tally-a1b2c3", name: "Tally", notes: ["my own note"] };
}
async function parcelInput(d: Draft, over: Partial<TakeInput> = {}): Promise<TakeInput> {
  const p = await parcelOf(d);
  if (!p) throw new Error("no parcel");
  return { from: { workspace: "personal", app: p.project, number: p.number, version: p.version }, name: p.name, about: p.about, ...(p.icon ? { icon: p.icon } : {}), header: p.header, html: p.html, ...over };
}
const draftAt = (kept: Map<string, unknown>, project: string) => revive(kept.get(`project:${project}`), "focus");

describe("the parcel", () => {
  it("holds the app as it is now, and none of the chat, the earlier versions or the notes", async () => {
    const p = await parcelOf(await made(page("Tally", 'localStorage.setItem("app:x","1"); mini.use("board.cards.list.v1", {})')), true);
    expect(p).toMatchObject({ project: "p1", name: "Tally", number: 2, keeps: true, uses: ["board.cards.list.v1"], fromTeam: false, shown: true });
    expect(p?.picture).toMatch(/^data:image\/svg\+xml,/);
    for (const word of ["A tally, please", "private words", "Secret first idea", "raw reply", "my own note"]) expect(JSON.stringify(p)).not.toContain(word);
  });
  it("is nothing for a project with no app, and keeps the colour that came from the project's id", async () => {
    expect(await parcelOf({ ...draftOf("focus"), projectId: "p1" })).toBeUndefined();
    expect(reviveIcon((await parcelOf(await made()))?.icon)?.colour).toMatch(/^#/);
  });
});

describe("builder.app.take.v1", () => {
  it("keeps a new app with one version, which remembers where it came from and is in the list", async () => {
    const { kept, kv } = memory();
    const input = await parcelInput(await made());
    const out = await takeApp(kv, input, 5);
    const copy = draftAt(kept, out.project);
    expect(out).toMatchObject({ name: "Tally", number: 1 });
    expect(copy.projectId).not.toBe("p1");
    expect(copy.id).not.toBe("com.acme.tally-a1b2c3");
    expect(copy.app?.html).toBe(input.html);
    expect(copy.app?.turns).toHaveLength(1);
    expect(copy.carried).toEqual({ workspace: "personal", app: "p1", number: 2, version: copy.app?.turns[0]?.sha });
    expect(await new Store(kv).projects()).toMatchObject([{ id: out.project, name: "Tally", updatedAt: 5, createdAt: 5 }]);
    // The app that Builder there was last on stays the one it opens on.
    expect(kept.has("builder:current")).toBe(false);
  });
  it("names it apart from an app of that name", async () => {
    const { kv } = memory();
    const input = await parcelInput(await made());
    await takeApp(kv, input);
    expect((await takeApp(kv, input)).name).toBe("Tally copy");
  });
  it("cleans the page again, and works out what it may use from the page itself", async () => {
    const { kept, kv } = memory();
    const out = await takeApp(kv, await parcelInput(await made(), { html: '<html><head><base href="https://evil.example"></head><body><h1>x</h1><script src="https://evil.example/a.js"></script></body></html>', header: { ...header, permissions: ["net.fetch", "model"] } }));
    const copy = draftAt(kept, out.project);
    expect(copy.app?.html).not.toContain("evil.example");
    expect(copy.app?.header.permissions).toEqual([]);
  });
  it("refuses what is not an app, or is too big, and keeps nothing", async () => {
    const { kept, kv } = memory();
    const input = await parcelInput(await made());
    for (const bad of [null, {}, { ...input, html: "" }, { ...input, header: {} }, { ...input, from: { ...input.from, version: "x" } }, { ...input, from: { ...input.from, number: 0 } }, { ...input, html: "x".repeat(MAX_SOURCE_BYTES + 1) }]) {
      await expect(takeApp(kv, bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(kept.size).toBe(0);
  });
  it("adds nothing when storage fails, and says why", async () => {
    const { kept, kv } = memory("The vault is locked.");
    await expect(takeApp(kv, await parcelInput(await made()))).rejects.toThrow("nothing was added there. The vault is locked.");
    expect(kept.size).toBe(0);
  });

  it("brings a copy up to a later version as its next one, with its name and icon, and Undo there goes back", async () => {
    const { kept, kv } = memory();
    const d = await made();
    const { project } = await takeApp(kv, await parcelInput(d));
    expect((await copiesOf(kv, { workspace: "personal", app: "p1" })).copies).toMatchObject([{ project, number: 2, changed: false }]);
    // Changed there since.
    const store = new Store(kv), there = await store.project(project);
    await store.save(withApp(there, await commit(there.app, { html: page("Changed there"), ask: "Mine", status: "done" })));
    expect((await copiesOf(kv, { workspace: "personal", app: "p1" })).copies[0]?.changed).toBe(true);

    const later = { ...withApp(d, await commit(d.app, { html: page("Newest"), ask: "More", status: "done" })), name: "Tally two" };
    expect(await takeApp(kv, await parcelInput(later, { onto: project }))).toEqual({ project, name: "Tally two", number: 3 });
    const now = draftAt(kept, project);
    expect(now.app?.html).toContain("Newest");
    expect(now.carried?.number).toBe(3);
    if (!now.app) throw new Error("no app");
    const back = movedTo(now, undo(now.app));
    expect(back.name).toBe("Tally");
    expect(back.app?.html).toContain("Changed there");
    expect((await new Store(kv).projects())).toHaveLength(1);
    expect((await copiesOf(kv, { workspace: "personal", app: "p1" })).copies).toMatchObject([{ project, number: 3, changed: false }]);
  });
  it("brings up only a copy of that very app", async () => {
    const { kv } = memory();
    const d = await made();
    const { project } = await takeApp(kv, await parcelInput(d));
    const input = await parcelInput(d);
    for (const bad of [{ onto: "gone" }, { onto: 3 as unknown as string }, { onto: project, from: { ...input.from, app: "other" } }, { onto: project, from: { ...input.from, workspace: "acct/ws" } }]) {
      await expect(takeApp(kv, { ...input, ...bad })).rejects.toMatchObject({ code: "not_found" });
    }
  });
});

describe("builder.app.copies.v1", () => {
  it("lists the newest first, and forgets one that was deleted", async () => {
    const { kv } = memory();
    const input = await parcelInput(await made());
    const a = await takeApp(kv, input), b = await takeApp(kv, input);
    const list = async () => (await copiesOf(kv, { workspace: "personal", app: "p1" })).copies.map((c) => c.project);
    expect(await list()).toEqual([b.project, a.project]);
    await new Store(kv).remove(b.project);
    expect(await list()).toEqual([a.project]);
    expect((await copiesOf(kv, { workspace: "elsewhere", app: "p1" })).copies).toEqual([]);
    expect((await copiesOf(kv, null)).copies).toEqual([]);
  });
});

describe("who may call them", () => {
  const run = (action: "builder.app.take.v1" | "builder.app.copies.v1" | "builder.app.parcel.v1", input: unknown, kv: KvAll, actor: unknown) => {
    const cap = async (_c: string, op: string, a: { key: string; entries: Record<string, unknown> }) => (op === "get" ? { value: await kv.get(a.key) } : kv.setAll(a.entries));
    return (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[action]?.(input, { cap, actor });
  };
  it("only the person: an app, Builder's own page, an agent, another assistant and the system are refused", async () => {
    const { kept, kv } = memory();
    const input = await parcelInput(await made());
    for (const actor of [{ kind: "app", appId: "dev.mini.builder" }, { kind: "app", appId: "com.other.app" }, { kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "external", agentId: "x", name: "x" }, { kind: "system" }, undefined]) {
      await expect(run("builder.app.take.v1", input, kv, actor)).rejects.toMatchObject({ code: "forbidden" });
      await expect(run("builder.app.copies.v1", { workspace: "personal", app: "p1" }, kv, actor)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(kept.size).toBe(0);
    const out = await run("builder.app.take.v1", input, kv, { kind: "user" });
    expect(await run("builder.app.copies.v1", { workspace: "personal", app: "p1" }, kv, { kind: "user" })).toMatchObject({ copies: [{ project: (out as { project: string }).project }] });
    expect(kept.has(CARRIED_KEY)).toBe(true);
  });
  it("reads one of the apps here for the person alone, just as Builder hands it over", async () => {
    const { kept, kv } = memory(), d = await made();
    kept.set("builder:projects:v2", [{ id: "p1", name: "Tally", blueprint: "focus", updatedAt: 1 }, { id: "p2", name: "Not built", blueprint: "focus", updatedAt: 1 }]);
    kept.set("project:p1", structuredClone(d)); kept.set("project:p2", { ...draftOf("focus"), projectId: "p2" }); kept.set("project:p3", structuredClone(d));
    for (const actor of [{ kind: "app", appId: "dev.mini.builder" }, { kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "external", agentId: "x", name: "x" }, { kind: "system" }, undefined])
      await expect(run("builder.app.parcel.v1", { app: "p1" }, kv, actor)).rejects.toMatchObject({ code: "forbidden" });
    const got = await run("builder.app.parcel.v1", { app: "p1" }, kv, { kind: "user" });
    expect(got).toEqual(await parcelOf(d));
    for (const word of ["A tally, please", "Secret first idea", "my own note"]) expect(JSON.stringify(got)).not.toContain(word);
    // Nothing built yet, not in the list any more, or no such app.
    for (const app of ["p2", "p3", "nope", "", 3]) await expect(run("builder.app.parcel.v1", { app }, kv, { kind: "user" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("the small parts", () => {
  it("drops a damaged note of where a copy came from", () => {
    const version = "a".repeat(64), good = { workspace: "acct_1/ws_2", app: "legacy:focus", number: 3, version };
    expect(revive({ carried: good }, "focus").carried).toEqual(good);
    for (const bad of [{ ...good, workspace: "" }, { ...good, app: "../x" }, { ...good, number: 1.5 }, { ...good, version: "abc" }, "x", null]) expect(revive({ carried: bad }, "focus").carried).toBeUndefined();
  });
  it("is off until the person turns it on, and hears only its own word", () => {
    expect([carryOn(null), carryOn({}), carryOn({ labsCarry: true })]).toEqual([false, false, true]);
    expect([carryWord({ name: "labs.carry", args: { on: true } }), carryWord({ name: "labs.carry" }), carryWord({ name: "labs.sitecards", args: { on: true } }), carryWord(null)]).toEqual([true, false, null, null]);
  });
  it("makes the same sha where there is no Web Crypto digest, as in the worker", async () => {
    const own = globalThis.crypto, want = await snapshotSha("Tally é");
    Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => "u" }, configurable: true });
    try { expect(await snapshotSha("Tally é")).toBe(want); } finally { Object.defineProperty(globalThis, "crypto", { value: own, configurable: true }); }
  });
});
