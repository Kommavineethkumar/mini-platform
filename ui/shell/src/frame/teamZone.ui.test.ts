// @vitest-environment happy-dom
// Teammates' own time of day in the shell, against a small stand-in for the Portal that stamps who wrote an entry: when this
// computer's zone is written and taken back, the time in "Here now", and the one line beside a choice.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { zoneEntryId, zoneValue } from "@mini/types/teamZone";
import { __resetJoinMeForTests, wireJoinMe } from "../state/joinMe";
import { sharedForgot, sharedSaid } from "../state/sharedItems";
import { __resetPeopleHereForTests, setShowOpen, showOpen, wirePeopleHere } from "../state/peopleHere";
import { apps, contexts, eventTaps, focusedId, layout, toasts } from "../state/store";
import { resetAloneForTests, wireAlone } from "../state/teamSize";
import { resetStatusForTests, statusClock, wireStatus } from "../state/teamStatus";
import { resetZoneForTests, theirTime, wireZone } from "../state/teamZone";
import { must } from "../testSupport";
import { runCommand } from "./commands";
import { PresenceStack, loadPeopleList } from "./PresenceStack";
import { peoplePaletteCommands } from "./peopleCommands";
import { StatusHint } from "./StatusHint";

interface Row { value: Record<string, unknown>; seq: number; by: string; at: number }
const portal = vi.hoisted(() => ({ rooms: new Map<string, Map<string, unknown>>(), head: 0, writes: [] as string[], down: false, refuse: false, settings: {} as Record<string, unknown>, people: ["u_me", "u_priya"], before: null as null | (() => void) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown }[] }) => {
    const ws = /\/collab\/workspace\/([^/]+)\/status/.exec(path)?.[1];
    if (!ws) return {};
    const id = decodeURIComponent(ws).slice(4);
    if (method === "POST") portal.before?.();
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "tcp connect error" } as never);
    const room = (portal.rooms.get(id) ?? portal.rooms.set(id, new Map()).get(id)) as Map<string, unknown>;
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries(room) });
    portal.writes.push(`${id} ${body?.ops.map((o) => `${o.op} ${o.id}`).join()}`);
    if (portal.refuse) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    return { applied: (body?.ops ?? []).map((op, i) => { const seq = ++portal.head; if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: json(op.value), seq, by: "u_me", at: 1 }); return { i, seq }; }), rejected: [] };
  };
  const ask = async (_a: string, _m: string, path: string) => (path.endsWith("/members") ? { members: portal.people.map((userId) => ({ userId, name: userId.slice(2), role: "member" })) } : {});
  return { ...m, req, api: { ...m.api, portal: ask, coreSettings: async () => json(portal.settings), saveCoreSettings: async () => ({}) } };
});

const NOW = Date.parse("2026-12-23T18:10:00Z"), MINE = "zone:u_me"; // a Wednesday: 19:10 in Berlin, 23:40 in Kolkata
const clock = (hour: number, minute: number) => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(Date.UTC(2026, 0, 1, hour, minute));
const later = setTimeout, tz = process.env.TZ;
const flush = () => act(async () => { for (let n = 0; n < 3; n++) { await new Promise((r) => later(r, 0)); for (let i = 0; i < 30; i++) await Promise.resolve(); } });
const roomOf = (ws = "ws") => must(portal.rooms.get(ws) ?? portal.rooms.set(ws, new Map()).get(ws)) as Map<string, Row>;
const mine = (ws = "ws") => roomOf(ws).get(MINE)?.value;
function writes(by: string, about: string, value: Record<string, unknown>, id = zoneEntryId(about)) {
  const row = { value, seq: ++portal.head, by, at: 1 };
  roomOf().set(id, row);
  return { head: row.seq, ops: [{ op: "set", id, ...row }] };
}
const emit = (type: string, more: object) => act(() => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); });
const heard = async (data: object) => { emit("portal.collab.ops", { target: { kind: "room", id: "core/status" }, data }); await flush(); };
const beat = (id: string, name: string) => emit("portal.collab.presence", { target: { kind: "room", id: "core/people" }, data: { session: `s_${id}`, peer: { id, name, live: { v: 1, since: 1 } } } });
const tree = (o: { role?: string; at?: string } = {}) => ({
  active: o.at === "mine" ? { workspace: "local:me" } : { account: "acc", org: "org", workspace: `acc/${o.at ?? "ws"}` }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Acme", role: o.role ?? "member", workspaces: ["ws", "b"].map((id) => ({ id: `acc/${id}`, name: id, role: o.role ?? "member", projects: [] })) }] }],
}) as never;
let hidden = false, root: HTMLElement;
const see = (on: boolean) => act(() => { hidden = !on; document.dispatchEvent(new Event("visibilitychange")); });
const go = async (o?: Parameters<typeof tree>[0]) => { await act(async () => { contexts.value = tree(o); }); await flush(); };
const show = async (o?: Parameters<typeof tree>[0]) => {
  contexts.value = tree(o);
  await act(async () => { wirePeopleHere(); wireStatus(); wireAlone(); wireZone(); render(h(PresenceStack, {}), root); });
  await flush();
};
const open = async () => { await act(async () => { runCommand("openPeopleHere"); }); await flush(); };
const row = (id: string) => must(document.querySelector<HTMLElement>(`[data-people-row="${id}"]`));

beforeAll(async () => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") }); await loadPeopleList(); });
beforeEach(() => {
  process.env.TZ = "Europe/Berlin";
  Object.assign(portal, { rooms: new Map(), head: 0, writes: [], down: false, refuse: false, settings: {}, people: ["u_me", "u_priya"], before: null });
  hidden = false; localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"], now: NOW });
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = []; toasts.value = [];
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  await act(async () => { resetZoneForTests(); resetStatusForTests(); resetAloneForTests(); __resetPeopleHereForTests(); contexts.value = null; });
  vi.useRealTimers();
  await flush();
  if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
});

describe("this computer's zone", () => {
  it("is written once, beside the statuses, and nothing goes with it", async () => {
    await show();
    expect(mine()).toEqual({ v: 1, zone: "Europe/Berlin" });
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); }); await flush();
    see(false); see(true); await flush();
    expect(portal.writes).toEqual([`ws set ${MINE}`]);
  });
  it("is not written for somebody alone, until somebody else is there", async () => {
    portal.people = ["u_me"];
    await show();
    expect(portal.writes).toEqual([]);
    beat("u_priya", "Priya"); await flush();
    expect(portal.writes).toEqual([`ws set ${MINE}`]);
  });
  it("is not written with the setting off, by a viewer, in a personal workspace, or in a hidden window", async () => {
    portal.settings = { "privacy.showOpenToTeam": false };
    await show();
    expect([showOpen.value, portal.writes]).toEqual([false, []]);
    portal.settings = {};
    await act(async () => { showOpen.value = null; }); await flush();
    expect(portal.writes).toEqual([]);
    await go({ role: "viewer" }); await act(async () => { showOpen.value = true; }); await flush();
    await go({ at: "mine" });
    see(false); await go();
    expect(portal.writes).toEqual([]);
    see(true); await flush();
    expect(portal.writes).toEqual([`ws set ${MINE}`]);
  });
  it("follows the computer to another zone, and does not take turns with another computer of theirs", async () => {
    await show();
    await heard(writes("u_me", "u_me", zoneValue("America/New_York")));
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    expect([portal.writes.length, mine()?.zone]).toEqual([1, "America/New_York"]);
    process.env.TZ = "Asia/Tokyo";
    await act(async () => { vi.advanceTimersByTime(30_000); }); await flush();
    expect([portal.writes.length, mine()?.zone]).toEqual([2, "Asia/Tokyo"]);
  });
  it("is taken back everywhere when the setting goes off, also where the Portal was out of reach then", async () => {
    await show(); await go({ at: "b" });
    expect([mine()?.zone, mine("b")?.zone]).toEqual(["Europe/Berlin", "Europe/Berlin"]);
    portal.down = true;
    await act(async () => { setShowOpen(false); }); await flush();
    expect(mine("b")).toBeDefined();
    portal.down = false;
    see(false); see(true); await flush();
    expect([mine(), mine("b")]).toEqual([undefined, undefined]);
    expect(localStorage.getItem("mini.zone.told.v1")).toBeNull();
    const n = portal.writes.length;
    see(false); see(true); await flush();
    expect(portal.writes).toHaveLength(n);
    await act(async () => { setShowOpen(true); }); await flush();
    expect(mine("b")).toEqual({ v: 1, zone: "Europe/Berlin" });
  });
  it("does not stay when the setting goes off while it is on its way", async () => {
    portal.before = () => { portal.before = null; setShowOpen(false); };
    await show();
    expect(portal.writes).toEqual([`ws set ${MINE}`, `ws del ${MINE}`]);
    expect(mine()).toBeUndefined();
  });
  it("is not asked for again where the Portal refuses it", async () => {
    portal.refuse = true;
    await show(); see(false); see(true); await flush();
    expect(portal.writes).toHaveLength(1);
  });
});

describe("in Here now", () => {
  it("stands in the row of whoever is in another zone, online or away, and moves with the clock while the window is shown", async () => {
    writes("u_priya", "u_priya", zoneValue("Asia/Kolkata")); writes("u_leo", "u_leo", zoneValue("Europe/Paris"));
    writes("u_ana", "u_ana", zoneValue("America/New_York")); writes("u_ana", "u_ana", { v: 1, text: "Out today", at: 5 }, "status:u_ana");
    portal.people = ["u_me", "u_priya", "u_leo", "u_ana"];
    await show(); beat("u_priya", "Priya"); beat("u_leo", "Leo"); await flush(); await open();
    const there = (id: string) => row(id).querySelector(".people-there")?.textContent;
    expect([there("u_priya"), there("u_leo"), there("u_ana")]).toEqual([`${clock(23, 40)} there`, undefined, `${clock(13, 10)} there`]);
    expect(row("u_priya").getAttribute("aria-label")).toBe(`Priya. ${clock(23, 40)} there. Online.`);
    expect(row("u_ana").getAttribute("aria-label")).toBe(`ana. ${clock(13, 10)} there. Away. Out today.`);
    see(false);
    const at = statusClock.value;
    await act(async () => { vi.advanceTimersByTime(5 * 60_000); });
    expect(statusClock.value).toBe(at);
    see(true); beat("u_priya", "Priya"); await flush(); await open();
    expect(there("u_priya")).toBe(`${clock(23, 45)} there`);
  });
  it("says nothing for a zone somebody else wrote, or that is none", async () => {
    writes("u_leo", "u_priya", zoneValue("Asia/Kolkata"));
    writes("u_leo", "u_leo", { v: 1, zone: "<img src=x>".repeat(1000) });
    await show(); beat("u_priya", "Priya"); beat("u_leo", "Leo"); await flush(); await open();
    expect(document.querySelectorAll(".people-there")).toHaveLength(0);
    await heard(writes("u_priya", "u_priya", zoneValue("Asia/Kolkata")));
    expect(theirTime("u_priya")?.time).toBe(clock(23, 40));
    // Written over by somebody else, it is gone and not another.
    await heard(writes("u_leo", "u_priya", zoneValue("America/New_York")));
    expect(theirTime("u_priya")).toBeUndefined();
  });
});

describe("beside a choice", () => {
  const scope = { account: "acc", orgId: "org", workspaceId: "acc/ws" } as never, priya = { id: "u_priya", name: "Priya" }, leo = { id: "u_leo", name: "Leo" };
  const hint = async (people: { id: string; name: string }[], of = scope) => { await act(async () => { render(h(StatusHint, { scope: of, people }), root); }); return [...must(root.querySelector('[role="status"]')).children].map((p) => p.textContent); };
  it("says the hour when it is late there, one line, and what somebody says of themselves first", async () => {
    writes("u_priya", "u_priya", zoneValue("Asia/Kolkata")); writes("u_leo", "u_leo", zoneValue("America/New_York"));
    await show();
    expect(await hint([])).toEqual([]);
    expect(await hint([leo])).toEqual([]); // 13:10 there
    expect(await hint([leo, priya])).toEqual([`It is ${clock(23, 40)} for Priya.`]);
    expect(await hint([priya], { account: "acc", orgId: "org", workspaceId: "acc/b" } as never)).toEqual([]);
    await heard(writes("u_priya", "u_priya", { v: 1, text: "In a meeting", at: 5 }, "status:u_priya"));
    expect(await hint([priya, leo])).toEqual(["Priya says: In a meeting"]);
    await heard(writes("u_leo", "u_leo", { v: 1, text: "Travelling", at: 5, until: NOW + 90 * 3_600_000, day: "2026-12-27" }, "status:u_leo"));
    const both = await hint([priya, leo]);
    expect(both).toHaveLength(1);
    expect(both[0]).toMatch(/^Leo says: Travelling, until /);
  });
  it("does not speak again every minute", async () => {
    writes("u_priya", "u_priya", zoneValue("Asia/Kolkata"));
    await show();
    const first = `It is ${clock(23, 40)} for Priya.`;
    expect(await hint([priya])).toEqual([first]);
    await act(async () => { vi.advanceTimersByTime(5 * 60_000); });
    expect(await hint([priya])).toEqual([first]);
    await act(async () => { vi.advanceTimersByTime(6 * 60_000); });
    expect(await hint([priya])).toEqual([`It is ${clock(23, 51)} for Priya.`]);
  });
  it("stands before what an ask to join tells them, in the command bar", async () => {
    writes("u_priya", "u_priya", zoneValue("Asia/Kolkata")); writes("u_leo", "u_leo", zoneValue("America/New_York"));
    apps.value = [{ id: "dev.mini.canvas", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.canvas", name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
    layout.value = { mode: 1, items: [{ id: "p1", appId: "dev.mini.canvas", viewId: "main", params: {}, slot: "pane", order: 0, title: "x" }] } as never; focusedId.value = "p1";
    await show();
    await act(async () => { wireJoinMe(); sharedSaid("p1", { appId: "dev.mini.canvas", viewId: "main", key: "plan", title: "Launch plan", bound: must(contexts.peek()).active as never }); });
    beat("u_priya", "Priya"); beat("u_leo", "Leo"); await flush();
    const sub = (id: string) => peoplePaletteCommands().find((c) => c.name === `people.ask:${id}`)?.sub;
    expect([sub("u_priya"), sub("u_leo")]).toEqual([`It is ${clock(23, 40)} for Priya. They can come with one press`, "They can come with one press"]);
    await act(async () => { __resetJoinMeForTests(); sharedForgot("p1"); layout.value = { mode: 1, items: [] } as never; });
  });
});
