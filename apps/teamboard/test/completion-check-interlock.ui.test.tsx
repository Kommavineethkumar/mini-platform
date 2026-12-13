// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Board } from "../src/Board";

const mocks = vi.hoisted(() => ({ read: vi.fn(), clear: vi.fn(), receipt: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toastError() {} },
  on: () => () => {}, activeInterval: () => () => {},
} }));
vi.mock("../src/api", () => ({
  whoAmI: async () => ({ id: "reviewer", name: "Reviewer" }),
  apiFor: () => ({
    board: async () => ({
      board: { id: "b", workspaceId: "ws", projectId: "prj", onboarded: true, columns: [{ id: "todo", name: "To do" }] },
      tasks: [], people: [], can: { write: true },
    }),
    milestones: async () => [], readCompletionReceipt: mocks.receipt,
  }),
}));
vi.mock("../src/completionPending", () => ({ completionPending: () => ({ list: mocks.read, clear: mocks.clear }) }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

it("does not forget the only local completion check or read it twice while its readback is pending", async () => {
  const entry = { taskId: "task", taskRevision: "task-rev", workflowRevision: "flow-rev", destination: "done", generation: "1" };
  let entries = [entry];
  let refuse: (error: Error) => void = () => { throw new Error("Fixture read did not start"); };
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  mocks.read.mockImplementation(async () => entries);
  mocks.clear.mockImplementation(async () => { entries = []; return true; });
  mocks.receipt.mockReturnValue(held);
  const root = document.createElement("div");
  document.body.append(root);
  const control = (text: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === text);
  try {
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" }} />, root));
    await vi.waitFor(() => expect(control("Check Portal")).toBeDefined());
    const check = control("Check Portal");
    const forget = control("Forget local check");
    if (!check || !forget) throw new Error("Missing pending completion actions");
    await act(() => { check.click(); forget.click(); check.click(); });
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.receipt).toHaveBeenCalledExactlyOnceWith("task", "task-rev", "flow-rev");
    expect(forget.disabled).toBe(true);
    await act(async () => { refuse(new Error("Fixture still offline")); await held.catch(() => {}); });
    expect(control("Check Portal")).toBeDefined();
    await vi.waitFor(() => expect(control("Forget local check")?.disabled).toBe(false));
    const retryForget = control("Forget local check");
    if (!retryForget) throw new Error("Missing current Forget button");
    await act(async () => retryForget.click());
    expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(entry);
    await vi.waitFor(() => expect(control("Check Portal")).toBeUndefined());
  } finally {
    refuse(new Error("Fixture released"));
    await held.catch(() => {});
    await act(() => render(null, root));
    root.remove();
    vi.resetAllMocks();
  }
});

it("retries unreadable local completion checks without touching Portal or rewriting the marker", async () => {
  const entry = { taskId: "task", taskRevision: "task-rev", workflowRevision: "flow-rev", destination: "done", generation: "1" };
  let finish!: (entries: typeof entry[]) => void;
  mocks.read.mockRejectedValueOnce(new Error("Private storage unavailable"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" }} />, root));
    const control = (text: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === text);
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not read the saved completion checks."));
    expect(control("Check Portal")).toBeUndefined();
    const retry = control("Retry saved completion checks");
    expect(retry?.disabled).toBe(false);
    await act(() => { retry?.click(); retry?.click(); });
    expect(mocks.read).toHaveBeenCalledTimes(2);
    await act(async () => finish([entry]));
    await vi.waitFor(() => expect(control("Check Portal")).toBeDefined());
    expect(mocks.receipt).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.resetAllMocks();
  }
});
