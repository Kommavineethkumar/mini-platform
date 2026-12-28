// @vitest-environment happy-dom
// Who is here with a record of a made app open: named to those the app's records are open to.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { batch, effect } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { __resetPeopleHereForTests, peopleHere, wirePeopleHere } from "./peopleHere";
import { apps, connection, contexts, eventTaps } from "./store";

const DESK = "local.desk", KEY = "desk1", ROOM = `${DESK}/${KEY}.sharing`;
const tree = (workspace = "acc/ws") => ({
  active: { account: "acc", org: "org", workspace }, local: [{ id: "personal", name: "Personal" }],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: ["acc/ws", "acc/ws2"].map((id) => ({ id, name: id, role: "member", projects: [] })) }] }],
}) as never;
const tell = (ev: object) => { for (const t of [...eventTaps]) t(ev as MiniEvent); };
const scope = { kind: "workspace", workspaceId: "acc/ws", projectId: null };
const hear = (key: string, workspaceId = "acc/ws") => tell({ type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { ...scope, workspaceId }, target: { kind: "collab", id: "core/people" }, data: { session: "s1", peer: { id: "vic", name: "Vic", live: { v: 1, app: DESK, view: "main", key, title: "Printer", since: Date.now() } } } });
const changed = (room = ROOM) => tell({ type: "portal.collab.ops", account: "acc", orgId: "org", scope, target: { kind: "collab", id: room } });
/** The real clock: what is fetched, and the part of Mini that is loaded then, come in its time. */
const realWait = setTimeout, moment = () => new Promise((r) => realWait(r, 5));
let answer: () => Response;
let reads: string[] = [];
let stop = () => {};
const sharing = (can: string, on = true) => () => new Response(JSON.stringify({ v: 1, head: 1, made: { can }, entries: { sharing: { value: { on, by: "asha", at: 1 }, at: 1, seq: 1 } } }), { headers: { "content-type": "application/json" } });
const no = (status: number) => () => new Response(JSON.stringify({ error: { code: "forbidden", message: "closed" } }), { status, headers: { "content-type": "application/json" } });
const told = async () => { await vi.advanceTimersByTimeAsync(20); await vi.dynamicImportSettled(); for (let i = 0; i < 6; i++) { await moment(); await vi.advanceTimersByTimeAsync(5); } return peopleHere.value.map((p) => p.item?.title ?? (p.app ? `in ${p.app.name}` : "online")); };

beforeAll(async () => { await import("./madeRecords"); });
beforeEach(() => {
  vi.useFakeTimers({ now: 10_000_000 });
  reads = []; answer = sharing("view");
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    const at = decodeURIComponent(String(url));
    if (!at.includes(".sharing")) return new Response("{}", { headers: { "content-type": "application/json" } });
    reads.push(at);
    return answer();
  }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "actions").mockResolvedValue([{ id: `${DESK}.requests.list.v1`, appId: DESK, appName: "Request desk", sideEffect: "none", input: { type: "object", properties: {} }, output: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } }, "x-record": { table: "requests", one: "request", many: "requests", title: "request", fields: { request: "text" }, team: KEY } } }] as never);
  batch(() => {
    connection.value = "online"; contexts.value = tree();
    apps.value = [{ id: DESK, enabled: true, scope: { kind: "local" }, manifest: { id: DESK, name: "Request desk", capabilities: [], views: [{ id: "main", title: "Desk", slots: ["pane"] }] } }] as never;
  });
  wirePeopleHere();
  // Somebody looks at who is here all the time: the faces in the top bar.
  stop = effect(() => { peopleHere.value; });
  tell({ type: "apps.changed" });
});
afterEach(() => { stop(); __resetPeopleHereForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a record that a teammate has open", () => {
  it("is named where the records are open to this person, and the Portal is asked once", async () => {
    hear("record:requests:r1");
    expect(peopleHere.value.map((p) => p.item)).toEqual([undefined]);
    expect(await told()).toEqual(["Printer"]);
    hear("record:requests:r1"); await told();
    expect(reads).toHaveLength(1);
  });
  it("is only its app to somebody the records are not open to", async () => {
    answer = sharing("none"); hear("record:requests:r1");
    expect(await told()).toEqual(["in Request desk"]);
  });
  it("is only its app where the Portal does not open the room, or nothing is shared", async () => {
    answer = no(403); hear("record:requests:r1");
    expect(await told()).toEqual(["in Request desk"]);
    answer = sharing("edit", false); changed();
    expect(await told()).toEqual(["in Request desk"]);
  });
  it("follows what the team changes", async () => {
    hear("record:requests:r1"); expect(await told()).toEqual(["Printer"]);
    answer = sharing("none"); changed(); expect(await told()).toEqual(["in Request desk"]);
    answer = sharing("edit"); changed(`${DESK}/${KEY}.t-requests`); expect(await told()).toEqual(["in Request desk"]);
    changed(); expect(await told()).toEqual(["Printer"]);
  });
  it("asks again when the Portal could not be reached", async () => {
    answer = no(502); hear("record:requests:r1");
    expect(await told()).toEqual(["in Request desk"]);
    answer = sharing("view"); await vi.advanceTimersByTimeAsync(15_000);
    expect(await told()).toEqual(["Printer"]);
  });
  it("asks for each workspace by itself", async () => {
    hear("record:requests:r1"); await told();
    contexts.value = tree("acc/ws2"); answer = sharing("none"); hear("record:requests:r2", "acc/ws2");
    expect(await told()).toEqual(["in Request desk"]);
  });
  it("leaves anything that is not a record as it was, and asks nothing", async () => {
    hear("board-1"); expect(await told()).toEqual(["Printer"]); expect(reads).toEqual([]);
  });
});
