// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const test = vi.hoisted(() => ({
  create: vi.fn(), toast: vi.fn(), toastError: vi.fn(), request: vi.fn(),
  board: vi.fn(async () => ({ can: { write: true } })),
  orgTasks: vi.fn(async () => []),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activeInterval: () => () => {}, portal: { request: test.request }, ui: { toast: test.toast, toastError: test.toastError, setTitle() {} },
} }));
vi.mock("../src/api", async importOriginal => {
  if (process.env.MINI_MY_TASKS_PORTAL) return importOriginal();
  return {
    apiFor: () => ({ board: test.board, orgTasks: test.orgTasks, createTask: test.create }),
    whoAmI: async () => ({ id: "usr_fixture" }),
  };
});
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));

import { MyTasks } from "../src/MyTasks";

const root = document.createElement("div");
const ctx = { account: "a", org: "o", workspace: "w", project: "p" };
const created = (title: string) => ({ id: "created-fixture-task", title, assignee: "user:usr_fixture", workspaceId: "w", projectId: "p" });
beforeEach(() => { test.create.mockImplementation(async ({ title }) => created(title)); });
afterEach(() => {
  render(null, root); root.remove(); test.create.mockReset(); test.toast.mockReset(); test.toastError.mockReset();
});

async function mount(context = ctx) {
  document.body.append(root);
  await act(async () => { render(<MyTasks ctx={context} />, root); });
  await vi.waitFor(() => expect(root.querySelector("input")).not.toBeNull());
  return root.querySelector("input")!;
}
const inputText = (input: HTMLInputElement, text: string) => act(() => {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = (input: HTMLInputElement, options: KeyboardEventInit = {}) =>
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options }));

it("restores quick add on Refresh after the first permissions read fails", async () => {
  test.board.mockRejectedValueOnce(new Error("Permission lookup temporarily unavailable"));
  document.body.append(root);
  await act(async () => { render(<MyTasks ctx={ctx} />, root); });
  expect(root.querySelector("input")).toBeNull();
  const refresh = root.querySelector<HTMLButtonElement>('[aria-label="Refresh my tasks"]');
  if (!refresh) throw new Error("Expected My Tasks refresh");
  await act(async () => { refresh.click(); });
  await vi.waitFor(() => expect(root.querySelector("input")).not.toBeNull(), { timeout: 500 });
  const input = root.querySelector<HTMLInputElement>("input");
  expect(test.create).not.toHaveBeenCalled();
  if (!input) throw new Error("Expected quick add after successful refresh");
  await inputText(input, "Recovered fixture task");
  await act(async () => { enter(input); });
  expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: "Recovered fixture task", assignee: "user:usr_fixture" });
});

it.each(["active composition", "blurred composition", "ordinary draft"] as const)(
  "restores only settled My Tasks wording after Quick Add temporarily disappears: %s", async scenario => {
    const input = await mount();
    const settled = "Review the release checklist";
    const originalReads = test.board.mock.calls.length;
    await inputText(input, settled);
    if (scenario !== "ordinary draft") {
      await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
      await inputText(input, "途中");
      if (scenario === "blurred composition") {
        await act(() => { input.dispatchEvent(new FocusEvent("blur")); });
      }
      expect(input.value).toBe("途中");
    }
    if (scenario === "blurred composition") test.board.mockResolvedValueOnce({ can: { write: false } });
    else test.board.mockRejectedValueOnce(new Error("Synthetic permission read unavailable"));
    const refresh = root.querySelector<HTMLButtonElement>('[aria-label="Refresh my tasks"]');
    if (!refresh) throw new Error("Missing My Tasks refresh");
    await act(() => refresh.click());
    await vi.waitFor(() => expect(input.isConnected).toBe(false));
    expect(root.querySelector("input")).toBeNull();
    expect(test.create).not.toHaveBeenCalled();

    await act(() => refresh.click());
    await vi.waitFor(() => expect(root.querySelector("input")).not.toBeNull());
    const restored = root.querySelector<HTMLInputElement>("input");
    if (!restored) throw new Error("Missing reopened Quick Add input");
    expect(restored).not.toBe(input);
    expect.soft(restored.value).toBe(settled);
    if (scenario !== "ordinary draft") {
      await act(() => {
        input.value = "Late old composition";
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: false }));
        enter(input);
      });
    }
    expect(restored.value).toBe(settled);
    expect(test.create).not.toHaveBeenCalled();
    expect(test.board.mock.calls.length - originalReads).toBe(2);
  },
);

it("does not submit quick add during composition or key repeat", async () => {
  const input = await mount();
  await inputText(input, "候補");
  await act(() => { enter(input, { isComposing: true }); enter(input, { keyCode: 229 }); enter(input, { repeat: true }); });
  expect(test.create).not.toHaveBeenCalled();
  expect(input.value).toBe("候補");
  await act(async () => { enter(input); });
  expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: "候補", assignee: "user:usr_fixture" });
});

it("sends one exact task on two rapid Enter events and keeps the input on a refusal", async () => {
  const input = await mount();
  await inputText(input, "One reviewed task");
  input.focus();
  let refuse!: (error: Error) => void;
  test.create.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  await act(() => { enter(input); enter(input); });
  expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: "One reviewed task", assignee: "user:usr_fixture" });
  expect(document.activeElement).toBe(input);
  expect(input.readOnly).toBe(true);
  await act(async () => { refuse(new Error("Task creation was refused")); });
  await vi.waitFor(() => expect(test.toastError).toHaveBeenCalledWith("Task creation was refused"));
  expect(input.value).toBe("One reviewed task");
  expect(input.readOnly).toBe(false);
  await act(async () => { enter(input); });
  expect(test.create).toHaveBeenCalledTimes(2);
  expect(input.value).toBe("");
});

it("unlocks quick add after confirmed creation without waiting for the refreshed list", async () => {
  const input = await mount();
  await inputText(input, "First fixture task");
  let release!: (rows: []) => void;
  const oldRead = new Promise<[]>((yes) => { release = yes; });
  test.orgTasks.mockReturnValueOnce(oldRead);
  test.create.mockResolvedValueOnce(created("First fixture task"));
  try {
    await act(async () => { enter(input); });
    expect(test.create).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
    expect(input.readOnly).toBe(false);
    expect(test.toast).toHaveBeenCalledWith("Task added.");

    await inputText(input, "Next draft");
    await act(async () => { release([]); });
    expect(input.value).toBe("Next draft");
    expect(test.create).toHaveBeenCalledTimes(1);
  } finally { await act(async () => { release([]); }); }
});

it.skipIf(!process.env.MINI_MY_TASKS_PORTAL)("creates one self-assigned task against disposable Portal", async () => {
  const { MINI_MY_TASKS_PORTAL: url, MINI_MY_TASKS_TOKEN: token, MINI_MY_TASKS_ORG: org,
    MINI_MY_TASKS_WORKSPACE: workspace, MINI_MY_TASKS_PROJECT: project } = process.env;
  const base = new URL(url!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  expect(Boolean(token && org && workspace && project)).toBe(true);
  const taskPath = `projects/${project}/tasks`;
  const posts = () => test.request.mock.calls.filter(([, method]) => method === "POST");
  let send!: () => void;
  test.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    expect(account).toBe("fixture");
    if (method === "POST" && path === taskPath) await new Promise<void>(resolve => { send = resolve; });
    else if (method !== "GET") throw new Error("Unexpected fixture write");
    const target = new URL(base.href.replace(/\/$/, "") + "/" + path);
    expect(target.origin).toBe(base.origin);
    const res = await fetch(target, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(3000),
    });
    expect(res.ok, `${method} ${path} returned ${res.status}`).toBe(true);
    return res.json();
  });

  const input = await mount({ account: "fixture", org: org!, workspace: workspace!, project: project! });
  await inputText(input, "候補を確認");
  await act(() => { enter(input, { isComposing: true }); });
  expect(posts()).toHaveLength(0);
  await act(() => { enter(input); enter(input); });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]).toEqual(["fixture", "POST", taskPath, { title: "候補を確認", assignee: expect.stringMatching(/^user:/) }]);
  await act(() => send());
  await vi.waitFor(() => expect(root.querySelector(".mine-title")?.textContent).toBe("候補を確認"));
  expect(input.value).toBe("");
  expect(posts()).toHaveLength(1);
});

it("uses the current quick-add title before repaint and keeps a newer draft", async () => {
  const input = await mount();
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await inputText(input, "Old title");
  await act(() => { type("   "); enter(input); });
  expect(test.create).not.toHaveBeenCalled();
  await inputText(input, "Previous title");
  let confirm = () => {};
  const confirmation = new Promise(resolve => { confirm = () => resolve(created("Latest title")); });
  test.create.mockReturnValueOnce(confirmation);
  try {
    await act(() => { type("  Latest title  "); enter(input); enter(input); type("Next draft"); });
    expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: "Latest title", assignee: "user:usr_fixture" });
    await act(async () => confirm());
    expect(input.value).toBe("Next draft");
    expect(input.readOnly).toBe(false);
  } finally { confirm(); }
});

it("keeps candidate-confirmation Enter from posting unfinished input when key flags are missing", async () => {
  const input = await mount();
  const compose = (type: string) => input.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  await inputText(input, "候");
  await act(() => { compose("compositionstart"); enter(input, { isComposing: false, keyCode: 13 }); });
  expect(test.create).not.toHaveBeenCalled();
  expect(input.value).toBe("候");

  await inputText(input, "候補を確認");
  await act(() => { compose("compositionend"); });
  expect(test.create).not.toHaveBeenCalled();
  await act(() => { enter(input); enter(input); });
  expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: "候補を確認", assignee: "user:usr_fixture" });
});

it.each(["confirmed", "refused"] as const)("keeps the final composition-only My Tasks title until creation is %s", async outcome => {
  const input = await mount();
  await inputText(input, "候");
  const finished = "候補を確認";
  let finish = () => {};
  const pending = new Promise<ReturnType<typeof created>>((resolve, reject) => {
    finish = () => outcome === "confirmed" ? resolve(created(finished)) : reject(new Error("Fixture task creation refused"));
  });
  test.create.mockReturnValueOnce(pending);
  try {
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      enter(input);
    });
    expect(test.create).not.toHaveBeenCalled();

    await act(() => {
      input.value = finished;
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      // Some composition commits expose their finished value here without a separate input event first.
      enter(input);
      enter(input);
    });
    expect(test.create).toHaveBeenCalledExactlyOnceWith({ title: finished, assignee: "user:usr_fixture" });
    expect(input.readOnly).toBe(true);
    expect.soft(input.value).toBe(finished);

    await act(async () => { finish(); await pending.catch(() => {}); });
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe(outcome === "confirmed" ? "" : finished);
    if (outcome === "refused") expect(test.toastError).toHaveBeenCalledWith("Fixture task creation refused");
    expect(test.create).toHaveBeenCalledTimes(1);
  } finally {
    finish();
    await pending.catch(() => {});
  }
});

it.each(["missing", "already listed", "exact new task"] as const)("clears a My Tasks draft only for a confirmed new assignment: %s", async outcome => {
  const title = "Review the release checklist";
  const assignee = "user:usr_fixture";
  const known = { id: "known-task", title, assignee, workspaceId: "w", projectId: "p", done: false, due: null, columnName: "To do",
    scope: { workspace: { id: "w", name: "Fixture workspace" }, project: { id: "p", name: "Fixture project" } } };
  test.orgTasks.mockResolvedValueOnce([known] as never);
  const input = await mount();
  await vi.waitFor(() => expect(root.querySelector(".mine-title")?.textContent).toBe(title));
  await inputText(input, title);
  const before = test.orgTasks.mock.calls.length;
  test.create.mockResolvedValueOnce(outcome === "missing" ? undefined : outcome === "already listed" ? known : { ...known, id: "new-task" });
  await act(async () => { enter(input); enter(input); });
  expect(test.create).toHaveBeenCalledExactlyOnceWith({ title, assignee });
  expect(input.readOnly).toBe(false);
  if (outcome === "exact new task") {
    expect(input.value).toBe("");
    expect(test.toast).toHaveBeenCalledExactlyOnceWith("Task added.");
    expect(test.orgTasks).toHaveBeenCalledTimes(before + 1);
  } else {
    expect.soft(input.value).toBe(title);
    expect.soft(test.toast).not.toHaveBeenCalled();
    expect.soft(test.toastError).toHaveBeenCalledWith(expect.stringContaining("Your draft is still here."));
    expect(test.orgTasks).toHaveBeenCalledTimes(before);
  }
});
