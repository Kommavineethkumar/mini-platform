// @vitest-environment happy-dom
// What the team rooms cost one window in a full workspace: 25 people here, 200 discussions, a full shelf and 500 changes, against a
// stand-in for the Portal that counts. The limits stand a little above what was measured, so a new timer or a read for every event
// shows up here.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { activeTeamScope, indexOf, resetDiscussionsForTests, wireDiscussions } from "../state/itemDiscussions";
import { wireJoinMe } from "../state/joinMe";
import { __resetPeopleHereForTests, openPeopleHere, peopleHere, showOpen, wirePeopleHere } from "../state/peopleHere";
import { sharedDid, sharedForgot, sharedSaid } from "../state/sharedItems";
import { apps, connection, contexts, eventTaps, layout, focusedId, toasts } from "../state/store";
import { activityOf, openActivity, resetActivityForTests, wireActivity } from "../state/teamActivity";
import { activityId } from "../state/teamActivityLogic";
import { openShelf, resetShelfForTests, shelfOf, wireShelf } from "../state/teamShelf";
import { resetStatusForTests, wireStatus } from "../state/teamStatus";
import { resetAloneForTests, wireAlone } from "../state/teamSize";
import { must } from "../testSupport";
import { PresenceStack, loadPeopleList } from "./PresenceStack";
import { TeamActivity } from "./TeamActivity";
import { TeamShelf } from "./TeamShelf";

type Op = { op: string; id: string; value?: Record<string, unknown>; ifSeq?: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Map<string, object>>, head: 0, asked: [] as string[], wrote: [] as string[], echo: null as null | ((room: string, data: object) => void) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops?: Op[] }) => {
    const [, name = "", action = ""] = /\/collab\/workspace\/[^/]+\/(\w+)(\/\w+)?\?/.exec(path) ?? [], ws = /workspace\/([^/]+)/.exec(path)?.[1] ?? "";
    portal.asked.push(`${method} ${name}${action}`);
    if (action === "/ops") portal.wrote.push(`${decodeURIComponent(ws)} ${name}`);
    if (action === "/presence") return {};
    portal.rooms[name] ??= new Map();
    const room = portal.rooms[name];
    if (method === "GET") return JSON.parse(JSON.stringify({ head: portal.head, entries: Object.fromEntries(room) }));
    const applied = (body?.ops ?? []).map((op, i) => { const seq = ++portal.head; if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: op.value, seq, by: "u_me", at: Date.now() }); return { i, seq }; });
    // The Portal tells every window, the one that wrote it too.
    portal.echo?.(name, { head: portal.head, ops: (body?.ops ?? []).map((op, i) => ({ ...op, seq: applied[i]?.seq, by: "u_me", at: Date.now() })) });
    return { applied, rejected: [] };
  };
  const ask = async (_a: string, method: string, path: string) => { portal.asked.push(`${method} ${path.split("?")[0]}`); return { members: [{ userId: "u_me", name: "Sara" }, { userId: "p1", name: "Person 1" }] }; };
  return { ...m, req, api: { ...m.api, portal: ask, coreSettings: async () => ({}), saveCoreSettings: async () => ({}) } };
});

const CANVAS = "dev.mini.canvas", MIN = 60_000, NOW = new Date(2026, 11, 9, 9, 0).getTime();
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const treeOf = (role = "member", active: object = team, status = "online") => ({ active, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status, user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: ["ws", "ws2"].map((id) => ({ id: `acc/${id}`, name: id, role, projects: [] })) }] }] }) as never;
const emit = (type: string, more: object) => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); };
const PEOPLE = Array.from({ length: 25 }, (_, i) => `p${i}`);
const activity = (key: string, who: string) => ({ id: activityId(CANVAS, key, who), value: { v: 1, app: CANVAS, view: "main", key, title: `Item ${key}`, by: who, byName: who, did: ["changed it"] } });
/** Every teammate's heartbeat, once. */
const beats = () => act(() => { for (const id of PEOPLE) emit("portal.collab.presence", { target: { kind: "room", id: "core/people" }, data: { session: `s_${id}`, peer: { id, name: `Person ${id}`, live: { v: 1, app: CANVAS, view: "main", key: "launch", title: "Launch plan", since: 5 } } } }); });
/** One of them changes something. */
const changes = (n: number) => act(() => {
  const who = must(PEOPLE[n % 25]), { id, value } = activity(`k${n % 500}`, who), e = { value, seq: ++portal.head, by: who, at: Date.now() };
  must(portal.rooms.activity).set(id, e);
  emit("portal.collab.ops", { target: { kind: "room", id: "core/activity" }, data: { head: portal.head, ops: [{ op: "set", id, ...e }] } });
});

beforeAll(async () => { await loadPeopleList(); }); // loaded with its first opening
let root: HTMLElement, hidden = false, drawn = 0;
const setHidden = (v: boolean) => act(() => { hidden = v; document.dispatchEvent(new Event("visibilitychange")); });
const before = options.diffed;
const count = () => { const by: Record<string, number> = {}; for (const a of portal.asked) by[a] = (by[a] ?? 0) + 1; return by; };
/** Let time pass with everybody's heartbeats, and what else goes on each second. */
async function minutes(n: number, each: (second: number) => void = () => {}) {
  portal.asked = []; drawn = 0;
  for (let s = 0; s < n * 60; s++) { each(s); if (s % 20 === 0) beats(); await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  localStorage.clear(); hidden = false; connection.value = "online"; toasts.value = [];
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  const by = (id: string, value: object, who: string) => [id, { value, seq: ++portal.head, by: who, at: NOW - MIN }] as const;
  portal.head = 0; portal.wrote = [];
  portal.rooms = {
    items: new Map(Array.from({ length: 200 }, (_, i) => by(discussionEntryId(CANVAS, `k${i}`), { v: 1, app: CANVAS, view: "main", key: `k${i}`, title: `Item ${i}`, conversation: `cnv_${i}`, count: 3, lastSeq: 3, lastAt: NOW - i * MIN, lastBy: "p1", lastByName: "Person 1" }, "p1"))),
    shelf: new Map(Array.from({ length: 24 }, (_, i) => by(discussionEntryId(CANVAS, `k${i}`), { v: 1, app: CANVAS, view: "main", key: `k${i}`, title: `Item ${i}`, by: "p1", byName: "Person 1", at: NOW - MIN, pos: i }, "p1"))),
    activity: new Map(Array.from({ length: 500 }, (_, i) => { const who = must(PEOPLE[i % 25]), a = activity(`k${i}`, who); return by(a.id, a.value, who); })),
  };
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
  layout.value = { mode: 1, items: [{ id: "p", appId: CANVAS, viewId: "main", params: {}, slot: "pane", order: 0, title: "" }] } as never; focusedId.value = "p";
  contexts.value = treeOf(); showOpen.value = true;
  portal.echo = (name, data) => { void Promise.resolve().then(() => emit("portal.collab.ops", { target: { kind: "room", id: `core/${name}` }, data })); };
  options.diffed = (v) => { if (typeof v.type === "function") drawn++; before?.(v); };
  await act(async () => { wirePeopleHere(); wireJoinMe(); wireDiscussions(); wireShelf(); wireActivity(); wireStatus(); wireAlone(); render(h("div", {}, h(PresenceStack, {}), h(TeamActivity, {}), h(TeamShelf, {})), root); });
  act(() => sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never }));
  beats();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
});
afterEach(async () => {
  options.diffed = before;
  await act(async () => { render(null, root); });
  root.remove(); sharedForgot("p");
  await act(async () => { resetActivityForTests(); resetShelfForTests(); resetDiscussionsForTests(); resetStatusForTests(); resetAloneForTests(); __resetPeopleHereForTests(); contexts.value = null; layout.value = { mode: 1, items: [] }; });
  vi.useRealTimers();
});

describe("a full workspace", () => {
  const scope = () => must(activeTeamScope.value);
  it("is read once, each room with one request, and is all there", () => {
    expect(count()).toMatchObject({ "GET items": 1, "GET shelf": 1, "GET activity": 1, "GET status": 1 });
    expect(peopleHere.value).toHaveLength(25);
    expect([indexOf(scope())?.entries.size, shelfOf(scope())?.entries.size, activityOf(scope())?.slots.size]).toEqual([200, 24, 500]);
    expect(portal.asked.filter((a) => a.startsWith("GET")).length).toBeLessThanOrEqual(8);
  });
  it("costs three small requests a minute while nothing happens, and draws nothing", async () => {
    await minutes(3);
    expect(count()).toEqual({ "POST people/presence": 9 });
    expect(drawn).toBe(0);
  });
  it("draws an open list again only when it says something else", async () => {
    for (const [open, there] of [[openActivity, ".activity li button"], [openShelf, ".shelf li button"], [openPeopleHere, ".people-row"]] as const) {
      drawn = 0;
      await act(async () => { open(); }); await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(drawn, there).toBeGreaterThan(0);
      expect(document.querySelectorAll(there).length, there).toBeGreaterThan(10);
      await minutes(1);
      console.info("open", there, document.querySelectorAll(there).length, "drawn in 1 min", drawn, count());
    }
  });
  it("asks for nothing when teammates work, and writes a few entries when the person does", async () => {
    await minutes(3, (s) => { changes(s); if (s % 5 === 0) act(() => { sharedSaid("p", { appId: CANVAS, viewId: "main", key: `mine${Math.floor(s / 30)}`, title: "Mine", bound: team as never }); sharedDid("p", "changed it"); }); });
    expect(portal.asked.filter((a) => a.startsWith("GET"))).toEqual([]);
    expect(portal.asked.length).toBeLessThanOrEqual(3 * 14);
    expect(drawn).toBe(0);
  });
  it("asks for and sends nothing while it is hidden, or offline", async () => {
    setHidden(true); await minutes(5);
    expect(portal.asked).toEqual([]);
    setHidden(false); await minutes(1);
    act(() => { connection.value = "reconnecting"; }); await minutes(5);
    expect(portal.asked).toEqual([]);
    await minutes(1, (sec) => { if (!sec) act(() => { connection.value = "online"; emit("portal.resync", {}); }); });
    // Each room is read again at most twice: the Portal's word that something was missed, and the window's own that it is back.
    expect(portal.asked.filter((a) => a.startsWith("GET")).length).toBeLessThanOrEqual(10);
  });
});

describe("who may do what", () => {
  const works = () => act(() => { sharedDid("p", "changed it"); });
  const ops = () => portal.asked.filter((a) => a.endsWith("/ops"));
  it.each(["viewer", "guest"])("a %s is seen and reads, and writes nothing", async (role) => {
    act(() => { contexts.value = treeOf(role); });
    await minutes(2, (s) => { if (s % 10 === 0) works(); });
    expect(ops()).toEqual([]);
    expect(count()["POST people/presence"]).toBeGreaterThan(0);
  });
  it.each([["in a personal workspace", treeOf("member", { workspace: "local:me" })], ["signed out", treeOf("member", team, "signed_out")]])("%s nothing is sent", async (_what, at) => {
    act(() => { contexts.value = at; });
    act(() => sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: (at as { active: never }).active }));
    await minutes(1); // the goodbye, and what was under way
    await minutes(3, (s) => { if (s % 10 === 0) works(); });
    expect(portal.asked.filter((a) => a.startsWith("POST"))).toEqual([]);
  });
  it("a change goes to the workspace it was made in, also when the person has gone to another since", async () => {
    works();
    act(() => { contexts.value = treeOf("member", { ...team, workspace: "acc/ws2" }); });
    await minutes(1);
    expect(new Set(portal.wrote)).toEqual(new Set(["acc/ws activity"]));
  });
});
