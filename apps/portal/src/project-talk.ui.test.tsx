// @vitest-environment happy-dom
// "Conversations" on a project's Home, over a pretend portal: which ones are there, where each goes, and starting a channel.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), history: vi.fn(), go: vi.fn(), role: "member", none: false, on: new Map<string, Set<(e: unknown) => void>>(), active: new Set<(on: boolean) => void>() }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    get messages() { return fx.none ? undefined : { conversations: fx.list, get: fx.get, open: (id: string) => ({ history: (after: number) => fx.history(id, after), close: () => {} }) }; },
    on: (name: string, f: (e: unknown) => void) => { const all = fx.on.get(name) ?? new Set(); all.add(f); fx.on.set(name, all); return () => { all.delete(f); }; },
    onActive: (f: (on: boolean) => void) => { fx.active.add(f); return () => { fx.active.delete(f); }; },
  },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", get role() { return fx.role; }, isOperator: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id,
  org: { id: "acct/org_1", name: "Acme", workspaces: [{ id: "ws1", name: "Team", role: fx.role === "guest" ? undefined : "member", projects: [{ id: "p1", name: "Launch", role: fx.role === "guest" ? "viewer" : "member" }] }] }, go: fx.go,
}) }));
// Everything is on screen here.
vi.stubGlobal("IntersectionObserver", undefined);
const { ProjectTalk } = await import("./sections/ProjectTalk");

const HOUR = 3_600_000, row = { kind: "project", key: "p1", projectId: "acct/p1", workspaceId: "acct/ws1", name: "Launch" } as ProjectRow;
const conv = (id: string, title: string, ago: number, over: object = {}) => ({
  id, org: "org_1", kind: "channel", title, scope: { kind: "project", id: "p1", workspaceId: "ws1" }, members: ["user:me", "user:ben"], createdBy: "ben", createdAt: 1,
  head: 2, lastAt: Date.now() - ago, mine: [{ address: "user:me", readSeq: 2, unread: 0 }], unread: 0, ...over,
});
const root = document.body.appendChild(document.createElement("div"));
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const show = async () => { await act(async () => { render(h(ProjectTalk, { row }), root); }); await settle(); };
const rows = () => [...root.querySelectorAll("ul.portal-list button")].map((b) => b.getAttribute("aria-label"));
const press = async (name: RegExp) => { const b = [...root.querySelectorAll("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.textContent ?? "")); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await settle(); };
const say = async (over: object = {}) => { for (const f of fx.on.get("portal.message.created") ?? []) f({ account: "acct", orgId: "org_1", data: { kind: "channel", ...over } }); await settle(450); };

beforeEach(() => {
  fx.role = "member"; fx.none = false;
  fx.list.mockResolvedValue([]);
  fx.get.mockResolvedValue({ names: { "user:ben": "Ben" } });
  fx.history.mockImplementation(async (id: string, after: number) => [{ id: `m-${id}`, conversation: id, seq: after + 1, from: "user:ben", body: `Last of ${id}`, at: 1 }]);
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

describe("Conversations on a project's Home", () => {
  it("lists this project's own, newest first, with the last words and what is unread", async () => {
    fx.list.mockResolvedValue([
      conv("a", "launch-day", 3 * HOUR), conv("b", "press", HOUR, { mine: [{ address: "user:me", readSeq: 0, unread: 2 }] }),
      conv("w", "team", 1, { scope: { kind: "workspace", id: "ws1" } }), conv("o", "other", 1, { scope: { kind: "project", id: "p2", workspaceId: "ws1" } }),
      conv("item", "comments:dev.mini.notes:note:1", 1, { open: true }), conv("new", "quiet", 5 * HOUR, { head: 0 }),
    ]);
    await show();
    expect(root.querySelector("ul")?.getAttribute("aria-label")).toBe("Conversations in Launch");
    expect(rows()).toEqual(["Channel: press, 2 unread. Ben: Last of b. 1 h ago", "Channel: launch-day. Ben: Last of a. 3 h ago", "Channel: quiet. No messages yet"]);
    await press(/^Channel: press/);
    expect(fx.go).toHaveBeenCalledWith("messages", expect.objectContaining({ conversation: "b" }));
  });

  it("shows three, then all, and reads last words only for the rows on show", async () => {
    fx.list.mockResolvedValue([1, 2, 3, 4, 5].map((n) => conv(`c${n}`, `c${n}`, n * HOUR)));
    await show();
    expect(rows()).toHaveLength(3);
    expect(fx.history).toHaveBeenCalledTimes(3);
    await press(/^Show all \(5\)$/);
    expect(rows()).toHaveLength(5);
    expect(fx.history).toHaveBeenCalledTimes(5);
  });

  it("starts a channel for this project from Messages", async () => {
    await show();
    expect(root.textContent).toContain("You are in no conversation about this project yet.");
    await press(/^New channel in Launch$/);
    expect(fx.go).toHaveBeenCalledWith("messages", expect.objectContaining({ channel: "p1" }));
  });

  it("offers no channel to somebody who may only read, and is not there while they are in none", async () => {
    fx.role = "guest";
    await show();
    expect(root.textContent).toBe("");
    fx.list.mockResolvedValue([conv("a", "launch-day", HOUR)]);
    render(null, root);
    await show();
    expect(rows()).toHaveLength(1);
    expect(root.textContent).not.toContain("New channel");
  });

  it("is read again when somebody writes, and not for a direct message", async () => {
    fx.list.mockResolvedValue([conv("a", "launch-day", HOUR)]);
    await show();
    await say({ kind: "dm" });
    expect(fx.list).toHaveBeenCalledTimes(1);
    fx.list.mockResolvedValue([conv("a", "launch-day", 0, { head: 3, mine: [{ address: "user:me", readSeq: 2, unread: 1 }] })]);
    await say();
    expect(fx.list).toHaveBeenCalledTimes(2);
    expect(rows()[0]).toMatch(/^Channel: launch-day, 1 unread\. Ben: Last of a/);
  });

  it("reads the last words again when they are corrected or taken back, and no other message's", async () => {
    fx.list.mockResolvedValue([conv("a", "launch-day", HOUR), conv("b", "press", 2 * HOUR)]);
    await show();
    const changed = async (id: string, seq: number, account = "acct") => { for (const f of [...fx.on.get("portal.event") ?? []]) f({ action: "message.changed", account, orgId: "org_1", targetId: id, detail: { conversation: id, message: "m", seq } }); await settle(); };
    fx.history.mockClear();
    fx.history.mockImplementation(async (id: string, after: number) => [{ id: `m-${id}`, conversation: id, seq: after + 1, from: "user:ben", body: "This message was taken back.", at: 1 }]);
    await changed("a", 1);
    await changed("a", 2, "other");
    expect(fx.history).not.toHaveBeenCalled();
    await changed("a", 2);
    expect(fx.history.mock.calls).toEqual([["a", 1]]);
    expect(rows().map((r) => r?.split(". ")[1])).toEqual(["Ben: This message was taken back.", "Ben: Last of b"]);
  });

  it("says when it could not be checked, and tries again", async () => {
    fx.list.mockRejectedValue(new MiniApiError("internal", "no"));
    await show();
    expect(root.textContent).toContain("This could not be checked.");
    expect(root.textContent).not.toContain("New channel");
    fx.list.mockResolvedValue([conv("a", "launch-day", HOUR)]);
    await press(/^Try again$/);
    expect(rows()).toHaveLength(1);
  });

  it("is not there where messages are not to be had", async () => {
    fx.list.mockRejectedValue(new MiniApiError("not_found", "no such route"));
    await show();
    expect(root.textContent).toBe("");
    render(null, root);
    fx.none = true;
    await show();
    expect(root.textContent).toBe("");
  });
});
