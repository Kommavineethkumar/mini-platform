// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MiniApiError } from "@mini/sdk";
import { boardApi, type PortalClient } from "../src/portal";
import { personalApi } from "../src/personal";
import { TaskSheet } from "../src/TaskSheet";
import type { Comment, FieldDef, Milestone, Person, Task } from "../src/core";
const portal = vi.hoisted(() => ({ request: vi.fn() }));
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  context: { workspace: "local:fixture" }, portal, ui: {}, on: () => () => {}, onActive: () => () => {},
  call: async () => ({}),
} }));

const root = document.createElement("div");
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")]
  .find(b => b.textContent?.trim() === label);
afterEach(() => { render(null, root); root.remove(); });

it("blocks the Team Board comment button until the input method has finished", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const addComment = vi.fn(api.addComment);
  document.body.append(root);
  await act(async () => {
    render(<TaskSheet task={task} data={data} api={{ ...api, addComment }} today="2026-12-12" meId="me" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  const input = root.querySelector<HTMLInputElement>('[aria-label="Write a comment"]') as HTMLInputElement;
  const submit = root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]') as HTMLButtonElement;
  const fire = (name: string) => input.dispatchEvent(new Event(name, { bubbles: true }));
  await act(() => { input.value = "Existing comment draft"; fire("input"); });
  await act(() => { fire("compositionstart"); submit.click(); });
  expect(addComment).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(true);
  await act(() => { input.value = "確認が完了しました"; fire("compositionend"); });
  await act(async () => submit.click());
  expect(addComment).toHaveBeenCalledExactlyOnceWith(task.id, "確認が完了しました", undefined, undefined);
});

it("blocks an old comment action when the Team Board task sheet closes", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const close = vi.fn();
  const commented = vi.fn();
  const addComment = vi.fn(api.addComment);
  const stub = { ...api, addComment };
  const show = () => act(async () => {
    render(<TaskSheet task={task} data={data} api={stub} today="2026-12-08" meId="me" agents={[]}
      onClose={close} onSaved={() => {}} onCommented={commented} onDeleted={() => {}} />, root);
  });
  const type = (value: string) => act(() => {
    const input = root.querySelector<HTMLInputElement>('[aria-label="Write a comment"]') as HTMLInputElement;
    input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]') as HTMLButtonElement;
  document.body.append(root);
  await show();
  await type("This should remain unsent");
  const old = submit();
  const closeButton = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]') as HTMLButtonElement;
  await act(async () => { closeButton.click(); old.click(); closeButton.click(); });
  expect(addComment).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  const discard = must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Discard"));
  await act(async () => { discard.click(); old.click(); });
  expect(addComment).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  await act(() => render(null, root));
  await show();
  await type("Fresh comment");
  await act(async () => submit().click());
  expect(addComment).toHaveBeenCalledExactlyOnceWith(task.id, "Fresh comment", undefined, undefined);
  await vi.waitFor(() => expect(commented).toHaveBeenCalledOnce());
});

it("keeps Task Sheet edits through repeated Escape and an old Discard after Keep editing", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const close = vi.fn();
  const updateTask = vi.fn(api.updateTask);
  document.body.append(root);
  await act(async () => {
    render(<TaskSheet task={task} data={data} api={{ ...api, updateTask }} today="2026-12-12" meId="me" agents={[]}
      onClose={close} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  const title = root.querySelector<HTMLInputElement>('input[aria-label="Task title"]') as HTMLInputElement;
  await act(() => { title.value = "Do not lose this draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  const pressEscape = (repeat = false) => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, repeat }));
  const oldSave = must(button("Save"));
  await act(() => { must(button("Cancel")).click(); oldSave.click(); });
  expect(updateTask).not.toHaveBeenCalled();
  await act(() => { pressEscape(true); pressEscape(); });
  expect(close).not.toHaveBeenCalled();
  const oldDiscard = must(button("Discard"));
  await act(() => { must(button("Keep editing")).click(); oldDiscard.click(); });
  expect(close).not.toHaveBeenCalled();
  expect(title.value).toBe("Do not lose this draft");
  await act(() => must(button("Cancel")).click());
  await act(() => must(button("Discard")).click());
  expect(close).toHaveBeenCalledOnce();
});

it("reviews the latest Team Board task text before saving or closing", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const close = vi.fn(), updateTask = vi.fn(api.updateTask);
  document.body.append(root);
  const show = () => act(() => render(<TaskSheet task={task} data={data} api={{ ...api, updateTask }} today="2026-12-12" meId="me" agents={[]}
    onClose={close} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  const type = (selector: string, value: string) => {
    const el = root.querySelector<HTMLInputElement>(selector) as HTMLInputElement;
    el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await show();
  const oldClose = must(button("Close"));
  await act(() => { type('[aria-label="Task title"]', "First draft"); oldClose.click(); });
  expect(close).not.toHaveBeenCalled();
  expect(button("Discard")).toBeDefined();
  await act(() => must(button("Keep editing")).click());
  const oldSave = must(button("Save"));
  await act(async () => { type("#ts-notes", "The latest task notes"); oldSave.click(); });
  expect(updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect(updateTask).toHaveBeenCalledExactlyOnceWith(task.id, { title: "First draft", notes: "The latest task notes" });
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("lets only one Team Board approval action claim the selected task", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const base = await api.board();
  const data = { ...base, board: { ...base.board, personal: false } };
  const task = { ...must(data.tasks[0]), risk: "high" as const, approvalStatus: "pending" as const };
  let resolve!: () => void;
  const hold = new Promise<Task>(finish => { resolve = () => finish({ ...task, approvalStatus: "approved" }); });
  const approveTask = vi.fn(() => hold), rejectTask = vi.fn(async () => ({ ...task, approvalStatus: "rejected" as const }));
  const saved = vi.fn(), close = vi.fn();
  document.body.append(root);
  try {
    await act(async () => render(<TaskSheet task={task} data={data} api={{ ...api, approveTask, rejectTask }} today="2026-12-12" meId="me" agents={[]} canApprove
      onClose={close} onSaved={saved} onCommented={() => {}} onDeleted={() => {}} />, root));
    const approve = must(button("Approve for Agent")), reject = must(button("Reject"));
    await act(() => { approve.click(); reject.click(); approve.click(); });
    expect(approveTask).toHaveBeenCalledExactlyOnceWith(task.id, task.updatedAt);
    expect(rejectTask).not.toHaveBeenCalled();
    expect(approve.disabled).toBe(true);
    await act(() => must(button("Close")).click());
    await act(async () => { resolve(); await hold; });
    expect(saved).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  } finally { resolve(); }
});

it.each(["success", "refusal"])("locks Task Sheet Save and Cancel until storage reports %s", async outcome => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board();
  const task = data.tasks[0]!;
  const closed = vi.fn();
  const saved = vi.fn();
  let finish!: () => void;
  const update = vi.fn<typeof api.updateTask>((id, patch) => new Promise<Task>((resolve, reject) => {
    finish = () => {
      if (outcome === "success") void api.updateTask(id, patch).then(resolve, reject);
      else reject(new Error("Fixture refused the task edit"));
    };
  }));
  document.body.append(root);
  await act(async () => {
    render(<TaskSheet task={task} data={data} api={{ ...api, updateTask: update }} today="2026-12-08" meId="me" agents={[]}
      onClose={closed} onSaved={saved} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!;
  await act(() => { input.value = "Exactly this reviewed title"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { const save = button("Save")!; save.click(); save.click(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(task.id, { title: "Exactly this reviewed title" });
  expect(button("Cancel")?.disabled).toBe(true);
  await act(() => {
    button("Cancel")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(button("Discard")).toBeUndefined();
  expect(closed).not.toHaveBeenCalled();
  await act(async () => finish());
  if (outcome === "success") {
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: task.id, title: "Exactly this reviewed title" }));
    const current = (await api.board()).tasks.find(t => t.id === task.id);
    expect(current?.title).toBe("Exactly this reviewed title");
  } else {
    await vi.waitFor(() => expect(document.querySelector(".mini-sheet")?.textContent).toContain("Fixture refused the task edit"));
    expect(saved).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(input.value).toBe("Exactly this reviewed title");
    expect(button("Save")?.disabled).toBe(false);
  }
});

it.skipIf(!process.env.MINI_TASK_SHEET_PORTAL)("keeps one exact shared edit pending against disposable Portal", async () => {
  const { MINI_TASK_SHEET_PORTAL: url, MINI_TASK_SHEET_WRITER: writer, MINI_TASK_SHEET_PEER: peer,
    MINI_TASK_SHEET_ORG: org, MINI_TASK_SHEET_WS: workspace, MINI_TASK_SHEET_PROJECT: project,
    MINI_TASK_SHEET_TASK: id, MINI_TASK_SHEET_CONFLICT: conflict } = process.env;
  const base = new URL(url!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  expect(Boolean(writer && peer && org && workspace && project && id)).toBe(true);
  const ctx = { account: "fixture", org, workspace: workspace!, project };
  async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
    const target = new URL(base.href.replace(/\/$/, "") + path);
    expect(target.origin).toBe(base.origin);
    const res = await fetch(target, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(3000),
    });
    const value = await res.json();
    if (!res.ok) throw new MiniApiError(value.error?.code, value.error?.message, res.status, value.error?.detail);
    return value;
  }
  let release!: () => void;
  const sent = vi.fn();
  const request: PortalClient["request"] = async (method, path, body) => {
    if (method === "PATCH") {
      expect(path).toBe(`/tasks/${id}`);
      sent(body);
      await new Promise<void>(resolve => { release = resolve; });
    } else expect(method).toBe("GET");
    return call(writer!, method, path, body);
  };
  const api = boardApi({ request }, ctx);
  const other = boardApi({ request: (method, path, body) => call(peer!, method, path, body) }, ctx);
  const data = await api.board();
  const task = data.tasks.find(row => row.id === id)!;
  const me = await call<{ user: { id: string } }>(writer!, "GET", "/me");
  const close = vi.fn();
  const saved = vi.fn();
  document.body.append(root);
  await act(async () => {
    render(<TaskSheet task={task} data={data} api={api} today="2026-12-08" meId={me.user.id} agents={[]}
      onClose={close} onSaved={saved} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  const title = document.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!;
  await act(() => { title.value = "Exact shared edit"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { const save = button("Save")!; save.click(); save.click(); });
  expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Exact shared edit", base: expect.objectContaining({ id }) }));
  expect(button("Cancel")?.disabled).toBe(true);
  expect((await other.board()).tasks.find(row => row.id === id)?.title).toBe("Shared fixture task");
  if (conflict === "1") await other.updateTask(id!, { title: "Teammate edited first" });
  await act(() => release());
  if (conflict === "1") {
    await vi.waitFor(() => expect(button("Save")?.disabled).toBe(false));
    expect(document.querySelector(".mini-sheet [role=alert]")?.textContent).toContain("A teammate changed title.");
    expect(title.value).toBe("Exact shared edit");
    expect(saved).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect((await other.board()).tasks.find(row => row.id === id)?.title).toBe("Teammate edited first");
  } else {
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id, title: "Exact shared edit" }));
    expect((await other.board()).tasks.find(row => row.id === id)?.title).toBe("Exact shared edit");
  }
  expect(sent).toHaveBeenCalledTimes(1);
});

it("does not toggle the same Team Board reaction twice before its first reply", async () => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const base = await api.board(), task = must(base.tasks[0]);
  const data = { ...base, board: { ...base.board, personal: false } };
  const comment: Comment = { id: "fixture-comment", taskId: task.id, author: task.createdBy, via: null, body: "Fixture", createdAt: 1 };
  let settle!: () => void;
  const held = new Promise<void>(resolve => { settle = resolve; });
  portal.request.mockReset().mockReturnValueOnce(held).mockResolvedValue({});
  document.body.append(root);
  const react = () => must(root.querySelector<HTMLButtonElement>('[aria-label="React 👍"]'));
  try {
    await act(async () => render(<TaskSheet task={task} data={data} api={{ ...api, comments: async () => [comment] }} today="2026-12-12" meId="me" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
    await vi.waitFor(() => expect(react().disabled).toBe(false));
    await act(() => { react().click(); react().click(); });
    expect(portal.request).toHaveBeenCalledTimes(1);
    expect(react().disabled).toBe(true);
    await act(async () => { settle(); await held; });
    await vi.waitFor(() => expect(react().disabled).toBe(false));
    await act(async () => react().click());
    expect(portal.request.mock.calls.map(([, method, path, body]) => [method, path, body])).toEqual(
      Array.from({ length: 2 }, () => ["POST", `tasks/${task.id}/comments/fixture-comment/reactions`, { emoji: "👍" }]));
  } finally { settle(); portal.request.mockReset(); }
});

it("does not save an earlier assignee when a teammate is selected immediately before Save", async () => {
  const store = new Map<string, unknown>();
  const baseApi = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const base = await baseApi.board();
  const task = { ...must(base.tasks[0]), assignee: null, assigneeLabel: null };
  const teammate = { id: "fixture-member", name: "Fixture teammate", email: "teammate@fixture.test", role: "member" };
  const data = { ...base, board: { ...base.board, personal: false }, tasks: [task], people: [teammate] };
  const nextTitle = "New title and teammate";
  const updateTask = vi.fn(async () => ({ ...task, title: nextTitle, assignee: "user:fixture-member" as const }));
  const onClose = vi.fn();
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={{ ...baseApi, updateTask }} today="2026-12-12" meId="me" agents={[]}
    onClose={onClose} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  const title = must(root.querySelector<HTMLInputElement>('[aria-label="Task title"]'));
  await act(() => { title.value = nextTitle; title.dispatchEvent(new Event("input", { bubbles: true })); });
  const save = must(button("Save"));
  expect(save.disabled).toBe(false);
  await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Assignee: Unassigned"]')).click());
  const option = must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.trim() === teammate.name));
  await act(async () => { option.click(); save.click(); });
  expect(updateTask).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(root.querySelector('button[aria-label="Assignee: Fixture teammate"]')).not.toBeNull();
  await act(async () => { must(button("Save")).click(); });
  expect(updateTask).toHaveBeenCalledExactlyOnceWith(task.id, expect.objectContaining({
    title: nextTitle, assignee: "user:fixture-member", base: expect.objectContaining({ id: task.id }),
  }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([true, false])("shows the current saved assignee in a read-only shared Task Sheet (reassigned: %s)", async reassigned => {
  const baseApi = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await baseApi.board();
  const first = { id: "member-one", name: "First teammate", email: "first@fixture.test", role: "member" };
  const second = { id: "member-two", name: "Second teammate", email: "second@fixture.test", role: "member" };
  const task: Task = { ...must(base.tasks[0]), assignee: "user:member-one", assigneeLabel: first.name };
  const latest: Task = { ...task, assignee: reassigned ? "user:member-two" : null,
    assigneeLabel: reassigned ? second.name : null, updatedAt: task.updatedAt + 1 };
  const data = { ...base, board: { ...base.board, personal: false }, can: { ...base.can, write: false },
    tasks: [task], people: [first, second] };
  const updateTask = vi.fn(baseApi.updateTask), addComment = vi.fn(baseApi.addComment);
  const comments = vi.fn(async () => []);
  const api = { ...baseApi, updateTask, addComment, comments };
  const onClose = vi.fn();
  const show = (row: Task) => act(() => render(<TaskSheet task={row} data={{ ...data, tasks: [row] }} api={api}
    today="2026-12-12" meId="me" agents={[]} onClose={onClose} onSaved={() => {}}
    onCommented={() => {}} onDeleted={() => {}} />, root));
  const picker = () => must(root.querySelector<HTMLButtonElement>('button[aria-label^="Assignee:"]'));
  document.body.append(root);

  await show(task);
  const selected = picker();
  expect(selected.getAttribute("aria-label")).toBe("Assignee: First teammate");
  expect(selected.disabled).toBe(true);
  const readCount = comments.mock.calls.length, portalCalls = portal.request.mock.calls.length;

  await show(latest);
  expect(picker()).toBe(selected);
  expect(selected.getAttribute("aria-label")).toBe(reassigned ? "Assignee: Second teammate" : "Assignee: Unassigned");
  expect(selected.disabled).toBe(true);
  await act(() => selected.click());
  expect(root.querySelector('[role="listbox"]')).toBeNull();
  expect(button("Save")).toBeUndefined();
  expect(updateTask).not.toHaveBeenCalled();
  expect(addComment).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(comments).toHaveBeenCalledTimes(readCount);
  expect(portal.request).toHaveBeenCalledTimes(portalCalls);
});

it.each([
  { scenario:"shared writable", personal:false, writable:true, secondEmail:"second@fixture.test", distinct:true },
  { scenario:"shared read-only", personal:false, writable:false, secondEmail:"second@fixture.test", distinct:false },
  { scenario:"personal", personal:true, writable:true, secondEmail:"second@fixture.test", distinct:false },
  { scenario:"shared with missing contact", personal:false, writable:true, secondEmail:" ", distinct:false },
  { scenario:"shared with repeated contact", personal:false, writable:true, secondEmail:"FIRST@fixture.test", distinct:false },
])("distinguishes same-name human assignments only with distinct contacts on a $scenario task", async ({ personal, writable, secondEmail, distinct }) => {
  const api = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await api.board();
  const first = { id:"member-one", name:"Same teammate", email:"first@fixture.test", role:"member" };
  const second = { ...first, id:"member-two", email:secondEmail };
  const unique = { ...first, id:"member-three", name:"Unique teammate", email:"unique@fixture.test" };
  const task: Task = { ...must(base.tasks[0]), assignee:"user:member-one", assigneeLabel:first.name };
  const data = { ...base, board:{ ...base.board, personal }, can:{ ...base.can, write:writable },
    tasks:[task], people:[first, second, unique] };
  const updateTask = vi.fn(async () => ({ ...task, assignee:"user:member-two" as const }));
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={{ ...api, updateTask }} today="2026-12-12" meId="me" agents={[]}
    onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));

  const picker = must(root.querySelector<HTMLButtonElement>('button[aria-label^="Assignee:"]'));
  expect(picker.getAttribute("aria-label")).toBe(`Assignee: ${first.name}${distinct ? ` · ${first.email}` : ""}`);
  if (!writable) {
    expect(picker.disabled).toBe(true);
    expect(updateTask).not.toHaveBeenCalled();
    return;
  }

  const notes = must(root.querySelector<HTMLTextAreaElement>("#ts-notes"));
  await act(() => { notes.value = "Keep my assignment draft"; notes.dispatchEvent(new Event("input", { bubbles:true })); });
  await act(() => picker.click());
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const named = options.filter(option => option.textContent?.startsWith(first.name));
  expect(named.map(option => option.textContent)).toEqual(distinct
    ? [`${first.name} · ${first.email}`, `${second.name} · ${second.email}`] : [first.name, second.name]);
  expect(options.map(option => option.textContent)).toContain(unique.name);
  expect(updateTask).not.toHaveBeenCalled();
  if (!distinct) return;

  await act(() => must(named[1]).click());
  expect(picker.getAttribute("aria-label")).toBe(`Assignee: ${second.name} · ${second.email}`);
  expect(notes.value).toBe("Keep my assignment draft");
  expect(updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect(updateTask).toHaveBeenCalledExactlyOnceWith(task.id, {
    base:task, notes:"Keep my assignment draft", assignee:"user:member-two",
  });
});

it.each(["confirmed", "refused"] as const)("locks draft editing until a pending save is %s", async outcome => {
  const dataStore = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(dataStore.get(key)) as T | undefined,
    set: async (key, value) => { dataStore.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const close = vi.fn();
  let answer: (task: Task) => void = () => { throw new Error("Fixture write not started"); };
  let refuse: (error: Error) => void = () => { throw new Error("Fixture write not started"); };
  const held = new Promise<Task>((resolve, reject) => { answer = resolve; refuse = reject; });
  const updateTask = vi.fn<typeof api.updateTask>().mockReturnValueOnce(held);
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={{ ...api, updateTask }} today="2026-12-12" meId="me" agents={[]}
    onClose={close} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  const title = must(root.querySelector<HTMLInputElement>('input[aria-label="Task title"]'));
  const notes = must(root.querySelector<HTMLTextAreaElement>("#ts-notes"));
  const column = must(root.querySelector<HTMLSelectElement>("#ts-col"));
  expect(title.readOnly).toBe(false);
  expect(notes.readOnly).toBe(false);
  expect(column.disabled).toBe(false);
  await act(() => { title.value = "Draft being saved"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => must(button("Save")).click());
  expect(updateTask).toHaveBeenCalledExactlyOnceWith(task.id, { title: "Draft being saved" });
  expect(title.readOnly).toBe(true);
  expect(notes.readOnly).toBe(true);
  expect(column.disabled).toBe(true);
  expect(close).not.toHaveBeenCalled();
  if (outcome === "confirmed") {
    await act(async () => answer({ ...task, title: "Draft being saved" }));
    expect(close).toHaveBeenCalledOnce();
  } else {
    await act(async () => { refuse(new Error("Fixture save refused")); await held.catch(() => {}); });
    await vi.waitFor(() => expect(title.readOnly).toBe(false));
    expect(notes.readOnly).toBe(false);
    expect(column.disabled).toBe(false);
    expect(title.value).toBe("Draft being saved");
    expect(close).not.toHaveBeenCalled();
  }
});

it.each([
  { action: "Approve for Agent", route: "approve", status: "approved" },
  { action: "Reject", route: "reject", status: "rejected" },
] as const)("binds $action to the exact task version the person reviewed", async ({ action, route, status }) => {
  const personal = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await personal.board();
  const reviewed = { ...must(base.tasks[0]), approvalStatus: "pending" as const, risk: "high" as const, updatedAt: 40 };
  const latest: Task = { ...reviewed, notes: "Another teammate revised the work.", updatedAt: 41 };
  const request = vi.fn(async (method: string, path: string, body?: { expectedUpdatedAt?: number }) => {
    if (method !== "POST" || path !== `/tasks/${reviewed.id}/${route}`) throw new Error("Unexpected fixture request");
    // Match Portal's existing optional precondition: an absent version does not protect the new task.
    if (body?.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== latest.updatedAt)
      throw Object.assign(new Error("This request changed after you opened it. Reload it before deciding."), { code: "conflict", status: 409 });
    return { task: { ...latest, approvalStatus: status } };
  });
  const portalApi = boardApi({ request: request as PortalClient["request"] }, { account: "fixture", workspace: "fixture" });
  const api = { ...personal, approveTask: portalApi.approveTask, rejectTask: portalApi.rejectTask };
  const saved = vi.fn();
  const show = (task: Task) => act(() => render(<TaskSheet task={task} data={{ ...base, board: { ...base.board, personal: false } }}
    api={api} today="2026-12-12" meId="me" agents={[]} canApprove onClose={() => {}} onSaved={saved}
    onCommented={() => {}} onDeleted={() => {}} />, root));
  document.body.append(root);
  await show(reviewed);
  await act(async () => must(button(action)).click());
  await vi.waitFor(() => expect(saved.mock.calls.length > 0 || root.textContent?.includes("This request changed after you opened it.")).toBe(true));
  expect(saved).not.toHaveBeenCalled();
  expect(root.textContent).toContain("This request changed after you opened it.");
  expect(request).toHaveBeenCalledExactlyOnceWith("POST", `/tasks/${reviewed.id}/${route}`, { expectedUpdatedAt: 40 });

  await act(() => render(null, root));
  await show(latest);
  await act(async () => must(button(action)).click());
  expect(request).toHaveBeenNthCalledWith(2, "POST", `/tasks/${reviewed.id}/${route}`, { expectedUpdatedAt: 41 });
  await vi.waitFor(() => expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ approvalStatus: status, updatedAt: 41 })));
});

it.each(["new decision", "new revision with the same decision", "late acknowledgement"] as const)(
  "does not keep an old approval receipt on the current Task Sheet: %s", async outcome => {
    const baseApi = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
    const base = await baseApi.board();
    const pending: Task = {...must(base.tasks[0]), approvalStatus: "pending", risk: "high", updatedAt: 40};
    const approved: Task = {...pending, approvalStatus: "approved", approvedBy: "Reviewer", updatedAt: 41};
    const latest: Task = {...approved, updatedAt: 42,
      approvalStatus: outcome === "new revision with the same decision" ? "approved" : "rejected"};
    const onSaved = vi.fn();
    let finish!: (value: Task) => void;
    const reply = new Promise<Task>(resolve => { finish = resolve; });
    const approveTask = vi.fn(() => reply);
    const comments = vi.fn(async () => []);
    const api = {...baseApi, comments, approveTask};
    const show = (current: Task) => act(() => render(<TaskSheet task={current} data={{...base, tasks: [current], board: {...base.board, personal: false}}}
      api={api} today="2026-12-12" meId="me" agents={[]} canApprove onClose={() => {}} onSaved={onSaved}
      onCommented={() => {}} onDeleted={() => {}} />, root));
    const panel = () => must(root.querySelector(".approval"));
    const oldReceipt = "Approved. An agent may run this task now.";
    document.body.append(root);
    await show(pending);
    const reads = comments.mock.calls.length;
    await act(() => must(button("Approve for Agent")).click());

    if (outcome === "late acknowledgement") await show(latest);
    await act(async () => { finish(approved); await reply; });
    if (outcome !== "late acknowledgement") {
      // Publish the exact received version into the still-open sheet before the teammate's update.
      await show(approved);
      expect(panel().textContent).toContain(oldReceipt);
      await show(latest);
    }

    expect(panel().textContent).toContain(outcome === "new revision with the same decision"
      ? "Approved for an agent run by Reviewer." : "An approver declined an agent run.");
    expect(panel().textContent).not.toContain(oldReceipt);
    expect(approveTask).toHaveBeenCalledExactlyOnceWith(pending.id, pending.updatedAt);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(approved);
    expect(comments).toHaveBeenCalledTimes(reads);
  },
);

it("retries loading assignable team bots without discarding task edits or assigning anything", async () => {
  const baseApi = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await baseApi.board();
  const task = { ...must(base.tasks[0]), assignee: null, assigneeLabel: null };
  const data = { ...base, board: { ...base.board, personal: false }, tasks: [task] };
  const botMembers = vi.fn().mockRejectedValueOnce(new Error("Bot directory temporarily unavailable"))
    .mockResolvedValue([{ address: "bot:usr_fixture/release", name: "Release", mine: true }]);
  const updateTask = vi.fn();
  const api = { ...baseApi, comments: vi.fn(async () => []), botMembers, updateTask };
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={api} today="2026-12-12" meId="me" agents={[]}
    onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  const title = must(root.querySelector<HTMLInputElement>('[aria-label="Task title"]'));
  await act(() => { title.value = "Keep this task draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.textContent).toContain("Bot directory temporarily unavailable"));
  const retry = must(button("Retry team bots"));
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Bot directory temporarily unavailable"));
  expect(title.value).toBe("Keep this task draft");
  expect(botMembers).toHaveBeenCalledTimes(2);
  await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Assignee: Unassigned"]')).click());
  expect([...document.querySelectorAll('[role="option"]')].map(el => el.textContent?.trim())).toContain("Bot: Release (yours)");
  expect(updateTask).not.toHaveBeenCalled();
});

it.each(["title", "notes"] as const)("waits for finished task %s before saving", async fieldName => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board(), task = must(data.tasks[0]);
  const updateTask = vi.fn(api.updateTask);
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={{ ...api, updateTask }} today="2026-12-12" meId="me" agents={[]}
    onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  const input = must(root.querySelector<HTMLInputElement | HTMLTextAreaElement>(fieldName === "title" ? '[aria-label="Task title"]' : "#ts-notes"));
  const dispatch = (type: string) => input.dispatchEvent(new Event(type, { bubbles: true }));
  await act(() => { input.value = "設"; dispatch("input"); });
  const save = must(button("Save"));
  expect(save.disabled).toBe(false);
  await act(() => { dispatch("compositionstart"); save.click(); });
  expect(updateTask).not.toHaveBeenCalled();
  expect(save.disabled).toBe(true);
  await act(() => { input.value = "設計レビュー"; dispatch("compositionend"); });
  expect(updateTask).not.toHaveBeenCalled();
  await act(() => { save.click(); save.click(); });
  expect(updateTask).toHaveBeenCalledExactlyOnceWith(task.id, expect.objectContaining({ [fieldName]: "設計レビュー" }));
});

it.each(["confirmed", "lost", "incomplete list"])("waits for fresh reaction state before another toggle when the response is %s", async outcome => {
  const api = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await api.board(), task = must(base.tasks[0]);
  const data = { ...base, board: { ...base.board, personal: false } };
  const comment: Comment = { id: "fixture-comment", taskId: task.id, author: task.createdBy, via: null, body: "Fixture", createdAt: 1 };
  const reacted = { ...comment, thread: { reactions: [{ emoji: "👍", userId: "me" }] } } as Comment;
  let resolve!: (rows: Comment[]) => void;
  const held = new Promise<Comment[]>(done => { resolve = done; });
  const comments = vi.fn().mockResolvedValueOnce([comment]);
  if (outcome === "lost") comments.mockRejectedValueOnce(new Error("Comments temporarily unavailable"));
  if (outcome === "incomplete list") comments.mockResolvedValueOnce(undefined);
  comments.mockReturnValueOnce(held).mockResolvedValue([comment]);
  if (outcome !== "confirmed") portal.request.mockReset().mockRejectedValueOnce(new Error("Reaction reply lost")).mockResolvedValue({});
  else portal.request.mockReset().mockResolvedValue({});
  const react = () => must(root.querySelector<HTMLButtonElement>('[aria-label="React 👍"]'));
  document.body.append(root);
  try {
    await act(() => render(<TaskSheet task={task} data={data} api={{ ...api, comments }} today="2026-12-12" meId="me" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
    await vi.waitFor(() => expect(react().disabled).toBe(false));
    await act(() => react().click());
    expect(react().disabled).toBe(true);
    await vi.waitFor(() => expect(comments).toHaveBeenCalledTimes(2));
    if (outcome !== "confirmed") {
      if (outcome === "incomplete list") expect(root.textContent).toContain("Team Board received an incomplete comments list.");
      expect(root.textContent).toContain("Showing the last loaded comments.");
      expect(react().disabled).toBe(true);
      await act(() => must(button("Retry comments")).click());
      await vi.waitFor(() => expect(comments).toHaveBeenCalledTimes(3));
      expect(react().disabled).toBe(true);
    }
    expect(react().getAttribute("aria-pressed")).not.toBe("true");
    const other = must(root.querySelector<HTMLButtonElement>('[aria-label="React ❤️"]'));
    expect(other.disabled).toBe(false);
    await act(() => react().click());
    expect(portal.request).toHaveBeenCalledTimes(1);
    await act(async () => { resolve([reacted]); await held; });
    expect(react().getAttribute("aria-pressed")).toBe("true");
    expect(react().disabled).toBe(false);
    await act(() => react().click());
    expect(portal.request).toHaveBeenCalledTimes(2);
  } finally { resolve([reacted]); portal.request.mockReset(); }
});

it.each(["empty", "another task", "different decision"])("does not claim task approval when Portal returns %s", async reply => {
  const baseApi = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const base = await baseApi.board();
  const task = { ...must(base.tasks[0]), approvalStatus: "pending" as const, risk: "high" as const, updatedAt: 40 };
  const data = { ...base, board: { ...base.board, personal: false }, tasks: [task] };
  const approved = { ...task, approvalStatus: "approved" as const, updatedAt: 41 };
  const approveTask = vi.fn().mockResolvedValue(reply === "empty" ? null
    : reply === "another task" ? { ...approved, id: "wrong-task" } : { ...approved, approvalStatus: "rejected" });
  const api = { ...baseApi, comments: async () => [], approveTask };
  const saved = vi.fn();
  document.body.append(root);
  await act(() => render(<TaskSheet task={task} data={data} api={api} today="2026-12-12" meId="me" agents={[]}
    canApprove onClose={() => {}} onSaved={saved} onCommented={() => {}} onDeleted={() => {}} />, root));
  const approve = must(button("Approve for Agent"));
  await act(() => approve.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm the approval decision"));
  expect(saved).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Approved. An agent may run this task now.");
  expect(approve.disabled).toBe(true);
  expect(must(button("Reject")).disabled).toBe(true);
  await act(() => { approve.click(); must(button("Reject")).click(); });
  expect(approveTask).toHaveBeenCalledExactlyOnceWith(task.id, 40);
});

async function sharedTitleFixture(writable = true, milestones: Milestone[] = [], fields?: FieldDef[], people?: Person[]) {
  const seed = personalApi({ get: async () => undefined, set: async () => {} }, { workspace: "local:fixture" });
  const board = await seed.board();
  const first: Task = { ...must(board.tasks[0]), title: "Original task title", notes: "Original notes",
    workspaceId: "fixture-workspace", projectId: "fixture-project", updatedAt: 10, blocked: false, blockedBy: [] };
  let current = first;
  const updateTask = vi.fn<typeof seed.updateTask>(async (id, patch) => {
    expect(id).toBe(first.id);
    if (patch.title !== undefined && patch.base?.title !== current.title && patch.title !== current.title) {
      throw new Error("A teammate changed title. Review the latest task before saving.");
    }
    if (patch.due !== undefined && patch.base?.due !== current.due && patch.due !== current.due) {
      throw new Error("A teammate changed due. Review the latest task before saving.");
    }
    if (patch.notes !== undefined && patch.base?.notes !== current.notes && patch.notes !== current.notes) {
      throw new Error("A teammate changed notes. Review the latest task before saving.");
    }
    if (patch.column !== undefined && patch.base?.column !== current.column && patch.column !== current.column) {
      throw new Error("A teammate changed column. Review the latest task before saving.");
    }
    const { title, notes, column, due, labels, milestoneId, assignee } = patch;
    if (assignee !== undefined) {
      const wanted = typeof assignee === "string" ? assignee : assignee?.name ?? null;
      const before = patch.base?.assignee ?? patch.base?.assigneeLabel ?? null;
      const now = current.assignee ?? current.assigneeLabel;
      if (before !== now && wanted !== now) throw new Error("A teammate changed assignee. Review the latest task before saving.");
      current = { ...current, assignee: typeof assignee === "string" ? assignee : null,
        assigneeLabel: typeof assignee === "string" ? people?.find(p => assignee === `user:${p.id}`)?.name ?? null : assignee?.name ?? null };
    }
    current = { ...current, title: title ?? current.title, notes: notes ?? current.notes, column: column ?? current.column,
      due: due === undefined ? current.due : due, labels: labels ?? current.labels, ...(milestoneId !== undefined ? { milestoneId } : {}) };
    return current;
  });
  const api = {
    ...seed, comments: vi.fn(async () => []), botMembers: vi.fn(async () => []), updateTask,
    decision: async () => ({ decision: { taskId: current.id, title: current.title, workspaceId: current.workspaceId, projectId: current.projectId },
      current: null, versions: [], reviewedWork: [], canSuggest: false }),
  };
  const saved = vi.fn(), closed = vi.fn(), botAssigned = vi.fn();
  document.body.append(root);
  const show = (next: Task = current) => {
    current = next;
    const data = { ...board, board: { ...board.board, personal: false, workspaceId: first.workspaceId,
      projectId: first.projectId, ...(fields ? { fields } : {}) }, can: { ...board.can, write: writable }, tasks: [current], people: people ?? board.people };
    return act(() => render(<TaskSheet task={current} data={data} api={api} today="2026-12-13" meId="me" agents={[]} milestones={milestones}
      onClose={closed} onSaved={saved} onBotAssigned={botAssigned} onCommented={() => {}} onDeleted={() => {}} />, root));
  };
  return { first, show, updateTask, saved, closed, botAssigned, current: () => current,
    title: () => must(root.querySelector<HTMLInputElement>('[aria-label="Task title"]')),
    notes: () => must(root.querySelector<HTMLTextAreaElement>("#ts-notes")) };
}

const editTaskText = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

const assignmentPeople: Person[] = [
  { id:"priya", name:"Priya Raman", email:"priya@fixture.test", role:"member" },
  { id:"casey", name:"Casey Ahuja", email:"casey@fixture.test", role:"member" },
  { id:"remy", name:"Remy Chen", email:"remy@fixture.test", role:"member" },
];
const currentAssigneePicker = () => must(root.querySelector<HTMLButtonElement>('button[aria-label^="Assignee:"]'));
const chooseAssignee = async (label: string) => {
  await act(() => currentAssigneePicker().click());
  await act(() => must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
    .find(option => option.textContent?.trim() === label)).click());
};

it.each([
  ["reassigned", "user:casey", "Casey Ahuja"],
  ["unassigned", null, null],
] as const)("follows the last confirmed owner in an editable shared task: %s", async (_change, assignee, assigneeLabel) => {
  const fx = await sharedTitleFixture(true, [], undefined, assignmentPeople);
  const first: Task = { ...fx.first, assignee:"user:priya", assigneeLabel:"Priya Raman" };
  await fx.show(first);
  const picker = currentAssigneePicker();
  expect(picker.getAttribute("aria-label")).toBe("Assignee: Priya Raman");
  expect(picker.disabled).toBe(false);
  await act(() => editTaskText(fx.notes(), "My private handoff notes"));
  await fx.show({ ...first, assignee, assigneeLabel, updatedAt: 11 });
  expect(currentAssigneePicker()).toBe(picker);
  expect.soft(picker.getAttribute("aria-label"), "editable picker shows delivered ownership").toBe(`Assignee: ${assigneeLabel ?? "Unassigned"}`);
  expect(fx.notes().value).toBe("My private handoff notes");
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { notes:"My private handoff notes", base:first });
  expect(fx.current()).toMatchObject({ assignee, assigneeLabel });
  expect(fx.closed).toHaveBeenCalledOnce();
});

it.each([
  ["new teammate", "user:casey", "Casey Ahuja", false],
  ["removed assignment", null, null, false],
  ["legacy free-text agent", null, "Release teammate", false],
  ["further change after local choice", "user:casey", "Casey Ahuja", true],
] as const)("sends the last displayed assignee pair on a deliberate shared reassignment: %s", async (_change, assignee, assigneeLabel, conflict) => {
  const fx = await sharedTitleFixture(true, [], undefined, assignmentPeople);
  const first: Task = { ...fx.first, assignee:"user:priya", assigneeLabel:"Priya Raman" };
  const shown: Task = { ...first, assignee, assigneeLabel, updatedAt:11 };
  await fx.show(first);
  await fx.show(shown);
  expect.soft(currentAssigneePicker().getAttribute("aria-label")).toBe(`Assignee: ${assigneeLabel ? (assignee ? assigneeLabel : `Agent: ${assigneeLabel}`) : "Unassigned"}`);
  await chooseAssignee("Remy Chen");
  await act(() => editTaskText(fx.notes(), "My unfinished handoff"));
  if (conflict) await fx.show({ ...shown, assignee:null, assigneeLabel:null, updatedAt:12 });
  expect(currentAssigneePicker().getAttribute("aria-label")).toBe("Assignee: Remy Chen");
  expect(fx.notes().value).toBe("My unfinished handoff");
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect.soft(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, {
    notes:"My unfinished handoff", assignee:"user:remy", base:{ ...first, assignee, assigneeLabel },
  });
  if (conflict) {
    expect(fx.current()).toMatchObject({ assignee:null, assigneeLabel:null });
    expect(currentAssigneePicker().getAttribute("aria-label")).toBe("Assignee: Remy Chen");
    expect(fx.notes().value).toBe("My unfinished handoff");
    expect(root.textContent).toContain("A teammate changed assignee.");
    expect(fx.closed).not.toHaveBeenCalled();
  } else {
    expect.soft(fx.current()).toMatchObject({ assignee:"user:remy", assigneeLabel:"Remy Chen" });
    expect.soft(fx.closed).toHaveBeenCalledOnce();
  }
});

it.each([
  { mode: "same-name different person", clear: false, exact: false },
  { mode: "missing human assignee", clear: false, exact: false },
  { mode: "another board", clear: false, exact: false },
  { mode: "another workspace", clear: false, exact: false },
  { mode: "another project", clear: false, exact: false },
  { mode: "unassignment still names a legacy Agent", clear: true, exact: false },
  { mode: "unassignment missing its label", clear: true, exact: false },
  { mode: "the exact person was renamed", clear: false, exact: true },
  { mode: "both unassigned fields are explicitly null", clear: true, exact: true },
])("requires an exact shared human assignment or unassignment confirmation: $mode", async ({ mode, clear, exact }) => {
  const people = [...assignmentPeople,
    { id: "other-remy", name: "Remy Chen", email: "other-remy@fixture.test", role: "member" }];
  const fx = await sharedTitleFixture(true, [], undefined, people);
  const first: Task = { ...fx.first, assignee: "user:priya", assigneeLabel: "Priya Raman" };
  const wanted: Task["assignee"] = clear ? null : "user:remy";
  const wording = mode === "another board" ? first.notes : "My unfinished handoff notes";
  const response: Partial<Task> = { ...first, notes: wording, updatedAt: 11, assignee: wanted,
    assigneeLabel: clear ? null : "Remy Cheng" };
  if (mode === "same-name different person") {
    response.assignee = "user:other-remy"; response.assigneeLabel = "Remy Chen";
    response.work = { state: "queued" };
  } else if (mode === "missing human assignee") delete response.assignee;
  else if (mode === "another board") response.boardId = "other-board";
  else if (mode === "another workspace") response.workspaceId = "other-workspace";
  else if (mode === "another project") response.projectId = "other-project";
  else if (mode === "unassignment still names a legacy Agent") response.assigneeLabel = "Legacy Agent";
  else if (mode === "unassignment missing its label") delete response.assigneeLabel;

  fx.updateTask.mockResolvedValueOnce(response as Task);
  await fx.show(first);
  await chooseAssignee(clear ? "Unassigned" : "Remy Chen · remy@fixture.test");
  if (wording !== first.notes) await act(() => editTaskText(fx.notes(), wording));
  const label = currentAssigneePicker().getAttribute("aria-label");
  expect(label).toContain(clear ? "Unassigned" : "remy@fixture.test");
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { assignee: wanted, base: first,
    ...(wording === first.notes ? {} : { notes: wording }) });
  expect.soft(fx.botAssigned).not.toHaveBeenCalled();
  if (exact) {
    expect(fx.saved).toHaveBeenCalledExactlyOnceWith(response);
    expect(fx.closed).toHaveBeenCalledOnce();
  } else {
    expect.soft(fx.saved, "an unconfirmed assignment must not publish task state").not.toHaveBeenCalled();
    expect.soft(fx.closed, "an unconfirmed assignment must not close the editor").not.toHaveBeenCalled();
    expect.soft(root.textContent).toContain("Team Board could not confirm this assignment.");
    expect(currentAssigneePicker().getAttribute("aria-label")).toBe(label);
    expect(fx.notes().value).toBe(wording);
    expect(must(button("Save")).disabled).toBe(false);
  }
});

it("does not publish a held assignment reply into a replacement Task Sheet", async () => {
  const fx = await sharedTitleFixture(true, [], undefined, assignmentPeople);
  const first: Task = { ...fx.first, assignee: "user:priya", assigneeLabel: "Priya Raman" };
  const accepted: Task = { ...first, assignee: "user:remy", assigneeLabel: "Remy Chen", updatedAt: 11 };
  let deliver!: (reply: Task) => void;
  const held = new Promise<Task>(resolve => { deliver = resolve; });
  fx.updateTask.mockReturnValueOnce(held);
  await fx.show(first);
  await chooseAssignee("Remy Chen");
  await act(() => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { assignee: "user:remy", base: first });
  await act(() => render(null, root));
  await fx.show({ ...first, id: "neighbor", notes: "A different task’s notes" });
  await act(async () => { deliver(accepted); await held; });
  expect(fx.notes().value).toBe("A different task’s notes");
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
  expect(fx.botAssigned).not.toHaveBeenCalled();
});

it("keeps a locally chosen custom agent draft while the shared owner changes", async () => {
  const fx = await sharedTitleFixture(true, [], undefined, assignmentPeople);
  const first: Task = { ...fx.first, assignee:"user:priya", assigneeLabel:"Priya Raman" };
  await fx.show(first);
  await chooseAssignee("Another agent…");
  const custom = must(root.querySelector<HTMLInputElement>('[aria-label="Agent name"]'));
  await act(() => editTaskText(custom, "Reviewer on my device"));
  await fx.show({ ...first, assignee:"user:casey", assigneeLabel:"Casey Ahuja", updatedAt:11 });
  expect(currentAssigneePicker().getAttribute("aria-label")).toBe("Assignee: Another agent…");
  expect(root.querySelector('[aria-label="Agent name"]')).toBe(custom);
  expect(custom.value).toBe("Reviewer on my device");
  expect(fx.updateTask).not.toHaveBeenCalled();
});

it.each([
  { change: "revises Notes", notes: "New instructions from the teammate\nReview date: 2026-12-10", due: "2026-12-10" },
  { change: "clears Notes", notes: "", due: null },
])("shows accepted Notes in the same view-only task when a teammate $change", async ({ notes, due }) => {
  const fx = await sharedTitleFixture(false);
  const old = { ...fx.first, notes: "Old instructions\nReview date: 2026-12-01", labels: ["Decision"] };
  await fx.show(old);
  const originalField = fx.notes();
  expect(originalField.readOnly).toBe(true);
  expect(originalField.value).toBe(old.notes);
  expect(root.textContent).toContain("Review date 2026-12-01 has passed.");
  expect(button("Save")).toBeUndefined();

  await fx.show({ ...old, notes, updatedAt: old.updatedAt + 1 });
  expect(fx.notes()).toBe(originalField);
  expect(fx.notes().readOnly).toBe(true);
  expect.soft(fx.notes().value).toBe(notes);
  expect.soft(root.textContent).not.toContain("Review date 2026-12-01 has passed.");
  if (due) expect.soft(root.textContent).toContain(`Review date ${due} has passed.`);
  else expect(root.textContent).not.toContain("Revisit this decision.");
  expect(button("Save")).toBeUndefined();
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
});

it.each([
  { update: "moves the deadline", nextDue: "2040-04-09" },
  { update: "clears the deadline", nextDue: null },
])("shows the accepted due date in a view-only shared task when a teammate $update", async ({ nextDue }) => {
  const fx = await sharedTitleFixture(false);
  const old = { ...fx.first, due: "2040-04-05" };
  const due = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Due"]'));
  await fx.show(old);
  const input = due();
  expect(input.disabled).toBe(true);
  expect(input.value).toBe(old.due);

  await fx.show({ ...old, due: nextDue, updatedAt: old.updatedAt + 1 });
  expect(due()).toBe(input);
  expect(input.disabled).toBe(true);
  expect(input.value).toBe(nextDue ?? "");
  expect(button("Clear")).toBeUndefined();
  expect(button("Save")).toBeUndefined();
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
});

it.each([
  { from:"doing", to:"done", label:"Done" },
  { from:"done", to:"doing", label:"Doing" },
])("shows the accepted workflow status in a view-only shared task when a teammate moves it from $from to $to", async ({ from, to, label }) => {
  const fx = await sharedTitleFixture(false);
  const old = { ...fx.first, column:from };
  const status = () => must(root.querySelector<HTMLSelectElement>("#ts-col"));
  const header = () => root.querySelector(".sheet-sub")?.textContent;
  await fx.show(old);
  const field = status();
  expect(field.disabled).toBe(true);
  expect(field.value).toBe(from);

  await fx.show({ ...old, column:to, updatedAt:old.updatedAt + 1 });
  expect(status()).toBe(field);
  expect(field.disabled).toBe(true);
  expect(header()).toContain(label);
  expect(field.value).toBe(to);
  expect(field.selectedOptions[0]?.textContent).toBe(label);
  expect(button("Save")).toBeUndefined();
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
});

it("keeps a writable workflow status draft when the same task gets a teammate move", async () => {
  const fx = await sharedTitleFixture();
  const old = { ...fx.first, column:"todo" };
  const status = () => must(root.querySelector<HTMLSelectElement>("#ts-col"));
  await fx.show(old);
  const field = status();
  await act(() => {
    field.value = "done";
    field.dispatchEvent(new Event("change", { bubbles:true }));
  });
  await fx.show({ ...old, column:"doing", updatedAt:old.updatedAt + 1 });
  expect(status()).toBe(field);
  expect(field.disabled).toBe(false);
  expect(field.value).toBe("done");
  expect(button("Save")?.disabled).toBe(false);
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
});

it("keeps a writable due date draft when the same shared task gets a teammate deadline update", async () => {
  const fx = await sharedTitleFixture();
  const old = { ...fx.first, due: "2040-04-05" };
  const due = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Due"]'));
  await fx.show(old);
  const input = due();
  await act(() => editTaskText(input, "2040-04-08"));
  await fx.show({ ...old, due: "2040-04-09", updatedAt: old.updatedAt + 1 });
  expect(due()).toBe(input);
  expect(input.disabled).toBe(false);
  expect(input.value).toBe("2040-04-08");
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.saved).not.toHaveBeenCalled();
  expect(fx.closed).not.toHaveBeenCalled();
});

it("shows the refreshed teammate title and blocker without resending them or losing unsaved notes", async () => {
  const fx = await sharedTitleFixture();
  await fx.show();
  const sameSheet = fx.title();
  await act(() => editTaskText(fx.notes(), "Unsent notes on the original task"));
  await fx.show({ ...fx.first, title: "Teammate renamed this task", blocked: true,
    blockedBy: [{ id: "fixture-blocker", title: "Teammate’s new blocker" }], updatedAt: 11 });
  expect(fx.title()).toBe(sameSheet);
  expect(root.querySelector('[aria-label="Blocked by"]')?.textContent).toContain("Teammate’s new blocker");
  expect(fx.notes().value).toBe("Unsent notes on the original task");
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(fx.title().value).toBe("Teammate renamed this task");

  await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, { notes: "Unsent notes on the original task", base: fx.first });
  expect(fx.current()).toMatchObject({ title: "Teammate renamed this task", notes: "Unsent notes on the original task",
    blockedBy: [{ id: "fixture-blocker", title: "Teammate’s new blocker" }] });
  expect(fx.saved).toHaveBeenCalledOnce();
  expect(fx.closed).toHaveBeenCalledOnce();
});

it("keeps an in-progress title and its own reviewed base when a teammate changes it again", async () => {
  const fx = await sharedTitleFixture();
  await fx.show();
  const firstRefresh = { ...fx.first, title: "Teammate’s first title", updatedAt: 11 };
  await fx.show(firstRefresh);
  expect(fx.title().value).toBe(firstRefresh.title);

  await act(() => { fx.title().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  const nextRefresh = { ...firstRefresh, title: "Teammate’s second title", updatedAt: 12 };
  await fx.show(nextRefresh);
  expect(fx.title().value).toBe(firstRefresh.title);
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(() => {
    fx.title().value = "My completed title draft";
    fx.title().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, {
    title: "My completed title draft", base: { ...fx.first, title: firstRefresh.title },
  });
  expect(fx.current().title).toBe(nextRefresh.title);
  expect(fx.title().value).toBe("My completed title draft");
  expect(fx.closed).not.toHaveBeenCalled();
  expect(root.textContent).toContain("A teammate changed title.");
});

it.each([
  { start: null, next: "2040-04-09" },
  { start: "2040-04-05", next: "2040-04-09" },
  { start: "2040-04-05", next: null },
])("follows a teammate's untouched deadline ($start to $next) without resending it", async ({ start, next }) => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, due: start };
  const due = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Due"]'));
  await fx.show(first);
  const field = due();
  await act(() => editTaskText(fx.notes(), "My unsent release notes"));
  await fx.show({ ...first, due: next, updatedAt: 11 });
  expect(due()).toBe(field);
  expect(field.value).toBe(next ?? "");
  expect(!!button("Clear")).toBe(next !== null);
  expect(fx.notes().value).toBe("My unsent release notes");
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { notes: "My unsent release notes", base: first });
  expect(fx.current().due).toBe(next);
  expect(fx.closed).toHaveBeenCalledTimes(1);
});

it.each([false, true])("keeps the deadline draft and its last shown base if a teammate changes again: %s", async changesAgain => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, due: null };
  const shown = "2040-04-09", wanted = "2040-04-12";
  const due = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Due"]'));
  await fx.show(first);
  await fx.show({ ...first, due: shown, updatedAt: 11 });
  expect(due().value).toBe(shown);
  await act(() => editTaskText(due(), wanted));
  if (changesAgain) await fx.show({ ...first, due: "2040-04-10", updatedAt: 12 });
  expect(due().value).toBe(wanted);
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { due: wanted, base: { ...first, due: shown } });
  if (changesAgain) {
    expect(fx.current().due).toBe("2040-04-10");
    expect(due().value).toBe(wanted);
    expect(root.textContent).toContain("A teammate changed due.");
    expect(fx.closed).not.toHaveBeenCalled();
  } else {
    expect(fx.current().due).toBe(wanted);
    expect(fx.closed).toHaveBeenCalledTimes(1);
  }
});

it.each([
  { action: "changing", wanted: "2040-04-12", receipt: "stale" },
  { action: "clearing", wanted: null, receipt: "stale" },
  { action: "clearing", wanted: null, receipt: "missing due" },
  { action: "changing", wanted: "2040-04-12", receipt: "different task" },
  { action: "changing", wanted: "2040-04-12", receipt: "exact" },
  { action: "clearing", wanted: null, receipt: "exact" },
])("keeps or closes the shared editor after $action Due with a $receipt receipt", async ({ wanted, receipt }) => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, due: "2040-04-05" };
  const returned: Task = { ...first, due: receipt === "stale" ? first.due : wanted,
    id: receipt === "different task" ? "another-task" : first.id, updatedAt: 11 };
  fx.updateTask.mockResolvedValueOnce(receipt === "missing due" ? { ...returned, due: undefined } as unknown as Task : returned);
  await fx.show(first);
  const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Due"]'));
  await act(() => {
    if (wanted === null) must(button("Clear")).click();
    else editTaskText(input, wanted);
  });
  await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { due: wanted, base: first });
  if (receipt === "exact") {
    expect(fx.saved).toHaveBeenCalledExactlyOnceWith(returned);
    expect(fx.closed).toHaveBeenCalledOnce();
  } else {
    expect(fx.closed).not.toHaveBeenCalled();
    expect(fx.saved).not.toHaveBeenCalled();
    expect(input.value).toBe(wanted ?? "");
    expect(root.textContent).toContain("Team Board could not confirm this due date.");
    expect(must(button("Save")).disabled).toBe(false);
  }
});

it.each(["Save", "Close"] as const)(
  "keeps the exact shared task milestone chosen just before %s", async action => {
    const milestones: Milestone[] = ["first-release", "second-release"].map(id => ({ id, title: "Release", dueDate: null, status: "open" }));
    const fx = await sharedTitleFixture(true, milestones);
    await fx.show();
    const select = must(root.querySelector<HTMLSelectElement>("#ts-ms"));
    expect(select.value).toBe("");
    if (action === "Save") await act(() => editTaskText(fx.notes(), "My release checklist"));
    const previous = must(button(action));
    expect(previous.disabled).toBe(false);

    await act(async () => {
      select.value = "second-release";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      previous.click();
    });
    expect(fx.updateTask).not.toHaveBeenCalled();
    expect(fx.closed).not.toHaveBeenCalled();
    expect(select.value).toBe("second-release");

    if (action === "Close") {
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => must(button("Keep editing")).click());
      expect(select.value).toBe("second-release");
    }
    await act(async () => must(button("Save")).click());
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, {
      base: fx.first, milestoneId: "second-release", ...(action === "Save" ? { notes: "My release checklist" } : {}),
    });
    expect(fx.saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: fx.first.id, milestoneId: "second-release" }));
    expect(fx.closed).toHaveBeenCalledOnce();
  },
);

it.each(["Save", "Close"] as const)(
  "keeps the exact shared task custom-field edit made just before %s", async action => {
    const fx = await sharedTitleFixture(true, [], [
      { id: "review-detail", name: "Review detail", type: "text" },
      { id: "release-code", name: "Release code", type: "text" },
    ]);
    const first: Task = { ...fx.first, fields: { "review-detail": "Original review", "release-code": "R17" } };
    await fx.show(first);
    const field = must(root.querySelector<HTMLInputElement>("#ts-f-review-detail"));
    expect(field.value).toBe("Original review");
    const nextTitle = "Review teammate release notes";
    if (action === "Save") await act(() => editTaskText(fx.title(), nextTitle));
    const previous = must(button(action));
    expect(previous.disabled).toBe(false);

    const nextDetail = "Verify the rollout checklist";
    await act(async () => { editTaskText(field, nextDetail); previous.click(); });
    expect(fx.updateTask).not.toHaveBeenCalled();
    expect(fx.closed).not.toHaveBeenCalled();
    expect(field.value).toBe(nextDetail);

    if (action === "Close") {
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => must(button("Keep editing")).click());
      expect(field.value).toBe(nextDetail);
    }

    const saved: Task = { ...first, title: action === "Save" ? nextTitle : first.title,
      fields: { ...first.fields, "review-detail": nextDetail } };
    fx.updateTask.mockResolvedValueOnce(saved);
    await act(async () => { const commit = must(button("Save")); commit.click(); commit.click(); });
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, {
      base: first, fields: { "review-detail": nextDetail }, ...(action === "Save" ? { title: nextTitle } : {}),
    });
    expect(fx.saved).toHaveBeenCalledExactlyOnceWith(saved);
    expect(fx.closed).toHaveBeenCalledOnce();
  },
);

it.each(["stale title", "same title on another task", "exact", "Portal-trimmed"] as const)(
  "keeps or closes the ordinary shared title draft after a %s receipt", async receipt => {
    const fx = await sharedTitleFixture();
    const wanted = "Review teammate release notes";
    // Portal's trim accepts NEXT LINE at a boundary even though JavaScript trim leaves it.
    const raw = receipt === "Portal-trimmed" ? `\u0085${wanted}` : wanted;
    const returned = { ...fx.first, title: receipt === "stale title" ? fx.first.title : wanted,
      id: receipt === "same title on another task" ? "same-title-neighbour" : fx.first.id,
      notes: "A teammate updated the release checklist", updatedAt: 11 };
    fx.updateTask.mockResolvedValueOnce(returned);
    await fx.show();
    const field = fx.title();
    await act(() => editTaskText(field, raw));
    await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, { title: raw, base: fx.first });
    if (receipt === "exact" || receipt === "Portal-trimmed") {
      expect(fx.saved).toHaveBeenCalledExactlyOnceWith(returned);
      expect(fx.closed).toHaveBeenCalledOnce();
    } else {
      expect(fx.closed).not.toHaveBeenCalled();
      expect(fx.saved).not.toHaveBeenCalled();
      expect(field.value).toBe(raw);
      expect(root.textContent).toContain("Team Board could not confirm this title change.");
      expect(must(button("Save")).disabled).toBe(false);
    }
  },
);

it.each(["A teammate added acceptance criteria", ""])(
  "follows teammate Notes in a writable Task Sheet without resending them: %j", async notes => {
    const fx = await sharedTitleFixture();
    await fx.show();
    const field = fx.notes();
    await act(() => editTaskText(fx.title(), "My local title"));
    await fx.show({ ...fx.first, notes, updatedAt: 11 });
    expect(fx.notes()).toBe(field);
    expect(field.value).toBe(notes);
    expect(fx.title().value).toBe("My local title");
    expect(fx.updateTask).not.toHaveBeenCalled();

    await act(async () => must(button("Save")).click());
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, { title: "My local title", base: fx.first });
    expect(fx.current().notes).toBe(notes);
    expect(fx.closed).toHaveBeenCalledOnce();
  },
);

it("keeps edited shared Notes and the last shown base when the teammate updates the same task again", async () => {
  const fx = await sharedTitleFixture();
  await fx.show();
  const shown = "The teammate added draft acceptance criteria", next = "The teammate added release steps";
  const wanted = "My own edited acceptance criteria";
  await fx.show({ ...fx.first, notes: shown, updatedAt: 11 });
  expect(fx.notes().value).toBe(shown);
  await act(() => editTaskText(fx.notes(), wanted));
  await fx.show({ ...fx.first, notes: next, updatedAt: 12 });
  expect(fx.notes().value).toBe(wanted);
  expect(fx.updateTask).not.toHaveBeenCalled();

  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, { notes: wanted, base: { ...fx.first, notes: shown } });
  expect(fx.current().notes).toBe(next);
  expect(fx.notes().value).toBe(wanted);
  expect(fx.closed).not.toHaveBeenCalled();
  expect(root.textContent).toContain("A teammate changed notes.");
});

it.each(["stale labels", "missing labels", "reordered labels", "confirmed labels", "confirmed clear"] as const)(
  "retains the shared labels draft until the exact label receipt: %s", async mode => {
    const fx = await sharedTitleFixture();
    const first = { ...fx.first, labels: ["Old team tag"] };
    const clear = mode === "confirmed clear";
    // Portal trims this Unicode whitespace and keeps the first ASCII case-equivalent label.
    const ws = String.fromCodePoint(0x85);
    const raw = clear ? "" : `  Docs, ${ws}DOCS, ${ws}Review${ws}  `;
    const expected = clear ? [] : ["Docs", "Review"];
    const reply = { ...first, updatedAt: 11,
      labels: mode === "stale labels" ? first.labels : mode === "missing labels" ? undefined :
        mode === "reordered labels" ? [...expected].reverse() : expected };
    fx.updateTask.mockResolvedValueOnce(reply as Task);
    await fx.show(first);
    const input = must(root.querySelector<HTMLInputElement>("#ts-labels"));
    await act(() => editTaskText(input, raw));
    await act(async () => must(button("Save")).click());
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, {
      labels: clear ? [] : ["Docs", `${ws}DOCS`, `${ws}Review${ws}`], base: first,
    });
    if (!mode.startsWith("confirmed")) {
      expect(root.textContent).toContain("Team Board could not confirm these labels.");
      expect(input.value).toBe(raw);
      expect(fx.saved).not.toHaveBeenCalled();
      expect(fx.closed).not.toHaveBeenCalled();
    } else {
      expect(fx.saved).toHaveBeenCalledExactlyOnceWith(reply);
      expect(fx.closed).toHaveBeenCalledTimes(1);
    }
  },
);

it.each([false, true])("preserves the latest shared labels when toggling the Decision label before repaint: %s", async marked => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, labels: marked ? ["Docs", "Decision"] : ["Docs"] };
  await fx.show(first);
  const input = must(root.querySelector<HTMLInputElement>("#ts-labels"));
  const decision = must(button(marked ? "Unmark decision" : "Mark as decision"));
  const wanted = marked ? ["Docs", "Release team"] : ["Docs", "Release team", "Decision"];
  await act(() => {
    editTaskText(input, marked ? "Docs, Release team, Decision" : "Docs, Release team");
    decision.click();
  });
  expect(input.value).toBe(wanted.join(", "));
  expect(fx.updateTask).not.toHaveBeenCalled();
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { labels: wanted, base: first });
  expect(fx.current().labels).toEqual(wanted);
  expect(fx.closed).toHaveBeenCalledOnce();
});

it("waits for the labels input method before staging a Decision label", async () => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, labels: ["Docs"] };
  await fx.show(first);
  const input = must(root.querySelector<HTMLInputElement>("#ts-labels"));
  const mark = must(button("Mark as decision"));
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    editTaskText(input, "Docs, 候補");
    mark.click();
  });
  expect(input.value).toBe("Docs, 候補");
  expect(mark.disabled).toBe(true);
  expect(must(button("Save")).disabled).toBe(true);
  expect(fx.updateTask).not.toHaveBeenCalled();

  await act(() => {
    input.value = "Docs, 設計";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(() => mark.click());
  expect(input.value).toBe("Docs, 設計, Decision");
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { labels: ["Docs", "設計", "Decision"], base: first });
});

it("waits for composed Notes before inserting a decision template", async () => {
  const fx = await sharedTitleFixture();
  const first = { ...fx.first, labels: ["Docs", "Decision"] };
  await fx.show(first);
  const notes = fx.notes();
  const insert = must(button("Insert decision template"));
  const calls = portal.request.mock.calls.length;
  expect(insert.disabled).toBe(false);
  await act(() => {
    notes.focus();
    notes.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    editTaskText(notes, "せっけい");
    insert.click();
  });
  expect.soft(notes.value).toBe("せっけい");
  expect.soft(insert.disabled).toBe(true);
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(portal.request).toHaveBeenCalledTimes(calls);

  const finished = "設計レビュー";
  await act(() => {
    notes.value = finished;
    notes.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(notes.value).toBe(finished);
  expect(insert.disabled).toBe(false);
  await act(() => { insert.click(); insert.click(); });
  expect(notes.value.startsWith(`${finished}\n\n## Context`)).toBe(true);
  expect(notes.value.match(/^## Context$/gm)).toHaveLength(1);
  expect(notes.value.match(/^## Review date$/gm)).toHaveLength(1);
  expect(fx.updateTask).not.toHaveBeenCalled();
  expect(portal.request).toHaveBeenCalledTimes(calls);

  const reviewedNotes = notes.value;
  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { notes: reviewedNotes, base: first });
  expect(fx.current().notes).toBe(reviewedNotes);
});

it.each([
  { receipt: "stale", wanted: "Keep the new release checklist", confirmed: false },
  { receipt: "different task", wanted: "Keep the new release checklist", confirmed: false },
  { receipt: "different board", wanted: "Keep the new release checklist", confirmed: false },
  { receipt: "stale after clearing", wanted: "", confirmed: false },
  { receipt: "cleared", wanted: "", confirmed: true },
  { receipt: "Portal-trimmed", wanted: "  Preserve this indentation\n\t\u0085", confirmed: true },
])("keeps or closes the ordinary shared Notes draft after a $receipt receipt", async ({ receipt, wanted, confirmed }) => {
  const fx = await sharedTitleFixture();
  const returned: Task = {
    ...fx.first,
    id: receipt === "different task" ? "same-title-neighbour" : fx.first.id,
    boardId: receipt === "different board" ? "other-board" : fx.first.boardId,
    notes: receipt.startsWith("stale") ? fx.first.notes : receipt === "Portal-trimmed" ? "  Preserve this indentation" : wanted,
    updatedAt: 11,
  };
  fx.updateTask.mockResolvedValueOnce(returned);
  await fx.show();
  const field = fx.notes();
  await act(() => editTaskText(field, wanted));
  await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
  expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(fx.first.id, { notes: wanted, base: fx.first });
  if (confirmed) {
    expect(fx.saved).toHaveBeenCalledExactlyOnceWith(returned);
    expect(fx.closed).toHaveBeenCalledOnce();
  } else {
    expect(fx.closed).not.toHaveBeenCalled();
    expect(fx.saved).not.toHaveBeenCalled();
    expect(field.value).toBe(wanted);
    expect(root.textContent).toContain("Team Board could not confirm these notes.");
    expect(must(button("Save")).disabled).toBe(false);
  }
});

it("follows the confirmed teammate Status in a writable Task Sheet without saving a move", async () => {
  const fx = await sharedTitleFixture();
  const opened = { ...fx.first, column: "todo" };
  await fx.show(opened);
  const status = must(root.querySelector<HTMLSelectElement>("#ts-col"));
  expect(status.value).toBe("todo");
  await act(() => editTaskText(fx.notes(), "Keep my release checklist"));
  await fx.show({ ...opened, column: "doing", updatedAt: 11 });
  expect(root.querySelector("#ts-col")).toBe(status);
  expect(status.value).toBe("doing");
  expect(fx.notes().value).toBe("Keep my release checklist");
  expect(fx.updateTask).not.toHaveBeenCalled();

  await act(async () => must(button("Save")).click());
  expect(fx.updateTask).toHaveBeenCalledTimes(1);
  const patch = must(fx.updateTask.mock.calls[0])[1];
  expect(patch.notes).toBe("Keep my release checklist");
  expect(patch).not.toHaveProperty("column");
  expect(fx.current().column).toBe("doing");
  expect(fx.closed).toHaveBeenCalledOnce();
});

it.each(["unchanged after viewing", "moved again by a teammate"] as const)(
  "saves a writable Task Sheet Status draft against the last confirmed status: %s", async mode => {
    const fx = await sharedTitleFixture();
    const opened = { ...fx.first, column: "todo" };
    await fx.show(opened);
    const status = must(root.querySelector<HTMLSelectElement>("#ts-col"));
    await fx.show({ ...opened, column: "doing", updatedAt: 11 });
    await act(() => {
      status.value = "done";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });
    if (mode === "moved again by a teammate") await fx.show({ ...opened, column: "todo", updatedAt: 12 });
    expect(status.value).toBe("done");
    expect(fx.updateTask).not.toHaveBeenCalled();

    await act(async () => must(button("Save")).click());
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(opened.id, expect.objectContaining({
      column: "done", base: expect.objectContaining({ column: "doing" }),
    }));
    if (mode === "moved again by a teammate") {
      expect(fx.current().column).toBe("todo");
      expect(fx.saved).not.toHaveBeenCalled();
      expect(fx.closed).not.toHaveBeenCalled();
      expect(status.value).toBe("done");
      expect(root.textContent).toContain("A teammate changed column.");
    } else {
      expect(fx.current().column).toBe("done");
      expect(fx.saved).toHaveBeenCalledExactlyOnceWith(fx.current());
      expect(fx.closed).toHaveBeenCalledOnce();
    }
  },
);

it.each(["known merge", "only teammate", "unseen teammate", "unexpected merge"] as const)(
  "requires the exact known shared Notes merge before closing: %s", async receipt => {
    const fx = await sharedTitleFixture();
    const first = { ...fx.first, notes: "Draft the agenda\nKeep the meeting short\nCheck the checklist" };
    const myDraft = "Publish the agenda\nKeep the meeting short\nCheck the checklist";
    const peerDraft = "Draft the agenda\nKeep the meeting short\nSign off the checklist";
    const combined = "Publish the agenda\nKeep the meeting short\nSign off the checklist";
    const peerEdit = { ...first, notes: peerDraft, updatedAt: 11 };
    const returned = { ...peerEdit, updatedAt: 12,
      notes: receipt === "only teammate" ? peerDraft : receipt === "unexpected merge" ? combined + "\nAnother change" : combined };
    await fx.show(first);
    const field = fx.notes();
    await act(() => editTaskText(field, myDraft));
    if (receipt !== "unseen teammate") await fx.show(peerEdit);
    expect(fx.notes()).toBe(field);
    expect(field.value).toBe(myDraft);
    expect(fx.updateTask).not.toHaveBeenCalled();

    fx.updateTask.mockResolvedValueOnce(returned);
    await act(async () => must(button("Save")).click());
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(first.id, { notes: myDraft, base: first });
    if (receipt === "known merge") {
      expect(fx.saved).toHaveBeenCalledExactlyOnceWith(returned);
      expect(fx.closed).toHaveBeenCalledOnce();
    } else {
      expect(fx.saved).not.toHaveBeenCalled();
      expect(fx.closed).not.toHaveBeenCalled();
      expect(field.value).toBe(myDraft);
      expect(root.textContent).toContain("Team Board could not confirm these notes.");
    }
  },
);

it.each(["old status", "different task", "different board", "exact status"] as const)(
  "keeps the shared Task Sheet Status choice until the exact move is confirmed: %s", async outcome => {
    const fx = await sharedTitleFixture();
    const opened = { ...fx.first, column: "todo" };
    const returned: Task = {
      ...opened, id: outcome === "different task" ? "same-title-other-card" : opened.id,
      boardId: outcome === "different board" ? "other-board" : opened.boardId,
      column: outcome === "old status" ? "todo" : "doing", updatedAt: 11,
    };
    fx.updateTask.mockResolvedValueOnce(returned);
    await fx.show(opened);
    const status = must(root.querySelector<HTMLSelectElement>("#ts-col"));
    await act(() => {
      status.value = "doing";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { const save = must(button("Save")); save.click(); save.click(); });
    expect(fx.updateTask).toHaveBeenCalledExactlyOnceWith(opened.id, expect.objectContaining({ column: "doing", base: opened }));

    if (outcome === "exact status") {
      expect(fx.saved).toHaveBeenCalledExactlyOnceWith(returned);
      expect(fx.closed).toHaveBeenCalledOnce();
    } else {
      expect(fx.saved).not.toHaveBeenCalled();
      expect(fx.closed).not.toHaveBeenCalled();
      expect(status.value).toBe("doing");
      expect(root.textContent).toContain("Team Board could not confirm this status change.");
      expect(must(button("Save")).disabled).toBe(false);
    }
  },
);
