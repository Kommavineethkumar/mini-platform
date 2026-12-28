// @vitest-environment happy-dom
// NTF-11: Needs you labels each inbox row (Mention, Handed to you, Review, From your bots), filters by kind with unread counts,
// and announces a mention that arrives while it is open ("Marcus Lee mentioned you in #atlas-release"), with Open.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { applyFilter, filterCounts, inboxKind, mentionToast, newMentions, rowWords, visibleFilters } from "./inboxFilter";
import { CollaborationInbox } from "./sections/CollaborationInbox";
import { SessionProvider, type Session } from "./session";
import { setAccount } from "./portal";
import { ToastHost } from "./kitx";

const world = vi.hoisted(() => ({ request: vi.fn(), openBoard: vi.fn(), listeners: new Map<string, Set<(event: unknown) => void>>() }));
/** What the inbox itself asked the Portal for: the rounds of shared documents are read beside it (docNeeds.ts). */
const inboxCalls = () => world.request.mock.calls.filter(([, , path]) => !String(path).includes("/collab/"));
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
    expect(mentionToast({ ...mention("r"), why: "reply" })).toBe("Marcus Lee replied to you in #atlas-release");
    expect(mentionToast({ ...mention("d"), title: null, why: "direct" })).toBe("Marcus Lee sent you a message");
    expect(mentionToast(mention("e", "comments:dev.mini.notes:Plans/q3.md"))).toBe("Marcus Lee mentioned you in a discussion in Notes");
    expect(mentionToast(mention("f", "canvas:room-1"))).toBe("Marcus Lee mentioned you in the canvas chat");
  });
});

let root: HTMLElement;
const go = vi.fn();
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = async (workspaces: Session["org"]["workspaces"] = []) => {
  await act(async () => {
    setAccount("alpha");
    const organization = { id: "one", name: "one", role: "member", workspaces };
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

  it("keeps the selected Mentions filter and focus when a new inbox page has no matching rows", async () => {
    const first = mention("earlier", "#atlas", { readAt: 3 });
    const rest = Array.from({ length: 100 }, (_, i) => ({ ...handoff(`task-notice-${i}`), taskId: `task-${i}`, createdAt: 1000 + i }));
    const restored = mention("newer", "#atlas", { readAt: 3, createdAt: 2000 });
    world.request.mockResolvedValueOnce({ notifications: [first, ...rest.slice(1)] });
    await mount();
    const matching = buttons().find(b => b.textContent === "Mentions");
    if (!matching) throw new Error("Missing Mentions filter");
    matching.focus();
    act(() => matching.click());
    const visible = () => [...root.querySelectorAll(".pt-need")];
    const refresh = async () => {
      vi.useFakeTimers();
      try {
        act(() => {
          for (const f of world.listeners.get("portal.event") ?? []) f({ action: "message.created", account: "alpha", orgId: "one" });
        });
        await act(async () => { vi.advanceTimersByTime(450); });
      } finally { vi.useRealTimers(); }
      await flush();
    };
    expect(visible()).toHaveLength(1);
    world.request.mockResolvedValueOnce({ notifications: rest });
    await refresh();
    expect(matching.isConnected).toBe(true);
    expect(matching.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(matching);
    expect(visible()).toHaveLength(0);
    expect(root.textContent).toContain("No items match this filter in the current list.");
    const all = buttons().find(b => b.textContent?.startsWith("All"));
    if (!all) throw new Error("Missing All");
    all.focus();
    act(() => all.click());
    expect(document.activeElement).toBe(all);
    expect(visible()).toHaveLength(5);
    matching.focus();
    act(() => matching.click());
    expect(visible()).toHaveLength(0);
    world.request.mockRejectedValueOnce(new Error("Synthetic inbox unavailable"));
    await refresh();
    expect(root.textContent).not.toContain("No items match this filter in the current list.");
    expect(matching.getAttribute("aria-pressed")).toBe("true");
    world.request.mockResolvedValueOnce({ notifications: [restored, ...rest.slice(0, 99)] });
    await refresh();
    expect(visible()).toHaveLength(1);
    expect(document.activeElement).toBe(matching);
    expect(go).not.toHaveBeenCalled();
    expect(inboxCalls()).toEqual(Array.from({ length: 4 }, () => ["alpha", "GET", "/orgs/one/notifications", undefined]));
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

  it("continues keyboard reading at the exact first revealed message without opening it", async () => {
    const need = <T extends Element,>(element: T | null | undefined, label: string): T => {
      if (!element) throw new Error(`Missing ${label}`);
      return element;
    };
    world.request.mockResolvedValue({ notifications: [...Array.from({ length: 7 }, (_, i) =>
      mention(`n${i}`, "#same-title", { readAt: 1, body: `Exact fixture mention ${i}`, createdAt: 10 - i })),
    { ...handoff("other-kind"), readAt: 1 }] });
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount();
      const filter = need(buttons().find(b => b.textContent === "Mentions"), "Mentions filter");
      act(() => filter.click());
      const expand = need(buttons().find(b => b.textContent === "Show all (7)"), "Show all");
      expand.focus();
      act(() => expand.click());
      const firstNew = need([...root.querySelectorAll(".pt-need")].at(5), "sixth visible row");
      expect(firstNew.textContent).toContain("Exact fixture mention 5");
      expect(document.activeElement).toBe(firstNew);
      expect(go).not.toHaveBeenCalled();
      expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
      const open = need(firstNew.querySelector("button"), "existing Open action");
      act(() => open.click());
      expect(go).toHaveBeenCalledExactlyOnceWith("messages", { conversation: "c1", message: "m-n5" });
      expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
    } finally { foreground.mockRestore(); }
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

it("shows which workspace has a mentioned project before choosing between identical channel titles", async () => {
  world.request.mockResolvedValue({ notifications: [
    mention("one", "#design", { body: "Could you review this?", readAt: 3, conversationId: "design-one", workspaceId: "w-one", projectId: "p-one" }),
    mention("two", "#design", { body: "Could you review this?", readAt: 3, conversationId: "design-two", workspaceId: "w-two", projectId: "p-two" }),
  ] });
  await mount([
    { id: "alpha/w-one", name: "Studio", role: "member", projects: [{ id: "alpha/p-one", name: "Roadmap", role: "member" }] },
    { id: "alpha/w-two", name: "Field team", role: "member", projects: [{ id: "alpha/p-two", name: "Roadmap", role: "member" }] },
  ]);
  const rows = [...root.querySelectorAll(".pt-need")];
  expect(rows).toHaveLength(2);
  const action = (index: number) => {
    const control = rows[index]?.querySelector("button");
    if (!control) throw new Error("Mention row is missing its action");
    return control;
  };
  expect(action(0).textContent).toBe("Open message");
  expect(action(1).textContent).toBe("Open message");
  await act(() => action(0).click());
  await act(() => action(1).click());
  expect(go.mock.calls).toEqual([
    ["messages", { conversation: "design-one", message: "m-one" }],
    ["messages", { conversation: "design-two", message: "m-two" }],
  ]);
  expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
  expect(rows[0]?.textContent).toContain("Studio › Roadmap");
  expect(rows[1]?.textContent).toContain("Field team › Roadmap");
  const description = (index: number) => document.getElementById(action(index).getAttribute("aria-describedby") ?? "")?.textContent;
  expect(description(0)).toBe("Studio › Roadmap");
  expect(description(1)).toBe("Field team › Roadmap");

});

it("uses only exact workspace and project labels from the current authorized tree", async () => {
  world.request.mockResolvedValue({ notifications: [
    mention("workspace", "#workspace", { workspaceId: "w-one", projectId: null }),
    mention("another-project", "#moved", { workspaceId: "w-one", projectId: "p-two" }),
    mention("unknown-workspace", "#unknown", { workspaceId: "w-other", projectId: "p-two" }),
    mention("org", "#org", { workspaceId: null, projectId: null }),
  ] });
  await mount([
    { id: "w-one", name: "Studio", role: "member", projects: [{ id: "p-one", name: "Roadmap", role: "member" }] },
    { id: "alpha/w-two", name: "Field team", role: "member", projects: [{ id: "alpha/p-two", name: "Roadmap", role: "member" }] },
  ]);
  const rows = [...root.querySelectorAll(".pt-need")];
  expect(rows).toHaveLength(4);
  expect(rows[0]?.querySelector(".pt-need-due")?.textContent).toBe("Studio");
  const open = (row?: Element) => row?.querySelector('button[aria-label^="Open message"]');
  expect(open(rows[0])?.getAttribute("aria-describedby")).toBe(rows[0]?.querySelector(".pt-need-due")?.id);
  expect(rows.slice(1).every(row => !row.querySelector(".pt-need-due") && open(row)?.hasAttribute("aria-describedby") === false)).toBe(true);
  expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
  expect(go).not.toHaveBeenCalled();
});

it("leaves ambiguous destination labels off existing message notices", async () => {
  const project = { id: "p-one", name: "Roadmap", role: "member" };
  world.request.mockResolvedValue({ notifications: [
    mention("duplicate-id", "#work", { workspaceId: "w-one", projectId: null }),
    mention("duplicate-name", "#plan", { workspaceId: "w-two", projectId: null }),
    mention("duplicate-project", "#design", { workspaceId: "w-four", projectId: "p-one" }),
  ] });
  await mount([
    { id: "w-one", name: "First", role: "member", projects: [] },
    { id: "alpha/w-one", name: "Second", role: "member", projects: [] },
    { id: "w-two", name: "Studio", role: "member", projects: [] },
    { id: "w-three", name: "Studio", role: "member", projects: [] },
    { id: "w-four", name: "Field team", role: "member", projects: [project, { ...project, id: "p-two" }] },
  ]);
  expect(root.querySelectorAll(".pt-need")).toHaveLength(3);
  expect(root.querySelector(".pt-need .pt-need-due, .pt-need button[aria-describedby]")).toBeNull();
  expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
});

it("reuses complete distinct workspace short names in mention labels", async () => {
  world.request.mockResolvedValue({ notifications: [
    mention("first", "#design", { workspaceId: "w-first", projectId: null }),
    mention("second", "#design", { workspaceId: "w-second", projectId: null }),
  ] });
  await mount([
    { id: "w-first", name: "Studio", slug: "studio-west", role: "member", projects: [] },
    { id: "w-second", name: "Studio", slug: "studio-east", role: "member", projects: [] },
  ]);
  expect([...root.querySelectorAll(".pt-need .pt-need-due")].map(row => row.textContent)).toEqual(["Studio (studio-west)", "Studio (studio-east)"]);
  expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
});

it("names each message notice action by its visible sender and conversation without reading it", async () => {
  world.request.mockResolvedValue({ notifications: [
    mention("first", "#design", { sender: "Marcus Lee", body: "Body is not a control label", readAt: 3, createdAt: 8 }),
    mention("second", "#design", { sender: "Ada Lin", readAt: 3, createdAt: 7 }),
    mention("direct", "#unused", { sender: "Ada Lin", title: null, readAt: 3, createdAt: 6, workspaceId: null, projectId: null }),
    mention("fallback", "#support", { sender: "", readAt: 3, createdAt: 5, workspaceId: null, projectId: null }),
    { ...handoff("task"), readAt: 3 },
  ] });
  await mount([{ id: "alpha/w", name: "Studio", role: "member", projects: [{ id: "alpha/p", name: "Roadmap", role: "member" }] }]);
  const actions = [...root.querySelectorAll<HTMLButtonElement>(".pt-need button")];
  expect(actions.map(button => button.textContent)).toEqual(["Open message", "Open message", "Open message", "Open message", "Open in Board"]);
  expect(actions.map(button => button.getAttribute("aria-label"))).toEqual([
    "Open message from Marcus Lee in #design", "Open message from Ada Lin in #design",
    "Open message from Ada Lin", "Open message in #support", null,
  ]);
  expect(actions.slice(0, 4).map(button => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent)).toEqual([
    "Studio › Roadmap", "Studio › Roadmap", undefined, undefined,
  ]);
  expect(go).not.toHaveBeenCalled();
  expect(inboxCalls()).toEqual([["alpha", "GET", "/orgs/one/notifications", undefined]]);
});

describe("what a row says somebody wrote", () => {
  const said = (body: string, question?: true) => rowWords({ kind: "message", ...(question ? { question } : {}) }, body, "asha");
  it("leaves out the people it starts with when the reader is one of them: the row says that they were mentioned", () => {
    expect(said("@{user:asha} the photo is in the folder now.").text).toBe("The photo is in the folder now.");
    expect(said("@{user:cal} @{user:asha}, can you both look?").text).toBe("Can you both look?");
  });
  it("keeps the words as they were written otherwise", () => {
    expect(said("@{user:cal} has the keys").text).toBe("@{user:cal} has the keys");
    expect(said("ask @{user:asha} about it").text).toBe("ask @{user:asha} about it");
    expect(said("@{user:asha}").text).toBe("@{user:asha}");
  });
  it("sets the answers of a question apart, and never those of a list somebody typed", () => {
    expect(said("@{user:asha} Which green?\n1. Moss\n2. Sea glass", true)).toEqual({ text: "Which green?", answers: ["Moss", "Sea glass"] });
    expect(said("Which green?\n1. Moss\n2. Sea glass")).toEqual({ text: "Which green?\n1. Moss\n2. Sea glass", answers: [] });
  });
});
