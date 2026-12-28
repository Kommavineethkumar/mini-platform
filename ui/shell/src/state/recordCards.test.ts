// @vitest-environment happy-dom
// What a card on a board or in a note is told of a shared record of a made app, by Mini's window: only to Mini's own apps, only what the
// person may read, and only a name, a kind, a status and a date or two.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, down: 0, reads: 0, actions: [] as object[], frames: [] as object[], posted: [] as [object, Record<string, unknown>][] }));
const table = vi.hoisted(() => (o: object = {}) => ({
  id: "local.leads.leads.list.v1", appId: "local.leads", appName: "Leads", sideEffect: "none", input: { type: "object", properties: { status: { type: "string", enum: ["New", "Talking", "Won"] } } },
  output: { type: "object", "x-record": { one: "Lead", many: "Leads", title: "name", team: "k3y9k3y9", fields: { name: "text", status: "choice", call: "date", meet: "datetime", signed: "date", notes: "long" }, ...o }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
}));
vi.mock("../frame/bridge", async (orig) => ({ ...(await orig<object>()), allFrames: () => portal.frames, post: (ctx: object, m: Record<string, unknown>) => { portal.posted.push([ctx, m]); } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (_method: string, path: string) => {
    portal.reads++;
    if (portal.down) throw new m.HostError(portal.down, { code: "x", message: "no" } as never);
    const [, place = "", name = ""] = /collab\/(\w+\/[^/]+)\/([a-z0-9.-]+)\?/.exec(path.replace("acc%2F", "")) ?? [];
    return { head: 1, entries: structuredClone(portal.rooms[`${place} ${/app_id=([^&]+)/.exec(path)?.[1]} ${name}`] ?? {}) };
  };
  return { ...m, req, api: { ...m.api, actions: async () => portal.actions } };
});

import type { FrameCtx } from "../frame/bridge";
import { findFor, lookFor } from "./recordCards";
import { appById, apps, contexts, eventTaps } from "./store";

const APP = "local.leads", KEY = "record:leads:r1", CANVAS = { id: "dev.mini.canvas", firstParty: true };
const tree = (role = "member", active: object = {}) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...active }, local: [],
  accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Sales", role, projects: [{ id: "acc/pr", name: "Secret", role }] }] }] }],
}) as never;
const lead = (id: string, o: object = {}, at = 1) => { const room = `workspace/ws ${APP} k3y9k3y9.t-leads`; portal.rooms[room] = { ...portal.rooms[room], [id]: { value: { name: "Acme", status: "New", notes: "Budget is 40", ...o }, seq: at, by: "u_ben", at } }; };
const tell = (ev: object) => { for (const t of [...eventTaps]) t(ev as never); };
const wrote = (id: string, o: object = {}) => ({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: `${APP}/k3y9k3y9.t-leads` }, data: { ops: [{ op: "set", id, value: {}, seq: 9, by: "u_priya", at: 9 }] }, ...o });
const one = async (o: { app?: object; from?: object } = {}) => (await lookFor((o.app ?? CANVAS) as typeof CANVAS, undefined, [{ app: APP, key: KEY }], o.from as FrameCtx))?.[0];

beforeEach(() => {
  Object.assign(portal, { rooms: {}, down: 0, reads: 0, actions: [table()], frames: [], posted: [] });
  contexts.value = tree(); apps.value = [];
  tell({ type: "apps.changed" });
});

describe("a record as a card", () => {
  it("has its name, kind, status with what it can be, and two dates at most: nothing else of it", async () => {
    lead("r1", { status: "Talking", call: "2026-12-30", meet: "2027-01-04T14:30", signed: "2027-02-01" });
    expect(await one()).toEqual({ app: APP, key: KEY, is: "here", record: {
      app: APP, key: KEY, appName: "Leads", title: "Acme", kind: "Lead", dates: [{ label: "Call", day: "2026-12-30" }, { label: "Meet", day: "2027-01-04", time: "14:30" }],
      status: { field: "status", value: "Talking", label: "Talking", done: false, choices: [{ label: "New", value: "New", done: false }, { label: "Talking", value: "Talking", done: false }, { label: "Won", value: "Won", done: true }] },
    } });
  });
  it("shows what stands under the name a field had before, and nothing of one that only the app can tell", async () => {
    portal.actions = [table({ moved: { status: ["stage"], call: ["when"], meet: [] } })]; tell({ type: "apps.changed" });
    lead("r1", { status: undefined, stage: "Talking", when: "2026-12-30", meet: "2027-01-04T14:30" });
    expect(await one()).toMatchObject({ is: "here", record: { status: { field: "status", value: "Talking" }, dates: [{ label: "Call", day: "2026-12-30" }] } });
  });
  it("offers no change to somebody who may only look", async () => {
    contexts.value = tree("viewer"); lead("r1");
    expect(await one()).toMatchObject({ is: "here", record: { status: { label: "New", choices: [] } } });
  });
  it("is the workspace's record, also where the view works in a project", async () => {
    contexts.value = tree("member", { project: "acc/pr" }); lead("r1");
    expect(await one()).toMatchObject({ is: "here" });
  });
  it("says why there is none: deleted, an example, not shared any more, no app, no right, no team", async () => {
    expect((await one())?.is).toBe("gone");
    lead("r1", { demo: true });
    expect((await one())?.is).toBe("gone");
    lead("r1"); portal.down = 403;
    expect(await one()).toEqual({ app: APP, key: KEY, is: "closed" });
    portal.down = 0; portal.actions = [table({ team: undefined })]; tell({ type: "apps.changed" });
    expect((await one())?.is).toBe("noApp");
    apps.value = [{ id: APP, enabled: true, manifest: { id: APP, name: "Leads" } }] as never;
    expect(appById.value.has(APP)).toBe(true);
    expect((await one())?.is).toBe("closed");
    contexts.value = { active: { account: "", workspace: "home" }, local: [], accounts: [] } as never;
    expect((await one())?.is).toBe("closed");
  });
  it("keeps the last known while the team cannot be reached, and forgets it once it is not this person's to see", async () => {
    lead("r1", { name: "Beta" }); await one();
    portal.down = 503;
    expect(await one()).toMatchObject({ is: "away", record: { title: "Beta" } });
    portal.down = 403; await one(); portal.down = 503;
    expect(await one()).toEqual({ app: APP, key: KEY, is: "away" });
  });
  it("is told to Mini's own apps only", async () => {
    lead("r1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const app of [{ id: "local.other", firstParty: false }, { id: "dev.mini.canvas", firstParty: false }, { id: "com.example.app", firstParty: true }]) {
      expect(await lookFor(app, undefined, [{ app: APP, key: KEY }])).toBeNull();
      expect(await findFor(app, undefined, "acme", 5)).toBeNull();
    }
    expect(portal.reads).toBe(0);
  });
  it("two cards of one table are one read", async () => {
    lead("r1"); lead("r2");
    await lookFor(CANVAS, undefined, [{ app: APP, key: KEY }, { app: APP, key: "record:leads:r2" }]);
    // The records, and once who may see them.
    expect(portal.reads).toBe(2);
  });
});

describe("finding records", () => {
  it("by their names and what they are, a name's start first, and the newest where nothing was typed", async () => {
    lead("a", { name: "Big Acme" }, 5); lead("b", { name: "Acmé" }, 2); lead("c", { name: "Zeta" }, 9); lead("d", { name: "Acme demo", demo: true }, 9);
    expect((await findFor(CANVAS, undefined, "acme", 8))?.records.map((r) => r.title)).toEqual(["Acmé", "Big Acme"]);
    expect((await findFor(CANVAS, undefined, "leads zeta", 8))?.records.map((r) => r.title)).toEqual(["Zeta"]);
    expect((await findFor(CANVAS, undefined, "", 2))?.records.map((r) => r.title)).toEqual(["Zeta", "Big Acme"]);
    // One that is archived is found by its name, and not among the latest.
    lead("r9", { name: "Finished", "~:old": { at: 1, by: "Kim" } }, 99);
    tell({ type: "apps.changed" });
    expect((await findFor(CANVAS, undefined, "", 2))?.records.map((r) => r.title)).toEqual(["Zeta", "Big Acme"]);
    expect((await findFor(CANVAS, undefined, "finished", 2))?.records.map((r) => r.title)).toEqual(["Finished"]);
  });
  it("says which ones not everyone in the workspace may see, so that nobody else reads their names", async () => {
    lead("a");
    const with_ = async (roles: object) => {
      portal.rooms[`workspace/ws ${APP} k3y9k3y9.sharing`] = Object.fromEntries(Object.entries({ sharing: { on: true }, ...roles }).map(([id, value]) => [id, { value, seq: 1, by: "u_ben", at: 1 }])) as never;
      tell({ type: "apps.changed" });
      return [(await findFor(CANVAS, undefined, "acme", 8))?.records[0]?.limited, ((await one()) as { record?: { limited?: true } } | undefined)?.record?.limited];
    };
    const owner = { id: "u_ben", name: "Ben" };
    lead("r1");
    expect(await with_({})).toEqual([undefined, undefined]);
    expect(await with_({ roles: { all: "view", owner } })).toEqual([undefined, undefined]);
    expect(await with_({ roles: { all: "none", owner } })).toEqual([true, true]);
    expect(await with_({ roles: { all: "edit", owner }, "role-u_vic": { can: "none", name: "Vic" } })).toEqual([true, true]);
  });
  it("says when an app's records could not be read", async () => {
    portal.down = 503;
    expect(await findFor(CANVAS, undefined, "", 5)).toEqual({ records: [], missed: true });
  });
});

describe("a view with a card hears of a change", () => {
  it("by anyone, in the table it asked about and nowhere else", async () => {
    const canvas = { appId: "dev.mini.canvas" }, other = { appId: "dev.mini.notes" };
    portal.frames = [canvas, other]; lead("r1");
    await one({ from: canvas });
    tell(wrote("r1"));
    expect(portal.posted).toEqual([[canvas, { type: "shared.changed", app: APP, keys: [KEY] }]]);
    portal.posted = [];
    tell(wrote("r1", { target: { id: `${APP}/k3y9k3y9.t-deals` } })); tell(wrote("r1", { orgId: "org_other" }));
    expect(portal.posted).toEqual([]);
    tell({ type: "portal.resync", account: "acc" });
    expect(portal.posted).toEqual([[canvas, { type: "shared.changed" }]]);
    // The team went out of reach and came back.
    portal.posted = [];
    tell({ type: "portal.feed", account: "acc", open: false });
    expect(portal.posted).toEqual([]);
    tell({ type: "portal.feed", account: "acc", open: true });
    expect(portal.posted).toEqual([[canvas, { type: "shared.changed" }]]);
  });
});
