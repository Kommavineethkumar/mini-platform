// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MyTask } from "../src/core";

const fixture = vi.hoisted(() => ({ read: vi.fn(), sidebar: vi.fn(), board: vi.fn(async () => ({ can: { write: false } })) }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle() {} },
} }));
vi.mock("../src/api", () => ({
  apiFor: (ctx: { account: string }) => ({ board: fixture.board, orgTasks: () => fixture.read(ctx.account) }),
  whoAmI: async () => ({ id: "usr_fixture" }),
}));
vi.mock("../src/sidebar", () => ({ publishSidebar: fixture.sidebar, onSidebarActivate: () => () => {} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
import { MyTasks } from "../src/MyTasks";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); fixture.read.mockReset(); fixture.sidebar.mockReset(); });
const renderPanel = (account: string) => act(async () => {
  document.body.append(root);
  render(<MyTasks key={account} ctx={{ account, org: "fixture-org", workspace: "fixture-workspace" }} />, root);
});
const tasks = (title: string) => [{
  id: title, title, workspaceId: "fixture-workspace", done: false, createdAt: 100, columnName: "To Do",
  scope: { workspace: { name: "Fixture workspace" } },
}] as MyTask[];
const listText = () => root.querySelector(".mine-title")?.textContent;
const refresh = () => act(() => root.querySelector<HTMLButtonElement>('[aria-label="Refresh my tasks"]')!.click());

it("keeps the newest assigned-task refresh on screen and in the sidebar", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(tasks("New task list"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await refresh();
  await vi.waitFor(() => expect(listText()).toBe("New task list"));
  await act(async () => release(tasks("Old task list")));
  expect(listText()).toBe("New task list");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["New task list"]);
});

it("does not publish a task refresh after leaving the account", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(tasks("New account task"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await renderPanel("b");
  await vi.waitFor(() => expect(listText()).toBe("New account task"));
  await act(async () => release(tasks("Previous account task")));
  expect(listText()).toBe("New account task");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["New account task"]);
});

it("can recover when a background refresh fails before the first task list loads", async () => {
  let release!: (rows: MyTask[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockRejectedValueOnce(new Error("Could not refresh assigned tasks"))
    .mockResolvedValueOnce(tasks("Recovered task list"));
  await renderPanel("a");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not refresh assigned tasks"));
  await act(async () => release(tasks("Outdated first response")));
  expect(listText()).toBeUndefined();
  await refresh();
  await vi.waitFor(() => expect(listText()).toBe("Recovered task list"));
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["Recovered task list"]);
});

it("labels previously loaded tasks as last confirmed on a failed background refresh", async () => {
  fixture.read.mockResolvedValueOnce(tasks("Last confirmed task"))
    .mockRejectedValueOnce(new Error("Could not refresh assigned tasks"))
    .mockResolvedValueOnce(tasks("Current task"));
  await renderPanel("a");
  await vi.waitFor(() => expect(listText()).toBe("Last confirmed task"));
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Showing your last confirmed tasks."));
  expect(root.textContent).toContain("Could not refresh assigned tasks");
  expect(listText()).toBe("Last confirmed task");
  expect(fixture.sidebar).toHaveBeenCalledTimes(1);
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again")!;
  await act(() => { retry.click(); });
  await vi.waitFor(() => expect(listText()).toBe("Current task"));
  expect(root.textContent).not.toContain("Showing your last confirmed tasks.");
  expect(fixture.sidebar.mock.calls.map(([rows]) => rows[0].title)).toEqual(["Last confirmed task", "Current task"]);
});
