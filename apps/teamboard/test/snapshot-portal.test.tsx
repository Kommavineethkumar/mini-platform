// @vitest-environment happy-dom
import { execFileSync } from "node:child_process";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ShareDialog } from "../src/Overlays";
import { boardApi, type PortalClient } from "../src/portal";
import type { Board, Task } from "../src/core";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()), mini: { ui: { toast } },
}));
const fixture = process.env.MINI_TEAMBOARD_SNAPSHOT_FIXTURE;

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected rendered snapshot control");
  return value;
}

it.skipIf(!fixture)("shares one reviewed board snapshot on a disposable Portal", async () => {
  type Member = { id: string; token: string };
  const f = JSON.parse(fixture ?? "{}") as {
    base: string; org: string; workspace: string; project: string; author: Member; peer: Member; control: Member;
  };
  const endpoint = new URL(f.base);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !endpoint.port || endpoint.pathname !== "/portal/v1") {
    throw new Error("Expected a disposable loopback Portal");
  }
  const raw = (token: string, method: string, path: string, body?: unknown) => fetch(f.base + path, {
    method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = { account: "fixture", org: `fixture/${f.org}`, workspace: `fixture/${f.workspace}`, project: `fixture/${f.project}` };
  const exactTitle = "Reviewed snapshot without notes";
  const marker = "PRIVATE-FIXTURE-NOTE: not included in the share";
  const board: Board = { id: "fixture-board", workspace: { id: f.workspace, name: "Shared area" }, project: { id: f.project, name: "Project area" },
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const task: Task = { id: "fixture-task", boardId: board.id, workspaceId: f.workspace, projectId: f.project, title: "Review only this task",
    notes: marker, column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: f.author.id, name: "Author" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };

  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  const writes: { path: string; body: unknown }[] = [];
  let id: string | undefined;
  const client: PortalClient = {
    async request(method, path, body) {
      expect(method).toBe("POST");
      writes.push({ path, body });
      const response = await raw(f.author.token, method, path, body);
      if (!response.ok) throw new Error(`Portal refused snapshot: ${response.status}`);
      const saved = await response.json();
      id = saved.snapshot.id;
      await reply;
      return saved;
    },
  };
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(<ShareDialog api={boardApi(client, ctx)} board={board} scope={{ workspaceId: f.workspace, projectId: f.project }}
      filter={{ who: "everyone", query: "", quick: [], field: null }} total={1} shown={[task]} view="board" onClose={() => render(null, root)} />, root); });
    const button = required([...root.querySelectorAll("button")].find(e => e.textContent?.trim() === "Share snapshot"));
    const title = required(root.querySelector<HTMLInputElement>('input[type="text"]'));
    const notes = required(root.querySelector<HTMLInputElement>('input[type="checkbox"]'));
    await act(async () => {
      title.value = exactTitle;
      title.dispatchEvent(new Event("input", { bubbles: true }));
      notes.checked = false;
      notes.dispatchEvent(new Event("change", { bubbles: true }));
      button.click(); button.click();
    });
    await vi.waitFor(() => expect(id).toBeTruthy());
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ path: `/orgs/${f.org}/snapshots`, body: {
      title: exactTitle, kind: "report", visibility: "org", workspaceId: f.workspace, projectId: f.project,
    } });
    expect(toast).not.toHaveBeenCalled();
    const read = await raw(f.peer.token, "GET", `/snapshots/${id}`);
    expect(read.status).toBe(200);
    const saved = await read.json();
    expect(saved.snapshot).toMatchObject({ id, title: exactTitle, projectId: f.project });
    expect(JSON.stringify(saved.content)).toContain(task.title);
    expect(JSON.stringify(saved.content)).not.toContain(marker);
    expect((await raw(f.control.token, "GET", `/snapshots/${id}`)).status).toBe(404);
    const list = await raw(f.peer.token, "GET", `/orgs/${f.org}/snapshots`);
    expect((await list.json()).snapshots).toHaveLength(1);
    await act(async () => { release(); });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));

    const bun = process.env.MINI_TEAMBOARD_READER_BUN;
    if (!bun?.startsWith("/")) throw new Error("Use the disposable Portal runner for the teammate view.");
    const vars = { ...process.env };
    delete vars.MINI_TEAMBOARD_SNAPSHOT_FIXTURE;
    execFileSync(bun, ["run", "test", "src/packet-history-ui.test.ts", "-t", "opens the saved Team Board snapshot as the intended teammate"], {
      cwd: "../portal", timeout: 15000, stdio: "inherit",
      env: { ...vars, MINI_TEAMBOARD_SNAPSHOT_READER: JSON.stringify({
        base: f.base, org: f.org, project: f.project, peer: f.peer, control: f.control, existing: { id, title: exactTitle, content: task.title },
      }) },
    });
  } finally {
    release();
    act(() => render(null, root));
    root.remove();
  }
}, 23000);

it("requires a fresh snapshot review when the tasks change under the confirmation", async () => {
  const ctx = { account: "fixture", org: "fixture/org", workspace: "fixture/workspace" };
  const request = vi.fn().mockImplementation((_method, _path, body: { title: string }) => Promise.resolve({ snapshot: {
    id: "snap_fixture", title: body.title, kind: "report", visibility: "org", workspaceId: "workspace", projectId: null,
  } }));
  const api = boardApi({ request }, ctx);
  const board: Board = { id: "board", workspace: { id: "workspace", name: "Shared area" }, project: null,
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const task = (id: string, title: string): Task => ({ id, title, boardId: board.id, workspaceId: "workspace", projectId: null,
    notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "fixture", name: "Author" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 });
  const original = task("a", "Original task"), replacement = task("b", "Replacement task");
  const root = document.body.appendChild(document.createElement("div"));
  const show = (shown: Task[]) => act(() => render(<ShareDialog api={api} board={board} scope={{ workspaceId: "workspace" }}
    filter={{ who: "everyone", query: "", quick: [], field: null }} total={1} shown={shown} view="board" onClose={() => {}} />, root));
  const submit = () => act(() => required([...root.querySelectorAll("button")].find(e => e.textContent?.trim() === "Share snapshot")).click());
  try {
    await show([original]);
    await show([replacement]);
    await submit();
    expect(request).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Reopen Share to review");
    await act(() => render(null, root));
    await show([replacement]);
    await show([structuredClone(replacement)]);
    await submit();
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(request.mock.calls[0])).toContain("Replacement task");
    expect(JSON.stringify(request.mock.calls[0])).not.toContain("Original task");
  } finally { await act(() => render(null, root)); root.remove(); }
});

it.each([
  ["same-title milestone", {milestone: {id: "old", title: "Review release"}}, {milestone: {id: "current", title: "Review release"}}],
  ["task kind", {kind: "tasks"}, {kind: "decisions"}],
] as const)("requires a fresh snapshot review when only the %s filter changes", async (_label, before, after) => {
  const ctx = { account: "fixture", org: "fixture/org", workspace: "fixture/workspace" };
  const request = vi.fn(async (_method: string, _path: string, body: {title: string; content: string}) => ({ snapshot: {
    id: "snap_fixture", title: body.title, kind: "report", visibility: "org", workspaceId: "workspace", projectId: null,
  } }));
  const api = boardApi({request: request as PortalClient["request"]}, ctx);
  const board: Board = { id: "board", workspace: { id: "workspace", name: "Shared area" }, project: null,
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const root = document.body.appendChild(document.createElement("div"));
  const show = (change: typeof before | typeof after) => act(() => render(
    <ShareDialog api={api} board={board} scope={{workspaceId: "workspace"}} total={2} shown={[]} view="board"
      filter={{who: "everyone", query: "", quick: [], field: null, ...change}} onClose={() => {}} />, root));
  const submit = () => act(() => required([...root.querySelectorAll("button")].find(e => e.textContent?.trim() === "Share snapshot")).click());
  try {
    await show(before);
    const title = required(root.querySelector<HTMLInputElement>('input[type="text"]'));
    const exactTitle = "Reviewed empty selection";
    await act(() => { title.value = exactTitle; title.dispatchEvent(new Event("input", {bubbles: true})); });
    await show(after);
    await submit();
    expect(request).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Reopen Share to review");
    expect(title.value).toBe(exactTitle);

    await act(() => render(null, root));
    await show(after);
    await show(structuredClone(after));
    await submit();
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/orgs/org/snapshots",
      expect.objectContaining({workspaceId: "workspace", visibility: "org"}));
    const body = JSON.parse(required(request.mock.calls[0])[2].content);
    expect(body).toMatchObject({filter: after, counts: {shown: 0, total: 2}, tasks: []});
  } finally { await act(() => render(null, root)); root.remove(); }
});

it("only shares the finalized title with teammates after text composition ends", async () => {
  const request = vi.fn().mockResolvedValue({ snapshot: {
    id: "snap_fixture", title: "共同レビュー", kind: "report", visibility: "org", workspaceId: "workspace", projectId: null,
  } });
  const ctx = { account: "fixture", org: "fixture/org", workspace: "fixture/workspace" };
  const board: Board = { id: "board", workspace: { id: "workspace", name: "Shared area" }, project: null,
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<ShareDialog api={boardApi({ request }, ctx)} board={board} scope={{ workspaceId: "workspace" }}
      filter={{ who: "everyone", query: "", quick: [], field: null }} total={0} shown={[]} view="board" onClose={() => {}} />, root));
    const title = required(root.querySelector<HTMLInputElement>('input[type="text"]'));
    const share = required([...root.querySelectorAll("button")].find(e => e.textContent?.trim() === "Share snapshot"));
    await act(() => {
      title.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      title.value = "きょうどう";
      title.dispatchEvent(new Event("input", { bubbles: true }));
      share.click();
    });
    expect(request).not.toHaveBeenCalled();
    expect(share.disabled).toBe(true);
    await act(() => {
      title.value = "共同レビュー";
      title.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    await act(() => { share.click(); share.click(); });
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/orgs/org/snapshots", expect.objectContaining({ title: "共同レビュー" }));
  } finally { await act(() => render(null, root)); root.remove(); }
});

it.each([
  ["unflagged Escape", "clean Escape"],
  ["header Close", "explicit Cancel"],
  ["backdrop", "deliberate Share"],
] as const)("keeps an actively composing snapshot title on %s", async (dismiss, done) => {
  const titleText = "共同レビュー";
  const request = vi.fn().mockResolvedValue({ snapshot: {
    id: "snap_fixture", title: titleText, kind: "report", visibility: "org", workspaceId: "workspace", projectId: null,
  } });
  const ctx = { account: "fixture", org: "fixture/org", workspace: "fixture/workspace" };
  const board: Board = { id: "board", workspace: { id: "workspace", name: "Shared area" }, project: null,
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const root = document.body.appendChild(document.createElement("div"));
  const close = vi.fn(() => render(null, root));
  try {
    await act(() => render(<ShareDialog api={boardApi({ request }, ctx)} board={board} scope={{ workspaceId: "workspace" }}
      filter={{ who: "everyone", query: "", quick: [], field: null }} total={0} shown={[]} view="board" onClose={close} />, root));
    const dlg = required(root.querySelector('[role="dialog"]'));
    const title = required(dlg.querySelector<HTMLInputElement>('input[type="text"]'));
    const notes = required(dlg.querySelector<HTMLInputElement>('input[type="checkbox"]'));
    const button = (name: string) => required([...dlg.querySelectorAll("button")].find(e => e.textContent?.trim() === name));
    const pressEscape = () => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      title.dispatchEvent(event);
      return event;
    };
    let key: KeyboardEvent | undefined;
    await act(() => {
      notes.checked = false;
      notes.dispatchEvent(new Event("change", { bubbles: true }));
      title.focus();
      title.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      title.value = "きょうどう";
      title.dispatchEvent(new Event("input", { bubbles: true }));
      if (dismiss === "unflagged Escape") key = pressEscape();
      else if (dismiss === "header Close") required(dlg.querySelector<HTMLButtonElement>('button[aria-label="Close"]')).click();
      else required(dlg.previousElementSibling as HTMLElement | null).click();
    });
    expect.soft(root.contains(title), "passive dismissal must keep the composing field mounted").toBe(true);
    expect.soft(close).not.toHaveBeenCalled();
    if (key) expect.soft(key.defaultPrevented).toBe(false);
    expect(request).not.toHaveBeenCalled();
    if (!root.contains(title)) return;
    expect(title.value).toBe("きょうどう");
    expect(notes.checked).toBe(false);
    if (done === "explicit Cancel") {
      await act(() => button("Cancel").click());
    } else {
      await act(() => {
        title.value = titleText;
        title.dispatchEvent(new Event("compositionend", { bubbles: true }));
      });
      expect(title.value).toBe(titleText);
      if (done === "clean Escape") await act(() => { pressEscape(); });
      else {
        const share = button("Share snapshot");
        await act(async () => { share.click(); share.click(); });
      }
    }
    expect(close).toHaveBeenCalledOnce();
    expect(root.contains(title)).toBe(false);
    if (done === "deliberate Share") {
      expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/orgs/org/snapshots", expect.objectContaining({ title: titleText }));
    } else {
      expect(request).not.toHaveBeenCalled();
    }
  } finally { await act(() => render(null, root)); root.remove(); }
});

it.each(["missing snapshot", "incomplete metadata", "exact metadata"] as const)("checks the board snapshot acknowledgement: %s", async outcome => {
  toast.mockClear();
  const ctx = { account: "fixture", org: "fixture/org", workspace: "fixture/workspace", project: "fixture/project" };
  const board: Board = { id: "board", workspace: { id: "workspace", name: "Shared area" }, project: { id: "project", name: "Release project" },
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] };
  const title = "Release review draft";
  const exact = { id: "snap_fixture", title, kind: "report", visibility: "org", workspaceId: "workspace", projectId: "project" };
  const result = outcome === "missing snapshot" ? {} : { snapshot: outcome === "incomplete metadata" ? { ...exact, projectId: undefined } : exact };
  let settle = () => {};
  const pending = new Promise<typeof result>(resolve => { settle = () => resolve(result); });
  const request = vi.fn().mockReturnValue(pending);
  const close = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => required([...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Share snapshot"));
  try {
    await act(() => render(<ShareDialog api={boardApi({ request }, ctx)} board={board} scope={{ workspaceId: "workspace", projectId: "project" }}
      filter={{ who: "everyone", query: "", quick: [], field: null }} total={0} shown={[]} view="board" onClose={close} />, root));
    const input = required(root.querySelector<HTMLInputElement>('input[type="text"]'));
    await act(() => {
      input.value = title;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const submit = button();
      submit.click();
      submit.click();
    });
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/orgs/org/snapshots", expect.objectContaining({ title, workspaceId: "workspace", projectId: "project" }));
    expect(close).not.toHaveBeenCalled();
    await act(async () => { settle(); await pending; });
    expect(request).toHaveBeenCalledTimes(1);
    if (outcome === "exact metadata") {
      expect(toast).toHaveBeenCalledExactlyOnceWith("Shared with members of Shared area · Release project. They can open it in Portal.");
      expect(close).toHaveBeenCalledOnce();
    } else {
      expect.soft(toast).not.toHaveBeenCalled();
      expect.soft(close).not.toHaveBeenCalled();
      expect.soft(root.textContent).toContain("Check Shared in Portal before sending another copy.");
      expect(input.value).toBe(title);
    }
  } finally { settle(); await act(() => render(null, root)); root.remove(); }
});
