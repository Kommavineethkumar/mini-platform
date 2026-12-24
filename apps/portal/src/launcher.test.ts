// "Find in your organisation" in Mini's launcher: who may ask, what a search finds and in which order, what a row can do, and
// that every place a row opens is one the Portal's own view reads.
import { describe, expect, it } from "vitest";
import { ICONS } from "@mini/kit";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherSection } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { LAUNCHER_CAPS, LAUNCHER_SEARCH, STATUS_READS, asksAsPerson } from "./launcher";
import { FRESH_MS, boardOf, launcherPlace } from "./launcherOpen";
import { pageParam } from "./orgPages";
import { placeOf } from "./place";
import worker from "./worker";

const PERSON = { kind: "user" };
const CONTEXT = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" };
type Table = Record<string, unknown>;

const me = (o: Record<string, unknown> = {}) => ({
  user: { id: "usr_me", name: "Mo" },
  orgs: [
    { id: "org_9", name: "Acme", role: "member", workspaces: [
      { id: "ws_1", name: "Engineering", role: "member", projects: [{ id: "prj_1", name: "Apollo", role: "manager" }, { id: "prj_2", name: "New Apollo site", role: null }, { id: "prj_3", name: "Old Apollo", role: null }] },
      { id: "ws_2", name: "Sales", role: "member", projects: [{ id: "prj_4", name: "Fair booth", role: "member" }] },
    ], ...o },
    { id: "org_other", name: "Elsewhere", role: "owner", workspaces: [{ id: "ws_x", name: "Secret", projects: [{ id: "prj_x", name: "Apollo elsewhere", role: "manager" }] }] },
  ],
});
const table = (o: Table = {}): Table => ({
  me: me(),
  "workspaces/ws_1/projects": { projects: [{ id: "prj_1", status: "active", health: "off_track" }, { id: "prj_2", status: "at_risk", health: "at_risk" }, { id: "prj_3", status: "archived" }] },
  "workspaces/ws_2/projects": { projects: [{ id: "prj_4", status: "planned" }] },
  people: { people: [
    { userId: "usr_1", name: "Lena Apollo", email: "lena@acme.test", title: "Designer", role: "member" },
    { userId: "usr_2", name: "Apollonia", email: "apo@acme.test", title: null, role: "admin" },
    { userId: "usr_me", name: "Mo Apollo", email: "mo@acme.test", role: "member" },
  ] },
  snapshots: { snapshots: [
    { id: "snap_2", kind: "run", title: "Nightly", projectId: "prj_1" },
    { id: "snap_1", kind: "page", title: "Apollo handbook", createdBy: { id: "usr_2", name: "Apollonia" }, workspaceId: null },
    { id: "snap_3", kind: "odd_record", title: "Sales figures", workspaceId: "ws_2" },
  ] },
  ...o,
});

/** `portal.api` answering from a table; a number is a status, an Error is thrown. Every call is kept. */
function run(input?: unknown, o: { actor?: unknown; task?: string; context?: unknown; table?: Table } = {}) {
  const t = o.table ?? table(), calls: { method: string; path: string; maxAgeMs?: number; account?: string }[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : PERSON, ...(o.task ? { task: o.task } : {}), context: o.context ?? CONTEXT, settings: {}, log() {},
    async invoke() { throw new Error("nothing else is called"); },
    async cap(cap: string, op: string, args: (typeof calls)[number]) {
      expect([cap, op]).toEqual(["portal.api", "request"]);
      calls.push(args);
      const key = args.path.startsWith("orgs/org_9/people?") ? "people" : args.path.startsWith("orgs/org_9/snapshots?") ? "snapshots" : args.path;
      const hit = t[key];
      if (hit instanceof Error) throw hit;
      if (typeof hit === "number") return { status: hit, body: {} };
      return hit === undefined ? { status: 404, body: {} } : { status: 200, body: structuredClone(hit) };
    },
  };
  return { calls, answer: worker[LAUNCHER_SEARCH](input as never, ctx as never) };
}
async function find(query?: string, o: Parameters<typeof run>[1] = {}) {
  const r = run(query === undefined ? undefined : { query }, o);
  const s = await r.answer as unknown as { sections: LauncherSection[]; empty: { title: string; text?: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  const items = s.sections.flatMap((x) => x.items);
  for (const i of items) {
    expect(Object.keys(ICONS)).toContain(i.icon);
    for (const a of i.actions ?? []) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  }
  return { ...s, items, calls: r.calls, titles: s.sections.map((x) => [x.title, x.items.map((i) => i.title)]) };
}
const paramsOf = (a: LauncherAction | undefined) => (a?.do === "open" ? a.params : undefined);

describe("who may search", () => {
  it("answers the person, and nobody else: the portal is not even asked", async () => {
    expect((await find("apollo")).items.length).toBeGreaterThan(0);
    const others = [
      { actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } }, { actor: PERSON, task: "run_1" },
      { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "app", appId: "dev.mini.portal" } },
      { actor: { kind: "external", agentId: "a1", name: "Claude Code" } }, { actor: { kind: "system" } }, { actor: undefined },
    ];
    for (const o of others) {
      expect(asksAsPerson(o.actor as never, "task" in o ? o.task : undefined)).toBe(false);
      const r = await find("apollo", o);
      expect(r.items, JSON.stringify(o)).toEqual([]);
      expect(r.empty.title).toBe("Nothing to show");
      expect(r.calls, JSON.stringify(o)).toEqual([]);
    }
  });
  it("is declared as a screen that changes nothing, and says who it answers", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.title, c.mode, c.action])).toEqual([["find", "Find in your organisation", "screen", LAUNCHER_SEARCH]]);
    expect(manifest.actions.find((a) => a.id === LAUNCHER_SEARCH)).toMatchObject({ sideEffect: "none", handler: "worker", description: expect.stringContaining("Answers only you") });
  });
});

describe("what it finds", () => {
  it("with nothing typed: the person's own projects in every workspace of this organisation, and nobody's names are read", async () => {
    const r = await find();
    expect(r.titles).toEqual([["Your projects", ["Apollo", "Fair booth"]]]);
    expect(r.items[0]).toMatchObject({ subtitle: "Engineering", tags: [{ text: "Active" }, { text: "Off track", tone: "danger" }] });
    expect(r.calls.map((c) => c.path).sort()).toEqual(["me", "workspaces/ws_1/projects", "workspaces/ws_2/projects"]);
  });
  it("projects, then people, then shared pages, the nearest name first and finished projects last", async () => {
    const r = await find(" Apollo ");
    expect(r.titles).toEqual([["Projects", ["Apollo", "New Apollo site", "Old Apollo"]], ["People", ["Apollonia", "Lena Apollo", "Mo Apollo"]], ["Shared", ["Apollo handbook", "Nightly"]]]);
    expect(r.items[1]?.tags).toEqual([{ text: "At risk", tone: "warn" }]);
    expect(r.items.slice(3).map((i) => i.subtitle)).toEqual(["Admin", "Designer", "You", "Page, shared by Apollonia", "Agent run"]);
  });
  it("finds by workspace name, and names an unknown kind of share plainly", async () => {
    const r = await find("sales");
    expect(r.titles.map(([t]) => t)).toEqual(["Projects", "People", "Shared"]);
    expect(r.items[0]?.title).toBe("Fair booth");
    expect(r.items.at(-1)).toMatchObject({ title: "Sales figures", subtitle: "Shared item" });
  });
  it("reads once each, with GET, from the host's short memory, for this account and organisation", async () => {
    const { calls } = await find("a&b/c");
    expect(calls.map((c) => c.path)).toEqual(expect.arrayContaining(["me", "orgs/org_9/people?q=a%26b%2Fc&limit=50", "orgs/org_9/snapshots?limit=100"]));
    expect(new Set(calls.map((c) => c.path)).size).toBe(calls.length);
    expect(calls.every((c) => c.method === "GET" && c.maxAgeMs === 20_000 && c.account === "acct_1")).toBe(true);
  });
  it("stays small in a large organisation", async () => {
    const big = table({
      me: me({ workspaces: Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, projects: Array.from({ length: 20 }, (_, n) => ({ id: `p${i}_${n}`, name: `漢 ${i} ${n} ${"字".repeat(400)}`, role: "member" })) })) }),
      people: { people: Array.from({ length: 50 }, (_, i) => ({ userId: `u${i}`, name: `漢 ${i}` })) },
      snapshots: { snapshots: Array.from({ length: 100 }, (_, i) => ({ id: `snap_${i}`, kind: "note", title: `漢 ${i}` })) },
    });
    const r = await find("漢", { table: big });
    expect(r.sections.map((s) => s.items.length)).toEqual([LAUNCHER_CAPS.projects, LAUNCHER_CAPS.people, LAUNCHER_CAPS.pages]);
    expect(r.calls.filter((c) => c.path.startsWith("workspaces/")).length).toBeLessThanOrEqual(STATUS_READS);
    expect((await find("", { table: big })).items).toHaveLength(LAUNCHER_CAPS.own);
  });
});

describe("nothing to show", () => {
  it("says why: a personal workspace, not in the organisation, signed out, no project yet, no match", async () => {
    const personal = await find("a", { context: { workspace: "local:home" } });
    expect([personal.empty.title, personal.calls]).toEqual(["This is a personal workspace", []]);
    expect((await find("a", { table: table({ me: { user: { id: "u" }, orgs: [] } }) })).empty.title).toBe("No organisation here");
    for (const out of [401, Object.assign(new Error("Sign in again"), { code: "unauthenticated" })]) expect((await find("a", { table: table({ me: out }) })).empty.title).toBe("You are signed out");
    expect((await find("", { table: table({ me: me({ workspaces: [] }) }) })).empty.title).toBe("You are not in a project yet");
    expect((await find("zebra", { table: table({ people: { people: [] } }) })).empty.title).toBe("Nothing found");
  });
  it("a failed read is said, never told as no match", async () => {
    await expect(run({ query: "a" }, { table: table({ me: 500 }) }).answer).rejects.toThrow();
    const some = await find("apollo", { table: table({ people: 500 }) });
    expect(some.items.at(-1)?.title).toBe("Could not look through people");
    expect((await find("zebra", { table: table({ people: 500, snapshots: new Error("offline") }) })).empty.title).toBe("Could not look through people and shared pages");
    // A status that cannot be read only leaves the status out; a part this person may not see is no failure.
    const quiet = await find("fair", { table: table({ "workspaces/ws_2/projects": 500, people: 403, snapshots: 404 }) });
    expect(quiet.items).toMatchObject([{ title: "Fair booth", tags: [] }]);
  });
  it("text from teammates is one plain line, and what is malformed or looks like a key is left out", async () => {
    const r = await find("x", { table: {
      me: { orgs: [null, { id: "org_9", workspaces: [7, { id: "../ w", name: "x", projects: [{ id: "p", name: "x" }] }, { id: "ws_1", name: { a: 1 }, projects: ["x", { id: "a/../b c", name: "x" }, { id: "p1", name: "x\n<b>\u202eone" }, { id: "p2", name: "\u3164" }] }] }] },
      people: { people: [{ userId: 4, name: "x" }, { userId: "u1", name: ["x"] }, { userId: "u2", name: "x\u0000y", title: 5, role: "constructor" }] },
      snapshots: { snapshots: [{ id: "javascript:x", title: "x" }, { id: "snap_1", title: "x sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, { id: "snap_2", title: "x", kind: 9, createdBy: "x" }] },
    } });
    expect(r.items.map((i) => [i.title, i.subtitle])).toEqual([["x <b> one", undefined], ["x y", undefined], ["x", "Shared item"]]);
  });
});

describe("what a row opens", () => {
  it("is always a place the Portal's view reads", async () => {
    const r = await find("apollo"), now = Date.now();
    const [project, , , admin, , self, page] = r.items;
    expect(project?.actions?.map((a) => a.title)).toEqual(["Open project", "Open board"]);
    expect(placeOf(paramsOf(project?.actions?.[0]))).toEqual({ section: "projects", params: { project: "prj_1" } });
    expect(launcherPlace(paramsOf(project?.actions?.[1]), now)).toEqual({ section: "projects", params: { project: "prj_1", board: "1" } });
    expect(admin?.actions?.map((a) => a.title)).toEqual(["Open person", "Write a message"]);
    expect(launcherPlace(paramsOf(admin?.actions?.[0]))).toEqual({ section: "people", params: { person: "usr_2" } });
    expect(launcherPlace(paramsOf(admin?.actions?.[1]), now)).toEqual({ section: "messages", params: { to: "apo@acme.test" } });
    expect(self?.actions?.map((a) => a.title)).toEqual(["Open person"]);
    expect(pageParam(paramsOf(page?.actions?.[0]))).toBe("snap_1");
  });
  it("a guest, who sees names only, writes to a person instead of opening a sheet they do not have", async () => {
    const r = await find("lena", { table: table({ me: me({ role: "guest" }), people: { people: [{ userId: "usr_1", name: "Lena" }] } }) });
    expect(r.items[0]?.actions?.map((a) => a.title)).toEqual(["Write a message", "Open People"]);
    expect(launcherPlace(paramsOf(r.items[0]?.actions?.[0]))?.params).toEqual({ to: "Lena" });
  });
  it("params are read safely, and an old one neither writes nor goes on to Board", () => {
    const now = 1_800_000_000_000, at = String(now - 1000), old = String(now - FRESH_MS - 1);
    for (const bad of [undefined, null, "people", {}, { section: "people" }, { section: "people", person: "a/b" }, { section: "people", person: { id: 1 } }, { person: "u1" },
      { section: "messages", to: "a@x.test" }, { section: "messages", to: "a@x.test", at: old }, { section: "messages", to: "a@x.test, b@x.test", at }, { section: "messages", to: "a\nb", at }, { section: "messages", to: "x".repeat(201), at }, { section: "messages", to: ["a"], at },
      { section: "projects", project: "p1" }, { section: "projects", project: "p1", board: old }, { section: "projects", project: "p1", board: "1e99" }, { section: "projects", project: "../p", board: at }]) expect(launcherPlace(bad, now), JSON.stringify(bad)).toBeUndefined();
    // The project itself still opens.
    expect(placeOf({ section: "projects", project: "p1", board: old })?.params).toEqual({ project: "p1" });
  });
  it("finds the board's workspace in the person's own tree only", () => {
    const tree = [{ id: "acct/ws_1", projects: [{ id: "acct/p1" }] }, { id: "ws_2" }];
    expect(boardOf("p1", tree)).toEqual({ workspaceId: "ws_1", projectId: "p1" });
    expect(boardOf("p9", tree)).toBeUndefined();
  });
});
