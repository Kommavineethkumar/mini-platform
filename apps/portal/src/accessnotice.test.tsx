// @vitest-environment happy-dom
// PTL-23: a project this person lost sits as a "Harbor · You lost access · Removed" row; opening it says who removed them
// and when, with "Request access again" and "Dismiss"; once dismissed it is gone from the list.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessNotices, NoticeCard, NoticeRow } from "./sections/AccessNotices";
import { lostMatching } from "./sections/Projects";
import { ToastHost } from "./kitx";
import { noticeHeadline, noticeRequested } from "./projectaccess";
import { setAccount } from "./portal";
import type { AccessNotice } from "./types";

const state = vi.hoisted(() => ({ notices: [] as any[], calls: [] as string[] }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  accessNotices: async () => state.notices,
  requestNoticeAccess: async (n: any) => {
    state.calls.push(`request ${n.scopeKind} ${n.scopeId}`);
    state.notices = state.notices.map((x) => (x.scopeId === n.scopeId ? { ...x, request: { id: "par1", status: "pending", createdAt: 1 } } : x));
    return { id: "par1" };
  },
  withdrawNoticeAccess: async (n: any, id: string) => {
    state.calls.push(`withdraw ${n.scopeId} ${id}`);
    state.notices = state.notices.map((x) => (x.scopeId === n.scopeId ? { ...x, request: null } : x));
  },
  dismissAccessNotice: async (id: string) => { state.calls.push(`dismiss ${id}`); state.notices = state.notices.filter((x) => x.id !== id); },
}));

const AT = new Date(2025, 11, 2, 16, 20).getTime();
const notice = (scopeKind: string, o: Partial<AccessNotice> = {}) => ({
  id: "n1", orgId: "acme", scopeKind, scopeId: "p_harbor", scopeName: "Harbor", message: "Priya Nair removed you from Harbor.",
  removedBy: { id: "u_p", name: "Priya Nair", email: "p@x.test" }, via: "members", at: AT, request: null, ...o,
}) as unknown as AccessNotice;

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
beforeEach(() => { state.notices = []; state.calls = []; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

it("words the notice as the vision does: who, where and when", () => {
  const n = notice("project");
  const line = noticeHeadline(n);
  expect(line.startsWith("Priya Nair removed you from Harbor on ")).toBe(true);
  expect(line).toContain(new Date(AT).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
  expect(line.endsWith(".")).toBe(true);
  expect(noticeHeadline(notice("project", { removedBy: null, via: "access_review" } as Partial<AccessNotice>))).toMatch(/^An administrator removed you from Harbor in an access review on /);
  expect(noticeHeadline(notice("project", { at: 0 }))).toBe("Priya Nair removed you from Harbor.");
  expect(noticeRequested(notice("project", { request: { id: "r", status: "pending", createdAt: 1 } }))).toBe(true);
  expect(noticeRequested(notice("project"))).toBe(false);
});

it("shows the opened notice with Removed, the kind, and who removed you", () => {
  act(() => render(h(NoticeCard, { n: notice("project") }), root));
  expect(root.textContent).toContain("Harbor");
  expect(root.textContent).toContain("Removed");
  expect(root.textContent).toContain("Project · You lost access");
  expect(root.textContent).toContain("Removed by Priya Nair");
  expect(button("Request access again"), "no actions without a way to refresh").toBeUndefined();
});

it("says Workspace for a lost workspace", () => {
  act(() => render(h(NoticeCard, { n: notice("workspace") }), root));
  expect(root.textContent).toContain("Workspace · You lost access");
});

it("is a row that opens to the notice and its two actions", () => {
  act(() => render(h(NoticeRow, { n: notice("project"), onChanged: () => {} }), root));
  const row = root.querySelector("button, [role=button], a") as HTMLElement;
  expect(row.textContent).toContain("Harbor");
  expect(row.textContent).toContain("You lost access");
  expect(row.textContent).toContain("Removed");
  expect(button("Dismiss")).toBeUndefined();
  act(() => row.click());
  expect(root.textContent).toMatch(/Priya Nair removed you from Harbor on /);
  expect(button("Request access again")).toBeTruthy();
  expect(button("Dismiss")).toBeTruthy();
});

it("asks to be let back in, shows it was sent after a reload, and can take it back", async () => {
  state.notices = [notice("project")];
  act(() => render(h("div", null, h(AccessNotices, null), h(ToastHost, null)), root));
  await flush();
  act(() => (root.querySelector("ul button") as HTMLElement).click());
  await act(async () => { button("Request access again")!.click(); });
  await flush();
  expect(state.calls).toEqual(["request project p_harbor"]);
  expect(root.textContent).toContain("Request sent");
  expect(button("Request access again")).toBeUndefined();
  await act(async () => { button("Withdraw request")!.click(); });
  await flush();
  expect(state.calls[1]).toBe("withdraw p_harbor par1");
  expect(button("Request access again")).toBeTruthy();
});

it("dismisses the notice, which then is gone from the list", async () => {
  state.notices = [notice("project"), notice("workspace", { id: "n2", scopeId: "ws_o", scopeName: "Ops" })];
  act(() => render(h("div", null, h(AccessNotices, null), h(ToastHost, null)), root));
  await flush();
  expect(root.querySelectorAll("ul > li")).toHaveLength(2);
  act(() => (root.querySelector("ul button") as HTMLElement).click());
  await act(async () => { button("Dismiss")!.click(); });
  await flush();
  expect(state.calls).toEqual(["dismiss n1"]);
  expect(root.textContent).toContain("Harbor is gone from your list");
  expect([...root.querySelectorAll("ul > li")].map((li) => li.textContent)).toEqual([expect.stringContaining("Ops")]);
});

it("filters lost rows by the project search", () => {
  const list = [notice("project"), notice("project", { id: "n2", scopeName: "Atlas" })];
  expect(lostMatching(list, "").map((n) => n.scopeName)).toEqual(["Harbor", "Atlas"]);
  expect(lostMatching(list, " harb ").map((n) => n.scopeName)).toEqual(["Harbor"]);
});

it("sends only the first action when Request and Dismiss are clicked before the notice repaints", async () => {
  state.notices = [notice("project")];
  const changed = vi.fn();
  await act(() => render(h(NoticeCard, { n: state.notices[0], onChanged: changed }), root));
  const request = button("Request access again");
  const dismiss = button("Dismiss");
  if (!request || !dismiss) throw new Error("Missing access notice controls");
  await act(async () => { request.click(); request.click(); dismiss.click(); });
  expect(state.calls).toEqual(["request project p_harbor"]);
  expect(changed).toHaveBeenCalledTimes(1);
});

it.each(["Request access again", "Dismiss", "Withdraw request"])(
  "does not run the old %s action after switching Portal accounts", async label => {
    const changed = vi.fn();
    const n = notice("project", label === "Withdraw request" ? { request: { id: "old-request", status: "pending", createdAt: 1 } } : {});
    setAccount("original-account");
    try {
      await act(() => render(h(NoticeCard, { n, onChanged: changed }), root));
      const action = button(label);
      if (!action) throw new Error("Missing original access notice action");
      await act(async () => { setAccount("different-account"); action.click(); });
      expect(state.calls).toEqual([]);
      expect(changed).not.toHaveBeenCalled();
    } finally {
      setAccount("");
    }
  },
);
