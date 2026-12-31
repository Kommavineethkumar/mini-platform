// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { BoardData, Comment, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const fx = vi.hoisted(() => ({
  portal: vi.fn(), fresh: vi.fn(), sync: vi.fn(async () => {}), poll: (() => {}) as () => void,
  context: { account:"acct", org:"acct/org", workspace:"acct/ws", project:"acct/prj" },
}));
vi.mock("@mini/sdk", async load => ({ ...(await load<object>()), mini: {
  context:fx.context, view:{ id:"main" }, kv:{ get:async () => undefined },
  ui:{ toast() {} }, on:() => () => {}, onActive:() => () => {},
  activeInterval:() => () => {}, request:fx.fresh, portal:{ request:fx.portal },
} }));
vi.mock("../src/live", async load => ({ ...await load<object>(),
  useLiveSync: ({ onChange }: { onChange: () => void }) => { fx.poll = onChange; return true; },
}));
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
  const input = must(notes());
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles:true }));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.resetAllMocks();
});

it.each(["still open", "newer teammate edit", "replaced after refresh"] as const)("handles a delayed task Save for the originating sheet: %s", async scenario => {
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
  await act(() => must(row(original)).click());
  await vi.waitFor(() => expect(notes()?.value).toBe("First task"));
  await writeNotes(saved.notes);
  await act(() => must(button("Save")).click());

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
    await act(() => must(row(saved)).click());
    expect(notes()?.value).toBe(saved.notes);
  } else if (scenario === "newer teammate edit") {
    // The first save was accepted, but its older acknowledgement is still in flight.
    // The existing Board refresh already saw the teammate's subsequent edit to that same task.
    const newer = { ...saved, title:"Release candidate retitled by B", updatedAt:3 };
    tasks = [newer, replacement];
    const title = () => row(original)?.querySelector(".t-title")?.textContent;
    await act(() => fx.poll());
    await vi.waitFor(() => expect(title()).toBe(newer.title));
    expect(button("Saving…")?.disabled).toBe(true);

    await deliver();
    expect(notes()).toBeNull();
    expect(title()).toBe(newer.title);
    expect(row(replacement)?.querySelector(".t-title")?.textContent).toBe(replacement.title);
    expect(fx.sync).toHaveBeenCalledTimes(beforeSync + 1);
    await act(() => must(row(newer)).click());
    expect(root.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value).toBe(newer.title);
    expect(notes()?.value).toBe(saved.notes);
  } else {
    // Another teammate's confirmed Board change removed the first row, not the same-title second task.
    tasks = [replacement];
    await act(() => fx.poll());
    await vi.waitFor(() => expect(row(original)).toBeNull());
    await vi.waitFor(() => expect(notes()).toBeNull());
    expect(root.querySelector('textarea[aria-label="Notes draft to copy"]')).toBeNull();
    await act(() => must(row(replacement)).click());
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

it.each(["commit already counted", "refresh before commit", "no competing refresh"] as const)(
  "does not guess from a held shared comment acknowledgment: %s", async ordering => {
    const comments: Comment[] = [];
    const writers: string[] = [];
    const readBoard = vi.fn((): BoardData => ({
      board:{ id:"board", orgId:"org", workspaceId:"ws", projectId:"prj", onboarded:true,
        workspace:{ id:"ws", name:"Workspace" }, project:{ id:"prj", name:"Project" },
        columns:[{ id:"todo", name:"To do" }], fields:[], cardFields:[] },
      tasks:[{ ...original, commentCount:comments.length }, replacement],
      people:[], can:{ write:true, delete:false, columns:false },
    }));
    const commit = (actor: "a" | "b", body: string) => {
      const comment: Comment = {
        id:`comment-${actor}`, taskId:original.id, author:{ id:actor, name:actor.toUpperCase() },
        via:null, body, createdAt:comments.length + 1,
      };
      comments.push(comment);
      return { comment };
    };
    const savedCopy = () => ({ comments:comments.map(comment => ({ ...comment })) });
    const path = "tasks/original/comments";
    let sentBody: string;
    let seen: { comment: Comment } | undefined;
    let deliver!: (reply: { comment: Comment }) => void;
    const held = new Promise<{ comment: Comment }>(resolve => { deliver = resolve; });
    fx.portal.mockImplementation(async (_account: string, method: string, route: string, body: { body: string }) => {
      if (method === "POST" && route === path) {
        writers.push("a");
        sentBody = body.body;
        if (ordering === "commit already counted") seen = commit("a", sentBody);
        return held;
      }
      if (method !== "GET") throw new Error("Unexpected author fixture write");
      if (route === "projects/prj/board") return readBoard();
      if (route === "me") return { user:{ id:"a", name:"A" } };
      return { milestones:[], comments:[], members:[], decisions:[], references:[] };
    });
    fx.fresh.mockImplementation(async (_method: string, route: string) => route.endsWith("/comments") ? savedCopy() : readBoard());
    const peerRequest = (async (method: string, route: string, body: { body: string }) => {
      if (route === `/${path}` && method === "POST") {
        writers.push("b");
        return commit("b", body.body);
      }
      if (route === `/${path}` && method === "GET") return savedCopy();
      throw new Error("Unexpected teammate fixture action");
    }) as PortalClient["request"];
    const peer = boardApi({ request:peerRequest }, { ...fx.context, account:"peer-acct" });
    const addPeer = () => peer.addComment(original.id, "A teammate’s separate comment");
    if (ordering === "no competing refresh") await addPeer();
    document.body.append(root);
    await act(() => render(<Board ctx={fx.context} />, root));
    await vi.waitFor(() => expect(row(original)).not.toBeNull());
    await act(() => must(row(original)).click());
    const input = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    const badge = () => row(original)?.querySelector(".cc")?.getAttribute("title");
    await vi.waitFor(() => expect(input()).toBeTruthy());
    await act(() => {
      input().value = "My single confirmed comment";
      input().dispatchEvent(new Event("input", { bubbles:true }));
    });
    await act(() => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
    });
    expect(fx.portal.mock.calls.filter(([, method]) => method !== "GET")).toEqual([
      ["acct", "POST", path, expect.objectContaining({ body:"My single confirmed comment" })],
    ]);

    if (ordering !== "no competing refresh") {
      await addPeer();
      await act(() => fx.poll());
      await vi.waitFor(() => expect(badge()).toBe(ordering === "commit already counted" ? "2 comments" : "1 comment"));
    }
    const before = readBoard.mock.calls.length;
    await act(async () => {
      deliver(seen ?? commit("a", sentBody));
      await held;
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(input().value).toBe("");
    expect(badge()).toBe(ordering === "refresh before commit" ? "1 comment" : "2 comments");
    expect(readBoard).toHaveBeenCalledTimes(before);
    expect(row(replacement)?.querySelector(".cc")).toBeNull();
    expect(writers.sort()).toEqual(["a", "b"]);

    // A refresh that preceded the commit cannot certify the total. The existing next refresh settles it.
    if (ordering === "refresh before commit") {
      await act(() => fx.poll());
      await vi.waitFor(() => expect(badge()).toBe("2 comments"));
    }
    expect((await peer.comments(original.id)).map(comment => comment.id).sort()).toEqual(["comment-a", "comment-b"]);
    await vi.waitFor(() => expect([...root.querySelectorAll(".cm-body")].map(el => el.textContent).sort())
      .toEqual(["A teammate’s separate comment", "My single confirmed comment"]));
  },
);

it.each(["comment", "notes", "both"] as const)("keeps the exact private %s draft copyable when a teammate task leaves the board", async kind => {
  let tasks = [original, replacement];
  const board = (): BoardData => ({
    board:{ id:"board", orgId:"org", workspaceId:"ws", projectId:"prj", onboarded:true,
      workspace:{ id:"ws", name:"Workspace" }, project:{ id:"prj", name:"Project" },
      columns:[{ id:"todo", name:"To do" }], fields:[], cardFields:[] },
    tasks, people:[], can:{ write:true, delete:false, columns:false },
  });
  fx.portal.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected fixture write");
    if (path === "projects/prj/board") return board();
    if (path === "me") return { user:{ id:"a", name:"A" } };
    return { milestones:[], comments:[], members:[], decisions:[], references:[] };
  });
  fx.fresh.mockImplementation(async (_method: string, path: string) => path.endsWith("/comments") ? { comments:[] } : board());
  document.body.append(root);
  await act(() => render(<Board ctx={fx.context} />, root));
  await vi.waitFor(() => expect(row(original)).not.toBeNull());
  await act(() => must(row(original)).click());
  const composer = () => root.querySelector<HTMLInputElement>('[aria-label="Write a comment"]');
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  const exactDraft = "  My private release comment, not posted.  ";
  const exactNotes = "   Checklist only in my draft.\nKeep the next line too.  ";
  const noteField = () => root.querySelector<HTMLTextAreaElement>("#ts-notes");
  await act(() => {
    if (kind !== "notes") {
      must(composer()).value = exactDraft;
      must(composer()).dispatchEvent(new Event("input", { bubbles:true }));
    }
    if (kind !== "comment") {
      must(noteField()).value = exactNotes;
      must(noteField()).dispatchEvent(new Event("input", { bubbles:true }));
    }
  });

  tasks = [replacement];
  await act(() => fx.poll());
  await vi.waitFor(() => expect(row(original)).toBeNull());
  expect(composer()).toBeNull();
  const commentRecovery = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment draft to copy"]');
  const notesRecovery = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Notes draft to copy"]');
  expect(commentRecovery()?.value).toBe(kind === "notes" ? undefined : exactDraft);
  expect(notesRecovery()?.value).toBe(kind === "comment" ? undefined : exactNotes);
  if (kind !== "notes") expect(commentRecovery()?.readOnly).toBe(true);
  if (kind !== "comment") expect(notesRecovery()?.readOnly).toBe(true);
  expect(row(replacement)?.querySelector(".t-title")?.textContent).toBe(replacement.title);
  expect(root.textContent).toContain("That task is no longer on this board.");

  await act(() => must(button("Discard draft")).click());
  expect(commentRecovery()).toBeNull();
  expect(notesRecovery()).toBeNull();
  await act(() => must(row(replacement)).click());
  await vi.waitFor(() => expect(composer()?.value).toBe(""));
  expect(noteField()?.value).toBe(replacement.notes);
  expect(fx.portal.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
  expect(fx.fresh.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
});

it("keeps a new name and a detail that were being written copyable when a teammate deletes the task", async () => {
  const customer = { id:"customer", name:"Customer", type:"text" } as BoardData["board"]["fields"][number];
  const first = { ...original, fields:{ customer:"Acme" } };
  let tasks: Task[] = [first, replacement];
  const board = (): BoardData => ({
    board:{ id:"board", orgId:"org", workspaceId:"ws", projectId:"prj", onboarded:true,
      workspace:{ id:"ws", name:"Workspace" }, project:{ id:"prj", name:"Project" }, columns:[{ id:"todo", name:"To do" }], fields:[customer], cardFields:[] },
    tasks, people:[], can:{ write:true, delete:false, columns:false },
  });
  fx.portal.mockImplementation(async (_account: string, _method: string, path: string) => path === "projects/prj/board" ? board() : path === "me" ? { user:{ id:"a", name:"A" } }
    : { milestones:[], comments:[], members:[], decisions:[], references:[] });
  fx.fresh.mockImplementation(async (_method: string, path: string) => path.endsWith("/comments") ? { comments:[] } : board());
  document.body.append(root);
  await act(() => render(<Board ctx={fx.context} />, root));
  await vi.waitFor(() => expect(row(first)).not.toBeNull());
  await act(() => must(row(first)).click());
  const write = (input: HTMLInputElement | null | undefined, value: string) => act(() => { const el = must(input); el.value = value; el.dispatchEvent(new Event("input", { bubbles:true })); });
  await vi.waitFor(() => expect(notes()).not.toBeNull());
  await write(root.querySelector<HTMLInputElement>('[aria-label="Task title"]'), "Release on Friday");
  await write([...root.querySelectorAll<HTMLInputElement>("input")].find((i) => i.value === "Acme"), "Acme North, ask Eva");
  tasks = [replacement];
  await act(() => fx.poll());
  await vi.waitFor(() => expect(row(first)).toBeNull());
  expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Other words to copy"]')?.value).toBe("Release on Friday\nCustomer: Acme North, ask Eva");
  expect(root.textContent).toContain("That task is no longer on this board.");
});
