// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { BoardData, Task } from "../src/core";

const fx = vi.hoisted(() => ({
  portal: vi.fn(), fresh: vi.fn(), sync: vi.fn(async () => {}), poll: (() => {}) as () => void,
  context: { account:"acct", org:"acct/org", workspace:"acct/ws", project:"acct/prj" },
}));
vi.mock("@mini/sdk", async load => ({ ...(await load<object>()), mini: {
  context:fx.context, view:{ id:"main" }, kv:{ get:async () => undefined },
  ui:{ toast() {} }, on:() => () => {}, onActive:() => () => {},
  activeInterval:() => () => {}, request:fx.fresh, portal:{ request:fx.portal },
} }));
vi.mock("../src/live", () => ({ useLiveSync: ({ onChange }: { onChange: () => void }) => { fx.poll = onChange; return true; } }));
vi.mock("../src/sidebar", () => ({ syncSidebar:fx.sync, onSidebarActivate:() => () => {} }));

const root = document.createElement("div");
const original: Task = { id:"original", title:"Release", boardId:"board", workspaceId:"ws", projectId:"prj", column:"todo", order:0,
  notes:"First task", due:null, assignee:null, assigneeLabel:null, labels:[], fields:{}, createdBy:{ id:"a", name:"A" },
  via:null, createdAt:1, updatedAt:1, commentCount:0 };
const replacement = { ...original, id:"replacement", notes:"Second task", order:1, createdBy:{ id:"b", name:"B" } };
const notes = () => root.querySelector<HTMLTextAreaElement>("#ts-notes");
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
const row = (task: Task) => root.querySelector<HTMLButtonElement>(`[data-task="${task.id}"]`);
const writeNotes = (text: string) => act(() => {
  const input = notes()!;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles:true }));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.resetAllMocks();
});

it.each(["still open", "replaced after refresh"] as const)("applies a delayed task Save only to its originating sheet: %s", async scenario => {
  let tasks = [original, replacement];
  const board = (): BoardData => ({
    board:{ id:"board", orgId:"org", workspaceId:"ws", projectId:"prj", onboarded:true,
      workspace:{ id:"ws", name:"Workspace" }, project:{ id:"prj", name:"Project" },
      columns:[{ id:"todo", name:"To do" }], fields:[], cardFields:[] },
    tasks, people:[], can:{ write:true, delete:false, columns:false },
  });
  let resolveReply!: (reply: { task: Task }) => void;
  const heldReply = new Promise<{ task:Task }>(resolve => { resolveReply = resolve; });
  const saved = { ...original, notes:"A’s saved notes", updatedAt:2 };
  fx.portal.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "PATCH" && path === "tasks/original") {
      tasks = [saved, replacement];
      return heldReply;
    }
    if (method !== "GET") throw new Error("Unexpected fixture write");
    if (path === "projects/prj/board") return board();
    if (path === "me") return { user:{ id:"a", name:"A" } };
    return { milestones:[], comments:[], members:[], decisions:[], references:[] };
  });
  fx.fresh.mockImplementation(async (_method: string, path: string) => path.endsWith("/comments") ? { comments:[] } : board());
  document.body.append(root);
  await act(async () => render(<Board ctx={fx.context} />, root));
  await vi.waitFor(() => expect(row(original)).not.toBeNull());
  await act(() => row(original)!.click());
  await vi.waitFor(() => expect(notes()?.value).toBe("First task"));
  await writeNotes(saved.notes);
  await act(() => button("Save")!.click());

  const writes = () => fx.portal.mock.calls.filter(([, method]) => method !== "GET");
  expect(writes()).toEqual([["acct", "PATCH", "tasks/original", expect.objectContaining({ notes:saved.notes })]]);
  expect(button("Saving…")?.disabled).toBe(true);
  const beforeSync = fx.sync.mock.calls.length;
  const deliver = () => act(async () => {
    resolveReply({ task:saved });
    await heldReply;
    // Drain the fulfilled Portal request and its resulting Board render.
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  if (scenario === "still open") {
    await deliver();
    await vi.waitFor(() => expect(notes()).toBeNull());
    expect(fx.sync).toHaveBeenCalledTimes(beforeSync + 1);
    await act(() => row(saved)!.click());
    expect(notes()?.value).toBe(saved.notes);
  } else {
    // Another teammate's confirmed Board change removed the first row, not the same-title second task.
    tasks = [replacement];
    await act(() => fx.poll());
    await vi.waitFor(() => expect(row(original)).toBeNull());
    await vi.waitFor(() => expect(notes()).toBeNull());
    await act(() => row(replacement)!.click());
    await vi.waitFor(() => expect(notes()?.value).toBe("Second task"));
    const draft = notes();
    await writeNotes("Unsent notes on the replacement task");
    await deliver();
    expect(notes()).toBe(draft);
    expect(notes()?.value).toBe("Unsent notes on the replacement task");
    expect(fx.sync).toHaveBeenCalledTimes(beforeSync);
  }
  expect(writes()).toHaveLength(1);
  expect(fx.fresh.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
});
