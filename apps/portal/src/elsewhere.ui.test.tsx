// @vitest-environment happy-dom
// "In your other organisations" on Home, over a pretend portal.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { isoDay } from "./projects";

const fx = vi.hoisted(() => ({
  request: vi.fn(), at: vi.fn(), switchOrg: vi.fn(), active: new Set<(on: boolean) => void>(),
  org: "a", orgs: [] as { id: string; name: string; role: string; workspaces: never[] }[], messages: true,
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    portal: { request: fx.request },
    get messages() { return fx.messages ? { at: fx.at } : { conversations: async () => { throw new Error("the organisation on show"); } }; },
    onActive: (f: (on: boolean) => void) => { fx.active.add(f); f(true); return () => { fx.active.delete(f); }; },
  },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", isOperator: false, me: { user: { id: "me", name: "Asha" }, orgs: fx.orgs }, org: fx.orgs.find((o) => o.id === fx.org), switchOrg: fx.switchOrg,
}) }));
const { clearPortalGetCache, setAccount } = await import("./portal");
const { Elsewhere, forgetElsewhere } = await import("./sections/Elsewhere");

let sight: (() => void)[] = [];
vi.stubGlobal("IntersectionObserver", class {
  constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {}
  observe() { sight.push(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
});

type Lists = { tasks?: unknown; notifications?: unknown; chats?: unknown; requests?: unknown };
let has: Record<string, Lists> = {};
const due = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: "<b>Secret plan</b>", due: isoDay(), assignee: "user:me", workspaceId: "w" }));
const mention = { id: "n1", kind: "message", conversationId: "c1", messageId: "m1", sender: "Priya", title: "Secret plan", body: "Hush", readAt: null, createdAt: 1 };
const chat = (unread: number) => ({ id: "c2", title: "Secret plan", mine: [{ address: "user:me", unread, readSeq: 0 }] });
const answer = (v: unknown) => { if (v instanceof Error) throw v; return v ?? []; };

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (ready = true) => { await act(async () => { render(h(Elsewhere, { ready }), root); }); await settle(); };
const look = async () => { await act(async () => { for (const f of sight) f(); }); await settle(); };
const open = async () => { await show(); await look(); };
const close = () => { render(null, root); sight = []; };
const button = (name: string | RegExp) => [...root.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const rows = () => [...root.querySelectorAll("ul.portal-list > li .pt-else-main")].map((r) => [...r.children].map((c) => c.textContent).join(": "));
const paths = () => fx.request.mock.calls.map((c) => String(c[2]));
const asked = () => [...new Set(paths().flatMap((p) => /\/orgs\/([^/]+)\/tasks/.exec(p)?.[1] ?? []))];
const again = async () => { await act(async () => { for (const f of [...fx.active]) { f(false); f(true); } }); await settle(); };

beforeEach(() => {
  forgetElsewhere(); clearPortalGetCache(); setAccount("acct"); sight = []; has = {};
  fx.org = "a"; fx.messages = true;
  fx.orgs = [["a", "Acme"], ["n", "Northwind"], ["q", "Quiet"]].map(([id, name]) => ({ id, name, role: "member", workspaces: [] as never[] }) as (typeof fx.orgs)[number]);
  fx.at.mockImplementation(({ org }: { org: string }) => ({ conversations: async () => answer(has[org]?.chats) }));
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const [, org = "", list = ""] = /^\/orgs\/([^/]+)\/([a-z-]+)/.exec(path) ?? [];
    if (list === "tasks") return { tasks: answer(has[org]?.tasks) };
    if (list === "notifications") return { notifications: answer(has[org]?.notifications) };
    if (list === "agent-requests") return { requests: answer(has[org]?.requests) };
    return { listings: [] };
  });
});
afterEach(() => { close(); vi.useRealTimers(); vi.clearAllMocks(); });

it("says what waits in the other organisations in counts only, and switches to one", async () => {
  has = { n: { tasks: due(2), notifications: [mention], chats: [chat(3)] } };
  await open();
  expect(root.querySelector("h3")?.textContent).toBe("In your other organisations");
  expect(rows()).toEqual(["Northwind: 2 tasks due, 3 unread messages, 1 mention"]);
  expect(root.innerHTML).not.toMatch(/Secret|Hush|Priya|Quiet/);
  await press("Northwind. 2 tasks due, 3 unread messages, 1 mention. Switch to this organisation");
  expect(fx.switchOrg.mock.calls).toEqual([["n"]]);
});

it("draws nothing when nothing waits, and asks nothing with one organisation", async () => {
  await open();
  expect(root.textContent).toBe("");
  close(); fx.request.mockClear();
  fx.orgs = fx.orgs.slice(0, 1);
  await open();
  expect(root.innerHTML).toBe("");
  expect(fx.request).not.toHaveBeenCalled();
});

it("waits for Home's own reads and until it is nearly in sight, and never asks for the organisation on show", async () => {
  has = { n: { tasks: due(1) } };
  await show(false);
  await look();
  expect(fx.request).not.toHaveBeenCalled();
  await show(true);
  expect(asked()).toEqual(["n", "q"]);
  // Home reading again does not take it away.
  await show(false);
  expect(rows()).toEqual(["Northwind: 1 task due"]);
  close(); forgetElsewhere(); fx.request.mockClear();
  await show(true);
  expect(fx.request).not.toHaveBeenCalled();
});

it("asks for approvals only where the role there may see them", async () => {
  fx.orgs = [...fx.orgs.slice(0, 2), { id: "o", name: "Orchard", role: "approver", workspaces: [] }];
  has = { n: { requests: [{ id: "r" }] }, o: { requests: [{ id: "r" }] } };
  await open();
  expect(rows()).toEqual(["Orchard: 1 approval"]);
  expect(paths().filter((p) => /agent-requests|listings/.test(p)).every((p) => p.includes("/orgs/o/") || p.includes("org=o"))).toBe(true);
});

it("skips one that could not be read, says so, and tries only that one again", async () => {
  has = { n: { tasks: new Error("offline"), chats: [chat(1)] }, q: { tasks: due(1) } };
  await open();
  expect(rows()).toEqual(["Quiet: 1 task due"]);
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Could not check Northwind. Try again");
  has.n = { chats: [chat(1)] };
  fx.request.mockClear();
  await press("Try again");
  expect(rows()).toEqual(["Northwind: 1 unread message", "Quiet: 1 task due"]);
  expect(root.querySelector('[role="status"]')).toBeNull();
  expect(asked()).toEqual(["n"]);
});

it("counts an unreadable answer as not checked, and a refusal or a missing route as nothing there", async () => {
  has = { n: { notifications: { not: "a list" } }, q: { tasks: Object.assign(new MiniApiError("forbidden", "no"), { status: 403 }), chats: Object.assign(new MiniApiError("not_found", "no route"), { status: 404 }), notifications: [mention] } };
  await open();
  expect(rows()).toEqual(["Quiet: 1 mention"]);
  expect(root.textContent).toContain("Could not check Northwind.");
});

it("does not take the messages of the organisation on show for another's", async () => {
  fx.messages = false;
  has = { n: { tasks: due(1) } };
  await open();
  expect(rows()).toEqual(["Northwind: 1 task due"]);
  expect(root.querySelector('[role="status"]')).toBeNull();
});

it("asks six at most, two at a time, and shows five until all are asked for", async () => {
  fx.orgs = [fx.orgs[0], ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `o${n}`, name: `Org ${n}`, role: "member", workspaces: [] as never[] }))] as typeof fx.orgs;
  has = Object.fromEntries(fx.orgs.map((o) => [o.id, { tasks: due(1) }]));
  const base = fx.request.getMockImplementation();
  let now = 0, most = 0;
  fx.request.mockImplementation(async (...a: unknown[]) => {
    if (!String(a[2]).includes("/tasks")) return base?.(...a);
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 0));
    now--;
    return base?.(...a);
  });
  await open();
  await settle();
  expect([most, asked().length]).toEqual([2, 6]);
  expect(rows()).toHaveLength(5);
  expect(root.textContent).toContain("These are from the first 6 of your 8 other organisations.");
  await press("Show all (6)");
  expect(rows()).toHaveLength(6);
});

it("reads again when it is looked at after more than five minutes, and what was on show since", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 12));
  has = { n: { tasks: due(1) } };
  await open();
  fx.request.mockClear();
  await again();
  close();
  await open();
  expect(rows()).toEqual(["Northwind: 1 task due"]);
  expect(fx.request).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
  has = { n: { tasks: due(3) } };
  await again();
  expect(rows()).toEqual(["Northwind: 3 tasks due"]);
  // The person goes to Northwind, finishes it all, and comes back.
  close(); fx.org = "n"; await open();
  has = {};
  close(); fx.org = "a"; await open();
  expect(rows()).toEqual([]);
});

it("draws an organisation's name as text", async () => {
  fx.orgs = [fx.orgs[0], { id: "x", name: "<img src=x>", role: "member", workspaces: [] }] as typeof fx.orgs;
  has = { x: { tasks: due(1) } };
  await open();
  expect(rows()).toEqual(["<img src=x>: 1 task due"]);
  expect(root.querySelector('img[src="x"]')).toBeNull();
});
