// @vitest-environment happy-dom
// Unread comments on a team board: "2 new" on a card, the line in the opened task, whose words count, two windows of one
// person, and what happens when this device or the portal does not answer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Comment, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), fresh: vi.fn(), polls: new Set<() => void>(), kv: new Map<string, unknown>(), kvDown: false, kvFull: false, on: new Map<string, Set<(e: unknown) => void>>(), visible: true, swaps: 0 }));
vi.mock("@mini/sdk", async (original) => {
  const say = (type: string, e: unknown) => { for (const f of [...(h.on.get(type) ?? [])]) f(e); };
  const get = async (k: string) => { if (h.kvDown) throw new Error("storage is off"); return structuredClone(h.kv.get(k)); };
  const put = (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); say("storage.changed", { key: k }); };
  return { ...(await original<object>()), mini: {
    view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {}, get visible() { return h.visible; },
    kv: { get, set: async (k: string, v: unknown) => { if (h.kvDown || h.kvFull) throw new Error("storage is off"); put(k, v); } },
    cap: async (_c: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { value?: unknown } }) => {
      if (op !== "compareExchange") return {};
      if (h.kvDown || h.kvFull) throw new Error("storage is off");
      h.swaps++;
      const now = h.kv.get(a.key), same = JSON.stringify(now) === JSON.stringify(a.expected.present ? a.expected.value : undefined);
      if (same) put(a.key, a.replacement.value);
      return { swapped: same };
    },
    call: async () => ({}), ui: { toast() {}, toastError() {}, openView() {} },
    on: (type: string, f: (e: unknown) => void) => { const set = h.on.get(type) ?? new Set(); h.on.set(type, set.add(f)); return () => set.delete(f); },
    onActive: (f: (a: boolean) => void) => { f(h.visible); const set = h.on.get("active") ?? new Set(); h.on.set("active", set.add(f as never)); return () => set.delete(f as never); },
    activeInterval: () => () => {}, portal: { request: h.request }, request: h.fresh,
  } };
});
vi.mock("../src/live", async (original) => {
  const { useEffect } = await import("preact/hooks");
  return { ...(await original<object>()), useLiveSync: ({ onChange }: { onChange: () => void }) => { useEffect(() => { h.polls.add(onChange); return () => { h.polls.delete(onChange); }; }); return true; } };
});
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";
import { MyTasks } from "../src/MyTasks";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const KEY = "teamboard.read.org_1.u-me.b1";
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: "user:u-me" as Task["assignee"], assigneeLabel: "Me",
  due: null, labels: [], fields: {}, createdBy: { id: "u-me", name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
let tasks: Task[], said: Record<string, Comment[]>, reads: string[], failReads: boolean;
const write = (id: string, by: string, body = "Hello", o: Partial<Comment> = {}) => {
  said[id] ??= [];
  const rows = said[id];
  rows.push({ id: `${id}-${rows.length + 1}`, taskId: id, author: { id: `u-${by}`, name: by }, via: null, body, createdAt: rows.length + 1, ...o });
};
const roots: HTMLElement[] = [];
// The board loads an open task's part when it is first used. On a busy computer that alone took longer than these tests wait.
beforeAll(async () => { await import("../src/TaskSheet"); }, 60_000);
beforeEach(() => {
  tasks = [task("a"), task("b", { order: 1 })]; said = {}; reads = []; failReads = false; h.kvDown = h.kvFull = false; h.visible = true; h.swaps = 0;
  const counted = () => tasks.map((t) => ({ ...t, commentCount: said[t.id]?.length ?? 0 }));
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { body?: string }) => {
    const id = decodeURIComponent(/tasks\/([^/]+)/.exec(path)?.[1] ?? "");
    if (path === "me") return { user: { id: "u-me", name: "Me" } };
    if (path.includes("/tasks?assignee=me")) return { tasks: counted().map((t) => ({ ...t, scope: { workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" } }, columnName: "To do", done: false })) };
    if (method === "GET" && /\/board/.test(path)) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }] }, tasks: counted(),
      people: ["me", "ana", "ben"].map((n) => ({ id: `u-${n}`, name: n, email: "", role: "member" })), can: { write: true, columns: true } };
    if (method === "POST" && path.endsWith("/comments")) { write(id, "me", body?.body, { createdAt: Date.now() }); return { comment: said[id]?.at(-1) }; }
    if (method === "GET" && /^tasks\/[^/]+$/.test(path)) return { task: tasks.find((t) => t.id === id), comments: [] };
    return { milestones: [], notifications: [], members: [], decisions: [], references: [], bots: [], tasks: [] };
  });
  h.fresh.mockImplementation(async (method: string, path: string) => {
    if (path === "/api/v1/apps?context=current") return []; // asked once, for "Talk about these in a session"
    if (path.endsWith("/board")) return h.request("acct", method, path);
    const id = decodeURIComponent(/tasks\/([^/]+)/.exec(path)?.[1] ?? "");
    reads.push(id);
    if (failReads) throw new Error("offline");
    return { comments: structuredClone(said[id] ?? []) };
  });
});
afterEach(async () => { for (const r of roots.splice(0)) { await act(() => render(null, r)); r.remove(); } h.kv.clear(); h.on.clear(); h.polls.clear(); });

const pause = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(view: "board" | "mine" = "board") {
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  await act(async () => render(view === "board" ? <Board ctx={ctx as never} /> : <MyTasks ctx={ctx as never} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task], .mine")).not.toBeNull());
  await pause();
  return root;
}
const leave = async (root: HTMLElement) => { await act(() => render(null, root)); root.remove(); roots.splice(roots.indexOf(root), 1); };
const refresh = async () => { await act(async () => { for (const f of [...h.polls]) f(); }); await pause(); };
const mark = (root: HTMLElement, id: string) => root.querySelector(`[data-task="${id}"] .new-cm`)?.textContent ?? null;
const openTask = async (root: HTMLElement, id: string) => { await act(async () => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`), id).click()); await pause(); };
const press = async (root: HTMLElement, label: string) => { await act(async () => must([...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label), label).click()); await pause(); };
const list = (root: HTMLElement) => [...root.querySelectorAll(".cm-list > li")].map((li) => li.className === "cm-line" ? "NEW" : li.querySelector(".cm-body")?.textContent);

it("calls nothing new the first time, then says how many in words, and none of the person's own", async () => {
  write("a", "ana");
  const root = await open();
  expect(root.querySelector(".new-cm")).toBeNull();
  // Nothing is read to tell what is new: the number that comes with each task is enough. The one read is the board's own,
  // for whether somebody asked how the task is going (AskProgress.tsx).
  expect(reads.splice(0)).toEqual(["a"]);
  write("a", "me", "from my phone"); write("a", "ben"); write("a", "ana"); write("b", "me", "also mine");
  await refresh(); await pause();
  expect(mark(root, "a")).toBe("2 new comments");
  expect(mark(root, "b")).toBeNull();
  expect(reads.sort()).toEqual(["a", "b"]);
  await refresh();
  expect(reads).toHaveLength(2); // each is read once
  expect((h.kv.get(KEY) as { read: object }).read).toEqual({ a: 1, b: 1 });
});

it("draws the line above the first new comment, marks what was drawn as read, and keeps the line while the task is open", async () => {
  write("a", "ana", "old");
  const root = await open();
  write("a", "me", "mine"); write("a", "ben", "first new"); write("a", "ana", "second new");
  await refresh();
  const card = must(root.querySelector<HTMLElement>('[data-task="a"]'));
  card.focus();
  await openTask(root, "a");
  await vi.waitFor(() => expect(list(root)).toEqual(["old", "mine", "NEW", "first new", "second new"]));
  expect(root.querySelector(".cm-line")?.textContent).toBe("New since you looked");
  expect(document.activeElement?.closest(".cm-list")).toBeNull();
  expect(mark(root, "a")).toBeNull();
  // One that arrives while they look is read there and then.
  write("a", "ben", "while open");
  await refresh();
  await vi.waitFor(() => expect(list(root)).toEqual(["old", "mine", "NEW", "first new", "second new", "while open"]));
  await press(root, "Close");
  expect(mark(root, "a")).toBeNull();
  await openTask(root, "a");
  expect(list(root)).not.toContain("NEW");
});

it("says aloud that a comment went, in a line that was there before", async () => {
  const root = await open();
  await openTask(root, "a");
  const said = must(root.querySelector('.comments > .sr-only[role="status"]'), "the line for screen readers");
  expect(said.textContent).toBe("");
  const box = must(root.querySelector<HTMLTextAreaElement>(".cm-new textarea, .cm-new input"));
  await act(async () => { box.focus(); box.value = "It works"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(root, "Post comment");
  await vi.waitFor(() => expect(list(root)).toContain("It works"));
  expect(root.querySelector('.comments > .sr-only[role="status"]')).toBe(said);
  expect(said.textContent).toBe("Comment posted");
});

it("brings the line into sight, but not past a card that hands the task over or says what to look at", async () => {
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.classList.contains("cm-line") ? 900 : 100;
    return { top, bottom: top + (this.classList.contains("cm-line") ? 20 : 500), height: 20, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} } as DOMRect;
  });
  try {
    const root = await open();
    for (let i = 0; i < 3; i++) write("a", "ana", `note ${i}`);
    write("b", "ana", "Handed over to @{u-me}.\nWhat is next: Call them");
    tasks = tasks.map((t) => ({ ...t, assignedBy: "user:u-ana" as Task["assignedBy"] }));
    tasks = tasks.map((t) => t.id === "a" ? { ...t, assignedBy: null } : t);
    await refresh();
    await openTask(root, "a");
    const sheet = () => must(root.querySelector<HTMLElement>(".mini-sheet > .db") ?? document.querySelector<HTMLElement>(".mini-sheet > .db"), "the sheet");
    expect(sheet().scrollTop).toBe(788);
    await press(root, "Close");
    await openTask(root, "b");
    await vi.waitFor(() => expect(root.querySelector(".ho-card")).not.toBeNull());
    expect(list(root)[0]).toBe("NEW");
    expect(sheet().scrollTop).toBe(0);
    await press(root, "1 new comment"); // the way there, since closing now would leave it unseen
    expect(sheet().scrollTop).toBe(788);
    expect(document.activeElement?.className).toBe("cm-line");
    // What to look at is for whoever opens a task that waits for a review, and its comment is new to them.
    await press(root, "Close");
    tasks = tasks.map((t) => (t.id === "a" ? { ...t, column: "review" } : t));
    write("a", "ana", "Ready for review. @{u-me}\nOnly the numbers");
    await refresh();
    await openTask(root, "a");
    await vi.waitFor(() => expect(root.querySelector(".done-note")?.textContent).toContain("Only the numbers"));
    expect(sheet().scrollTop).toBe(0);
  } finally { rect.mockRestore(); }
});

it("is the same in two windows of one person, and neither takes back what the other read", async () => {
  const one = await open(), two = await open();
  write("a", "ana"); write("b", "ben");
  await refresh();
  await vi.waitFor(() => expect([mark(one, "a"), mark(two, "a"), mark(one, "b"), mark(two, "b")]).toEqual(Array(4).fill("1 new comment")));
  await Promise.all([openTask(one, "a"), openTask(two, "b")]); // at the same moment
  await pause(60);
  expect((h.kv.get(KEY) as { read: object }).read).toEqual({ a: 1, b: 1 });
  expect([mark(one, "a"), mark(two, "a"), mark(one, "b"), mark(two, "b")]).toEqual(Array(4).fill(null));
});

it("counts from the visit before, forgets deleted tasks, and marks My tasks too", async () => {
  write("a", "ana"); write("b", "ana");
  await leave(await open());
  write("a", "ben"); write("a", "ben");
  tasks = tasks.filter((t) => t.id !== "b");
  const mine = await open("mine");
  await vi.waitFor(() => expect(mine.querySelector(".mine .new-cm")?.textContent).toBe("2 new comments"));
  const root = await open();
  await vi.waitFor(() => expect(mark(root, "a")).toBe("2 new comments"));
  expect((h.kv.get(KEY) as { read: object }).read).toEqual({ a: 1 });
  await openTask(root, "a");
  await vi.waitFor(() => expect(mine.querySelector(".mine .new-cm")).toBeNull());
});

it("My tasks says nothing about a board this person never opened here, and starts no record", async () => {
  write("a", "ana");
  const mine = await open("mine");
  expect(mine.querySelector(".new-cm")).toBeNull();
  expect(h.kv.size).toBe(0);
});

it("does not count a drawn comment as read while nobody can see the window", async () => {
  const root = await open();
  await openTask(root, "a");
  h.visible = false;
  write("a", "ana", "while away");
  await refresh();
  await vi.waitFor(() => expect(list(root)).toEqual(["while away"]));
  expect((h.kv.get(KEY) as { read: object }).read).toEqual({});
  h.visible = true;
  await act(async () => { for (const f of [...(h.on.get("active") ?? [])]) f(true); });
  await vi.waitFor(() => expect(list(root)).toEqual(["NEW", "while away"]));
  expect((h.kv.get(KEY) as { read: object }).read).toEqual({ a: 1 });
});

it("stays quiet when the comments or this device's storage cannot be read, and the board works as before", async () => {
  const root = await open();
  write("a", "ana");
  failReads = true;
  await refresh(); await refresh();
  expect(mark(root, "a")).toBeNull();
  expect(reads).toEqual(["a"]); // not asked again at once
  await leave(root);
  h.kvDown = true; failReads = false;
  const again = await open();
  expect(again.querySelector(".new-cm")).toBeNull();
  await openTask(again, "a");
  expect(list(again)).toEqual(["Hello"]);
});

it("works for this visit when nothing can be written, and keeps it all once something can", async () => {
  h.kvFull = true;
  const root = await open();
  write("a", "ana"); write("b", "ben");
  await refresh();
  await vi.waitFor(() => expect([mark(root, "a"), mark(root, "b")]).toEqual(["1 new comment", "1 new comment"]));
  await openTask(root, "a");
  expect(list(root)).toEqual(["NEW", "Hello"]);
  expect([mark(root, "a"), mark(root, "b"), h.kv.size]).toEqual([null, "1 new comment", 0]);
  await press(root, "Close");
  h.kvFull = false;
  await openTask(root, "b");
  await vi.waitFor(() => expect((h.kv.get(KEY) as { read: object }).read).toEqual({ a: 1, b: 1 }));
});

it("shares its one read with the line that says how a task is going, on the cards of the whole board", async () => {
  const sdk = (await import("@mini/sdk")).mini as unknown as { settings: Record<string, unknown> };
  sdk.settings.labsQuietCards = true;
  try {
    const ana = { assignee: "user:u-ana" as Task["assignee"], assigneeLabel: "ana", column: "review" };
    tasks = [task("a"), task("b", ana), task("c", { ...ana, order: 1 })];
    const root = await open(), of = (id: string) => root.querySelector(`[data-task="${id}"]`)?.closest("li")?.textContent;
    write("a", "ben", "@{u-me} How is this going?", { createdAt: Date.now() });
    write("b", "ana", "@{u-ben} On track.\nStatus: Review", { createdAt: Date.now() });
    await refresh(); await pause(); await pause();
    expect(reads.sort()).toEqual(["a", "b"]);
    expect(of("a")).toContain("ben asked how it's going");
    expect(of("a")).toContain("1 new");
    expect(of("b")).toContain("On track, ana, today");
    await press(root, "Ask how it's going: Task c");
    expect(said.c?.map((c) => c.body)).toEqual(["@{u-ana} How is this going?"]);
    expect(of("c")).toContain("Asked, just now");
    await openTask(root, "a");
    expect(root.querySelector('section[aria-label="How is this going?"]') ?? document.querySelector('section[aria-label="How is this going?"]')).not.toBeNull();
  } finally { delete sdk.settings.labsQuietCards; }
});
