// @vitest-environment happy-dom
// What a teammate says of themselves, over a pretend portal: in the people list, on their sheet, and beside them as somebody gives them a
// task, sends them something or adds a task from a message.
import { type ComponentChildren, h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { dayAfter, dayStart } from "@mini/types/teamStatus";

const fx = vi.hoisted(() => ({
  request: vi.fn(), active: new Set<(on: boolean) => void>(), ticks: new Set<() => void>(), role: "member", me: "me", people: [] as unknown[], params: {} as Record<string, string>,
  workspaces: [] as { id: string; name: string; role: string | null; projects: { id: string; name: string; role: string }[] }[],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    portal: { request: fx.request }, context: { workspace: "acct/ws1" }, messages: { at: () => ({}) }, ui: { openView: () => {} },
    onActive: (f: (on: boolean) => void) => { fx.active.add(f); f(true); return () => { fx.active.delete(f); }; },
    activeInterval: (f: () => void) => { fx.ticks.add(f); return () => { fx.ticks.delete(f); }; },
  },
}));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useLive: () => {}, useSession: () => ({
  account: "acct", role: fx.role, isAdmin: false, isOperator: false, me: { user: { id: fx.me, name: "Asha", email: "asha@acme.test" } }, people: fx.people, nameOf: (id: string) => id,
  nav: { section: "people", params: fx.params }, go: () => {}, reloadPeople: async () => {}, org: { id: "acct/org_1", name: "Acme", role: fx.role, workspaces: fx.workspaces },
}) }));
const { People } = await import("./sections/People");
const { PersonSheet } = await import("./sections/PersonSheet");
const { SendTo } = await import("./sections/SendTo");
const { AddFromMessage } = await import("./sections/FromMessage");
const { StatusSays } = await import("./sections/StatusSays");
const { useSession } = await import("./session");
const { forgetStatuses } = await import("./useStatuses");
const { clearPortalGetCache, setAccount } = await import("./portal");

const HOUR = 3_600_000;
const team = (workspaceId: string) => ({ workspaceId, name: workspaceId, role: "member", lead: false });
const person = (userId: string, name: string, ...teams: string[]) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active", teams: teams.map(team) });
const ben = person("ben", "Ben", "ws1", "ws2"), sara = person("sara", "Sara", "ws1"), asha = person("me", "Asha", "ws1");
type Entry = [who: string, value: object, by?: string];
const says = (who: string, text: string, o: object = {}): [string, object] => [who, { v: 1, text, at: Date.now() - HOUR, ...o }];
/** "Away" until the day after the one after tomorrow, whose name the test need not know. */
const days = () => { const day = dayAfter(Date.now(), 3); return { until: dayStart(day) as number, day }; };
const Says = (p: { id: string; name: string }) => <StatusSays s={useSession()} {...p} />;
let rooms: Record<string, Entry[] | Error> = {};

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (what: ComponentChildren) => { await act(async () => { render(what, root); }); await settle(); };
const sheet = (who = ben, people = [ben, sara, asha], onOpen = vi.fn()) => { void show(<PersonSheet person={who} people={people} onOpen={onOpen} onClose={() => {}} onSaved={async () => {}} />); return onOpen; };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const reads = () => fx.request.mock.calls.map((c) => String(c[2])).filter((p) => p.endsWith("/core/status")).map((p) => p.replace("/orgs/org_1/collab/workspace/", "").replace("/core/status", ""));
const row = (name: string) => [...root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes(name));
const lookAgain = async () => { await act(async () => { for (const f of [...fx.active]) { f(false); f(true); } }); await settle(); };
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); forgetStatuses(); rooms = {};
  Object.assign(fx, { role: "member", me: "me", people: [ben, sara, asha], params: {}, workspaces: ["ws1", "ws2"].map((id) => ({ id: `acct/${id}`, name: id, role: "member", projects: [] })) });
  fx.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("nothing is written here");
    const place = /\/collab\/workspace\/([^/]+)\/core\/status$/.exec(path)?.[1];
    if (place) {
      const r = rooms[place] ?? [];
      if (r instanceof Error) throw r;
      return { head: 1, entries: Object.fromEntries(r.map(([id, value, by = id], i) => [`status:${id}`, { value, by, seq: i + 1, at: 1 }])) };
    }
    if (path.includes("/people")) return { people: [ben, sara, asha] };
    if (path.includes("/members")) return { members: [ben, sara, asha] };
    return { tasks: [] };
  });
});
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); vi.clearAllMocks(); });

it("says it in one quiet line under a name in the people list, and adds no column", async () => {
  rooms.ws1 = [says("ben", "Back soon", { until: Date.now() + 40 * 24 * HOUR }), [...says("sara", "I am the boss"), "ben"]];
  await show(h(People, {}));
  expect(row("Ben")?.textContent).toMatch(/Back soon, until /);
  // Somebody else wrote Sara's, so it is not hers.
  expect(text()).not.toContain("the boss");
  // Nobody here has a title or a manager, so there is no column of dashes for either.
  expect([...root.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Person", "Role", "Status", "Joined"]);
  expect(reads().sort()).toEqual(["ws1", "ws2"]);
});

it("shows a guest only what they may read", async () => {
  fx.role = "guest";
  fx.workspaces = [{ id: "acct/ws1", name: "ws1", role: "viewer", projects: [] }, { id: "acct/ws2", name: "ws2", role: "member", projects: [] }, { id: "acct/ws3", name: "ws3", role: null, projects: [] }];
  rooms = { ws1: [says("ben", "Out today")], ws2: new MiniApiError("forbidden", "no", 403), ws3: [says("sara", "Secret")] };
  await show(h(People, {}));
  expect(row("Ben")?.textContent).toContain("Out today");
  expect(reads().sort()).toEqual(["ws1", "ws2"]);
  expect(text()).not.toContain("Secret");
});

it("stands at the top of their sheet with who covers, whose name opens theirs, from the newest of several workspaces", async () => {
  rooms = { ws1: [says("ben", "Out for lunch", { at: 5 })], ws2: [says("ben", "Away", { ...days(), at: 9, cover: { id: "sara", name: "Mallory" } })] };
  const onOpen = sheet();
  await settle();
  expect(text()).toMatch(/Ben says: Away, until [^.]+\. Sara looks after their work until then\./);
  expect(text()).not.toMatch(/Mallory|lunch/);
  await press("Sara");
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(sara);
});

it("names nobody who left as the one who covers, says it when that is the reader, and speaks to the reader of their own", async () => {
  rooms.ws1 = [says("ben", "Away", { ...days(), cover: { id: "gone", name: "Gus" } }), says("sara", "Away", { cover: { id: "me", name: "Asha" } }), says("me", "Heads down", { cover: { id: "sara", name: "Sara" } })];
  sheet(); await settle();
  expect(text()).toContain("Ben says: Away");
  expect(text()).not.toMatch(/Gus|looks after/);
  sheet(sara); await settle();
  expect(text()).toContain("Sara says: Away. You look after their work.");
  sheet(asha); await settle();
  expect(text()).toContain("Your team sees: Heads down. Sara looks after your work.");
  expect(reads()).toHaveLength(2);
});

it("stands in Give a task, stops nothing, and names who covers only for a board of that workspace", async () => {
  rooms = { ws1: [says("ben", "Back on Monday", { cover: { id: "sara", name: "Sara" } })], ws2: [says("ben", "Back on Monday")] };
  sheet(); await settle();
  await press("Give a task…");
  const dialog = () => document.querySelector(".mini-dialog");
  expect(dialog()?.textContent).toContain("Ben says: Back on Monday. Sara looks after their work.");
  expect(button("Give task")?.disabled).toBe(false);
  const where = dialog()?.querySelector("select");
  if (!where) throw new Error("no choice of board");
  await act(async () => { where.value = "workspace:ws2"; where.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(dialog()?.textContent).toContain("Ben says: Back on Monday.");
  expect(dialog()?.textContent).not.toContain("looks after");
  // One read for the sheet and the box.
  expect(reads()).toHaveLength(2);
});

it("stands in Send to a teammate once somebody is picked", async () => {
  rooms.ws1 = [says("ben", "Out today")];
  await show(<SendTo item={{ kind: "project", id: "prj_1", title: "Launch", workspaceId: "ws1" }} onClose={() => {}} />);
  expect(text()).not.toContain("Out today");
  await act(async () => { document.querySelector<HTMLButtonElement>(".mini-listbox")?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.includes("Ben"))?.click(); });
  expect([...document.querySelectorAll('[role="status"]')].map((e) => e.textContent)).toContain("Ben says: Out today.");
  expect(button("Send to Ben")?.disabled).toBe(false);
});

it("stands under the person a task from a message is for, and not for the reader", async () => {
  rooms.ws1 = [says("ben", "Out today"), says("me", "Heads down")];
  const tools = { s: { account: "acct", me: { user: { id: "me" } }, people: fx.people, org: { id: "acct/org_1", workspaces: fx.workspaces } }, conv: { id: "c1", kind: "channel", scope: { kind: "workspace", id: "ws1" }, members: ["user:me", "user:ben"] }, me: "user:me", names: { "user:ben": "Ben" }, boards: [{ value: "workspace:ws1", label: "ws1" }] };
  await show(<AddFromMessage m={{ id: "m1", from: "user:ben", body: "Call the print shop", mentions: [], at: 1 } as never} tools={tools as never} stop />);
  await act(async () => { root.querySelector<HTMLButtonElement>('[data-add="add"]')?.click(); });
  await settle();
  const pick = async (who: string) => {
    const select = [...document.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === who));
    if (!select) throw new Error("no choice of person");
    await act(async () => { select.value = who; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
  };
  await pick("user:ben");
  expect(text()).toContain("Ben says: Out today.");
  await pick("user:me");
  expect(text()).not.toMatch(/Out today|Heads down/);
});

it("says nothing when it cannot be read, keeps what the other workspaces said, and waits for nothing", async () => {
  rooms = { ws1: new Error("offline"), ws2: [says("sara", "Out today")] };
  await show(h(People, {}));
  expect(row("Sara")?.textContent).toContain("Out today");
  expect(root.querySelectorAll("tbody tr")).toHaveLength(3);
  expect(root.querySelector('[role="alert"]')).toBeNull();
  await act(async () => { render(null, root); });
  forgetStatuses();
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => (path.endsWith("/core/status") ? new Promise(() => {}) : { people: [ben], members: [ben], tasks: [] }));
  await show(h(People, {}));
  expect(row("Ben")).toBeDefined();
});

it("is read again when the view is looked at after a minute, and goes at its end without a read", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  rooms.ws1 = [says("ben", "In a meeting", { until: Date.now() + 2 * HOUR })];
  await show(<><Says id="ben" name="Ben" /><Says id="cal" name="Cal" /></>);
  expect(text()).toContain("Ben says: In a meeting, until ");
  // Only the one on show is looked at again.
  expect(fx.ticks.size).toBe(1);
  await lookAgain();
  expect(reads()).toHaveLength(2);
  vi.setSystemTime(Date.now() + 61_000);
  rooms.ws1 = [says("ben", "Heads down", { until: Date.now() + HOUR })];
  await lookAgain();
  expect(reads()).toHaveLength(4);
  expect(text()).toContain("Ben says: Heads down");
  vi.setSystemTime(Date.now() + HOUR);
  await act(async () => { for (const f of [...fx.ticks]) f(); });
  expect(text()).not.toContain("Ben says");
  expect(fx.ticks.size).toBe(0);
  expect(reads()).toHaveLength(4);
});
