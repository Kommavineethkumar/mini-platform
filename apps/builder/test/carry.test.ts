// Copy an app to another workspace (docs/design/builder-carry.md): what Builder hands over, and what the other workspace's Builder keeps.
import { describe, expect, it } from "vitest";
import { reviveIcon } from "../src/core/appIcon";
import { commit, MAX_SOURCE_BYTES, snapshotSha, undo, withApp } from "../src/core/app/history";
import { sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { carryOn, carryWord } from "../src/core/carried";
import { CARRIED_KEY, copiesOf, type KvAll, parcelOf, takeApp, type TakeInput } from "../src/core/carry";
import { revive } from "../src/core/edit";
import { movedTo, named } from "../src/core/naming";
import { Store } from "../src/core/persist";
import { givenVersion } from "../src/core/published";
import type { Draft } from "../src/core/types";
import { forLocalInstall } from "../src/ui/PublishMenu";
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

describe("going on with a shared app (same)", () => {
  const same = { id: "com.acme.tally-a1b2c3", version: "1.0.4", teamKey: "k3y9k3y9" };
  const next = (d: Draft) => forLocalInstall(d, "ffffff");
  it("keeps the app's id, name, version and shared records, so what is sent next is its next version", async () => {
    const { kept, kv } = memory();
    await takeApp(kv, await parcelInput(await made()));
    const out = await takeApp(kv, await parcelInput(await made(), { same }), 7), mine = draftAt(kept, out.project);
    expect(out).toMatchObject({ name: "Tally", number: 1 });
    expect(mine).toMatchObject({ id: same.id, version: "1.0.4", teamKey: same.teamKey, name: "Tally" });
    expect(mine.carried).toBeUndefined();
    // People have this version, so it is not one that can still change.
    expect(givenVersion(mine)?.version).toBe("1.0.4");
    expect(next(mine)).toMatchObject({ id: same.id, version: "1.0.5", teamKey: same.teamKey });
  });
  it("opens the app that is here already as it is, with what was changed in it", async () => {
    const { kept, kv } = memory();
    const { project } = await takeApp(kv, await parcelInput(await made(), { same }));
    const store = new Store(kv), there = await store.project(project);
    await store.save(withApp(there, await commit(there.app, { html: page("My next one"), ask: "Mine", status: "done" })));
    expect(await takeApp(kv, await parcelInput(await made(), { same }))).toEqual({ project, name: "Tally", number: 2 });
    expect(draftAt(kept, project).app?.html).toContain("My next one");
    expect(await new Store(kv).projects()).toHaveLength(1);
  });
  it("brings the one here up to a newer version, and Undo has what was here", async () => {
    const { kept, kv } = memory();
    const { project } = await takeApp(kv, await parcelInput(await made(), { same }));
    const out = await takeApp(kv, await parcelInput(await made(page("Priya changed it")), { same: { ...same, version: "1.0.12" } }));
    const mine = draftAt(kept, project);
    expect(out).toMatchObject({ project, number: 2 });
    expect(mine).toMatchObject({ id: same.id, version: "1.0.12", teamKey: same.teamKey });
    expect(mine.app?.html).toContain("Priya changed it");
    expect(next(mine).version).toBe("1.0.13");
    if (!mine.app) throw new Error("no app");
    expect(undo(mine.app).html).toContain("Tally");
  });
  it("leaves out a key it cannot read, and refuses an app without an id or a version", async () => {
    const { kept, kv } = memory();
    const out = await takeApp(kv, await parcelInput(await made(), { same: { ...same, teamKey: "../other" } }));
    expect(draftAt(kept, out.project).teamKey).not.toBe("../other");
    const before = kept.size;
    for (const bad of [{ id: "x", version: "1.0.0" }, { id: "../up.x", version: "1.0.0" }, { id: same.id, version: "new" }, null]) {
      await expect(takeApp(kv, await parcelInput(await made(), { same: bad as never }))).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(kept.size).toBe(before);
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
  it("is on by default unless turned off, and hears only its own word", () => {
    expect([carryOn(null), carryOn({}), carryOn({ labsCarry: false }), carryOn({ labsCarry: true })]).toEqual([true, true, false, true]);
    expect([carryWord({ name: "labs.carry", args: { on: true } }), carryWord({ name: "labs.carry" }), carryWord({ name: "labs.sitecards", args: { on: true } }), carryWord(null)]).toEqual([true, false, null, null]);
  });
  it("makes the same sha where there is no Web Crypto digest, as in the worker", async () => {
    const own = globalThis.crypto, want = await snapshotSha("Tally é");
    Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => "u" }, configurable: true });
    try { expect(await snapshotSha("Tally é")).toBe(want); } finally { Object.defineProperty(globalThis, "crypto", { value: own, configurable: true }); }
  });
});

// Two workspaces or more, each with a Builder of its own, and Mini's window between them.
describe("the two of them, both ways", () => {
  type Side = { ws: string; kv: KvAll; kept: Map<string, unknown>; store: Store };
  let clock = 100;
  const side = (ws: string): Side => { const m = memory(); return { ws, ...m, store: new Store(m.kv) }; };
  const list = (top = "one", middle = "two", end = "three") => page(`${top}</h1>\n<p>a</p>\n<p>b</p>\n<h2>${middle}</h2>\n<p>c</p>\n<p>d</p>\n<h3>${end}</h3>\n<h1>`);
  /** An app made in `at`. */
  const start = async (at: Side) => { await at.store.save(await made(list())); return "p1"; };
  const htmlOf = (at: Side, id: string) => draftAt(at.kept, id).app?.html;
  const change = async (at: Side, id: string, html: string) => { const d = await at.store.project(id); await at.store.save(withApp(d, await commit(d.app, { html, ask: "A change", status: "done", at: ++clock }))); };
  const back = async (at: Side, id: string) => { const d = await at.store.project(id); if (!d.app) throw new Error("no app"); await at.store.save(movedTo(d, undo(d.app))); };
  const given = async (a: Side, id: string, b: Side) => {
    const p = await parcelOf(await a.store.project(id));
    if (!p) throw new Error("no parcel");
    return { p, input: { name: p.name, header: p.header, html: p.html, ...(p.icon ? { icon: p.icon } : {}), took: p.took.filter((t) => t.workspace === b.ws), since: p.since, ...(p.origin?.workspace === b.ws ? { origin: p.origin.app } : {}) } };
  };
  const look = async (a: Side, id: string, b: Side) => { const { p, input } = await given(a, id, b); return (await copiesOf(b.kv, { ...input, workspace: a.ws, app: id, version: p.version })).copies; };
  /** Send it, onto what is there (or as another copy), the way the window does. */
  const send = async (a: Side, id: string, b: Side, how: "bring" | "both" | "another" = "bring") => {
    const { p, input } = await given(a, id, b), row = how === "another" ? undefined : (await look(a, id, b))[0];
    return (await takeApp(b.kv, { ...input, from: { workspace: a.ws, app: id, number: p.number, version: p.version }, ...(row ? { onto: row.project, at: row.at } : {}), ...(how === "both" ? { both: true } : {}) }, ++clock)).project;
  };
  const state = async (a: Side, id: string, b: Side) => { const [r] = await look(a, id, b); return r && { source: r.source === true, changed: r.changed, news: r.news, both: r.both, newer: r.newer?.number }; };
  const pair = async () => { const home = side("home"), team = side("acc/team"), app = await start(home); return { home, team, app, copy: await send(home, app, team) }; };
  const SAME = { changed: false, news: false }, MINE = { changed: false, news: true }, THEIRS = { changed: true, news: false }, BOTH = { changed: true, news: true };

  it("there and back unchanged: both have it already", async () => {
    const { home, team, app, copy } = await pair();
    expect(await state(team, copy, home)).toMatchObject({ source: true, ...SAME });
    expect(await state(home, app, team)).toMatchObject({ source: false, ...SAME });
  });
  it("changed only here: it goes back as the next version of the app it came from, and both know that", async () => {
    const { home, team, app, copy } = await pair();
    await change(team, copy, list("ONE"));
    expect(await state(team, copy, home)).toMatchObject({ source: true, ...MINE });
    expect(await send(team, copy, home)).toBe(app);
    const now = draftAt(home.kept, app);
    expect([now.app?.html, now.app?.turns.length, now.name, now.carried]).toEqual([list("ONE"), 3, "Tally", undefined]);
    expect(await home.store.projects()).toHaveLength(1);
    expect([await state(team, copy, home), await state(home, app, team)]).toMatchObject([SAME, SAME]);
    // And on from there, either way, with nothing in between to ask about.
    await change(home, app, list("ONE", "TWO"));
    expect(await state(home, app, team)).toMatchObject(MINE);
    await send(home, app, team);
    await change(team, copy, list("ONE", "TWO", "THREE"));
    expect(await state(team, copy, home)).toMatchObject(MINE);
  });
  it("changed only there: the page from there comes here as the next version, by the same action", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("ONE"));
    expect(await state(team, copy, home)).toMatchObject({ source: true, ...THEIRS, newer: 3 });
    expect(await send(home, app, team)).toBe(copy);
    expect(htmlOf(team, copy)).toBe(list("ONE"));
    // The copy goes on, and the first app has nothing of its own.
    await change(team, copy, list("ONE", "TWO"));
    expect(await state(home, app, team)).toMatchObject({ source: false, ...THEIRS, newer: 3 });
  });
  it("both changed, and it fits: one version with both, which can then come back whole", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("one", "two", "HOME"));
    await change(team, copy, list("TEAM"));
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: true });
    await send(team, copy, home, "both");
    const now = draftAt(home.kept, app);
    expect(now.app?.html).toBe(list("TEAM", "two", "HOME"));
    expect(now.app?.turns).toHaveLength(4);
    expect(now.app?.turns.at(-1)).toMatchObject({ ask: expect.stringContaining("Put together what was changed here"), say: expect.stringContaining("Try it before you use it.") });
    // The app there is ahead now, and only it.
    expect(await state(team, copy, home)).toMatchObject(THEIRS);
    expect(await state(home, app, team)).toMatchObject(MINE);
    // Another change to the very lines that were sent: they were in common, so nothing is in the way.
    await change(home, app, list("TEAM and home", "two", "HOME"));
    await change(team, copy, list("TEAM", "TWO"));
    expect(await state(home, app, team)).toMatchObject({ ...BOTH, both: true });
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: true });
    await send(home, app, team, "both");
    expect(htmlOf(team, copy)).toBe(list("TEAM and home", "TWO", "HOME"));
    await send(team, copy, home);
    expect([await state(team, copy, home), await state(home, app, team)]).toMatchObject([SAME, SAME]);
    // Undo takes what was put together back.
    await back(home, app);
    expect(htmlOf(home, app)).toBe(list("TEAM and home", "two", "HOME"));
  });
  it("both changed the same lines: not offered, refused when asked for, and one of them goes on top", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("HOME"));
    await change(team, copy, list("TEAM"));
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: false });
    await expect(send(team, copy, home, "both")).rejects.toMatchObject({ code: "conflict" });
    expect(htmlOf(home, app)).toBe(list("HOME"));
    await send(team, copy, home);
    expect(htmlOf(home, app)).toBe(list("TEAM"));
    await back(home, app);
    expect(htmlOf(home, app)).toBe(list("HOME"));
  });
  it("Undo there takes the version back out, so that it can still be put together", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("one", "two", "HOME"));
    await change(team, copy, list("TEAM"));
    await send(team, copy, home);
    await back(home, app);
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: true });
  });
  it("Undo of a version that was sent goes along as a change like any other", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("ONE"));
    await send(home, app, team);
    await back(home, app);
    expect(await state(home, app, team)).toMatchObject(MINE);
    await send(home, app, team);
    expect(htmlOf(team, copy)).toBe(list());
  });
  it("the version in common is no longer kept: nothing is put together, and it can still go on top", async () => {
    const { home, team, app, copy } = await pair();
    // Pages with little in common, so that they do not all fit.
    const own = (i: number) => Array.from({ length: 5000 }, (_, k) => (((k + 1) * (i + 7) * 7919) % 1_000_003).toString(36)).join(" ");
    for (let i = 0; i < 40; i++) await change(home, app, list("one", "two", `HOME ${i} ${own(i)}`));
    await change(team, copy, list("TEAM"));
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: false });
    await send(team, copy, home);
    expect(htmlOf(home, app)).toBe(list("TEAM"));
    // Of a very long history the turn that took it in goes too: what was in common before that is never used in its place.
    for (let i = 0; i < 110; i++) await change(home, app, list("TEAM", "two", `HOME ${i}`));
    await change(team, copy, list("TEAM 2"));
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: false });
    expect(await state(home, app, team)).toMatchObject({ ...BOTH, both: false });
  });
  it("the app it came from was deleted: it is a new one there, and that one is found the next time", async () => {
    const { home, team, app, copy } = await pair();
    const row = (await look(team, copy, home))[0], { p, input } = await given(team, copy, home);
    await home.store.remove(app);
    expect(await look(team, copy, home)).toEqual([]);
    await expect(takeApp(home.kv, { ...input, from: { workspace: team.ws, app: copy, number: p.number, version: p.version }, onto: row?.project })).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("That app is not there") });
    const again = await send(team, copy, home);
    expect(again).not.toBe(app);
    await change(team, copy, list("ONE"));
    expect(await send(team, copy, home)).toBe(again);
    // From there, the copy is the app that this one came from.
    expect(await state(home, again, team)).toMatchObject({ source: true, ...SAME });
  });
  it("the copy was deleted: a new copy is made", async () => {
    const { home, team, app, copy } = await pair();
    await change(team, copy, list("ONE"));
    await send(team, copy, home);
    await team.store.remove(copy);
    expect(await look(home, app, team)).toEqual([]);
    expect(await send(home, app, team)).not.toBe(copy);
  });
  it("three workspaces: what goes between two of them says nothing about the third", async () => {
    const { home, team, app, copy } = await pair(), side3 = side("acc/third"), third = await send(home, app, side3);
    await change(team, copy, list("TEAM"));
    await change(side3, third, list("one", "two", "THIRD"));
    await send(team, copy, home);
    expect(await state(home, app, side3)).toMatchObject({ ...BOTH, both: true });
    await send(side3, third, home, "both");
    expect(htmlOf(home, app)).toBe(list("TEAM", "two", "THIRD"));
    expect([await state(home, app, team), await state(home, app, side3)]).toMatchObject([MINE, MINE]);
    // The two copies know nothing of each other.
    expect(await look(team, copy, side3)).toEqual([]);
  });
  it("a page that is cleaned on the way is still the same version to both", async () => {
    const home = side("home"), team = side("acc/team"), raw = list().replace("</head>", '<base href="https://x.example"></head>');
    await home.store.save(await made(raw));
    const copy = await send(home, "p1", team);
    expect(htmlOf(team, copy)).not.toBe(raw);
    expect(await state(home, "p1", team)).toMatchObject(SAME);
    expect(await state(team, copy, home)).toMatchObject({ source: true, ...SAME });
    await change(team, copy, list("TEAM"));
    await change(home, "p1", raw.replace("three", "HOME"));
    expect(await state(team, copy, home)).toMatchObject(BOTH);
  });
  it("a name given there since stays when both are put together, and a copy's own name does not go back", async () => {
    const { home, team, app, copy } = await pair();
    await change(home, app, list("one", "two", "HOME"));
    const d = await home.store.project(app);
    await home.store.save(await named(d, { name: "Our tally" }));
    await change(team, copy, list("TEAM"));
    await team.store.rename(copy, "Tally copy");
    await new Promise((r) => setTimeout(r, 2));
    await send(team, copy, home, "both");
    expect(draftAt(home.kept, app).name).toBe("Our tally");
    const other = await pair();
    await other.team.store.rename(other.copy, "Tally copy");
    await change(other.team, other.copy, list("TEAM"));
    await send(other.team, other.copy, other.home);
    expect(draftAt(other.home.kept, other.app).name).toBe("Tally");
  });
  it("is refused when the app there was changed after the person was asked", async () => {
    const { home, team, app, copy } = await pair();
    await change(team, copy, list("TEAM"));
    const at = (await look(team, copy, home))[0]?.at, { p, input } = await given(team, copy, home), from = { workspace: team.ws, app: copy, number: p.number, version: p.version };
    await change(home, app, list("HOME"));
    await expect(takeApp(home.kv, { ...input, from, onto: app, at })).rejects.toMatchObject({ code: "conflict" });
    // Nor can it name an app that the copy did not come from.
    await expect(takeApp(home.kv, { ...input, origin: undefined, from, onto: app })).rejects.toMatchObject({ code: "not_found" });
  });
  it("a copy made before its turns said what they took in still knows its version", async () => {
    const { home, team, app, copy } = await pair(), key = `project:${copy}`, old = team.kept.get(key) as { app: { turns: { took?: unknown }[] } };
    for (const t of old.app.turns) delete t.took;
    team.kept.set(key, old);
    await change(home, app, list("one", "two", "HOME"));
    await change(team, copy, list("TEAM"));
    expect(await state(team, copy, home)).toMatchObject({ ...BOTH, both: true });
    expect(await state(home, app, team)).toMatchObject({ ...BOTH, both: true });
  });
});
