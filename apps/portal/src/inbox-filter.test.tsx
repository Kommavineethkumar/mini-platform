// @vitest-environment happy-dom
// NTF-11: Needs you labels each inbox row (Mention, Handed to you, Review, From your bots), filters by kind with unread counts,
// and announces a mention that arrives while it is open ("Marcus Lee mentioned you in #atlas-release"), with Open.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { applyFilter, filterCounts, inboxKind, mentionToast, newMentions, visibleFilters } from "./inboxFilter";
import { CollaborationInbox } from "./sections/CollaborationInbox";
import { SessionProvider, type Session } from "./session";
import { setAccount } from "./portal";
import { ToastHost } from "./kitx";

const world = vi.hoisted(() => ({ request: vi.fn(), openBoard: vi.fn(), listeners: new Map<string, Set<(event: unknown) => void>>() }));
vi.mock("./host", async (original) => ({ ...await original<typeof import("./host")>(), mini: { portal: { request: world.request } } }));
vi.mock("@mini/sdk", async (original) => ({ ...await original<typeof import("@mini/sdk")>(), mini: {
  on(type: string, listener: (event: unknown) => void) {
    const handlers = world.listeners.get(type) ?? new Set();
    handlers.add(listener);
    world.listeners.set(type, handlers);
    return () => { handlers.delete(listener); };
  },
} }));
vi.mock("./sections/Projects", () => ({ openBoard: world.openBoard }));
vi.mock("./sections/BlockedEscalation", () => ({ BlockedEscalation: () => null }));

const base = { body: "b", sender: "Marcus Lee", workspaceId: "w", projectId: "p", createdAt: 1, readAt: null };
const mention = (id: string, title = "#atlas-release", o: Partial<OrgNotification> = {}) =>
  ({ ...base, id, title, kind: "message", conversationId: "c1", messageId: `m-${id}`, ...o }) as OrgNotification;
const handoff = (id: string) => ({ ...base, id, title: "Review the Atlas launch checklist", kind: "task_assigned", taskId: "t1", assignee: "user:dana" }) as unknown as OrgNotification;
const review = (id: string) => ({ ...base, id, title: "Deploy", kind: "review_requested", taskId: "t2" }) as OrgNotification;

describe("inbox kinds", () => {
  it("names each kind of row", () => {
    expect(inboxKind(mention("a"))).toBe("mention");
    expect(inboxKind({ kind: "task" })).toBe("mention");
    expect(inboxKind(handoff("b"))).toBe("handoff");
    expect(inboxKind(review("c"))).toBe("review");
    expect(inboxKind({ kind: "assigned_plan_revision_ready" })).toBe("review");
    expect(inboxKind({ kind: "task_work" })).toBe("work");
  });
  it("counts unread rows per kind and offers chips only when there is more than one kind", () => {
    const rows = [mention("a"), mention("b", "x", { readAt: 5 }), handoff("c")];
    expect(filterCounts(rows)).toEqual({ all: 2, mention: 1, handoff: 1, review: 0, work: 0 });
    expect(visibleFilters(rows)).toEqual(["all", "mention", "handoff"]);
    expect(visibleFilters([mention("a"), mention("b")])).toEqual([]);
    expect(applyFilter(rows, "handoff").map((r) => r.id)).toEqual(["c"]);
    expect(applyFilter(rows, "all")).toHaveLength(3);
  });
  it("announces only unread mentions that are new since the last read, never on the first", () => {
    expect(newMentions(null, [mention("a")])).toEqual([]);
    const seen = new Set(["a"]);
    expect(newMentions(seen, [mention("a"), mention("b"), mention("c", "x", { readAt: 1 }), handoff("d")]).map((r) => r.id)).toEqual(["b"]);
    expect(mentionToast(mention("a"))).toBe("Marcus Lee mentioned you in #atlas-release");
    expect(mentionToast({ sender: "Marcus Lee", title: null })).toBe("Marcus Lee mentioned you");
  });
});

let root: HTMLElement;
const go = vi.fn();
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => {
  await act(async () => {
    setAccount("alpha");
    const organization = { id: "one", name: "one", role: "member", workspaces: [] };
    const noop = async () => {};
    const session: Session = {
      account: "alpha", org: organization, me: { user: { id: "dana", email: "d@example.test", name: "Dana" }, orgs: [organization] },
      role: "member", isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "fixture.invalid", people: [],
      nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
      nav: { section: "home", params: {} }, go, switchOrg: () => {}, reloadMe: noop, reloadOrg: noop,
      reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
    };
    render(h("div", null, h(SessionProvider, { session, children: h(CollaborationInbox, {}) }), h(ToastHost, null)), root);
  });
  await flush();
};
const buttons = () => [...root.querySelectorAll("button")];

beforeEach(() => { world.request.mockReset(); world.openBoard.mockClear(); go.mockClear(); world.listeners.clear(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("the inbox", () => {
  it("labels rows and filters them by kind", async () => {
    world.request.mockResolvedValue({ notifications: [mention("a"), handoff("b")] });
    await mount();
    const rows = () => [...root.querySelectorAll(".portal-row")].map((r) => r.textContent ?? "");
    expect(rows()[0]).toContain("Mention");
    expect(rows()[1]).toContain("Handed to you");
    const chip = (name: string) => { const b = buttons().find((x) => x.textContent?.startsWith(name)); if (!b) throw new Error(`no chip ${name}`); return b; };
    expect(chip("All")).toBeTruthy();
    act(() => chip("Handed to you").click());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Review the Atlas launch checklist");
    act(() => chip("All").click());
    expect(rows()).toHaveLength(2);
  });

  it("shows five rows first, then Show all (N) and Show fewer", async () => {
    world.request.mockResolvedValue({ notifications: Array.from({ length: 7 }, (_, i) => mention(`n${i}`)) });
    await mount();
    const rows = () => root.querySelectorAll(".pt-need");
    expect(rows()).toHaveLength(5);
    console.log(JSON.stringify(buttons().map((b) => b.textContent)));
    const more = buttons().find((b) => b.textContent === "Show all (7)");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    act(() => more?.click());
    expect(rows()).toHaveLength(7);
    expect(buttons().find((b) => b.textContent === "Show fewer")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("announces a mention that arrives while open, and Open goes to its message", async () => {
    world.request.mockResolvedValue({ notifications: [mention("a", "#platform")] });
    await mount();
    const toasts = () => root.querySelector("[aria-live]")?.textContent ?? "";
    expect(toasts()).toBe("");
    world.request.mockImplementation((_a, method) => method === "POST" ? {} : { notifications: [mention("b"), mention("a", "#platform")] });
    vi.useFakeTimers();
    try {
      act(() => { for (const f of world.listeners.get("portal.event") ?? []) f({ action: "message.created", account: "alpha", orgId: "one" }); });
      await act(async () => { vi.advanceTimersByTime(450); });
    } finally { vi.useRealTimers(); }
    await flush();
    expect(toasts()).toContain("Marcus Lee mentioned you in #atlas-release");
    expect(toasts()).not.toContain("#platform");
    const open = [...root.querySelectorAll("[aria-live] button")].find((b) => b.textContent === "Open") as HTMLButtonElement;
    act(() => open.click());
    expect(go).toHaveBeenCalledWith("messages", { conversation: "c1", message: "m-b" });
  });
});
