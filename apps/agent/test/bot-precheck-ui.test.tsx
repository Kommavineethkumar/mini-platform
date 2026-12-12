// @vitest-environment happy-dom
// A schedule's "check first" command in Bot Studio (ui/bots/TriggerPrecheck.tsx): each saved schedule has the row, other
// triggers do not; a command is saved and removed at once, on its own; "Run check now" runs the draft and records nothing;
// a check that keeps failing is called out.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRECHECK_LIMITS, botPrecheckKey, botPrecheckLastKey } from "../src/core/bot-precheck";
import { K } from "../src/core/store";
import type { BotTrigger } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { TriggerPrecheck } from "../src/ui/bots/TriggerPrecheck";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { action } from "./fake";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const SCHEDULE: BotTrigger = { id: "trg_hourly", kind: "schedule", label: "Hourly", enabled: true, scheduleHint: "every 1 hour" };
const EVENT: BotTrigger = { id: "trg_event", kind: "event", label: "On deploy", enabled: true, eventTopic: "deploy.finished" };

function stub() {
  const data = new Map<string, unknown>();
  const procs: Record<string, unknown>[] = [];
  const host = { result: { code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false } as unknown };
  const mini = {
    context: { workspace: "test", account: "a", org: "o1" }, settings: {},
    on: () => () => {},
    kv: {
      get: async (k: string) => data.get(k),
      set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))),
      delete: async (k: string) => void data.delete(k),
      list: async (p = "") => [...data.keys()].filter((k) => k.startsWith(p)),
    },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: Record<string, unknown>) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const exp = arg.expected as { present: boolean; value?: unknown };
        const rep = arg.replacement as { present: boolean; value?: unknown };
        if (JSON.stringify(data.get(arg.key as string)) !== JSON.stringify(exp.present ? exp.value : undefined)) return { swapped: false };
        if (rep.present) data.set(arg.key as string, structuredClone(rep.value)); else data.delete(arg.key as string);
        return { swapped: true };
      }
      if (cap === "host.process" && op === "run") { procs.push(arg); return host.result; }
      return { actions: [action("notes.list.v1")] };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, procs, host };
}

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

function Studio({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}
const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

/** A bot with a saved hourly schedule and an event trigger, its Studio open on Automation. `seed` stores before it opens. */
async function setup(seed?: (data: Map<string, unknown>, id: string) => void) {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  const id = c.state.conv?.id ?? "";
  await act(async () => { await c.saveBotTriggers(id, [SCHEDULE, EVENT]); });
  seed?.(s.data, id);
  await act(async () => { render(<Studio c={c} />, root); });
  await act(() => { c.openBotStudio(id, "triggers"); });
  await settle();
  return { c, id, ...s };
}

const row = (label = "Hourly") => document.querySelector<HTMLElement>(`section[aria-label="Check first: ${label}"]`);
const button = (text: string) => [...(row()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
const click = async (text: string) => {
  const b = button(text);
  expect(b, `button "${text}"`).toBeTruthy();
  await act(async () => { b?.click(); });
  // the act itself, then the row reading what is stored now
  await settle();
  await settle();
};
const type = async (value: string) => {
  const input = row()?.querySelector<HTMLInputElement>('input[aria-label="Check command: Hourly"]');
  if (!input) throw new Error("the check's command field is not shown");
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

describe("check first, in Bot Studio", () => {
  it("is on every saved schedule and on no other trigger", async () => {
    await setup();
    expect(row()?.textContent).toContain("Check first");
    expect(row()?.textContent).toContain("off");
    expect(button("Add a check")?.disabled).toBe(false);
    expect(row("On deploy")).toBeNull();
    expect(document.querySelectorAll('section[aria-label^="Check first:"]')).toHaveLength(1);
  });

  it("retries a failed check read without running a check or changing its saved value", async () => {
    const { c, data, id, procs } = await setup((kv, bot) => {
      kv.set(botPrecheckKey(bot), { trg_hourly: { command: "test -f harmless.fixture", timeoutSec: 10, setAt: 1 } });
    });
    const read = vi.spyOn(c, "getBotPrechecks").mockRejectedValueOnce(new Error("Check settings not reachable."));
    await act(() => render(<TriggerPrecheck c={c} botId={id} triggerId={SCHEDULE.id} label="Hourly" saved />, root));
    await vi.waitFor(() => expect(row()?.textContent).toContain("Check settings not reachable."));
    expect(row()?.textContent).not.toContain("off");
    expect(button("Add a check")?.disabled).toBe(true);
    await click("Retry reading check");
    expect(read).toHaveBeenCalledTimes(2);
    expect(button("Edit check")?.disabled).toBe(false);
    expect(row()?.querySelector("code")?.textContent).toBe("test -f harmless.fixture");
    expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f harmless.fixture", setAt: 1 } });
    expect(procs).toEqual([]);
  });

  it("preserves a newer saved check and keeps the open editor's draft for explicit review", async () => {
    const { data, id, procs } = await setup((kv, bot) => {
      kv.set(botPrecheckKey(bot), { trg_hourly: { command: "test -f former.fixture", timeoutSec: 10, setAt: 1 } });
    });
    await click("Edit check");
    await type("test -f private-draft.fixture");
    const newer = { command: "test -f newer.fixture", timeoutSec: 15, setAt: 2 };
    data.set(botPrecheckKey(id), { trg_hourly: newer });
    await click("Save check");
    expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: newer });
    expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f private-draft.fixture");
    expect(row()?.querySelector("code")?.textContent).toBe(newer.command);
    expect(button("Save check")?.disabled).toBe(true);
    await click("Review saved check");
    expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f private-draft.fixture");
    expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: newer });
    await click("Save check");
    expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f private-draft.fixture", timeoutSec: 10 } });
    expect(procs).toEqual([]);
  });

  it("saves a command at once and shows it; Remove takes it out of storage", async () => {
    const { data, id } = await setup();
    await click("Add a check");
    expect(row()?.textContent).toContain("no tokens are spent");
    expect(row()?.textContent).toContain("Exit 1–125: skip this run");
    expect(row()?.textContent).toContain("Other exit codes, signals and timeouts are reported as failures.");
    await type("  test -f go.flag ");
    await click("Save check");
    expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: { command: "test -f go.flag", timeoutSec: 10, setAt: expect.any(Number) } });
    expect(row()?.querySelector("code")?.textContent).toBe("test -f go.flag");
    expect(row()?.textContent).toContain("Not checked yet");
    expect(row()?.querySelector("input")).toBeNull();

    await click("Edit check");
    expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f go.flag");
    await click("Remove check");
    expect(data.get(botPrecheckKey(id))).toEqual({});
    expect(JSON.stringify([...data.values()])).not.toContain("go.flag");
    expect(row()?.querySelector("code")).toBeNull();
    expect(row()?.textContent).toContain("off");
  });

  it("Cancel retires the old Save and Run buttons before repaint", async () => {
    const { data, id, procs } = await setup();
    await click("Add a check");
    await type("test -f harmless.fixture");
    const cancel = must(button("Cancel")), save = must(button("Save check")), run = must(button("Run check now"));
    await act(() => { cancel.click(); run.click(); save.click(); });
    await settle();
    expect(procs).toHaveLength(0);
    expect(data.has(botPrecheckKey(id))).toBe(false);
    await click("Add a check");
    await type("test -f fresh.fixture");
    await click("Save check");
    expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f fresh.fixture" } });
  });

  it("never saves or runs unfinished composition and uses the committed text before repaint", async () => {
    const { data, id, procs } = await setup();
    await click("Add a check");
    await type("test -f old.fixture");
    const input = must(row()?.querySelector<HTMLInputElement>('[aria-label="Check command: Hourly"]'));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "test -f partial.fixture";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      button("Run check now")?.click();
      button("Save check")?.click();
    });
    await settle();
    expect(procs).toHaveLength(0);
    expect(data.has(botPrecheckKey(id))).toBe(false);
    await act(() => {
      input.value = "test -f finish.fixture";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => {
      input.value = "test -f latest.fixture";
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      button("Run check now")?.click();
    });
    await vi.waitFor(() => expect(procs).toHaveLength(1));
    expect(procs[0]?.args).toEqual(["-c", "test -f latest.fixture"]);
    expect(data.has(botPrecheckKey(id))).toBe(false);
  });

  it("a rapid double click runs the reviewed check just once", async () => {
    const { host, procs } = await setup();
    await click("Add a check");
    await type("test -f harmless.fixture");
    let finish!: (result: unknown) => void;
    host.result = new Promise(resolve => { finish = resolve; });
    try {
      const run = must(button("Run check now"));
      await act(() => { run.click(); run.click(); });
      await settle();
      expect(procs).toHaveLength(1);
      expect(row()?.textContent).toContain("Running…");
    } finally {
      await act(() => finish({ code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false }));
    }
  });

  it("says why a command is not valid and writes nothing", async () => {
    const { data, id } = await setup();
    await click("Add a check");
    expect(button("Save check")?.disabled).toBe(true);
    await type("   ");
    expect(button("Save check")?.disabled).toBe(true);
    await type("x".repeat(PRECHECK_LIMITS.command + 1));
    await click("Save check");
    expect(row()?.querySelector('[role="alert"]')?.textContent).toContain("too long");
    expect(data.has(botPrecheckKey(id))).toBe(false);
    expect(row()?.querySelector("input")).toBeTruthy();
  });

  it("calls out a check that has failed three times in a row", async () => {
    await setup((data, id) => {
      data.set(botPrecheckKey(id), { trg_hourly: { command: "gh pr list", timeoutSec: 10, setAt: 5 } });
      data.set(botPrecheckLastKey(id), { trg_hourly: { outcome: "failed", code: 127, durationMs: 3, detail: "sh: gh: command not found", at: Date.now(), checkSetAt: 5, failures: 3, skipped: 0 } });
    });
    expect(row()?.textContent).toContain("failed (exit 127), 3 times in a row");
    expect(row()?.querySelector('[role="alert"]')?.textContent).toBe("This check has failed 3 times in a row, so the bot has not run. Last error: sh: gh: command not found");
  });

  it.each(["bot", "schedule"] as const)("does not run a check once its %s was removed elsewhere", async (removed) => {
    const { data, id, procs } = await setup();
    await click("Add a check");
    await type("test -f harmless.fixture");
    const key = K.conv(id);
    if (removed === "bot") data.delete(key);
    else data.set(key, { ...(data.get(key) as Record<string, unknown>), botTriggers: [EVENT] });
    await click("Run check now");
    expect(procs).toEqual([]);
    expect(row()?.querySelector('[role="alert"]')?.textContent).toContain("Nothing ran");
    expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f harmless.fixture");
  });

  it("does not show the result of a command that has since changed", async () => {
    await setup((data, id) => {
      data.set(botPrecheckKey(id), { trg_hourly: { command: "gh pr list", timeoutSec: 10, setAt: 9 } });
      data.set(botPrecheckLastKey(id), { trg_hourly: { outcome: "failed", code: 127, durationMs: 3, detail: "old", at: Date.now(), checkSetAt: 5, failures: 4, skipped: 0 } });
    });
    expect(row()?.textContent).toContain("Not checked yet");
    expect(row()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("runs the draft now, says what it would do, and records nothing", async () => {
    const { data, id, procs, host } = await setup();
    await click("Add a check");
    await type("test -f go.flag");
    host.result = { code: 1, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false };
    await click("Run check now");
    expect(procs).toEqual([{ command: "sh", args: ["-c", "test -f go.flag"], stdin: "", timeoutMs: 10_000 }]);
    expect(row()?.textContent).toContain("Nothing to do (exit 1)");
    host.result = { code: 127, signal: null, stdout: "", stderr: "sh: gh: command not found\n", timedOut: false, truncated: false };
    await click("Run check now");
    expect(row()?.textContent).toContain("Failed: sh: gh: command not found");
    host.result = { code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false };
    await click("Run check now");
    expect(row()?.textContent).toContain("Would run");
    expect(data.has(botPrecheckLastKey(id))).toBe(false);
    expect(data.has(botPrecheckKey(id))).toBe(false);
  });

  it("does not show the result of a run against a command that was edited meanwhile", async () => {
    const { host } = await setup();
    await click("Add a check");
    await type("test -f go.flag");
    let finish: (v: unknown) => void = () => {};
    host.result = new Promise((resolve) => { finish = resolve; });
    await click("Run check now");
    expect(row()?.textContent).toContain("Running…");
    await type("rm -rf build");
    await act(async () => { finish({ code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false }); await Promise.resolve(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(row()?.textContent).not.toContain("Running…");
    expect(row()?.textContent).not.toContain("Would run");
  });

  it("forgets the check of a schedule that is deleted", async () => {
    const { c, data, id } = await setup();
    await click("Add a check");
    await type("test -f go.flag");
    await click("Save check");
    await act(async () => { await c.saveBotTriggers(id, [EVENT]); });
    expect(data.get(botPrecheckKey(id))).toEqual({});
  });

  it("refuses a check for a trigger that is not one of the bot's saved schedules", async () => {
    const { c, data, id } = await setup();
    await expect(c.setBotPrecheck(id, "trg_event", { command: "x" }, null)).rejects.toThrow("Save the schedule first.");
    await expect(c.setBotPrecheck(id, "trg_new", { command: "x" }, null)).rejects.toThrow("Save the schedule first.");
    expect(data.has(botPrecheckKey(id))).toBe(false);
  });

  it("waits for a schedule that is not saved yet", async () => {
    const { c, id } = await setup();
    await act(async () => { render(<TriggerPrecheck c={c} botId={id} triggerId="trg_new" label="Hourly" saved={false} />, root); });
    await settle();
    expect(row()?.textContent).toContain("Save the schedule first.");
    expect(button("Add a check")?.disabled).toBe(true);
  });

  it("shows nothing with a controller that has no checks", async () => {
    await act(async () => { render(<TriggerPrecheck c={{} as Controller} botId="b" triggerId="t" label="Hourly" saved />, root); });
    expect(root.innerHTML).toBe("");
  });
});
