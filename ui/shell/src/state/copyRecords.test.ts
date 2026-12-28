// The records that can go along with a copy of an app (state/copyRecords.ts): read whole with the person's own access, or not at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import * as client from "../api/client";
import { copyKinds, filesIn, keepsRecords, namedIn, readForCopy, recordCount, recordsInput, recordsStay, recordWords, type CopyFrom, type CopyRecords } from "./copyRecords";

const list = (table: string, one: string, many: string, fields: object) => ({ id: `com.acme.desk-a1b2c3.${table}.list.v1`, output: { "x-record": { table, one, many, title: "name", fields } } });
const change = (table: string, key?: string) => ({ id: `com.acme.desk-a1b2c3.${table}.change-shared.v1`, input: {}, ...(key ? { output: { "x-shared": key } } : {}) });
const ACTIONS = [list("repairs", "Repair", "Repairs", { name: "text", photo: "file", shots: "files" }), change("repairs", "k3y9k3y9"), list("rooms", "Room", "Rooms", { name: "text" }), change("rooms", "k3y9k3y9")];
const TEAM = { account: "acc", org: "org_1", workspace: "acc/team" };
const scope = { kind: "workspace", key: "s", account: "acc", orgId: "org_1", workspaceId: "acc/team", capabilities: { canRead: true, canWrite: true }, label: { workspace: "Desk" }, role: "member" } as unknown as CollabScope;
const from = { app: "com.acme.desk-a1b2c3", actions: ACTIONS, teamKey: "k3y9k3y9", context: TEAM, scope };
const entry = (value: unknown, by = "u_ben") => ({ value, seq: 1, by, at: 1 });
const other = (workspace: string, org?: string) => ({ context: { workspace, ...(org ? { account: "acc", org } : {}) }, name: "Sales", whose: "Acme", team: Boolean(org) });

let rooms: Record<string, unknown>, own: Record<string, unknown>, reads: string[];
beforeEach(() => {
  rooms = {}; own = {}; reads = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const name = /\/collab\/workspace\/[^/]+\/([^?]+)\?/.exec(String(url))?.[1] ?? "", r = rooms[name];
    reads.push(name);
    if (typeof r === "number") return new Response(JSON.stringify({ error: { code: r === 403 ? "forbidden" : "unavailable", message: "no" } }), { status: r });
    return new Response(JSON.stringify(r ?? { head: 0, entries: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "t" });
  vi.spyOn(client.api, "capAs").mockImplementation((async (_t: string, cap: string, op: string, a: { prefix?: string; keys?: string[]; key?: string; expectedWorkspace?: string }) => {
    expect([cap, a.expectedWorkspace]).toEqual(["storage.kv", from.context.workspace]);
    if (op === "list") return { keys: Object.keys(own).filter((k) => k.startsWith(a.prefix ?? "")) };
    if (op === "getMany") { expect(a.keys?.length).toBeLessThanOrEqual(500); return { values: Object.fromEntries((a.keys ?? []).map((k) => [k, own[k]])) }; }
    return { value: own[a.key ?? ""] ?? null };
  }) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const ready = async (f: CopyFrom = from): Promise<Extract<CopyRecords, { state: "ready" }>> => { const r = await readForCopy(f); if (r.state !== "ready") throw new Error(r.state); return r; };

describe("the records of an app, for a copy of it", () => {
  it("knows an app's lists from its own actions, and nothing from what is none", () => {
    expect(copyKinds(ACTIONS)).toEqual({ shares: true, key: "k3y9k3y9", kinds: [{ table: "repairs", one: "repair", many: "repairs", title: "name", files: ["photo", "shots"] }, { table: "rooms", one: "room", many: "rooms", title: "name", files: [] }] });
    for (const odd of [null, "x", [{ id: 3 }, { id: "a.b.list.v1" }, { id: "a.b.list.v1", output: { "x-record": { table: "__proto__", title: "name", fields: {} } } }]]) expect(copyKinds(odd).kinds).toEqual([]);
    // The shell's own list of apps has only the ids.
    expect(keepsRecords([{ id: "a.b.list.v1" }])).toBe(true);
    for (const none of [null, [], [{ id: "a.b.open.v1" }]]) expect(keepsRecords(none)).toBe(false);
  });
  it("takes the shared ones where they are shared, whole, without the app's examples", async () => {
    rooms["k3y9k3y9.sharing"] = { head: 1, entries: { sharing: entry({ on: true }) }, made: { can: "view" } };
    rooms["k3y9k3y9.t-repairs"] = { head: 3, entries: { r1: entry({ name: "Broken chair", photo: { id: "f1" }, shots: [{ id: "f2" }, { id: "f3" }], addedBy: "Ben" }), r2: entry({ name: "Example", demo: true }), r3: { tomb: true, seq: 3 } }, made: { can: "view" } };
    rooms["k3y9k3y9.t-rooms"] = { head: 1, entries: { m1: entry({ name: "Blue room" }), m2: entry({ name: "Hall" }) }, made: { can: "view" } };
    own["tb:repairs:mine"] = { id: "mine", name: "From before it was shared" };
    const got = await ready();
    expect(got.shared).toBe(true);
    expect(recordsInput(got, TEAM)).toEqual({ of: TEAM, tables: [{ table: "repairs", rows: [{ id: "r1", name: "Broken chair", photo: { id: "f1" }, shots: [{ id: "f2" }, { id: "f3" }], addedBy: "Ben" }] }, { table: "rooms", rows: [{ id: "m1", name: "Blue room" }, { id: "m2", name: "Hall" }] }] });
    expect(recordCount(got)).toBe("1 repair and 2 rooms");
    expect(recordWords(got)).toEqual(["1 repair, like “Broken chair”", "2 rooms, like “Blue room”"]);
    expect(filesIn(got)).toBe(3);
  });
  it("takes a teammate's time as this person's own clock shows it", async () => {
    rooms["k3y9k3y9.sharing"] = { head: 1, entries: { sharing: entry({ on: true }) } };
    rooms["k3y9k3y9.t-repairs"] = { head: 1, entries: { r1: entry({ name: "Visit", at: "2026-03-31T10:00", "~at:at": "2026-03-31T10:00+05:30" }) } };
    const at = new Date("2026-03-31T04:30:00Z"), two = (n: number) => String(n).padStart(2, "0");
    expect((await ready()).lists[0]?.rows).toEqual([{ id: "r1", name: "Visit", at: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}` }]);
  });
  it("gives none to somebody the shared ones are not shown to, whichever way that is said", async () => {
    const on = { head: 1, entries: { sharing: entry({ on: true }) } };
    for (const said of [{ "k3y9k3y9.sharing": 403 }, { "k3y9k3y9.sharing": { ...on, made: { can: "none" } } }, { "k3y9k3y9.sharing": on, "k3y9k3y9.t-rooms": 403 }, { "k3y9k3y9.sharing": on, "k3y9k3y9.t-repairs": { head: 0, entries: {}, made: { can: "none" } } }]) {
      rooms = said;
      const got = await readForCopy(from);
      expect(got).toEqual({ state: "refused" });
      expect(recordsStay(got, TEAM, other("acc/sales", "org_1"), "")).toMatch(/not shown to you/);
    }
  });
  it("never takes a part of them when one list could not be read", async () => {
    rooms["k3y9k3y9.sharing"] = { head: 1, entries: { sharing: entry({ on: true }) } };
    rooms["k3y9k3y9.t-rooms"] = 503;
    expect(await readForCopy(from)).toEqual({ state: "failed" });
  });
  it("takes this person's own where nothing is shared, however many", async () => {
    for (let i = 0; i < 1203; i++) own[`tb:repairs:r${i}`] = { id: `r${i}`, name: `n${i}` };
    own["tb:repairsold:x"] = { id: "x" }; own["other"] = 1;
    expect((await ready()).lists.map((l) => l.rows.length)).toEqual([1203, 0]);
    reads = [];
    const personal = { ...from, context: { workspace: "acc/team" }, scope: null };
    expect((await ready(personal)).shared).toBe(false);
    expect(reads).toEqual([]);
  });
  it("does not take a person's own for all of them while nobody can say where the app shares", async () => {
    const old = { ...from, teamKey: undefined, actions: [ACTIONS[0], change("repairs")] };
    expect(await readForCopy(old)).toEqual({ state: "unopened" });
    own["team/v1/in-use"] = { at: "acc/k3y9k3y9.t-" };
    expect((await readForCopy(old)).state).toBe("ready");
    expect(reads).toEqual(["k3y9k3y9.sharing"]);
  });
  it("keeps a team's records in its organisation, and where the organisation lets nothing out", () => {
    const some: CopyRecords = { state: "ready", shared: true, lists: [{ table: "a", one: "a", many: "a", title: "name", files: [], rows: [{ id: "1" }] }] };
    expect(recordsStay(some, TEAM, other("acc/sales", "org_1"), "")).toBe("");
    expect(recordsStay(some, TEAM, other("acc/x", "org_2"), "")).toMatch(/stay in its organisation/);
    expect(recordsStay(some, TEAM, other("local:default"), "")).toMatch(/stay in its organisation/);
    expect(recordsStay(some, { workspace: "local:default" }, other("acc/sales", "org_1"), "")).toBe("");
    expect(recordsStay(some, TEAM, other("acc/sales", "org_1"), "Acme says no.")).toBe("Acme says no.");
    expect(recordsStay(some, TEAM, other("acc/team", "org_1"), "Acme says no.")).toBe("");
    expect(recordsStay({ ...some, lists: [] }, TEAM, other("acc/team", "org_1"), "")).toMatch(/no records/);
    expect(recordsStay({ ...some, lists: [{ ...(some.lists[0] as never as object), rows: [{ id: "1", note: "x".repeat(7 * 1024 * 1024) }] }] } as never, TEAM, other("acc/team", "org_1"), "")).toMatch(/too many/);
  });
  it("finds whole names of teammates in the app itself, not parts of words", () => {
    expect(namedIn(["<option>Ben Kumar</option> annabel leesburg"], ["Ben Kumar", "Bel Lee", "Asha", "Vic Stone"])).toEqual(["Ben Kumar"]);
  });
});
