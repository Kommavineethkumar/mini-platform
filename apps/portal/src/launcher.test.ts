// "Find in your organisation" in Mini's launcher: who may ask, what a search finds and in which order, what a row can do, and
// that every place a row opens is one the Portal's own view reads.
import { noteAppNames } from "@mini/types/appNames";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ICONS } from "@mini/kit";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherSection } from "@mini/types/launcher";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseItemLink } from "@mini/types/itemLink";
import manifest from "../manifest.json";
import { LAUNCHER_CAPS, LAUNCHER_SEARCH, STATUS_READS, TEAM_AT_ONCE, TEAM_WAIT_MS, asksAsPerson } from "./launcher";
import { FRESH_MS, boardOf, launcherPlace } from "./launcherOpen";
import { pageParam } from "./orgPages";
import { placeOf } from "./place";
import { TEAM_PLACES } from "./teamItems";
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

/** `portal.api` answering from a table; a number is a status, an Error is thrown, a function or a promise is waited for. Every call is kept. */
function run(input?: unknown, o: { actor?: unknown; task?: string; context?: unknown; table?: Table } = {}) {
  const t = o.table ?? table(), calls: { method: string; path: string; maxAgeMs?: number; account?: string }[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : PERSON, ...(o.task ? { task: o.task } : {}), context: o.context ?? CONTEXT, settings: {}, log() {},
    async invoke() { throw new Error("nothing else is called"); },
    async cap(cap: string, op: string, args: (typeof calls)[number]) {
      if (cap === "actions.invoke" && op === "list" && t.actions) return { actions: t.actions };
      expect([cap, op]).toEqual(["portal.api", "request"]);
      calls.push(args);
      const key = args.path.startsWith("orgs/org_9/people?") ? "people" : args.path.startsWith("orgs/org_9/snapshots?") ? "snapshots" : args.path;
      const said = t[key], hit = await (typeof said === "function" ? said() : said);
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
    expect(r.items[0]).toMatchObject({ subtitle: "Engineering", tags: [{ text: "Off track", tone: "danger" }] });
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
    expect(r.titles.map(([t]) => t)).toEqual(["Projects", "Workspaces", "People", "Shared"]);
    expect(r.items[0]?.title).toBe("Fair booth");
    expect(r.items.at(-1)).toMatchObject({ title: "Sales figures", subtitle: "Shared item" });
  });
  it("finds a workspace by its own name, says how many projects it has, and lists four at most", async () => {
    const group = (r: Awaited<ReturnType<typeof find>>) => r.sections.find((s) => s.title === "Workspaces")?.items ?? [];
    const [eng] = group(await find("engin"));
    expect(eng).toMatchObject({ title: "Engineering", subtitle: "Workspace, 3 projects", icon: "layers" });
    expect(eng?.actions?.map((a) => a.title)).toEqual(["Open workspace"]);
    expect(placeOf(paramsOf(eng?.actions?.[0]))).toEqual({ section: "projects", params: { openWorkspace: "ws_1" } });
    expect(group(await find("sales"))[0]?.subtitle).toBe("Workspace, 1 project");
    // A project in it has a row of its own, and nothing typed lists projects alone.
    for (const q of ["apollo", "", "engineering apollo"]) expect(group(await find(q)), q).toEqual([]);
    const many = me({ workspaces: [...Array.from({ length: 6 }, (_, i) => ({ id: `w${i}`, name: `Team ${i}`, projects: [] })), { id: "../w", name: "Team bad" }, { id: "wx", name: "Team\n<b>\u202ex" }] });
    const r = group(await find("team", { table: table({ me: many, people: 500 }) }));
    expect(r.map((i) => [i.title, i.subtitle])).toEqual([["Team <b> x", "Workspace"], ["Team 0", "Workspace"], ["Team 1", "Workspace"], ["Team 2", "Workspace"]]);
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
    expect(project?.actions?.map((a) => a.title)).toEqual(["Open project", "Open board", "Check in…"]);
    expect(placeOf(paramsOf(project?.actions?.[0]))).toEqual({ section: "projects", params: { project: "prj_1" } });
    expect(launcherPlace(paramsOf(project?.actions?.[1]), now)).toEqual({ section: "projects", params: { project: "prj_1", board: "1" } });
    expect(launcherPlace(paramsOf(project?.actions?.[2]), now)).toEqual({ section: "projects", params: { project: "prj_1", checkin: "1" } });
    expect(admin?.actions?.map((a) => a.title)).toEqual(["Open person", "Write a message", "Give a task…"]);
    expect(launcherPlace(paramsOf(admin?.actions?.[2]), now)).toEqual({ section: "people", params: { person: "usr_2", give: "1" } });
    expect(launcherPlace(paramsOf(admin?.actions?.[0]))).toEqual({ section: "people", params: { person: "usr_2" } });
    expect(launcherPlace(paramsOf(admin?.actions?.[1]), now)).toEqual({ section: "messages", params: { to: "apo@acme.test" } });
    expect(self?.actions?.map((a) => a.title)).toEqual(["Open person"]);
    expect(pageParam(paramsOf(page?.actions?.[0]))).toBe("snap_1");
  });
  it("offers a check-in only where the person may post one", async () => {
    const offered = async (o: Record<string, unknown> = {}, query = "apollo") => (await find(query, { table: table({ me: me(o) }) })).items.filter((i) => i.actions?.some((a) => a.title === "Check in…")).map((i) => i.title);
    expect(await offered()).toEqual(["Apollo"]);
    expect(await offered({ role: "admin" })).toEqual(["Apollo", "New Apollo site", "Old Apollo"]);
    expect(await offered({ workspaces: [{ id: "ws_1", name: "Eng", role: "admin", projects: [{ id: "p1", name: "Apollo", role: null }] }] })).toEqual(["Apollo"]);
    expect(await offered({ role: "guest" })).toEqual([]);
    for (const [ws, project] of [["viewer", "viewer"], ["member", "viewer"], ["viewer", "member"]])
      expect(await offered({ workspaces: [{ id: "ws_1", name: "Eng", role: ws, projects: [{ id: "p1", name: "Apollo", role: project }] }] }), `${ws}, ${project}`).toEqual([]);
    expect(await offered({ role: { a: 1 }, workspaces: [{ id: "ws_1", name: "Eng", role: ["admin"], projects: [{ id: "p1", name: "Apollo", role: {} }] }] })).toEqual([]);
  });
  it("offers no task for a guest", async () => {
    const r = await find("gus", { table: table({ people: { people: [{ userId: "usr_9", name: "Gus", email: "gus@x.test", role: "guest" }] } }) });
    expect(r.items[0]?.actions?.map((a) => a.title)).toEqual(["Open person", "Write a message"]);
  });
  it("a guest, who sees names only and may not write, is offered neither a message nor a sheet they do not have", async () => {
    const r = await find("lena", { table: table({ me: me({ role: "guest" }), people: { people: [{ userId: "usr_1", name: "Lena" }] } }) });
    expect(r.items[0]?.actions?.map((a) => a.title)).toEqual(["Open People"]);
  });
  it("params are read safely, and an old one opens no form and does not go on to Board", () => {
    const now = 1_800_000_000_000, at = String(now - 1000), old = String(now - FRESH_MS - 1);
    for (const bad of [undefined, null, "people", {}, { section: "people" }, { section: "people", person: "a/b" }, { section: "people", person: { id: 1 } }, { person: "u1" },
      { section: "messages", to: "a@x.test" }, { section: "messages", to: "a@x.test", at: old }, { section: "messages", to: "a@x.test, b@x.test", at }, { section: "messages", to: "a\nb", at }, { section: "messages", to: "x".repeat(201), at }, { section: "messages", to: ["a"], at },
      { section: "projects", project: "p1" }, { section: "projects", project: "p1", board: old }, { section: "projects", project: "p1", board: "1e99" }, { section: "projects", project: "../p", board: at },
      { section: "projects", project: "p1", checkin: old }, { section: "projects", project: "p1", checkin: "yes" }, { section: "projects", project: "a/b", checkin: at }, { section: "projects", workspace: "w1", checkin: at }]) expect(launcherPlace(bad, now), JSON.stringify(bad)).toBeUndefined();
    // The project and the person themselves still open.
    expect(launcherPlace({ section: "members", invite: at, workspace: "ws_1" }, now)).toEqual({ section: "members", params: { invite: "1", inviteTo: "ws_1" } });
    expect(launcherPlace({ section: "members", invite: at, workspace: "a/b" }, now)?.params).toEqual({ invite: "1" });
    expect(launcherPlace({ section: "members", invite: at, mail: "drew@mini.test" }, now)?.params).toEqual({ invite: "1", inviteMail: "drew@mini.test" });
    for (const mail of ["drew", "a@mini.test, b@mini.test", "a@mini.test b@mini.test", 7]) expect(launcherPlace({ section: "members", invite: at, mail }, now)?.params).toEqual({ invite: "1" });
    for (const invite of [old, "1", 1, undefined]) expect(launcherPlace({ section: "members", workspace: "ws_1", invite }, now)).toBeUndefined();
    for (const give of [old, "yes", 1, undefined]) expect(launcherPlace({ section: "people", person: "u1", give }, now)?.params).toEqual({ person: "u1" });
    expect(placeOf({ section: "projects", project: "p1", board: old })?.params).toEqual({ project: "p1" });
  });
  it("finds the board's workspace in the person's own tree only", () => {
    const tree = [{ id: "acct/ws_1", projects: [{ id: "acct/p1" }] }, { id: "ws_2" }];
    expect(boardOf("p1", tree)).toEqual({ workspaceId: "ws_1", projectId: "p1" });
    expect(boardOf("p9", tree)).toBeUndefined();
  });
});

describe("what teams work from", () => {
  const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", PORTAL = "dev.mini.portal";
  const HOUR = 3_600_000, now = Date.now();
  type Entry = readonly [string, { seq: number; value: unknown }];
  const room = (...e: Entry[]) => ({ head: 1, entries: Object.fromEntries(e) });
  const shelf = (app: string, key: string, title: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title, by: "usr_3", byName: "Sara", at: now - 48 * HOUR, pos: 0, ...o } }];
  const talk = (app: string, key: string, title: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title, conversation: "c1", count: 3, lastSeq: 3, lastAt: now - 2 * HOUR, lastBy: "usr_4", lastByName: "Priya", ...o } }];
  const withMe = { with: { to: "usr_me", toName: "Mo", by: "usr_3", byName: "Sara", at: now - HOUR } };
  const at = (place: string, name: "shelf" | "items") => `orgs/org_9/collab/${place}/core/${name}`;
  const quiet = { people: { people: [] }, snapshots: { snapshots: [] } };
  const teams = (r: Awaited<ReturnType<typeof find>>) => r.sections.find((s) => s.title === "With your teams")?.items ?? [];
  const reads = (r: { calls: { path: string }[] }) => r.calls.filter((c) => c.path.includes("/collab/")).map((c) => c.path);
  const linkOf = (i: { actions?: LauncherAction[] } | undefined) => { const a = i?.actions?.[0]; return a?.do === "link" ? parseItemLink(a.url) : null; };
  afterEach(() => { vi.useRealTimers(); });

  it("lists a board by its name, says where it is and who kept it, and opens it in its own app and place", async () => {
    const r = await find("storyboard", { table: table({ ...quiet, [at("project/prj_4", "shelf")]: room(shelf(CANVAS, "board 1/a&b", "Launch storyboard", { view: "board" }), shelf(NOTES, "n", "Budget")) }) });
    expect(r.titles).toEqual([["With your teams", ["Launch storyboard"]]]);
    expect(r.items[0]).toMatchObject({ subtitle: "Canvas · Fair booth, kept by Sara", actions: [{ do: "link", title: "Open in Canvas" }] });
    expect(r.items[0]?.actions).toHaveLength(1);
    expect(linkOf(r.items[0])).toEqual({ app: CANVAS, key: "board 1/a&b", view: "board", workspace: "ws_2", project: "prj_4" });
  });
  it("names an app somebody made as it is called now, not as its id says", async () => {
    const LEADS = "me.asha.leads-0a1b2c", rooms = { ...quiet, [at("project/prj_4", "shelf")]: room(shelf(LEADS, "r1", "Acme renewal")) };
    const now = await find("renewal", { table: table({ ...rooms, actions: [{ id: "x", appId: LEADS, appName: "Customers" }] }) });
    expect(now.items[0]).toMatchObject({ subtitle: "Customers · Fair booth, kept by Sara", actions: [{ title: "Open in Customers" }] });
    expect(linkOf(now.items[0])?.app).toBe(LEADS);
    // Mini not saying is no reason to find nothing.
    expect((await find("renewal", { table: table(rooms) })).items[0]?.title).toBe("Acme renewal");
    noteAppNames([]);
  });
  it("puts what is with the person first, then the nearest names, then the newest, and says one fact about each", async () => {
    const r = await find("plan", { table: table({ ...quiet,
      [at("workspace/ws_1", "shelf")]: room(shelf(NOTES, "a", "The plan", { note: "Start here" }), shelf(BOARD, "b", "Plan B"), shelf(NOTES, "e", "Reading list", { note: "Before the plan" })),
      [at("workspace/ws_1", "items")]: room(talk(CANVAS, "c", "Floor plan"), talk(CANVAS, "done", "Old plan", { resolved: { by: "usr_3", byName: "Sara", at: now } })),
      [at("project/prj_1", "items")]: room(talk(NOTES, "d", "Exit plan", { ...withMe, lastAt: now - 900 * HOUR })),
    }) });
    expect(teams(r).map((i) => [i.title, i.subtitle])).toEqual([
      ["Exit plan", "Notes · Apollo, with you, from Sara"], ["Plan B", "Board · Engineering, kept by Sara"],
      ["Floor plan", "Canvas · Engineering, 3 comments, last from Priya"], ["The plan", "Notes · Engineering · Start here"], ["Reading list", "Notes · Engineering · Before the plan"],
    ]);
    expect(linkOf(teams(r)[1])).toEqual({ app: BOARD, key: "b", workspace: "ws_1" });
  });
  it("takes the app and the place as help beside a name, never as the only match", async () => {
    const t = table({ ...quiet, [at("project/prj_4", "shelf")]: room(shelf(CANVAS, "a", "Stand layout"), shelf(NOTES, "b", "Stand costs")) });
    expect(teams(await find("stand canvas", { table: t })).map((i) => i.title)).toEqual(["Stand layout"]);
    expect(teams(await find("fair stand", { table: t }))).toHaveLength(2);
    for (const q of ["fair booth", "canvas"]) expect(teams(await find(q, { table: t })), q).toEqual([]);
  });
  it("does not list a found project a second time because it is discussed, unless it is with the person", async () => {
    const said = (o: object = {}) => table({ [at("workspace/ws_1", "items")]: room(talk(PORTAL, "project:prj_1", "Apollo", o)) });
    expect(teams(await find("apollo", { table: said() }))).toEqual([]);
    expect(teams(await find("apollo", { table: said(withMe) })).map((i) => i.subtitle)).toEqual(["Portal · Engineering, with you, from Sara"]);
  });
  it("reads both rooms of each place once, with GET and the short memory, and nothing for one letter or none", async () => {
    const r = await find("zz", { table: table(quiet) });
    const places = ["workspace/ws_1", "project/prj_1", "project/prj_2", "project/prj_3", "workspace/ws_2", "project/prj_4"];
    expect(reads(r).sort()).toEqual(places.flatMap((p) => [at(p, "items"), at(p, "shelf")]).sort());
    expect(r.calls.every((c) => c.method === "GET" && c.maxAgeMs === 20_000 && c.account === "acct_1")).toBe(true);
    for (const q of ["", "z", " z "]) expect(reads(await find(q)), q).toEqual([]);
  });
  it("stays small in a large organisation, a few places at a time, and says what it did not look in", async () => {
    let open = 0, most = 0;
    const many = room(...Array.from({ length: 20 }, (_, i) => shelf(NOTES, `n${i}`, `Plan ${i}`)));
    const slow = async () => { most = Math.max(most, ++open); await new Promise((done) => setTimeout(done, 1)); open--; return many; };
    const workspaces = Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, projects: [] }));
    const big = table({ ...quiet, me: me({ workspaces }), ...Object.fromEntries(workspaces.flatMap((w) => [[at(`workspace/${w.id}`, "shelf"), slow]])) });
    const r = await find("plan", { table: big });
    expect(teams(r)).toHaveLength(LAUNCHER_CAPS.team);
    expect(reads(r)).toHaveLength(TEAM_PLACES * 2);
    expect(most).toBe(TEAM_AT_ONCE);
    expect((await find("zebra", { table: big })).empty).toEqual({ title: "Nothing found", text: "Try a shorter name. Boards and notes were looked for in the first 24 of your 30 workspaces and projects." });
  });
  it("shows the rest when a room fails, and says that some was not looked through", async () => {
    const t = { [at("project/prj_1", "shelf")]: new Error("offline"), [at("project/prj_1", "items")]: room(talk(CANVAS, "c", "Apollo sketch")), [at("workspace/ws_1", "shelf")]: 500 };
    const r = await find("apollo", { table: table(t) });
    expect(r.titles.map(([title]) => title)).toEqual(["Projects", "With your teams", "People", "Shared", undefined]);
    expect(teams(r).map((i) => i.title)).toEqual(["Apollo sketch"]);
    expect(r.items.at(-1)?.title).toBe("Could not look through all of your teams' boards and notes");
    expect((await find("zebra", { table: table({ ...t, people: 500, snapshots: 500 }) })).empty.title).toBe("Could not look through people, shared pages and all of your teams' boards and notes");
    // A place that is not this person's, and a portal without these rooms, have nothing to show; that is no failure.
    expect((await find("zebra", { table: table({ ...quiet, [at("workspace/ws_1", "shelf")]: 403 }) })).empty.title).toBe("Nothing found");
  });
  it("does not wait for a slow place: the answer comes with what is known, and asks for no more", async () => {
    vi.useFakeTimers();
    const never = new Promise(() => {}), slow = Object.fromEntries(["workspace/ws_1", "project/prj_1", "project/prj_2"].map((p) => [at(p, "shelf"), never]));
    const answer = find("apollo", { table: table({ ...slow, [at("project/prj_3", "shelf")]: room(shelf(NOTES, "n", "Apollo notes")), [at("workspace/ws_2", "shelf")]: never }) });
    await vi.advanceTimersByTimeAsync(TEAM_WAIT_MS);
    const r = await answer;
    expect(r.titles.map(([title]) => title)).toEqual(["Projects", "With your teams", "People", "Shared", undefined]);
    expect(teams(r).map((i) => i.title)).toEqual(["Apollo notes"]);
    expect(r.items.at(-1)?.title).toBe("Could not look through all of your teams' boards and notes");
    expect(reads(r)).not.toContain(at("project/prj_4", "shelf"));
    expect(vi.getTimerCount()).toBe(0);
  });
  it("takes nothing from a teammate that is not wholly right, and shows no text that looks like a key", async () => {
    const [, right] = shelf(CANVAS, "x", "Apollo x"), secret = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const r = await find("apollo", { table: table({ ...quiet, me: me({ workspaces: [{ id: "ws_1", name: "Engineering", projects: [] }] }),
      [at("workspace/ws_1", "shelf")]: room(["other", right], shelf("core", "a", "Apollo core"), shelf("Not An App", "b", "Apollo app"), shelf(NOTES, "c", `Apollo ${secret}`), shelf(NOTES, "d", "comments:dev.mini.vault:apollo"),
        shelf(NOTES, "e", "Apollo\n<b>\u202eplan", { note: secret }), shelf("com.acme.notes", "f", "Apollo f", { view: "../x" })),
      [at("workspace/ws_1", "items")]: { entries: "x" },
    }) });
    expect(teams(r).map((i) => [i.title, i.subtitle])).toEqual([["Apollo f", "Notes (not from Mini) · Engineering, kept by Sara"], ["Apollo <b>plan", "Notes · Engineering"]]);
    expect(teams(r).map(linkOf)).toEqual([{ app: "com.acme.notes", key: "f", workspace: "ws_1" }, { app: NOTES, key: "e", workspace: "ws_1" }]);
  });
});
