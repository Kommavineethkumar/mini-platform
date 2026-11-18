// @vitest-environment happy-dom
// Bot hand-off by id, task deep-links and Decision records.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const handlers = new Map<string, Set<(e: any) => void>>();
  return {
    kv, handlers,
    mini: {
      context: { workspace: "local:ws_dec" },
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string, _ws?: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown, _ws?: string) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
        delete: vi.fn(async (key: string) => { kv.delete(key); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
      call: vi.fn(async (_a: string, _b?: unknown): Promise<unknown> => ({})),
      on: (type: string, cb: (e: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        handlers.get(type)!.add(cb);
        return () => handlers.get(type)!.delete(cb);
      },
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      portal: { request: vi.fn() },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

import { botLabel, botUnavailable, loadBots, resolveBot, triggerBot } from "../src/bots";
import type { BotInfo } from "../src/bots";
import { applyDecisionTemplate, applyKind, isDecision, parseReviewDate, reviewOverdue, withDecisionLabel } from "../src/decisions";

const bot = (id: string, title: string, p: Partial<BotInfo> = {}): BotInfo => ({ id, title, role: "triage", mode: "ask", enabled: true, paused: false, circuitState: "closed", ...p });
const task = { id: "tsk_1", title: "Ship it", notes: "n", column: "todo" };

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };
const btn = (text: string, root: ParentNode = document) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;

beforeEach(() => { sdk.mini.call.mockReset(); sdk.mini.call.mockResolvedValue({}); sdk.mini.view.params = undefined; });
afterEach(() => { render(null, host); sdk.kv.clear(); sdk.handlers.clear(); vi.clearAllMocks(); });

describe("bot listing", () => {
  it("uses agent.bots.list.v1", async () => {
    sdk.mini.call.mockResolvedValueOnce({ bots: [bot("b1", "Scout")] });
    expect(await loadBots()).toEqual([bot("b1", "Scout")]);
    expect(sdk.mini.call).toHaveBeenCalledWith("agent.bots.list.v1", { limit: 100 });
  });
  it("falls back to conversations marked bot when the action is unknown", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => {
      if (a === "agent.bots.list.v1") throw Object.assign(new Error("unknown action"), { code: "not_found" });
      return { conversations: [{ id: "c1", title: "Chat" }, { id: "b2", title: "Old bot", bot: true }] };
    });
    const bots = await loadBots();
    expect(bots.map((b) => b.id)).toEqual(["b2"]);
    expect(bots[0]).toMatchObject({ title: "Old bot", enabled: true, paused: false, circuitState: "closed" });
  });
  it("keeps two same-titled bots distinct", () => {
    const a = bot("aaaaaa111", "Scout"), b = bot("bbbbbb222", "Scout");
    expect(botLabel(a, [a, b])).not.toBe(botLabel(b, [a, b]));
    expect(resolveBot([a, b], { assignee: "bot:me/bbbbbb222" }, "me")?.id).toBe("bbbbbb222");
    expect(resolveBot([bot("x", "Scout")], { assignee: null }, "me")).toBeNull(); // no name shortcut
    expect(resolveBot([a], { assignee: "bot:someone/aaaaaa111" }, "me")).toBeNull(); // another person's bot
    expect(resolveBot([a], { assignee: "bot:me/aaaaaa111@other.test" }, "me")).toBeNull(); // another portal's
  });
});

describe("trigger", () => {
  it("sends the exact event, payload and dedupeKey for the chosen id", async () => {
    sdk.mini.call.mockResolvedValueOnce({ triggered: true, runId: "r1" });
    const out = await triggerBot(bot("bbb", "Scout"), task);
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    expect(sdk.mini.call).toHaveBeenCalledWith("agent.bot.trigger.v1", {
      botId: "bbb", event: "teamboard.task.assigned", payload: { taskId: "tsk_1", title: "Ship it", notes: "n", column: "todo" }, dedupeKey: "task:tsk_1:bbb",
    });
    expect(out).toMatchObject({ kind: "handed-off", runId: "r1" });
  });
  it("reports deduplicated and skipped results without retrying", async () => {
    sdk.mini.call.mockResolvedValueOnce({ triggered: false, deduplicated: true });
    expect((await triggerBot(bot("b", "Scout"), task)).kind).toBe("deduplicated");
    sdk.mini.call.mockResolvedValueOnce({ triggered: false, skippedReason: "rate limited" });
    const s = await triggerBot(bot("b", "Scout"), task);
    expect(s).toMatchObject({ kind: "skipped", reason: "rate limited" });
    expect(s.message).toContain("rate limited");
    expect(sdk.mini.call).toHaveBeenCalledTimes(2);
  });
  it("never triggers a disabled, paused or open-circuit bot, or no bot", async () => {
    for (const p of [{ enabled: false }, { paused: true }, { circuitState: "open" }]) {
      const b = bot("b", "Scout", p);
      expect(botUnavailable(b)).toBeTruthy();
      expect(botLabel(b, [b])).toMatch(/\(/);
      expect((await triggerBot(b, task)).kind).toBe("unavailable");
    }
    expect((await triggerBot(null, task)).kind).toBe("unavailable");
    expect(sdk.mini.call).not.toHaveBeenCalled();
  });
});

describe("decision helpers", () => {
  it("recognises the label case-insensitively and toggles it", () => {
    expect(isDecision({ labels: ["bug", " decision "] })).toBe(true);
    expect(isDecision({ labels: ["bug"] })).toBe(false);
    expect(withDecisionLabel(["bug", "DECISION"], true)).toEqual(["bug", "Decision"]);
    expect(withDecisionLabel(["bug", "decision"], false)).toEqual(["bug"]);
  });
  it("appends the skeleton once and keeps existing notes", () => {
    const once = applyDecisionTemplate("Existing");
    expect(once.startsWith("Existing\n\n")).toBe(true);
    for (const s of ["Context", "Options", "Decision", "Review date"]) expect(once).toContain(`## ${s}`);
    expect(applyDecisionTemplate(once)).toBe(once);
  });
  it("parses and flags the review date", () => {
    expect(parseReviewDate("## Review date\n2026-03-05")).toBe("2026-03-05");
    expect(parseReviewDate("Review date: 2026-03-05")).toBe("2026-03-05");
    expect(parseReviewDate("## Review date\n2026-02-31")).toBeNull();
    expect(parseReviewDate("nothing")).toBeNull();
    const t = { labels: ["Decision"], notes: "## Review date\n2020-01-01" };
    expect(reviewOverdue(t, "2026-01-01")).toBe(true);
    expect(reviewOverdue(t, "2019-01-01")).toBe(false);
    expect(reviewOverdue({ ...t, labels: [] }, "2026-01-01")).toBe(false);
  });
  it("filters by kind", () => {
    const a: any = { id: "a", labels: ["Decision"] }, b: any = { id: "b", labels: [] };
    expect(applyKind([a, b], "all")).toHaveLength(2);
    expect(applyKind([a, b], "decisions").map((t) => t.id)).toEqual(["a"]);
    expect(applyKind([a, b], "tasks").map((t) => t.id)).toEqual(["b"]);
  });
});

describe("board", () => {
  const titles = () => [...host.querySelectorAll("[data-task]")].map((n) => n.querySelector(".t-title")?.textContent);
  async function mount() {
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: "local:ws_dec" } }), host); });
    await flush();
  }

  it("Decisions filter composes with search and the Decision marker shows on the card", async () => {
    await mount();
    const all = titles();
    expect(all.length).toBeGreaterThan(1);
    // mark the first task as a decision through the sheet
    const first = host.querySelector("[data-task]") as HTMLElement;
    const firstId = first.dataset.task!, firstTitle = first.querySelector(".t-title")?.textContent;
    await click(first);
    await flush(2);
    await click(btn("Mark as decision"));
    await click(btn("Insert decision template"));
    await click(btn("Save"));
    await flush(3);
    expect(host.querySelector(`[data-task="${firstId}"] .t-labels`)?.textContent).toContain("Decision");
    const seg = (name: string) => [...host.querySelectorAll('[aria-label="Show tasks or decisions"] button, [aria-label="Show tasks or decisions"] [role="radio"]')].find((b) => b.textContent === name)!;
    await click(seg("Decisions"));
    expect(titles()).toEqual([firstTitle]);
    await click(seg("Tasks"));
    expect(titles()).toEqual(all.filter((t) => t !== firstTitle));
    const search = host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    await click(seg("Decisions"));
    search.value = "zzz-no-match";
    await act(async () => { search.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush(2);
    expect(titles()).toEqual([]);
    await click(seg("All"));
  });

  it("opens the task named by { taskId } and tolerates an unknown id", async () => {
    await mount();
    const id = host.querySelector("[data-task]")!.getAttribute("data-task")!;
    render(null, host);
    sdk.mini.view.params = { taskId: id };
    await mount();
    expect(document.querySelector("aside.mini-sheet")).toBeTruthy();
    render(null, host);
    sdk.mini.ui.toast.mockClear();
    sdk.mini.view.params = { taskId: "tsk_missing" };
    await mount();
    expect(document.querySelector("aside.mini-sheet")).toBeNull();
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith(expect.stringContaining("not found"));
  });

  it("opens a task from params that arrive while already open", async () => {
    await mount();
    const id = host.querySelector("[data-task]")!.getAttribute("data-task")!;
    expect(document.querySelector("aside.mini-sheet")).toBeNull();
    await act(async () => { for (const cb of sdk.handlers.get("command") ?? []) cb({ name: "view.params", args: { taskId: id } }); });
    await flush(2);
    expect(document.querySelector("aside.mini-sheet")).toBeTruthy();
  });

  it("dispatches the chosen bot id from the sheet, not a name", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => {
      if (a === "agent.bots.list.v1") return { bots: [bot("id_one", "Scout"), bot("id_two", "Scout")] };
      if (a === "agent.bot.trigger.v1") return { triggered: true, runId: "run_1" };
      return {};
    });
    await mount();
    await click(host.querySelector("[data-task]"));
    await flush(3);
    const sel = document.querySelector("#ts-who") as HTMLSelectElement;
    // the picker offers my bots by address, people by address, and nothing device-local
    expect([...sel.options].filter((o) => o.value.startsWith("bot:")).map((o) => o.value)).toEqual(["bot:me/id_one", "bot:me/id_two"]);
    expect([...sel.options].map((o) => o.value)).toContain("user:me");
    sel.value = "bot:me/id_two";
    await act(async () => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(btn("Save"));
    await flush(4);
    const trig = sdk.mini.call.mock.calls.filter((c) => c[0] === "agent.bot.trigger.v1");
    expect(trig).toHaveLength(1);
    expect((trig[0]![1] as any).botId).toBe("id_two");
    expect((trig[0]![1] as any).dedupeKey).toMatch(/:id_two$/);
    expect(sdk.mini.call.mock.calls.some((c) => c[0] === "agent.ask.v1")).toBe(false);
    // the task itself names the bot; nothing is kept on this device any more
    const saved = (boardState().tasks as any[]).find((t) => t.assignee === "bot:me/id_two");
    expect(saved).toMatchObject({ assigneeLabel: "Scout" });
    expect([...sdk.kv.keys()].some((k) => k.startsWith("bot-assign:"))).toBe(false);
  });

  /** The personal board's stored state, as the sheet and the board write it. */
  const boardState = () => sdk.kv.get([...sdk.kv.keys()].find((k) => k.startsWith("personal:board:"))!) as { tasks: any[] };

  it("moves a task whose bot was kept on this device to the bot's address once, then forgets the key", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => (a === "agent.bots.list.v1" ? { bots: [bot("id_one", "Scout"), bot("id_two", "Scout")] } : {}));
    await mount();
    render(null, host);
    // a board saved before addresses: the bot was a free-text agent on the task, and its id lived in local kv
    const state = boardState();
    const [legacy, stale] = state.tasks;
    legacy.assignee = { kind: "agent", name: "Scout" };
    delete legacy.assigneeLabel;
    stale.assignee = { kind: "user", id: "me", name: "You" };
    delete stale.assigneeLabel;
    sdk.kv.set(`bot-assign:${legacy.id}`, "id_two");
    sdk.kv.set(`bot-assign:${stale.id}`, { botId: "id_one" });
    await mount();
    await click(host.querySelector(`[data-task="${legacy.id}"]`));
    await flush(4);
    expect(boardState().tasks.find((t) => t.id === legacy.id)).toMatchObject({ assignee: "bot:me/id_two", assigneeLabel: "Scout" });
    expect(sdk.kv.has(`bot-assign:${legacy.id}`)).toBe(false);
    expect((document.querySelector("#ts-who") as HTMLSelectElement).value).toBe("bot:me/id_two");
    expect(host.querySelector(`[data-task="${legacy.id}"] .who`)?.textContent).toBe("Bot · Scout");
    // a key whose task was reassigned since is stale: it is dropped and the task is left alone
    await click(btn("Close"));
    await click(host.querySelector(`[data-task="${stale.id}"]`));
    await flush(4);
    expect(boardState().tasks.find((t) => t.id === stale.id)).toMatchObject({ assignee: "user:me", assigneeLabel: "You" });
    expect(sdk.kv.has(`bot-assign:${stale.id}`)).toBe(false);
    expect(sdk.mini.call.mock.calls.some((c) => c[0] === "agent.bot.trigger.v1")).toBe(false);
  });
});
