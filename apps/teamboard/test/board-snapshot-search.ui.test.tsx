// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { Task } from "../src/core";

const request = vi.hoisted(() => vi.fn());
const place = vi.hoisted(() => ({ role: "" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {} },
  on: () => () => {}, activeInterval: () => () => {}, portal: { request },
  get collab() {
    return place.role ? { teamScope: () => ({ role: place.role, capabilities: { canWrite: false } }), onScope: () => () => {}, room: async () => { throw new Error("no room here"); } } : undefined;
  },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

it("reviews the current query before a large board's visible search has caught up", async () => {
  const tasks: Task[] = Array.from({ length: 100 }, (_, order) => ({
    id: `task-${order}`, title: order === 0 ? "Review release" : `Fixture task ${order}`,
    order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
    assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
    via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  }));
  request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns: [{ id: "todo", name: "To do" }], fields: [] },
      tasks, people: [], can: { write: true },
    };
    if (method === "POST" && path.endsWith("/snapshots")) return { snapshot: { id: "fixture" } };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  const root = document.createElement("div");
  document.body.append(root);
  const share = (scope: ParentNode) => [...scope.querySelectorAll("button")].find(el => el.textContent?.trim() === "Share snapshot");
  try {
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
    await vi.waitFor(() => expect(root.querySelector(".col")?.getAttribute("aria-label")).toBe("To do, 100 tasks"));
    const search = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
    // Share snapshot is a row in the board's More menu; open the menu first, then type and pick the row in one go.
    const more = root.querySelector<HTMLButtonElement>('[data-mini-region="toolbar"] button[aria-label="More"]');
    if (!search || !more) throw new Error("Missing board controls");
    await act(() => more.click());
    const openShare = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Board actions"] [role="menuitem"]')].find(el => el.textContent?.trim() === "Share snapshot");
    if (!openShare) throw new Error("Missing Share snapshot in More");
    await act(() => {
      search.value = "Review release";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      openShare.click();
    });
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) throw new Error("Missing snapshot review");
    expect(dialog.textContent).toContain("1 of 100 tasks");
    const submit = share(dialog);
    if (!submit) throw new Error("Missing snapshot submit");
    await act(() => submit.click());
    const sent = request.mock.calls.filter(c => c[1] === "POST" && String(c[2]).endsWith("/snapshots"));
    expect(sent).toHaveLength(1);
    const body = sent[0]?.[3] as { content?: string } | undefined;
    if (!body?.content) throw new Error("Missing snapshot payload");
    expect(JSON.parse(body.content)).toMatchObject({
      filter: { query: "Review release" }, counts: { shown: 1, total: 100 },
      tasks: [expect.objectContaining({ title: "Review release" })],
    });
  } finally {
    await act(() => render(null, root));
    root.remove();
    request.mockReset();
  }
});

it("offers Share snapshot to somebody who may only read the board, and not to a guest, whom the Portal takes none from", async () => {
  const answer = async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns: [{ id: "todo", name: "To do" }], fields: [] }, tasks: [{ id: "t1", title: "Review release", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 }], people: [], can: { write: false },
    };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  };
  for (const [role, offered] of [["viewer", true], ["guest", false]] as const) {
    place.role = role; request.mockImplementation(answer);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
      await vi.waitFor(() => expect(root.querySelector(".col")?.getAttribute("aria-label"), root.textContent ?? "").toBe("To do, 1 task"));
      await act(() => { root.querySelector<HTMLButtonElement>('[data-mini-region="toolbar"] button[aria-label="More"]')?.click(); });
      const rows = [...document.querySelectorAll('[role="menu"][aria-label="Board actions"] [role="menuitem"]')].map((el) => el.textContent?.trim());
      expect(rows.length, role).toBeGreaterThan(0);
      expect(rows.includes("Share snapshot"), role).toBe(offered);
    } finally {
      await act(() => render(null, root));
      root.remove();
      place.role = ""; request.mockReset();
    }
  }
});
