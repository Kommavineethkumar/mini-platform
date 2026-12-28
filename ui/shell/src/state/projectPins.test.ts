// @vitest-environment happy-dom
// A list or a number from an app the team made, on a project's page: worked out from the app's records with the person's own access. The
// stand-in Portal below holds each room to the app's own levels, as crates/mini-portal/src/service/collab_roles.rs does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree, InstalledApp, MiniEvent } from "@mini/types";
import type { FrameCtx } from "../frame/bridge";
import { made } from "./appRecordsFixture";

type Entry = { value?: unknown; seq: number; by: string; at: number; tomb?: boolean };
const h = vi.hoisted(() => ({
  me: "u", now: 100, rooms: new Map<string, { head: number; entries: Record<string, Entry> }>(),
  /** Per app, what this person may do with it. Without one: everything, as before levels came. */
  levels: {} as Record<string, "none" | "view" | "add" | "edit">,
  calls: [] as string[], down: false, frames: [] as unknown[], posts: [] as { type: string; [k: string]: unknown }[], central: new Map<string, (ctx: unknown, msg: unknown) => void>(), installed: [] as unknown[],
}));
vi.mock("../api/client", async (o) => {
  const real = await o<typeof import("../api/client")>();
  const no = (status: number) => new real.HostError(status, { code: status === 403 ? "forbidden" : "x", message: "No." } as never);
  return {
    ...real,
    req: async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown }[] }) => {
      const u = new URL(path, "http://x"), parts = u.pathname.split("/"), ws = decodeURIComponent(parts[parts.indexOf("workspace") + 1] ?? "").replace(/^acc./, ""), room = parts.find((p) => p.includes(".")) ?? "", app = u.searchParams.get("app_id") ?? "", id = `${ws} ${app}/${room}`;
      h.calls.push(`${method} ${id}`);
      if (h.down) throw no(502);
      const level = h.levels[app], sharing = room.endsWith(".sharing"), can = level ? { made: { can: level } } : {};
      if (level === "none" && !sharing) throw no(403);
      const r = h.rooms.get(id) ?? (sharing ? null : { head: 0, entries: {} });
      if (!r) throw no(404);
      if (method === "GET") {
        const since = Number(u.searchParams.get("since") ?? 0);
        return since ? { head: r.head, ...can, ops: Object.entries(r.entries).filter(([, e]) => e.seq > since).map(([k, e]) => ({ op: e.tomb ? "del" : "set", id: k, ...e })) } : { head: r.head, ...can, entries: structuredClone(Object.fromEntries(Object.entries(r.entries).filter(([, e]) => !e.tomb))) };
      }
      if (level === "view") throw no(403);
      h.rooms.set(id, r);
      const applied: unknown[] = [], rejected: unknown[] = [];
      body?.ops.forEach((op, i) => {
        const was = r.entries[op.id];
        if (level === "add" && was && !was.tomb && was.by !== h.me) { rejected.push({ i, code: "not_yours" }); return; }
        r.entries[op.id] = { ...(op.op === "del" ? { tomb: true } : { value: op.value }), seq: ++r.head, by: h.me, at: ++h.now };
        applied.push({ i, seq: r.head });
      });
      return { applied, rejected };
    },
    api: { ...real.api, portal: async () => ({ members: [] }), appToken: async (id: string) => ({ token: id }), capAs: async () => ({ keys: [] }) },
  };
});
vi.mock("../frame/bridge", async (o) => ({ ...(await o<object>()), allFrames: () => h.frames, handleCentrally: (t: string, fn: (ctx: unknown, msg: unknown) => void) => { h.central.set(t, fn); }, post: (_ctx: unknown, m: { type: string }) => { h.posts.push(m); } }));
vi.mock("./takeStore", () => ({ appsIn: async () => h.installed }));
const { onRecordsEvent, resetAppRecordsForTests, readRecords } = await import("./appRecords");
const { changePins, readPins, wireProjectPins } = await import("./projectPins");
const { contexts } = await import("./store");

const PORTAL = "dev.mini.portal", LAUNCH: Context = { account: "acc", org: "acme", workspace: "acc/w", project: "p" }, HIRING: Context = { ...LAUNCH, project: "q" }, NEXT: Context = { ...LAUNCH, workspace: "acc/w2", project: "p" };
type Role = "member" | "viewer" | "guest";
const tree = (role: Role = "member", projectRole: Role = role): ContextsTree => {
  const project = (id: string, name: string) => ({ id, name, role: projectRole });
  return {
    local: [{ id: "local:home", name: "Home" }],
    accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role, workspaces: [
      { id: "acc/w", name: "Design", role, projects: [project("p", "Launch"), project("q", "Hiring")] },
      { id: "acc/w2", name: "Sales", role, projects: [project("p", "Launch")] },
    ] }] }],
    active: LAUNCH,
  } as unknown as ContextsTree;
};
const frame = (appId = PORTAL) => ({ appId, itemId: "i1", context: LAUNCH }) as unknown as FrameCtx;
const app = (id: string, name: string, key = "k3y1") => ({ id, enabled: true, manifest: { id, name, version: "1.0.0", actions: made({}, key) } }) as unknown as InstalledApp;
const DESK = "local.repairs", KIT = "local.kit", ROOM = `w ${DESK}/k3y1.t-repairs`, PINS = `w ${DESK}/k3y1.pins`;
const share = (id: string, ws = "w", key = "k3y1") => h.rooms.set(`${ws} ${id}/${key}.sharing`, { head: 1, entries: { sharing: { value: { on: true }, seq: 1, by: "v", at: 1 } } });
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fill = (room: string, values: Record<string, unknown>[]) => h.rooms.set(room, { head: values.length, entries: Object.fromEntries(values.map((value, i) => [`r${i + 1}`, { value, seq: i + 1, by: "v", at: i + 1 }])) });
const changed = (room: string, head: number, ops?: unknown[]) => { const [ws = "", id = ""] = room.split(" "); onRecordsEvent({ type: "portal.collab.ops", account: "acc", orgId: "acme", scope: { kind: "workspace", workspaceId: ws }, target: { id }, data: { head, ...(ops ? { ops } : {}) } } as unknown as MiniEvent); };
const OPEN = { app: DESK, table: "repairs", show: "open" } as const, COST = { app: DESK, table: "repairs", show: "sum", field: "cost" } as const;
const add = (what: Parameters<typeof changePins>[2]["add"], at = LAUNCH) => changePins(PORTAL, at, what ? { add: what } : {});
const seen = async (at = LAUNCH, ctx = frame()) => (await readPins(ctx, at)).pins.map((p) => `${p.appName}: ${p.label} ${p.value} ${p.state}`);
/** Everything one answer says, to look for a word in. */
const all = async (at = LAUNCH) => JSON.stringify(await readPins(frame(), at));

beforeEach(() => {
  h.me = "u"; h.levels = {}; h.calls = []; h.posts = []; h.down = false; h.rooms.clear(); h.frames = [];
  h.installed = [app(DESK, "Repair desk")];
  share(DESK);
  fill(ROOM, [
    { name: "Printer", status: "New", due: day(3), cost: 10.1 }, { name: "Lamp", status: "Done", due: day(-9), cost: 20.2 },
    { name: "Door", status: "Doing", due: day(-2) }, { name: "Kettle", status: "New", cost: 5 }, { name: "An example", status: "New", demo: true },
  ]);
  contexts.value = tree();
});
afterEach(() => { resetAppRecordsForTests(); });

describe("what is on the page", () => {
  it("shows a list with the late ones first, how many there are, and a number, worked out from the records", async () => {
    expect(await add(OPEN)).toEqual({ ok: true });
    expect(await add(COST)).toEqual({ ok: true });
    const read = await readPins(frame(), LAUNCH);
    expect(read.state).toBe("ready");
    expect(read.pins).toHaveLength(2);
    expect(read.pins[0]).toMatchObject({ ...OPEN, appName: "Repair desk", label: "Open repairs", many: "repairs", state: "ready", value: 3, late: 1, mine: true });
    expect(read.pins[0]?.rows).toEqual([
      { id: "r3", title: "Door", when: day(-2), late: true, at: "Doing" }, { id: "r1", title: "Printer", when: day(3), at: "New" }, { id: "r4", title: "Kettle", at: "New" },
    ]);
    expect(read.pins[1]).toMatchObject({ label: "Total cost", value: 35.3 });
    expect(read.apps[0]?.offers.filter((o) => o.on).map((o) => o.label)).toEqual(["Open repairs", "Total cost"]);
  });
  it("leaves out what is archived", async () => {
    fill(ROOM, [{ name: "Printer", status: "New", cost: 10 }, { name: "Fan", status: "New", cost: 5, "~:old": { at: 1, by: "Asha" } }]);
    await add(OPEN); await add(COST);
    expect((await readPins(frame(), LAUNCH)).pins.map((p) => p.value)).toEqual([1, 10]);
  });
  it("keeps what to show and nothing from a record", async () => {
    await add(OPEN); await add({ app: DESK, table: "repairs", show: "is", field: "status", choice: "New" });
    const kept = JSON.stringify(h.rooms.get(PINS));
    for (const word of ["Printer", "Door", "Kettle", "10.1", day(3)]) expect(kept).not.toContain(word);
    expect(Object.values(h.rooms.get(PINS)?.entries ?? {}).map((e) => e.value)).toEqual([{ v: 1, project: "p", table: "repairs", show: "open" }, { v: 1, project: "p", table: "repairs", show: "is", field: "status", choice: "New" }]);
  });
  it("is one project's: another one in the same workspace has its own page", async () => {
    await add(OPEN);
    expect(await seen(HIRING)).toEqual([]);
    expect(await all(HIRING)).not.toContain('"on":true');
  });
  it("is one card, whoever puts it there and however often", async () => {
    await add(OPEN); await add(OPEN);
    h.me = "v";
    await add(OPEN);
    expect(await seen()).toEqual(["Repair desk: Open repairs 3 ready"]);
  });
  it("has room for eight", async () => {
    const { apps } = await readPins(frame(), LAUNCH);
    for (const { label: _l, ...o } of (apps[0]?.offers ?? []).slice(0, 8)) expect(await add(o)).toEqual({ ok: true });
    const { label: _n, ...ninth } = apps[0]?.offers[8] ?? { label: "", ...OPEN };
    expect(await add(ninth)).toEqual({ ok: false, says: expect.stringContaining("Take one off first") });
  });
  it("counts more records than one page of them", async () => {
    fill(ROOM, Array.from({ length: 1_900 }, (_, i) => ({ name: `Job ${i}`, status: i % 2 ? "New" : "Done" })));
    await add({ app: DESK, table: "repairs", show: "left" });
    expect(await seen()).toEqual(["Repair desk: Open repairs 950 ready"]);
  });
  it("is told when a record changes, and when a teammate takes it off", async () => {
    await add(OPEN);
    const ctx = frame();
    h.frames = [ctx];
    await readPins(ctx, LAUNCH);
    h.posts = [];
    const room = h.rooms.get(ROOM);
    if (!room) throw new Error("no room");
    room.entries.r1 = { value: { name: "Printer", status: "Done" }, seq: 6, by: "v", at: 9 }; room.head = 6;
    changed(ROOM, 6);
    await vi.waitFor(() => expect(h.posts.some((m) => m.type === "appRecords.changed")).toBe(true));
    await vi.waitFor(async () => expect(await seen()).toEqual(["Repair desk: Open repairs 2 ready"]));
    h.posts = [];
    const pins = h.rooms.get(PINS), id = Object.keys(pins?.entries ?? {})[0] ?? "";
    if (pins) { pins.entries[id] = { tomb: true, seq: 2, by: "v", at: 10 }; pins.head = 2; }
    changed(PINS, 2);
    await vi.waitFor(() => expect(h.posts.some((m) => m.type === "appRecords.changed")).toBe(true));
    await vi.waitFor(async () => expect(await seen()).toEqual([]));
  });
  it("can be taken off and put back", async () => {
    await add(OPEN);
    const [pin] = (await readPins(frame(), LAUNCH)).pins;
    expect(await changePins(PORTAL, LAUNCH, { remove: { app: DESK, id: pin?.id ?? "" } })).toEqual({ ok: true });
    expect(await seen()).toEqual([]);
    // A teammate was first.
    expect(await changePins(PORTAL, LAUNCH, { remove: { app: DESK, id: pin?.id ?? "" } })).toEqual({ ok: true });
    await add(OPEN);
    expect(await seen()).toEqual(["Repair desk: Open repairs 3 ready"]);
  });
});

describe("who learns of it", () => {
  const pinnedByATeammate = async () => { h.me = "v"; h.installed = [app(DESK, "Repair desk"), app(KIT, "Kit list")]; share(KIT); fill(`w ${KIT}/k3y1.t-repairs`, [{ name: "Camera", status: "New" }]); await add(OPEN); await add({ ...OPEN, app: KIT }); h.me = "u"; resetAppRecordsForTests(); };
  it("somebody without access to an app is shown nothing of it, nor told that there is something", async () => {
    await pinnedByATeammate();
    h.levels[DESK] = "none";
    const said = await all();
    for (const word of ["Repair desk", DESK, "Printer", "Door"]) expect(said).not.toContain(word);
    expect(await seen()).toEqual(["Kit list: Open repairs 1 ready"]);
    expect(await add(COST)).toEqual({ ok: false, says: "That app does not share its records with you here any more." });
  });
  it("access that is taken away clears the page, also when the records were read before", async () => {
    await pinnedByATeammate();
    expect(await seen()).toHaveLength(2);
    h.levels[DESK] = "none";
    changed(ROOM, 99); changed(PINS, 99);
    await vi.waitFor(async () => expect(await all()).not.toContain("Repair desk"));
    // Nor is it held for when the Portal is out of reach.
    h.down = true;
    expect(await all()).not.toContain("Printer");
  });
  it("somebody who may only look sees the page and can change nothing", async () => {
    await pinnedByATeammate();
    h.levels = { [DESK]: "view", [KIT]: "view" };
    const read = await readPins(frame(), LAUNCH);
    expect(read.pins.map((p) => [p.appName, p.mine])).toEqual([["Repair desk", undefined], ["Kit list", undefined]]);
    expect(read.apps).toEqual([]);
    expect(await add(COST)).toMatchObject({ ok: false });
    expect(await changePins(PORTAL, LAUNCH, { remove: { app: DESK, id: read.pins[0]?.id ?? "" } })).toMatchObject({ ok: false });
    expect(h.calls.filter((c) => c.startsWith("POST"))).toHaveLength(2);
  });
  it("a viewer or a guest of the project can change nothing, whatever the app lets them do", async () => {
    await pinnedByATeammate();
    for (const [role, inProject] of [["viewer", "viewer"], ["guest", "guest"], ["member", "viewer"]] as const) {
      contexts.value = tree(role, inProject);
      const read = await readPins(frame(), LAUNCH);
      expect(read.apps).toEqual([]);
      expect(read.pins.some((p) => p.mine)).toBe(false);
      expect(await add(COST)).toEqual({ ok: false, says: "You can look at this project, not change it." });
    }
  });
  it("somebody who may add records takes off only what they put there", async () => {
    await pinnedByATeammate();
    h.levels[DESK] = "add";
    await add(COST);
    const read = await readPins(frame(), LAUNCH);
    expect(read.pins.map((p) => [p.label, p.appName, p.mine ?? false])).toEqual([["Open repairs", "Repair desk", false], ["Open repairs", "Kit list", true], ["Total cost", "Repair desk", true]]);
    expect(await changePins(PORTAL, LAUNCH, { remove: { app: DESK, id: read.pins[0]?.id ?? "" } })).toEqual({ ok: false, says: expect.stringContaining("A teammate put this here") });
  });
  it("a project shared with another workspace shows each side its own apps only", async () => {
    await add(OPEN);
    expect(await seen(NEXT)).toEqual([]);
    expect(await all(NEXT)).not.toContain("Repair desk");
    share(DESK, "w2"); fill(`w2 ${DESK}/k3y1.t-repairs`, [{ name: "Their desk", status: "New" }]);
    resetAppRecordsForTests();
    await add({ app: DESK, table: "repairs", show: "all" }, NEXT);
    expect(await seen(NEXT)).toEqual(["Repair desk: All repairs 1 ready"]);
    expect(await seen(LAUNCH)).toEqual(["Repair desk: Open repairs 3 ready"]);
  });
  it("only the app of Mini that has the projects' pages is answered, for a project of this person's", async () => {
    await add(OPEN);
    h.calls = [];
    for (const appId of ["local.repairs", "com.acme.spy", "dev.mini.tables", "dev.mini.portal.x"]) {
      expect(await readPins(frame(appId), LAUNCH)).toEqual({ state: "none", pins: [], apps: [] });
      expect(await changePins(appId, LAUNCH, { add: COST })).toMatchObject({ ok: false });
    }
    for (const at of [{ ...LAUNCH, project: "somebody-elses" }, { ...LAUNCH, workspace: "acc/w9" }, { account: "acc", org: "acme", workspace: "acc/w" }, { workspace: "local:home", project: "p" }] as Context[])
      expect(await readPins(frame(), at)).toEqual({ state: "none", pins: [], apps: [] });
    expect(h.calls).toEqual([]);
    // It is still refused the records themselves.
    expect(await readRecords(frame(), { app: DESK, table: "repairs" })).toMatchObject({ state: "none", records: [] });
  });
  it("offers first what the app follows through its stages, whatever it declares first", async () => {
    const desk = app(DESK, "Repair desk") as unknown as { manifest: { actions: { id: string; output?: { "x-record"?: { fields: Record<string, string> } } }[] } };
    const notes = JSON.parse(JSON.stringify(made({}, "k3y1")).replaceAll("repair", "note").replaceAll('"local.notes', '"local.repairs')) as typeof desk.manifest.actions;
    for (const x of notes) if (x.output?.["x-record"]) x.output["x-record"].fields = { name: "text", takenBy: "text" };
    desk.manifest.actions = [...notes, ...desk.manifest.actions];
    h.installed = [desk];
    const labels = (await readPins(frame(), LAUNCH)).apps[0]?.offers.map((o) => o.label) ?? [];
    expect(labels[0]).toBe("Open repairs");
    expect(labels.slice(-2)).toEqual(["Newest notes", "All notes"]);
  });
  it("does not offer fields about how to reach or pay a person", async () => {
    const manifest = JSON.parse(JSON.stringify(h.installed[0]).replaceAll("cost", "salary").replaceAll("Cost", "Salary")) as unknown;
    h.installed = [manifest];
    expect((await readPins(frame(), LAUNCH)).apps[0]?.offers.map((o) => o.label).join()).not.toMatch(/salary/i);
    expect(await add({ ...COST, field: "salary" })).toMatchObject({ ok: false });
  });
});

describe("what goes wrong", () => {
  it("shows how it was last time while the Portal is out of reach, and changes nothing", async () => {
    await add(OPEN);
    expect(await seen()).toEqual(["Repair desk: Open repairs 3 ready"]);
    h.down = true;
    changed(ROOM, 9);
    await vi.waitFor(async () => expect(await seen()).toEqual(["Repair desk: Open repairs 3 offline"]));
    expect(await add(COST)).toEqual({ ok: false, says: "The workspace could not be reached. Nothing was changed." });
  });
  it("says that nobody could be asked when nothing was read yet", async () => {
    h.down = true;
    expect(await readPins(frame(), LAUNCH)).toMatchObject({ state: "failed", pins: [] });
  });
  it("shows nothing once sharing was stopped or the app is gone from the workspace", async () => {
    await add(OPEN);
    const kept = h.installed;
    h.installed = [];
    resetAppRecordsForTests();
    expect(await seen()).toEqual([]);
    h.installed = kept;
    h.rooms.set(`w ${DESK}/k3y1.sharing`, { head: 2, entries: { sharing: { value: { on: false }, seq: 2, by: "v", at: 2 } } });
    resetAppRecordsForTests();
    expect(await seen()).toEqual([]);
  });
  it("says that the app does not keep it any more, and lets it be taken off", async () => {
    await add(COST);
    h.installed = [JSON.parse(JSON.stringify(h.installed[0]).replaceAll('"cost"', '"price"')) as unknown];
    resetAppRecordsForTests();
    const [pin] = (await readPins(frame(), LAUNCH)).pins;
    expect(pin).toMatchObject({ state: "gone", mine: true });
    expect(await changePins(PORTAL, LAUNCH, { remove: { app: DESK, id: pin?.id ?? "" } })).toEqual({ ok: true });
    expect(await seen()).toEqual([]);
  });
  it("skips what does not read as a pin", async () => {
    h.rooms.set(PINS, { head: 9, entries: Object.fromEntries([{ v: 1, project: "p", table: "repairs", show: "everything" }, { v: 1, project: "p", table: "../x", show: "open" }, "text", null, { v: 1, project: "p", table: "repairs", show: "open" }].map((value, i) => [`pin${i}`, { value, seq: i + 1, by: "v", at: i }])) });
    expect(await readPins(frame(), LAUNCH)).toMatchObject({ state: "ready", pins: [] });
  });
  it("answers over the bridge", async () => {
    wireProjectPins();
    h.central.get("appPins.change")?.(frame(), { type: "appPins.change", id: "1", context: LAUNCH, add: OPEN });
    await vi.waitFor(() => expect(h.posts).toContainEqual({ type: "appPins.change.result", re: "1", answer: { ok: true } }));
    h.central.get("appPins.read")?.(frame(), { type: "appPins.read", id: "2", context: LAUNCH });
    await vi.waitFor(() => expect(h.posts.find((m) => m.re === "2")).toMatchObject({ type: "appPins.read.result", read: { state: "ready", pins: [{ label: "Open repairs" }] } }));
  });
});
