// @vitest-environment happy-dom
// Bot work by id (queued, never dispatched from the board), task deep-links and Decision records.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
      ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), setTitle: vi.fn() },
      call: vi.fn(async (_a: string, _b?: unknown): Promise<unknown> => ({})),
      on: (type: string, cb: (e: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        handlers.get(type)!.add(cb);
        return () => handlers.get(type)!.delete(cb);
      },
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      // This fake shell always shows the frame, so the SDK's parked-frame gate is a plain interval here.
      activeInterval: (fn: () => void, ms: number) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
      portal: { request: vi.fn() },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

import { botLook } from "@mini/kit";
import { botLabel, botUnavailable, loadBotPictures, loadBots, resolveBot, runPersonalTask } from "../src/bots";
import type { BotInfo } from "../src/bots";

const PIC = "data:image/png;base64,iVBORw0KGgo=";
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

const whoField = (): HTMLButtonElement => { const b = document.querySelector<HTMLButtonElement>('button.mini-listbox[aria-label^="Assignee"]'); if (!b) throw new Error("no assignee field"); return b; };
const whoRows = async () => { await act(async () => { whoField().click(); }); return [...document.querySelectorAll<HTMLElement>('[role="option"]')]; };
const whoLabels = async () => { const r = await whoRows(); const l = r.map((x) => x.querySelector(".t")?.textContent ?? ""); await act(async () => { whoField().click(); }); return l; };
const whoPick = async (label: string) => { const r = (await whoRows()).find((x) => x.querySelector(".t")?.textContent === label); if (!r) throw new Error(`no row ${label}`); await act(async () => { r.click(); }); };
/** A save goes through storage and, for a bot, its queued work: give it more than waitFor's 1 s when the machine is busy. */
const SAVED = { timeout: 5_000 };

describe("bot listing", () => {
  it("uses agent.bots.list.v1", async () => {
    sdk.mini.call.mockResolvedValueOnce({ bots: [bot("b1", "Scout")] });
    expect(await loadBots()).toEqual([bot("b1", "Scout")]);
    expect(sdk.mini.call).toHaveBeenCalledWith("agent.bots.list.v1", { limit: 100 });
  });
  it("keeps picture: true in a listed look, and reads the rest as the shared reader does", async () => {
    sdk.mini.call.mockResolvedValueOnce({ bots: [bot("b1", "Scout", { look: { seed: "s", hue: 400.7, picture: true } }), bot("b2", "Rex", { look: { seed: "", glyph: " R " } })] });
    const bots = await loadBots();
    expect(bots[0]?.look).toEqual({ seed: "s", hue: 40, picture: true });
    expect(bots[1]?.look).toEqual({ seed: "b2", glyph: "R" });
  });
  it("asks for a picture only for bots that have one, with { botId }", async () => {
    sdk.mini.call.mockImplementation(async () => ({ picture: PIC }));
    const got = await loadBotPictures([bot("b1", "Scout", { look: { seed: "s", picture: true } }), bot("b2", "Rex", { look: { seed: "r" } }), bot("b3", "Old")]);
    expect(sdk.mini.call.mock.calls).toEqual([["agent.bot.picture.v1", { botId: "b1" }]]);
    expect(got).toEqual({ b1: PIC });
  });
  it("leaves a bot out when its picture cannot be read or is not a picture", async () => {
    sdk.mini.call.mockImplementation(async (_a: string, p?: unknown) => {
      const id = (p as { botId: string }).botId;
      if (id === "b1") throw new Error("boom");
      return { picture: id === "b2" ? "https://x.test/p.png" : PIC };
    });
    const look = { seed: "s", picture: true as const };
    expect(await loadBotPictures([bot("b1", "A", { look }), bot("b2", "B", { look }), bot("b3", "C", { look })])).toEqual({ b3: PIC });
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

describe("a personal board's task", () => {
  it("runs through the Agent's work action, by bot id", async () => {
    sdk.mini.call.mockResolvedValueOnce({ state: "done", text: "Shipped.", runId: "r1", botTitle: "Scout" });
    const out = await runPersonalTask("bbb", task);
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    // who wrote it goes with it (none known here: the Agent then waits for the owner's Start)
    expect(sdk.mini.call).toHaveBeenCalledWith("agent.bot.work.v1", { op: "personal", botId: "bbb", task: { id: "tsk_1", title: "Ship it", notes: "n", writers: [] } });
    expect(out).toMatchObject({ state: "done", text: "Shipped." });
  });
  it("refuses an answer that does not say how it went", async () => {
    sdk.mini.call.mockResolvedValueOnce({ triggered: true });
    await expect(runPersonalTask("b", task)).rejects.toThrow();
  });
  it("still labels unavailable bots", () => {
    for (const p of [{ enabled: false }, { paused: true }, { circuitState: "open" }]) {
      const b = bot("b", "Scout", p);
      expect(botUnavailable(b)).toBeTruthy();
      expect(botLabel(b, [b])).toMatch(/\(/);
    }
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
  // The task sheet is loaded lazily on first open. Load it once up front, so a cold import on a busy machine does not
  // eat into the waits after Save below.
  beforeAll(async () => {
    await Promise.all([import("../src/Board"), import("../src/TaskSheet")]);
  }, 60_000);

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
    const more = () => host.querySelector('button[aria-label="More task actions"]') as HTMLButtonElement;
    await vi.waitFor(() => expect(more()).toBeTruthy());
    await click(more());
    const row = [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Mark as decision");
    if (!row) throw new Error("no Mark as decision row");
    await click(row);
    await click(btn("Insert decision template"));
    await click(btn("Save"));
    // The save goes through the portal and back before the card redraws, which a loaded machine can stretch past a fixed flush.
    await vi.waitFor(() => expect(host.querySelector(`[data-task="${firstId}"] .t-labels`)?.textContent).toContain("Decision"), SAVED);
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
    sdk.mini.ui.toast.mockClear(); sdk.mini.ui.toastError.mockClear();
    sdk.mini.view.params = { taskId: "tsk_missing" };
    await mount();
    expect(document.querySelector("aside.mini-sheet")).toBeNull();
    expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("not found"));
  });

  it("opens a task from params that arrive while already open", async () => {
    await mount();
    const id = host.querySelector("[data-task]")!.getAttribute("data-task")!;
    expect(document.querySelector("aside.mini-sheet")).toBeNull();
    await act(async () => { for (const cb of sdk.handlers.get("command") ?? []) cb({ name: "view.params", args: { taskId: id } }); });
    await flush(2);
    expect(document.querySelector("aside.mini-sheet")).toBeTruthy();
  });

  it("queues the chosen bot's task and runs it through the Agent's work gate, never agent.bot.trigger.v1", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => {
      if (a === "agent.bots.list.v1") return { bots: [bot("id_one", "Scout"), bot("id_two", "Scout")] };
      if (a === "agent.bot.work.v1") return { state: "done", text: "Sorted it.", runId: "run_1", botTitle: "Scout" };
      return {};
    });
    await mount();
    await click(host.querySelector("[data-task]"));
    await flush(3);
    // the picker offers my bots and people, and nothing device-local
    const labels = await whoLabels();
    expect(labels.filter((l) => l.startsWith("Bot"))).toEqual(["Bot: Scout · triage · id_one", "Bot: Scout · triage · id_two"]);
    expect(labels).toContain("You");
    await whoPick("Bot: Scout · triage · id_two");
    await click(btn("Save"));
    const saved = await vi.waitFor(() => {
      const task = boardState().tasks.find((t) => t.assignee === "bot:me/id_two");
      expect(task).toMatchObject({ assigneeLabel: "Scout", work: { state: "done" }, commentCount: 1 });
      return task;
    }, SAVED);
    expect(sdk.mini.call.mock.calls.some((c) => c[0] === "agent.bot.trigger.v1")).toBe(false);
    const work = sdk.mini.call.mock.calls.filter((c) => c[0] === "agent.bot.work.v1");
    expect(work).toHaveLength(1);
    expect(work[0]?.[1]).toMatchObject({ op: "personal", botId: "id_two" });
    // the task names the bot; its work went queued, claimed, running, done; the report is a comment from the bot
    expect(boardState().comments.find((c: any) => c.taskId === saved.id)).toMatchObject({ body: "Sorted it.", from: "bot:me/id_two", fromName: "Scout" });
    await vi.waitFor(() => expect(host.querySelector(`[data-task="${saved.id}"]`)?.closest(".task-wrap")?.textContent).toContain("Bot done"), SAVED);
    // run once: a second look at the board finds nothing queued
    await mount();
    expect(sdk.mini.call.mock.calls.filter((c) => c[0] === "agent.bot.work.v1")).toHaveLength(1);
  });

  /** The personal board's stored state, as the sheet and the board write it. */
  const boardState = () => sdk.kv.get([...sdk.kv.keys()].find((k) => k.startsWith("personal:board:"))!) as { tasks: any[]; comments: any[] };

  it("draws the chosen bot's avatar from the look the Agent returned, a different face for another bot, and one from its id when there is no look", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => (a === "agent.bots.list.v1"
      ? { bots: [{ ...bot("id_one", "Scout"), look: { seed: "s1", hue: 210 } }, { ...bot("id_two", "Relay"), look: { seed: "s2", hue: 40 } }, bot("id_old", "Old")] }
      : {}));
    await mount();
    await click(host.querySelector("[data-task]"));
    await flush(3);
    const faceOf = async (label: string) => {
      await whoPick(label);
      return document.querySelector<HTMLElement>("button.mini-listbox .mini-bot");
    };
    const one = await faceOf("Bot: Scout");
    expect(one?.style.getPropertyValue("--bot-h")).toBe("210");
    const oneStyle = one?.getAttribute("style");
    const two = await faceOf("Bot: Relay");
    expect(two?.style.getPropertyValue("--bot-h")).toBe("40");
    expect(two?.getAttribute("style")).not.toBe(oneStyle);
    const old = await faceOf("Bot: Old");
    expect(old?.style.getPropertyValue("--bot-h")).toBe(String(botLook("id_old").hue));
    expect(await faceOf("You")).toBeNull();
  });

  it("ignores a bot kept on this device before bot assignees were addresses: the portal's register moves those tasks", async () => {
    sdk.mini.call.mockImplementation(async (a: string) => (a === "agent.bots.list.v1" ? { bots: [bot("id_one", "Scout")] } : {}));
    await mount();
    render(null, host);
    const state = boardState();
    const [legacy] = state.tasks;
    legacy.assignee = { kind: "agent", name: "Scout" };
    delete legacy.assigneeLabel;
    sdk.kv.set(`bot-assign:${legacy.id}`, "id_one");
    await mount();
    await click(host.querySelector(`[data-task="${legacy.id}"]`));
    await flush(4);
    expect(JSON.stringify(boardState().tasks.find((t) => t.id === legacy.id).assignee)).not.toContain("bot:");
    expect(sdk.mini.call.mock.calls.some((c) => c[0] === "agent.bot.trigger.v1" || c[0] === "agent.bot.work.v1")).toBe(false);
  });
});
