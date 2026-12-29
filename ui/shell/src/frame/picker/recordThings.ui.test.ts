// @vitest-environment happy-dom
// The records of made apps found from the launcher: each person finds what the workspace gives them and what is their own, from the
// words they type, which no app is told.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Entry = { value: unknown; seq: number; by: string; at: number };
const net = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, closed: new Set<string>(), down: false, reads: [] as string[], own: {} as Record<string, { items: object[]; note?: string } | "fails">, invoked: [] as { action: string; input: Record<string, unknown> }[] }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  const req = async (_method: string, path: string) => {
    const [, place = "", name = ""] = /collab\/(\w+\/[^/]+)\/([a-z0-9.-]+)\?/.exec(path.replace("acc%2F", "")) ?? [], room = `${place} ${/app_id=([^&]+)/.exec(path)?.[1]} ${name}`;
    net.reads.push(room);
    if (net.down) throw new m.HostError(503, { code: "x", message: "no" } as never);
    if (net.closed.has(room)) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const all = structuredClone(net.rooms[room] ?? {}), since = Number(/since=(\d+)/.exec(path)?.[1] ?? 0), head = Math.max(0, ...Object.values(all).map((e) => e.seq));
    return since ? { head, ops: Object.entries(all).filter(([, e]) => e.seq > since).map(([id, e]) => (e.value === null ? { op: "del", id, seq: e.seq } : { op: "set", id, ...e })) } : { head, entries: Object.fromEntries(Object.entries(all).filter(([, e]) => e.value !== null)) };
  };
  const invoke = async (r: { action: string; input: Record<string, unknown> }) => {
    net.invoked.push(r);
    const a = net.own[r.action] ?? { items: [] };
    if (a === "fails") throw new Error("no");
    const skip = Number(r.input.skip ?? 0), limit = Number(r.input.limit ?? a.items.length);
    return { status: "ok", output: { items: a.items.slice(skip, skip + limit), total: a.items.length, ...(a.note ? { note: a.note } : {}) } };
  };
  return { ...m, req, api: { ...m.api, invoke } };
});

import type { PaletteItem } from "../../state/rank";
import { forgetFound } from "../../state/recordFindLive";
import { apps, contexts, eventTaps } from "../../state/store";
import { thingOf, type AppSearch, type AppThings } from "./appThings";
import { useRecordThings } from "./recordThings";

const APP = "local.desk", KEY = "k3y9k3y9", WS = "workspace/ws", CUSTOMERS = `${WS} ${APP} ${KEY}.t-customers`, ORDERS = `${WS} ${APP} ${KEY}.t-orders`, SHARING = `${WS} ${APP} ${KEY}.sharing`;
const list = (table: string, one: string, many: string, fields: object, team: string | null = KEY, app = APP) => ({
  id: `${app}.${table}.list.v1`, appId: app, appName: "Desk", sideEffect: "none", input: { type: "object", properties: {} },
  output: { type: "object", "x-record": { one, many, title: "name", ...(team ? { team } : {}), fields }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
});
const ACTIONS = [list("customers", "customer", "customers", { name: "text", status: "choice", since: "date", vip: "yesno", notes: "long" }), list("orders", "order", "orders", { name: "text", customer: "link", amount: "number" })];
const SEARCH: AppSearch = { appId: APP, appName: "Desk", label: "Desk", action: `${APP}.launcher.records.v1`, asked: false, ours: false, view: "main" };
const tree = (role = "member", active: object = {}) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...active }, local: [],
  accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Sales", role, projects: [{ id: "acc/pr", name: "Launch", role }] }, { id: "acc/w2", name: "Other", role, projects: [] }] }] }],
}) as never;
let seq = 0;
const put = (room: string, id: string, value: object | null) => { net.rooms[room] = { ...net.rooms[room], [id]: { value, seq: ++seq, by: "u_priya", at: seq } }; };
const share = (on = true) => put(SHARING, "sharing", { on, by: { id: "u_priya", name: "Priya" }, at: 5 });
const tell = (ev: object) => act(async () => { for (const t of [...eventTaps]) t(ev as never); });
const wrote = (room: string) => ({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: `${APP}/${room.split(" ")[2]}` }, data: { ops: [] } });

const NOBODY: AppThings = { rows: [], failed: [], answered: false, again: () => {} };
interface P { on: boolean; locked: boolean; q: string; asked: AppThings; searches: AppSearch[]; actions: unknown[]; workspace: string; opening: number; most?: number }
let props: P, got: AppThings;
const box = document.createElement("div");
const List = (p: P) => { got = useRecordThings({ ...p, actions: p.actions as never, context: contexts.value?.active, before: () => {} }); return null; };
const wait = (ms = 400) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (o: Partial<P> = {}, ms = 400) => { props = { ...props, ...o }; await act(async () => { render(h(List, props), box); }); await wait(ms); };
const titles = () => got.rows.map((r) => r.title);
const first = () => thingOf(got.rows[0])!;
/** What the app itself answers for a record, as `appThings.ts` reads it. */
const theirs = (id: string, title: string): PaletteItem => ({ id: `thing:${APP}:${id}`, kind: "thing", title, icon: "doc", data: { search: { ...SEARCH, asked: true }, item: { id, title, subtitle: "old", actions: [{ do: "open", title: "Open customer", view: "main", params: { table: "customers", record: id.split(":")[1] } }, { do: "form", title: "Edit customer", action: `${APP}.customers.change-shared.v1` }] } } }) as never;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(net, { rooms: {}, closed: new Set(), down: false, reads: [], own: {}, invoked: [] });
  seq = 0; forgetFound(); apps.value = [];
  contexts.value = tree();
  props = { on: true, locked: false, q: "", asked: NOBODY, searches: [SEARCH], actions: ACTIONS, workspace: "acc/ws", opening: 1 };
});
afterEach(() => { act(() => { render(null, box); }); vi.useRealTimers(); });

describe("what the workspace shares", () => {
  it("is found by its name and by anything it says, and opens as the shared record", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme", status: "Active", since: "2026-12-30", vip: true, notes: "Wants blue chairs", addedBy: "Priya" }); put(CUSTOMERS, "c2", { name: "Beta" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme"]);
    expect(first()).toMatchObject({ found: "team", item: { id: "customers:c1", tags: [{ text: "Active" }, { text: "Vip" }], detail: { text: "Wants blue chairs" }, actions: [{ do: "open", title: "Open customer", view: "main", params: { sharedItem: "record:customers:c1" } }] } });
    expect(first().item.subtitle).toMatch(/^Customer · Since .*2026/);
    expect(first().item.detail?.facts?.at(-1)).toEqual({ label: "Added by", value: "Priya" });
    for (const q of ["blue chairs", "active", "2026-12-30", "customer acme", "VIP"]) { await show({ q }); expect(titles(), q).toEqual(["Acme"]); }
  });
  it("says the name of what a link goes to, never its id, and is found by it", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" }); put(ORDERS, "o1", { name: "Chairs", customer: "c1", amount: 1200 }); put(ORDERS, "o2", { name: "Tables", customer: "c-gone" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme", "Chairs"]);
    await show({ q: "tables" });
    expect(JSON.stringify(got.rows)).not.toContain("c-gone");
  });
  it("reads a field that was renamed, also in a record an earlier version of the app wrote", async () => {
    const moved = list("customers", "customer", "customers", { name: "text", town: "text", size: "number" });
    Object.assign(moved.output["x-record"], { moved: { name: ["company"], town: ["city"], size: [] } });
    share(); put(CUSTOMERS, "c1", { company: "Acme", city: "Pune", size: "a word of before" });
    await show({ q: "pune", actions: [moved] });
    expect(titles()).toEqual(["Acme"]);
    expect(JSON.stringify(first())).not.toContain("a word of before");
  });
  it("forgives a slip in a name only when nothing has the words", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Northwind" });
    await show({ q: "nortwhind" });
    expect(first()).toMatchObject({ close: "northwind" });
    put(CUSTOMERS, "c2", { name: "Nortwhind" });
    await tell(wrote(CUSTOMERS)); await wait();
    expect(titles()).toEqual(["Nortwhind"]);
  });
  it("is the same from a project of the workspace", async () => {
    contexts.value = tree("member", { project: "acc/pr" });
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme"]);
  });
  it("leaves out the examples an app came with", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme", demo: true });
    await show({ q: "acme" });
    expect(titles()).toEqual([]);
  });
  it("shows at most a few of one app, the best named and the newest first", async () => {
    share(); for (let i = 0; i < 9; i++) put(CUSTOMERS, `c${i}`, { name: `Shop ${i}`, notes: "acme" });
    put(CUSTOMERS, "x", { name: "Acme" });
    for (let i = 9; i < 12; i++) put(CUSTOMERS, `c${i}`, { name: `Shop ${i}`, notes: "acme" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme", "Shop 11", "Shop 10", "Shop 9", "Shop 8"]);
    await show({ q: "acme", most: 30 });
    expect(titles()).toHaveLength(13);
  });
});

describe("who finds what", () => {
  it("a list the Portal does not give this person is not there, and the others are", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" }); put(ORDERS, "o1", { name: "Acme order" });
    net.closed.add(ORDERS);
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme"]);
    expect(got).toMatchObject({ failed: [], answered: true });
  });
  it("an app whose sharing this person may not see gives nothing, and its lists are not even asked for", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" }); net.closed.add(SHARING);
    await show({ q: "acme" });
    expect(titles()).toEqual([]);
    expect(net.reads).toEqual([SHARING]);
  });
  it("what is left in the rooms after a team stopped sharing is not found", async () => {
    share(false); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme" });
    expect(titles()).toEqual([]);
  });
  it("access taken away while the launcher is open, or between two openings, takes the rows with it", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme"]);
    net.closed.add(CUSTOMERS);
    await tell(wrote(SHARING)); await wait();
    expect(titles()).toEqual([]);
    net.closed.clear();
    await show({ opening: 2 });
    expect(titles()).toEqual(["Acme"]);
    net.closed.add(SHARING);
    await show({ opening: 3 }, 0);
    expect(titles()).toEqual([]);
    await wait();
    expect(titles()).toEqual([]);
  });
  it("another workspace has its own, and never those of the one that was left", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme" });
    contexts.value = tree("member", { workspace: "acc/w2" });
    await show({ workspace: "acc/w2" }, 0);
    expect(titles()).toEqual([]);
    await wait();
    expect(titles()).toEqual([]);
    expect(net.reads.at(-1)).toContain("workspace/w2");
  });
  it("a locked Mini reads nothing and forgets what it had", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme" });
    net.reads = [];
    await show({ locked: true });
    expect(titles()).toEqual([]);
    expect(net.reads).toEqual([]);
    await tell(wrote(CUSTOMERS)); await wait();
    expect(net.reads).toEqual([]);
  });
  it("an app the person hid is not looked in", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await show({ q: "acme", searches: [] });
    expect(titles()).toEqual([]);
    expect([net.reads, net.invoked]).toEqual([[], []]);
  });
});

describe("the person's own", () => {
  const own = (id: string, o: object) => ({ id, createdAt: 1, updatedAt: 2, ...o });
  it("are found without their app being told what was typed, and open as their own", async () => {
    net.own[`${APP}.customers.list.v1`] = { items: [own("c1", { name: "Acme" })] };
    net.own[`${APP}.orders.list.v1`] = { items: [own("o1", { name: "Chairs", customer: "c1", customerName: "Acme" })] };
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme", "Chairs"]);
    expect(first()).toMatchObject({ found: "own", item: { actions: [{ do: "open", params: { table: "customers", record: "c1" } }] } });
    expect(net.invoked.length).toBe(2);
    expect(JSON.stringify(net.invoked).toLowerCase()).not.toContain("acme");
    // The next words ask nobody again.
    await show({ q: "chairs" });
    expect(titles()).toEqual(["Chairs"]);
    expect(net.invoked.length).toBe(2);
  });
  it("are found in a personal workspace, where nothing is asked of a Portal", async () => {
    contexts.value = { active: { account: "", workspace: "home" }, local: [], accounts: [] } as never;
    net.own[`${APP}.customers.list.v1`] = { items: [own("c1", { name: "Acme" })] };
    await show({ q: "acme", actions: [list("customers", "customer", "customers", { name: "text" }, null)] });
    expect(titles()).toEqual(["Acme"]);
    expect(net.reads).toEqual([]);
  });
  it("stand beside what the team shares, a record that is in both once", async () => {
    share(); put(CUSTOMERS, "c1", { name: "Acme" });
    net.own[`${APP}.customers.list.v1`] = { items: [own("c1", { name: "Acme old" }), own("c2", { name: "Acme of mine" })] };
    await show({ q: "acme" });
    expect(titles().sort()).toEqual(["Acme", "Acme of mine"]);
  });
  it("go on past the first page", async () => {
    net.own[`${APP}.customers.list.v1`] = { items: Array.from({ length: 450 }, (_, i) => own(`c${i}`, { name: `Shop ${i}` })) };
    await show({ q: "shop 449" });
    expect(titles()).toEqual(["Shop 449"]);
  });
});

describe("the copy an app keeps of shared records", () => {
  const copy = { items: [{ id: "c1", name: "Acme", createdAt: 1, updatedAt: 1 }, { id: "c9", name: "Acme gone", createdAt: 1, updatedAt: 1 }], note: "These customers are shared with the workspace." };
  it("is not used while the workspace answers, whatever it answers", async () => {
    net.own[`${APP}.customers.list.v1`] = copy;
    share(); put(CUSTOMERS, "c1", { name: "Acme now" });
    await show({ q: "acme" });
    expect(titles()).toEqual(["Acme now"]);
    net.closed.add(SHARING);
    await show({ opening: 2 });
    expect(titles()).toEqual([]);
  });
  it("stands in while the workspace cannot be reached, and says how old it is", async () => {
    net.own[`${APP}.customers.list.v1`] = copy; net.down = true;
    await show({ q: "acme gone" });
    expect(titles()).toEqual(["Acme gone"]);
    expect(first().item.detail?.facts?.at(-1)?.value).toContain("last open here");
  });
  it("says which app could not be looked in when there is nothing at all, and Retry looks again", async () => {
    net.down = true;
    await show({ q: "acme" });
    expect(got.failed).toEqual(["Desk"]);
    net.down = false; share(); put(CUSTOMERS, "c1", { name: "Acme" });
    await act(async () => { got.again(); }); await wait();
    expect(titles()).toEqual(["Acme"]);
    expect(got.failed).toEqual([]);
  });
});

describe("an app that may look as the person types", () => {
  const asked = (...rows: PaletteItem[]): AppThings => ({ rows, failed: [], answered: true, again: () => {} }), searches = [{ ...SEARCH, asked: true }];
  const copy = { items: [], note: "These customers are shared with the workspace." };
  it("keeps what it can do with a record, which says what the workspace has now", async () => {
    net.own[`${APP}.customers.list.v1`] = copy;
    share(); put(CUSTOMERS, "c1", { name: "Acme now" });
    await show({ q: "acme", searches, asked: asked(theirs("customers:c1", "Acme before")) });
    expect(titles()).toEqual(["Acme now"]);
    expect(first().item.actions?.map((a) => a.title)).toEqual(["Open customer", "Edit customer"]);
    expect(first().item.actions?.[0]).toMatchObject({ params: { sharedItem: "record:customers:c1" } });
  });
  it("its row for a shared record that is not this person's to see does not show, nor before that is known", async () => {
    net.own[`${APP}.customers.list.v1`] = copy;
    share(); net.closed.add(CUSTOMERS);
    await show({ q: "acme", searches, asked: asked(theirs("customers:c1", "Acme")) }, 0);
    expect(titles()).toEqual([]);
    await wait();
    expect(titles()).toEqual([]);
  });
  it("its rows for the person's own records, and those that are no record, stay as they are", async () => {
    net.own[`${APP}.customers.list.v1`] = { items: [{ id: "c1", name: "Acme", createdAt: 1, updatedAt: 1 }] };
    await show({ q: "acme", searches, asked: asked(theirs("customers:c1", "Acme"), theirs("help", "Acme help")) });
    expect(titles()).toEqual(["Acme", "Acme help"]);
    expect(first().item.actions).toHaveLength(2);
  });
});

it("reads nothing before something is typed, and a table once however much is typed", async () => {
  share(); put(CUSTOMERS, "c1", { name: "Acme" });
  await show(); await show({ q: "a" });
  expect([net.reads, net.invoked]).toEqual([[], []]);
  for (const q of ["ac", "acm", "acme", "acme "]) await show({ q });
  expect(net.reads.sort()).toEqual([SHARING, CUSTOMERS, ORDERS].sort());
});
it("a teammate's change shows while the launcher is open, and one that was deleted goes", async () => {
  share(); put(CUSTOMERS, "c1", { name: "Acme" });
  await show({ q: "acme" });
  put(CUSTOMERS, "c2", { name: "Acme Two" }); put(CUSTOMERS, "c1", null);
  await tell(wrote(CUSTOMERS)); await wait();
  expect(titles()).toEqual(["Acme Two"]);
});
