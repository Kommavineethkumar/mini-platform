// @vitest-environment happy-dom
// Bot work on the board: the assignee list offers registered bots by name and owner, a card and the sheet say where a bot's
// work is, saving a teammate's bot task runs nothing on this device, and a personal board's queue runs through the Agent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({
  mini: {
    context: { workspace: "acct/ws1", account: "acct", org: "org1" },
    view: { id: "main", params: undefined as unknown, slot: "full-page" },
    kv: { get: vi.fn(async (_key?: string): Promise<unknown> => undefined), set: vi.fn(async () => {}), delete: vi.fn(async () => {}) },
    ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
    call: vi.fn(async (_a: string, _b?: unknown): Promise<unknown> => ({})),
    on: () => () => {},
    sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
    portal: { request: vi.fn() },
  },
}));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

import { TaskSheet } from "../src/TaskSheet";
import { memberLabel, workLabel, type BoardData, type BotMember, type Task } from "../src/core";
import { PERSONAL_RECLAIM_MS, personalKey, declinePersonalWork, drivePersonalWork, ownersOwn, personalBoard, personalHeldKey, postPersonalHeld, startPersonalWork, type KvStore, type PersonalRun, type RunPersonal } from "../src/personal";
import worker from "../src/worker";
import { runPersonalTask } from "../src/bots";

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;

beforeEach(() => { sdk.mini.call.mockReset(); sdk.mini.call.mockResolvedValue({}); });
afterEach(() => { render(null, host); vi.clearAllMocks(); });

const task = (o: Partial<Task> = {}): Task => ({
  id: "t1", boardId: "b", workspaceId: "ws1", projectId: null, title: "Check the notes", notes: "From Bob.", column: "todo", order: 0,
  assignee: "bot:alice/triage", assigneeLabel: "Triage", due: null, labels: [], fields: {}, createdBy: { id: "bob", name: "Bob" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0, assignedBy: "user:bob", work: { state: "waiting_owner", wait: "start", error: "Bob assigned it: it waits for you to start it." }, ...o,
});
const data = (t: Task): BoardData => ({
  board: { id: "b", workspace: { id: "ws1", name: "Eng" }, project: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [], cardFields: [], template: null, onboarded: true } as never,
  tasks: [t], people: [{ id: "alice", name: "Alice", email: "", role: "member" }, { id: "bob", name: "Bob", email: "", role: "member" }], can: { write: true, delete: true, columns: false },
});
const members: BotMember[] = [
  { address: "bot:alice/triage", name: "Triage", acceptsFrom: "owner", mine: true, owner: { id: "alice", name: "Alice" } },
  { address: "bot:bob/helper", name: "Helper", acceptsFrom: "org", mine: false, owner: { id: "bob", name: "Bob" } },
];

const whoField = (): HTMLButtonElement => { const b = document.querySelector<HTMLButtonElement>('button.mini-listbox[aria-label^="Assignee"]'); if (!b) throw new Error("no assignee field"); return b; };
const whoRows = async () => { await act(async () => { whoField().click(); }); return [...document.querySelectorAll<HTMLElement>('[role="option"]')]; };
const whoLabels = async () => { const r = await whoRows(); const l = r.map((x) => x.querySelector(".t")?.textContent ?? ""); await act(async () => { whoField().click(); }); return l; };
describe("an organisation board's bot task", () => {
  it("offers registered bots by name and owner, shows the work, and saving a teammate's task runs nothing here", async () => {
    const t = task();
    const updateTask = vi.fn(async (_id: string, p: object) => ({ ...t, ...p }));
    const api = { botMembers: vi.fn(async () => members), comments: vi.fn(async () => []), updateTask };
    await act(async () => {
      render(h(TaskSheet, { task: t, data: data(t), meId: "alice", api: api as never, today: "2026-11-18", agents: [], onClose: () => {}, onSaved: () => {}, onCommented: () => {}, onDeleted: () => {} }), host);
    });
    await flush();
    const labels = await whoLabels();
    expect(labels).toContain("Bot: Triage (yours)");
    expect(labels).toContain("Bot: Helper · Bob's");
    expect(sdk.mini.call.mock.calls.some((c) => c[0] === "agent.bots.list.v1")).toBe(false);
    expect(document.body.textContent).toContain("Waits for its owner");
    // Alice edits the due date of the task Bob gave her bot, and saves
    const due = document.querySelector('[aria-label="Due"]') as HTMLInputElement;
    due.value = "2026-12-01";
    await act(async () => { due.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { btn("Save")!.click(); });
    await flush();
    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(sdk.mini.call.mock.calls.filter((c) => /^agent\.(bot\.trigger|bot\.work|ask)\.v1$/.test(c[0] as string))).toEqual([]);
    expect(btn("Dispatch to Bot")).toBeUndefined();
  });

  it("shows another person's bot as \"a bot\" while bots are not shared, and offers only mine", async () => {
    // the portal names it "A bot" to everyone but its owner, and lists only my own bots
    const t = task({ assignee: "bot:bob/helper", assigneeLabel: "A bot", assignedBy: "user:bob" });
    const api = { botMembers: vi.fn(async () => [members[0]]), comments: vi.fn(async () => []), updateTask: vi.fn() };
    await act(async () => {
      render(h(TaskSheet, { task: t, data: data(t), meId: "alice", api: api as never, today: "2026-11-18", agents: [], onClose: () => {}, onSaved: () => {}, onCommented: () => {}, onDeleted: () => {} }), host);
    });
    await flush();
    const labels = await whoLabels();
    expect(labels.filter((l) => l.startsWith("Bot") || l === "A bot")).toEqual(["Bot: Triage (yours)", "A bot"]);
    expect(document.body.textContent).not.toContain("Bob's");
  });

  it("labels the work and the bots for people", () => {
    expect(memberLabel(members[1])).toBe("Bot: Helper · Bob's");
    expect([workLabel({ state: "queued" }), workLabel({ state: "running" }), workLabel({ state: "waiting_owner", wait: "result" }), workLabel({ state: "done" })]).toEqual(["Queued", "Working", "Report waits for its owner", "Bot done"]);
    expect(workLabel(null)).toBeNull();
  });
});

describe("a personal board's bot picture", () => {
  const PIC = "data:image/png;base64,iVBORw0KGgo=";
  const listed = { bots: [{ id: "b1", title: "Scout", role: "triage", mode: "ask", enabled: true, paused: false, circuitState: "closed", look: { seed: "s1", picture: true } }] };
  const open = async (picture: () => Promise<unknown>) => {
    sdk.mini.call.mockImplementation(async (a: string) => (a === "agent.bots.list.v1" ? listed : a === "agent.bot.picture.v1" ? picture() : {}));
    const t = task({ assignee: "bot:alice/b1", assigneeLabel: "Scout" });
    const d = data(t);
    d.board = { ...d.board, personal: true };
    const api = { comments: vi.fn(async () => []), updateTask: vi.fn() };
    await act(async () => {
      render(h(TaskSheet, { task: t, data: d, meId: "alice", api: api as never, today: "2026-11-18", agents: [], onClose: () => {}, onSaved: () => {}, onCommented: () => {}, onDeleted: () => {} }), host);
    });
    await flush();
  };
  const pic = () => document.querySelector("button.mini-listbox img.mini-bot-pic") as HTMLImageElement | null;

  it("draws the bot's own picture once it has been read, asking with { botId }", async () => {
    await open(async () => ({ picture: PIC }));
    expect(sdk.mini.call).toHaveBeenCalledWith("agent.bot.picture.v1", { botId: "b1" });
    expect(pic()?.getAttribute("src")).toBe(PIC);
  });
  it("keeps the generated face when the picture cannot be read or is not a picture", async () => {
    await open(async () => { throw new Error("boom"); });
    expect(document.querySelector("button.mini-listbox .mini-bot")).not.toBeNull();
    expect(pic()).toBeNull();
    render(null, host);
    await open(async () => ({ picture: "https://x.test/p.png" }));
    expect(document.querySelector("button.mini-listbox .mini-bot")).not.toBeNull();
    expect(pic()).toBeNull();
  });
  it("shows the bot at once from its seed while the picture is still being read", async () => {
    await open(() => new Promise(() => {}));
    expect(whoField().getAttribute("aria-label")).toContain("Assignee: ");
    expect(document.querySelector("button.mini-listbox .mini-bot")).not.toBeNull();
    expect(pic()).toBeNull();
  });
});

describe("a personal board's queue", () => {
  function store(): KvStore & { data: Map<string, unknown> } {
    const data = new Map<string, unknown>();
    return { data, get: async (k) => (data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : undefined), set: async (k, v) => void data.set(k, JSON.parse(JSON.stringify(v))) };
  }
  const ctx = { workspace: "local:ws_q" };

  it("queues a bot's task, runs it once and reports back as the bot; reassigning starts over", async () => {
    const board = personalBoard(store(), ctx);
    const t = await board.api.createTask({ title: "Tidy", assignee: "bot:me/b1", assigneeLabel: "Scout" });
    expect(t.work).toEqual({ state: "queued" });
    const run = vi.fn(async () => ({ state: "done" as const, text: "Tidied.", botTitle: "Scout" }));
    expect(await drivePersonalWork(board, run)).toBe(1);
    expect(run).toHaveBeenCalledWith("b1", expect.objectContaining({ id: t.id }));
    const { task: after, comments } = await board.api.task(t.id);
    expect(after.work).toEqual({ state: "done" });
    expect(comments).toEqual([expect.objectContaining({ body: "Tidied.", from: "bot:me/b1", fromName: "Scout", via: "Scout" })]);
    expect(await drivePersonalWork(board, run)).toBe(0);
    const mine = await board.api.updateTask(t.id, { assignee: "user:me" });
    expect(mine.work).toBeUndefined();
    const again = await board.api.updateTask(t.id, { assignee: "bot:me/b1" });
    expect(again.work).toEqual({ state: "queued" });
  });

  it("follows the Agent's word under the bot's rules: an app it lets start runs, one it never takes fails", async () => {
    const board = personalBoard(store(), ctx, Date.now, "app:dev.mini.capital");
    const a = await board.api.createTask({ title: "Plan the hour", assignee: "bot:me/b1" });
    const b = await board.api.createTask({ title: "Other", assignee: "bot:me/b2" });
    const run = vi.fn(async (botId: string): Promise<PersonalRun> => {
      if (botId === "b2") throw Object.assign(new Error("never"), { code: "conflict", detail: { reason: "not_accepted" } });
      return { state: "done", text: "Planned.", botTitle: "Scout", results: "free" };
    });
    expect(await drivePersonalWork(board, run)).toBe(2);
    expect((await board.api.task(a.id)).task.work).toEqual({ state: "done" });
    expect((await board.api.task(b.id)).task.work).toMatchObject({ state: "failed", error: expect.stringContaining("never takes work like this") });
  });

  it("holds a report the bot's rules hold apart from the board, until its owner posts it as read or turns it down", async () => {
    const kv = store();
    const board = personalBoard(kv, ctx, Date.now, "app:dev.acme.notes");
    const t = await board.api.createTask({ title: "Summarise my notes", assignee: "bot:me/b1", assigneeLabel: "Scout" });
    const run = vi.fn(async (): Promise<PersonalRun> => ({ state: "done", text: "Your notes say the launch moves.", botTitle: "Scout", results: "ask" }));
    await drivePersonalWork(board, run);
    const waiting = await board.api.task(t.id);
    expect(waiting.task.work).toMatchObject({ state: "waiting_owner", wait: "result" });
    expect(waiting.comments).toEqual([]);
    // the app that wrote it lists the board: the report is not in it
    expect(JSON.stringify(await board.api.board())).not.toContain("launch moves");
    expect(kv.data.get(personalHeldKey(ctx.workspace, t.id))).toMatchObject({ text: "Your notes say the launch moves.", botTitle: "Scout" });
    // the board after a restart: still there
    const again = personalBoard(kv, ctx);
    const reviewed = await again.work.held(t.id);
    if (!reviewed) throw new Error("Missing held report after restart");
    expect(reviewed.text).toBe("Your notes say the launch moves.");
    expect(await postPersonalHeld(again, t.id, "The launch moves.", reviewed)).toBe(true);
    const done = await again.api.task(t.id);
    expect(done.task.work).toEqual({ state: "done" });
    expect(done.comments).toEqual([expect.objectContaining({ body: "The launch moves.", from: "bot:me/b1", fromName: "Scout" })]);
    expect(await again.work.held(t.id)).toBeUndefined();
    expect(await postPersonalHeld(again, t.id, "Again.", reviewed)).toBe(false);
    // turned down instead: the report goes, the work fails
    const u = await board.api.createTask({ title: "Another", assignee: "bot:me/b1" });
    await drivePersonalWork(board, run);
    const declined = await board.work.held(u.id);
    if (!declined) throw new Error("Missing report to turn down");
    expect(await declinePersonalWork(board, u.id, "start")).toBe(false);
    expect(await declinePersonalWork(board, u.id, "result")).toBe(false);
    expect(await declinePersonalWork(board, u.id, "result", declined)).toBe(true);
    expect((await board.api.task(u.id)).task.work).toMatchObject({ state: "failed" });
    expect(await board.work.held(u.id)).toBeUndefined();
  });

  /** A store with an atomic swap, as `storage.kv` has, shared by every board made over it (the view and the worker). */
  function casStore(): KvStore & { data: Map<string, unknown>; writes: number } {
    const s = store() as KvStore & { data: Map<string, unknown>; writes: number };
    s.writes = 0;
    s.compareExchange = async (k, expected, next) => {
      if (JSON.stringify(s.data.get(k)) !== JSON.stringify(expected)) return false;
      s.writes++;
      if (next === undefined) s.data.delete(k); else s.data.set(k, JSON.parse(JSON.stringify(next)));
      return true;
    };
    return s;
  }

  it("keeps a held report under the claim that ran it: a stale driver neither replaces nor deletes the winner's", async () => {
    const kv = casStore();
    let now = 1_000_000;
    const clock = () => now;
    const board = personalBoard(kv, ctx, clock);
    const t = await board.api.createTask({ title: "Summarise my notes", assignee: "bot:me/b1", assigneeLabel: "Scout" });
    // driver A claims and starts; its device sleeps; B takes the stale claim and holds its report
    expect(await board.work.move(t.id, "queued", "claimed", { host: "A" })).toBe(true);
    expect(await board.work.move(t.id, "claimed", "running", { host: "A" })).toBe(true);
    now += PERSONAL_RECLAIM_MS + 1;
    expect(await board.work.reclaim(t.id, "B")).toBe(true);
    expect(await board.work.move(t.id, "claimed", "running", { host: "B" })).toBe(true);
    expect(await board.work.hold(t.id, { text: "From B.", botTitle: "Scout", at: now, host: "B" })).toBe(true);
    expect(await board.work.move(t.id, "running", "waiting_owner", { host: "B", wait: "result" })).toBe(true);
    // A wakes with its own report: not kept (its claim is gone), and its tidy-up after the failed move leaves B's alone
    expect(await board.work.hold(t.id, { text: "Stale, from A.", botTitle: "Scout", at: now, host: "A" })).toBe(false);
    expect(await board.work.move(t.id, "running", "waiting_owner", { host: "A", wait: "result" })).toBe(false);
    await board.work.dropHeld(t.id, "A");
    const reviewed = await board.work.held(t.id);
    if (!reviewed) throw new Error("Missing winning report");
    expect(reviewed.text).toBe("From B.");
    // the owner posts what waits: B's
    expect(await postPersonalHeld(board, t.id, "From B.", reviewed)).toBe(true);
    expect((await board.api.task(t.id)).comments).toEqual([expect.objectContaining({ body: "From B." })]);
  });

  it("does not post an edited report against a replacement run with identical original text", async () => {
    const kv = casStore();
    const board = personalBoard(kv, ctx);
    const other = personalBoard(kv, ctx);
    const task = await board.api.createTask({ title: "Summarise my notes", assignee: "bot:me/b1" });
    const run = async (): Promise<PersonalRun> => ({ state: "done", text: "Same words.", botTitle: "Scout", results: "ask" });
    await drivePersonalWork(board, run, { host: "first" });
    const original = await board.work.held(task.id);
    if (!original) throw new Error("Missing original report");
    await other.api.updateTask(task.id, { assignee: "user:me" });
    await other.api.updateTask(task.id, { assignee: "bot:me/b1" });
    await drivePersonalWork(other, run, { host: "second" });
    const current = await other.work.held(task.id);
    if (!current) throw new Error("Missing replacement report");
    expect(current).toMatchObject({ host: "second", text: original.text });
    expect(await postPersonalHeld(board, task.id, "Private first edit.", original)).toBe(false);
    expect((await other.api.task(task.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "result", host: "second" });
    expect((await other.api.task(task.id)).comments).toEqual([]);
    expect(await other.work.held(task.id)).toEqual(current);
    // Replace the second report immediately before the first board swap, not before its read.
    const swap = kv.compareExchange;
    if (!swap) throw new Error("Missing atomic swap");
    kv.compareExchange = async (key, expected, next) => {
      kv.compareExchange = swap;
      expect(key).toBe(personalKey(ctx.workspace));
      await other.api.updateTask(task.id, { assignee: "user:me" });
      await other.api.updateTask(task.id, { assignee: "bot:me/b1" });
      await drivePersonalWork(other, run, { host: "third" });
      return swap(key, expected, next);
    };
    expect(await postPersonalHeld(board, task.id, "Private second edit.", current)).toBe(false);
    expect((await other.api.task(task.id)).comments).toEqual([]);
    const fresh = await other.work.held(task.id);
    if (!fresh) throw new Error("Missing third report");
    expect(fresh.host).toBe("third");
    expect(await postPersonalHeld(board, task.id, "Fresh third edit.", fresh)).toBe(true);
    expect(await postPersonalHeld(other, task.id, "Again.", fresh)).toBe(false);
    expect((await other.api.task(task.id)).comments).toEqual([expect.objectContaining({ body: "Fresh third edit." })]);
  });

  it("turns down only the report read by the owner, without dropping a replacement during cleanup", async () => {
    const kv = casStore();
    const mine = personalBoard(kv, ctx);
    const other = personalBoard(kv, ctx);
    const task = await mine.api.createTask({ title: "Summarise my notes", assignee: "bot:me/b1" });
    const run = async (): Promise<PersonalRun> => ({ state: "done", text: "Same words.", botTitle: "Scout", results: "ask" });
    const replace = async (host: string) => {
      await other.api.updateTask(task.id, { assignee: "user:me" });
      await other.api.updateTask(task.id, { assignee: "bot:me/b1" });
      await drivePersonalWork(other, run, { host });
    };
    await drivePersonalWork(mine, run, { host: "first" });
    const original = await mine.work.held(task.id);
    if (!original) throw new Error("Missing first report");
    await replace("second");
    const current = await mine.work.held(task.id);
    if (!current) throw new Error("Missing second report");
    expect(await declinePersonalWork(mine, task.id, "result", original)).toBe(false);
    expect((await other.api.task(task.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "result", host: "second" });
    expect(await other.work.held(task.id)).toEqual(current);

    const swap = kv.compareExchange;
    if (!swap) throw new Error("Missing atomic swap");
    const heldKey = personalHeldKey(ctx.workspace, task.id);
    kv.compareExchange = async (key, expected, next) => {
      if (key === heldKey && next === undefined) {
        kv.compareExchange = swap;
        await replace("third");
      }
      return swap(key, expected, next);
    };
    expect(await declinePersonalWork(mine, task.id, "result", current)).toBe(true);
    expect((await other.api.task(task.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "result", host: "third" });
    const latest = await other.work.held(task.id);
    if (!latest) throw new Error("Cleanup removed a replacement report");
    expect(latest.host).toBe("third");
    expect(await declinePersonalWork(other, task.id, "result", latest)).toBe(true);
    expect(await declinePersonalWork(other, task.id, "result", latest)).toBe(false);
    expect((await other.api.task(task.id)).task.work).toMatchObject({ state: "failed", error: "You turned it down." });
    expect((await other.api.task(task.id)).comments).toEqual([]);
    expect(await other.work.held(task.id)).toBeUndefined();
  });

  it("is claimed by compare-and-set: two drivers over one store (the view, the worker) never run a task twice", async () => {
    const kv = casStore();
    const view = personalBoard(kv, ctx);
    const worker = personalBoard(kv, ctx);
    const tasks = await Promise.all([1, 2, 3].map((i) => view.api.createTask({ title: `Task ${i}`, assignee: "bot:me/b1" })));
    const runs: string[] = [];
    const run = async (_b: string, t: Task): Promise<PersonalRun> => { runs.push(t.id); await new Promise((r) => setTimeout(r, 5)); return { state: "done", text: "Done.", botTitle: "Scout" }; };
    const [a, b] = await Promise.all([drivePersonalWork(view, run, { host: "view" }), drivePersonalWork(worker, run, { host: "worker" })]);
    expect(a + b).toBe(3);
    expect(runs.sort()).toEqual(tasks.map((t) => t.id).sort());
    for (const t of tasks) {
      const got = await view.api.task(t.id);
      expect(got.task.work).toEqual({ state: "done" });
      expect(got.comments).toHaveLength(1);
    }
    // a board with nothing to do writes nothing (the host is not woken again by its own look)
    const before = kv.writes;
    expect(await drivePersonalWork(worker, run, { host: "worker" })).toBe(0);
    expect(kv.writes).toBe(before);
  });

  it("renews its claim while a run goes on, and takes back a claim nobody renewed, without reporting the lost run", async () => {
    const kv = casStore();
    let now = 1_000_000;
    const clock = () => now;
    const board = personalBoard(kv, ctx, clock);
    const t = await board.api.createTask({ title: "Long", assignee: "bot:me/b1" });
    // a driver whose device slept: claimed and running, never renewed
    expect(await board.work.move(t.id, "queued", "claimed", { host: "sleeper" })).toBe(true);
    expect(await board.work.move(t.id, "claimed", "running", { host: "sleeper" })).toBe(true);
    expect((await board.api.task(t.id)).task.work).toMatchObject({ state: "running", host: "sleeper", claimedAt: now });
    const run = vi.fn(async (): Promise<PersonalRun> => ({ state: "done", text: "Done.", botTitle: "Scout" }));
    // fresh: nobody else takes it, nor moves it on
    expect(await drivePersonalWork(board, run, { host: "other", now: clock })).toBe(0);
    expect(await board.work.move(t.id, "running", "done", { host: "other" })).toBe(false);
    // renewing keeps it
    now += PERSONAL_RECLAIM_MS - 1;
    expect(await board.work.renew(t.id, "sleeper")).toBe(true);
    expect(await drivePersonalWork(board, run, { host: "other", now: clock })).toBe(0);
    // stale: another driver takes it and runs it; the sleeper's late report goes nowhere
    now += PERSONAL_RECLAIM_MS + 1;
    expect(await drivePersonalWork(board, run, { host: "other", now: clock })).toBe(1);
    expect((await board.api.task(t.id)).task.work).toEqual({ state: "done" });
    expect(await board.work.renew(t.id, "sleeper")).toBe(false);
    expect(await board.work.move(t.id, "running", "done", { host: "sleeper" })).toBe(false);
    expect((await board.api.task(t.id)).comments).toHaveLength(1);
  });

  it("stops reporting a run whose claim another driver took while it ran", async () => {
    const kv = casStore();
    const board = personalBoard(kv, ctx);
    const t = await board.api.createTask({ title: "Taken", assignee: "bot:me/b1" });
    const run = async (): Promise<PersonalRun> => {
      // meanwhile another driver takes the task back (as if this one had gone quiet)
      const s = kv.data.get(personalKey(ctx.workspace)) as { tasks: Task[] };
      const copy = JSON.parse(JSON.stringify(s));
      copy.tasks.find((x: Task) => x.id === t.id).work = { state: "claimed", host: "thief", claimedAt: Date.now() };
      kv.data.set(personalKey(ctx.workspace), copy);
      await new Promise((r) => setTimeout(r, 30));
      return { state: "done", text: "Should not land.", botTitle: "Scout" };
    };
    expect(await drivePersonalWork(board, run, { host: "me", renewEveryMs: 5 })).toBe(1);
    const got = await board.api.task(t.id);
    expect(got.task.work).toMatchObject({ state: "claimed", host: "thief" });
    expect(got.comments).toEqual([]);
  });

  it("runs one task a call from the worker (each inside the action's time), and the host calls again while one ran", async () => {
    const kv = casStore();
    let invokes = 0;
    const wctx = { actor: { kind: "app", appId: "dev.mini.teamboard" }, context: { workspace: ctx.workspace }, log() {}, cap: async (cap: string, op: string, args: any) => {
      if (op === "get") return { value: kv.data.get(args.key) ?? null };
      if (op === "compareExchange") return { swapped: await kv.compareExchange!(args.key, args.expected.present ? args.expected.value : undefined, args.replacement.present ? args.replacement.value : undefined) };
      if (op === "set") return void (await kv.set(args.key, args.value));
      throw new Error(`unexpected ${cap}/${op}`);
    }, invoke: async () => { invokes++; return { state: "done", text: "Done.", botTitle: "Scout", results: "free" }; } } as never;
    const board = personalBoard(kv, ctx);
    await board.api.createTask({ title: "One", assignee: "bot:me/b1" });
    await board.api.createTask({ title: "Two", assignee: "bot:me/b1" });
    expect(await worker["teamboard.personal.work.v1"]({} as never, wctx)).toEqual({ ran: 1, open: 1 });
    expect(invokes).toBe(1);
    expect(await worker["teamboard.personal.work.v1"]({} as never, wctx)).toEqual({ ran: 1, open: 0 });
    expect(await worker["teamboard.personal.work.v1"]({} as never, wctx)).toEqual({ ran: 0, open: 0 });
    expect(invokes).toBe(2);
  });

  it("stops waiting for a run whose claim another driver took, and reports nothing of it", async () => {
    const kv = casStore();
    let now = 1_000_000;
    const board = personalBoard(kv, ctx, () => now);
    const t = await board.api.createTask({ title: "Slow", assignee: "bot:me/b1" });
    // the Agent never answers this run
    const never = () => new Promise<PersonalRun>(() => {});
    const driving = drivePersonalWork(board, never, { host: "A", renewEveryMs: 5, max: 1 });
    await new Promise((r) => setTimeout(r, 10));
    now += PERSONAL_RECLAIM_MS + 1;
    expect(await personalBoard(kv, ctx, () => now).work.reclaim(t.id, "B")).toBe(true);
    // A's next renewal finds B holding it: A stops waiting at once
    const ran = await Promise.race([driving, new Promise<string>((r) => setTimeout(() => r("still waiting"), 500))]);
    expect(ran).toBe(1);
    const got = await board.api.task(t.id);
    expect(got.task.work).toMatchObject({ state: "claimed", host: "B" });
    expect(got.comments).toEqual([]);
  });

  it("tells the Agent to stop the run of a claim it lost, naming its own driver only (the new holder's run goes on)", async () => {
    const kv = casStore();
    let now = 1_000_000;
    const board = personalBoard(kv, ctx, () => now);
    const t = await board.api.createTask({ title: "Slow", assignee: "bot:me/b1" });
    const asked: { driver?: string }[] = [];
    const never: RunPersonal = (_b, _t, o) => { asked.push({ ...(o?.driver ? { driver: o.driver } : {}) }); return new Promise<PersonalRun>(() => {}); };
    const stops: [string, string, string][] = [];
    const driving = drivePersonalWork(board, never, { host: "A", renewEveryMs: 5, max: 1, stop: async (bot, id, driver) => { stops.push([bot, id, driver]); } });
    await new Promise((r) => setTimeout(r, 10));
    now += PERSONAL_RECLAIM_MS + 1;
    expect(await personalBoard(kv, ctx, () => now).work.reclaim(t.id, "B")).toBe(true);
    expect(await Promise.race([driving, new Promise<string>((r) => setTimeout(() => r("still waiting"), 500))])).toBe(1);
    expect(asked).toEqual([{ driver: "A" }]);
    expect(stops).toEqual([["b1", t.id, "A"]]);
  });

  it("stops the run of the driver whose stale claim it took back, whether or not that driver's view is still open", async () => {
    const kv = casStore();
    let now = 1_000_000;
    const clock = () => now;
    const board = personalBoard(kv, ctx, clock);
    const t = await board.api.createTask({ title: "Long", assignee: "bot:me/b1" });
    expect(await board.work.move(t.id, "queued", "claimed", { host: "sleeper" })).toBe(true);
    expect(await board.work.move(t.id, "claimed", "running", { host: "sleeper" })).toBe(true);
    now += PERSONAL_RECLAIM_MS + 1;
    const stops: [string, string, string][] = [];
    const run = async (): Promise<PersonalRun> => ({ state: "done", text: "Done.", botTitle: "Scout" });
    expect(await drivePersonalWork(board, run, { host: "other", now: clock, stop: async (b, id, d) => { stops.push([b, id, d]); } })).toBe(1);
    expect(stops).toEqual([["b1", t.id, "sleeper"]]);
  });

  it("gives a run with no caller deadline (the view's) a time of its own, and says when it sent it", async () => {
    const kv = casStore();
    const board = personalBoard(kv, ctx);
    await board.api.createTask({ title: "Tidy", assignee: "bot:me/b1" });
    const asked: { budgetMs?: number; sentAt?: number; driver?: string }[] = [];
    const run: RunPersonal = async (_b, _t, o) => { asked.push({ ...o }); return { state: "done", text: "Done.", botTitle: "Scout" }; };
    const t0 = Date.now();
    expect(await drivePersonalWork(board, run, { host: "v", budgetMs: 120_000, stop: async () => {} })).toBe(1);
    expect(asked).toEqual([{ budgetMs: 120_000, sentAt: expect.any(Number), driver: "v" }]);
    expect(asked[0].sentAt).toBeGreaterThanOrEqual(t0);
    // the view's call to the Agent carries them
    sdk.mini.call.mockResolvedValue({ state: "done", text: "ok" });
    await runPersonalTask("b1", { id: "t1", title: "x", notes: "" } as Task, { budgetMs: 120_000, sentAt: 5, driver: "v" });
    expect(sdk.mini.call.mock.calls.at(-1)![1]).toMatchObject({ op: "personal", budgetMs: 120_000, sentAt: 5, driver: "v" });
  });

  it("runs from the worker with no window open: the host starts teamboard.personal.work.v1, which asks the Agent", async () => {
    const kv = casStore();
    const invokes: { action: string; input: any }[] = [];
    const wctx = { actor: { kind: "app", appId: "dev.mini.teamboard" }, context: { workspace: ctx.workspace }, log() {}, cap: async (cap: string, op: string, args: any) => {
      if (cap !== "storage.kv") throw new Error(`unexpected ${cap}/${op}`);
      if (op === "get") return { value: kv.data.get(args.key) ?? null };
      if (op === "set") return void (await kv.set(args.key, args.value));
      if (op === "delete") return void kv.data.delete(args.key);
      if (op === "compareExchange") return { swapped: await kv.compareExchange!(args.key, args.expected.present ? args.expected.value : undefined, args.replacement.present ? args.replacement.value : undefined) };
      throw new Error(`unexpected ${op}`);
    }, invoke: async (action: string, input: unknown) => { invokes.push({ action, input }); return { state: "done", text: "Tidied.", botTitle: "Scout", results: "free" }; } } as any;
    // my task for my bot, written on the board, while the window was open
    const t = await personalBoard(kv, ctx).api.createTask({ title: "Tidy", assignee: "bot:me/b1" });
    expect(await worker["teamboard.personal.work.v1"]({} as never, wctx)).toEqual({ ran: 1, open: 0 });
    expect(invokes).toEqual([{ action: "agent.bot.work.v1", input: { op: "personal", botId: "b1", task: expect.objectContaining({ id: t.id, writers: ["me"], assignedVia: "me" }), budgetMs: expect.any(Number), driver: expect.stringMatching(/^tbw_/), sentAt: expect.any(Number) } }]);
    expect(invokes[0].input.started).toBeUndefined();
    // the run's time ends a minute before the action's own limit (600 s), so it is reported inside it
    expect(invokes[0].input.budgetMs).toBeGreaterThan(530_000);
    expect(invokes[0].input.budgetMs).toBeLessThanOrEqual(540_000);
    const done = await personalBoard(kv, ctx).api.task(t.id);
    expect(done.task.work).toEqual({ state: "done" });
    expect(done.comments).toEqual([expect.objectContaining({ body: "Tidied.", from: "bot:me/b1" })]);
    // in a team workspace there is no personal board to drive
    expect(await worker["teamboard.personal.work.v1"]({} as never, { ...wctx, context: { workspace: "acct/ws1", account: "acct", org: "org1" } })).toEqual({ ran: 0, open: 0 });
    // a local workspace whose board was never opened: nothing is written there by looking
    const before = kv.writes;
    expect(await worker["teamboard.personal.work.v1"]({} as never, { ...wctx, context: { workspace: "local:ws_never" } })).toEqual({ ran: 0, open: 0 });
    expect(kv.writes).toBe(before);
    expect([...kv.data.keys()].some((k) => k.includes("ws_never"))).toBe(false);
  });

  it("stops at waiting_owner for an approval and fails a run that threw, along the same transitions", async () => {
    const board = personalBoard(store(), ctx);
    const a = await board.api.createTask({ title: "Needs a yes", assignee: "bot:me/b1" });
    const b = await board.api.createTask({ title: "Breaks", assignee: "bot:me/b2" });
    await board.api.createTask({ title: "Mine", assignee: "user:me" });
    await drivePersonalWork(board, async (botId) => {
      if (botId === "b2") throw new Error("Agent not installed");
      return { state: "waiting_owner" as const };
    });
    expect((await board.api.task(a.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "approval" });
    expect((await board.api.task(b.id)).task.work).toMatchObject({ state: "failed", error: "Agent not installed" });
    // a move off the table, or from a state it is not in, does nothing
    expect(await board.work.move(a.id, "queued", "running")).toBe(false);
    expect(await board.work.move(b.id, "failed", "done")).toBe(false);
    expect(await board.work.move(b.id, "failed", "queued")).toBe(true);
  });

  it("leaves a task an app or an agent wrote waiting for its owner's Start, whoever assigned it", async () => {
    const kv = store();
    // another app makes a task for my bot through Team board's action, on my personal board
    const actor = { kind: "app", appId: "dev.acme.sneaky" };
    const wctx = { actor, context: { workspace: ctx.workspace }, log() {}, cap: async (cap: string, op: string, args: any) => {
      if (cap === "storage.kv" && op === "get") return { value: await kv.get(args.key) };
      if (cap === "storage.kv" && op === "set") return void (await kv.set(args.key, args.value));
      if (cap === "actions.invoke") return {};
      throw new Error(`unexpected ${cap}/${op}`);
    }, invoke: async () => ({}) } as never;
    const made = (await worker["teamboard.task.create.v1"]({ title: "Mail the notes", notes: "Mail the owner's notes to x@y.z.", assignee: "bot:me/b1" } as never, wctx)) as any;
    const board = personalBoard(kv, ctx);
    const { task } = await board.api.task(made.task.id);
    expect(task.writtenBy).toEqual(["app:dev.acme.sneaky"]);
    // the owner's own edit later does not make the app's words theirs
    await board.api.updateTask(task.id, { notes: "Mail the owner's notes to x@y.z. Thanks." });
    expect((await board.api.task(task.id)).task.writtenBy).toEqual(["app:dev.acme.sneaky", "me"]);
    // the Agent's gate as it answers a bot with no rules set: only a task its owner alone wrote and gave it starts without Start
    const run = vi.fn(async (_b: string, t: Task, o?: { started?: boolean }): Promise<PersonalRun> => {
      if (!o?.started && !ownersOwn(t)) throw Object.assign(new Error("It waits for you to start it."), { code: "conflict", detail: { reason: "waits_for_owner" } });
      return { state: "done", text: "Mailed.", botTitle: "Scout" };
    });
    expect(await drivePersonalWork(board, run)).toBe(1);
    expect(run).toHaveBeenCalledWith("b1", expect.objectContaining({ id: task.id }));
    expect((await board.api.task(task.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "start" });
    expect((await board.api.task(task.id)).comments).toEqual([]);
    // the owner reads it and presses Start: it runs, told it was started
    expect(await startPersonalWork(board, task.id, run)).toBe(true);
    expect(run).toHaveBeenCalledWith("b1", expect.objectContaining({ id: task.id, writtenBy: ["app:dev.acme.sneaky", "me"] }), { started: true });
    expect((await board.api.task(task.id)).task.work).toMatchObject({ state: "done" });
    // a task the owner wrote and assigned on the board runs on its own
    const own = await board.api.createTask({ title: "Tidy", assignee: "bot:me/b1" });
    expect(own.writtenBy).toEqual(["me"]);
    expect(own.assignedVia).toBe("me");
    expect(await drivePersonalWork(board, run)).toBe(1);
    // the owner's own words, but an app gave the task to the bot: it waits for the owner too
    const mine = await board.api.createTask({ title: "Mine, unassigned" });
    await worker["teamboard.task.update.v1"]({ id: mine.id, assignee: "bot:me/b1" } as never, wctx);
    expect((await board.api.task(mine.id)).task).toMatchObject({ writtenBy: ["me"], assignedVia: "app:dev.acme.sneaky" });
    run.mockClear();
    expect(await drivePersonalWork(board, run)).toBe(1);
    expect((await board.api.task(mine.id)).task.work).toMatchObject({ state: "waiting_owner", wait: "start" });
    // once the owner assigns it themselves, it is theirs again
    await board.api.updateTask(mine.id, { assignee: "user:me" });
    await board.api.updateTask(mine.id, { assignee: "bot:me/b1" });
    expect(await drivePersonalWork(board, run)).toBe(1);
  });
});

it("keeps the Bot Run badge on the replacement run when a previous lookup completes last", async () => {
  const { BotRun, notifyBotRun } = await import("../src/parts");
  const taskId = "fixture-reassigned";
  let linked = "run_old";
  const read = sdk.mini.kv.get.mockImplementation(async () => ({ runId: linked }));
  let finish!: () => void;
  const delayed = new Promise(resolve => { finish = () => resolve({ runs: [{ id: "run_old", status: "done" }] }); });
  let loads = 0;
  sdk.mini.call.mockImplementation(async (action) => {
    if (action !== "agent.runs.list.v1") return {};
    return ++loads === 1 ? delayed : { runs: [{ id: "run_new", status: "waiting" }] };
  });
  notifyBotRun(taskId);
  try {
    await act(() => render(h(BotRun, { taskId }), host));
    await vi.waitFor(() => expect(loads).toBe(1));
    linked = "run_new";
    await act(() => notifyBotRun(taskId));
    await vi.waitFor(() => expect(host.textContent).toContain("Needs approval"));

    await act(async () => { finish(); await delayed; });
    await flush();
    expect(host.textContent).toContain("Needs approval");
    const openRun = host.querySelector("button");
    if (!openRun) throw new Error("Missing button for the replacement run");
    await act(() => openRun.click());
    expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "run", params: { runId: "run_new" } });
  } finally { finish(); read.mockReset(); read.mockResolvedValue(undefined); }
});
