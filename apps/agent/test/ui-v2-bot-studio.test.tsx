// @vitest-environment happy-dom
// Bot Studio v2 in a real DOM: the master-detail Studio and its five tabs, the Builder's v2 fields, schedules, triggers
// and handoffs made in place, the Playground's dry run, the circuit breaker and the dead-letter queue, and a stylesheet
// with no literal colours.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botLook } from "@mini/kit";
import type { DeadLetterEntry } from "../src/core/types";
import { ALL_BLUEPRINTS } from "../src/ui/bot";
import { BotStudioModal } from "../src/ui/BotStudio";
import { BotHeader } from "../src/ui/bots/Header";
import { Chat } from "../src/ui/Chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

type Invoke = (action: string, input: unknown) => unknown;

function stub(o: { invoke?: Invoke } = {}) {
  const data = new Map<string, unknown>();
  const invoked: { action: string; input: unknown }[] = [];
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return o.invoke ? o.invoke(action, input) : { status: "ok", output: {} }; },
  };
  return { mini, data, invoked, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
  vi.restoreAllMocks();
});

/** A controller with two bots: Relay, then Scout (the open chat). */
async function setup(o: { invoke?: Invoke } = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  const relay = must(c.state.conv, "the new bot").id;
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  return { c, ...s, id: must(c.state.conv, "the new bot").id, relay };
}

function Host({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}
const show = async (c: Controller) => { await act(() => render(<Host c={c} />, root)); };
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const sheet = () => must(root.querySelector<HTMLElement>('.mini-sheet[aria-label="Bot settings"]'), "the Bot Studio sheet");
const btn = (text: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const byLabel = <T extends Element = HTMLElement>(label: string) => root.querySelector<T>(`[aria-label="${label}"]`);
/** Save on the Automation tab: what was added, removed or switched there is written only now. */
const saveAutomation = async () => {
  const save = btn("Save automation");
  if (!save) throw new Error("No Save button on the Automation tab");
  await act(async () => { save.click(); await new Promise((r) => setTimeout(r, 30)); });
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** The control a visible `<label class="lbl" for>` names. */
const field = <T extends HTMLElement = HTMLInputElement>(label: string) => {
  const l = [...root.querySelectorAll<HTMLLabelElement>("label.lbl")].find((x) => x.htmlFor && x.textContent === label)!;
  return document.getElementById(l.htmlFor) as T;
};
const choose = async (label: string, value: string) => { await act(() => { const s = field<HTMLSelectElement>(label); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('.bs-tabs [role="tablist"] [role="tab"]')];
const panel = (t: string) => must(root.querySelector<HTMLElement>(`.bs-panel[data-tab="${t}"]`), `the ${t} panel`);
const stored = (data: Map<string, unknown>, id: string) => data.get(`conv:${id}`) as any;

describe("Bot Studio v2: master-detail shell", () => {
  it("does not create a bot if the view closes while the actions are loading", async () => {
    const { mini, data } = stub();
    const c = new Controller(mini as never, init);
    await c.load();
    const result = expect(c.createBot("Late bot", "Researcher")).rejects.toThrow("This Agent view has closed.");
    await c.dispose();
    await result;
    expect([...data.keys()].some((key) => key.startsWith("conv:"))).toBe(false);
  });

  it("lists every bot with a health dot, the eight templates, and five accessible tabs", async () => {
    const { c, id } = await setup();
    await act(() => { c.openBotStudio(id); });
    await show(c);
    expect(sheet().getAttribute("role")).toBe("dialog");
    expect(root.querySelector(".bs-studio .bs-sidebar")).not.toBeNull();
    expect([...root.querySelectorAll(".bs-bot")].map((b) => must(b.querySelector("b"), "the bot name").textContent).sort()).toEqual(["Relay", "Scout"]);
    expect(must(root.querySelector('.bs-bot[aria-current="true"]'), "the current bot").textContent).toContain("Scout");
    // A bot that has never run is in the neutral colour, and says so in the words the chat header uses.
    expect([...root.querySelectorAll(".bs-bot .bs-dot")].map((d) => [d.className.trim(), d.getAttribute("aria-label")])).toEqual([["bs-dot", "New"], ["bs-dot", "New"]]);
    expect([...root.querySelectorAll(".bs-tpl")].map((b) => b.getAttribute("data-tpl"))).toEqual(ALL_BLUEPRINTS.map((b) => b.id));
    expect([...root.querySelectorAll(".bs-tpl")].map((b) => b.textContent)).toEqual(["Morning briefing", "Board triage", "Workspace health check", "Research digest", "Code reviewer", "Build and test watchdog", "Docs maintainer", "Custom bot"]);
    expect(tabs().map((t) => t.textContent)).toEqual(["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]);
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    expect(panel("overview").hidden).toBe(false);
    // Profile is who the bot is; its numbers are under Activity.
    expect(panel("overview").querySelector(".bs-health-strip")).toBeNull();
    for (const [i, t] of (["builder", "triggers", "playground", "runs"] as const).entries()) {
      await act(() => { tabs()[i + 1].click(); });
      expect(c.state.studioTab).toBe(t);
      expect(panel(t).hidden).toBe(false);
      expect(panel("overview").hidden).toBe(true);
    }
    expect(panel("runs").querySelector(".bs-health-strip")!.textContent).toContain("Total runs");
    await act(() => { btn("Close", sheet())!.click(); });
    expect(c.state.studioOpen).toBe(false);
    expect(root.querySelector(".mini-sheet")).toBeNull();
  });

  it("a template starts a new bot inside the Studio, with the template's persona", async () => {
    const { c, data } = await setup();
    await act(() => { c.openBotStudio(); });
    await show(c);
    await act(() => { root.querySelector<HTMLButtonElement>('.bs-tpl[data-tpl="reviewer"]')!.click(); });
    const step = async (name: string) => { await act(() => { [...root.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === name)!.click(); }); };
    expect(root.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe("reviewer");
    await step("Behaviour");
    expect(field("Role").value).toBe("Code reviewer");
    await step("Identity");
    expect(byLabel<HTMLInputElement>("Bot name")!.value).toBe("Code reviewer");
    const previewHue = root.querySelector<HTMLElement>('[aria-label="Preview"] .mini-bot')?.style.getPropertyValue("--bot-h");
    await act(async () => { btn("Create bot")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(c.state.studioBotId).toBe(c.state.conv!.id);
    expect(stored(data, c.state.conv!.id)).toMatchObject({ bot: true, title: "Code reviewer", botMode: "read", botPersona: "skeptical", botAllowedActions: ["files.*", "editor.*"] });
    // the template's tagline, first words and starters are the new bot's own
    const identity = ALL_BLUEPRINTS.find((b) => b.id === "reviewer")?.identity;
    expect(identity?.greeting).toBeTruthy();
    const made = stored(data, c.state.conv?.id ?? "").botIdentity;
    expect(made).toEqual({ ...identity, look: { seed: expect.any(String) } });
    // the face in the preview is the one the bot is saved with
    expect(previewHue).toBe(String(botLook(made?.look?.seed ?? "").hue));
    expect(tabs()).toHaveLength(6);
  });

  it("The bot's header opens Bot Studio from its menu; Edit profile opens the same Studio on the Builder", async () => {
    const { c, id } = await setup();
    const Head = () => { const s = useCtl(c); return s.conv ? <BotHeader c={c} s={s} conv={s.conv} onEdit={() => {}} /> : null; };
    await act(() => render(<Head />, root));
    await act(() => { document.querySelector<HTMLButtonElement>('.bot-presence button[aria-haspopup="menu"]')?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Open bot settings")?.click(); });
    expect(c.state).toMatchObject({ studioOpen: true, studioBotId: id, studioTab: "overview" });
    expect(sheet().querySelector(".bs-studio")).not.toBeNull();
    await act(() => render(null, root));
    await act(() => { c.closeBotStudio(); });
    await act(() => render(<Chat c={c} />, root));
    await act(() => { document.querySelector<HTMLButtonElement>('.bot-presence button[aria-haspopup="menu"]')?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Edit profile")?.click(); });
    const settings = root.querySelector<HTMLElement>('.mini-sheet[aria-label="Bot settings"]')!;
    expect(settings.querySelector(".bs-studio")).not.toBeNull();
    expect(panel("builder").hidden).toBe(false);
    expect(byLabel("Edit bot role")).not.toBeNull();
  });
});

describe("Bot Studio v2: Builder", () => {
  it("saves persona, fallback model, thinking, limits and skills, and counts characters", async () => {
    const { c, data, id } = await setup();
    await act(() => { c.set({ skills: [{ id: "profile:review", name: "review", description: "Review a change", source: "profile" }] }); c.openBotStudio(id, "builder"); });
    await show(c);
    const b = panel("builder");
    expect(b.querySelector(".bs-count")!.textContent).toBe("10 / 500");
    const persona = b.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Tone preset"]')!;
    expect([...persona.querySelectorAll("button")].map((x) => x.textContent)).toEqual(["Concise", "Thorough", "Friendly", "Skeptical", "Custom"]);
    await act(() => { btn("Skeptical", persona)!.click(); });
    await act(() => { btn("Insert tone snippet", b)!.click(); });
    expect(byLabel<HTMLTextAreaElement>("Edit bot instructions")!.value).toContain("Tone: skeptical.");
    await choose("Backup model (optional)", "test::deep");
    await choose("Thinking", "hard");
    await type(field("Max steps"), "12");
    await type(field("Usage limit per run (tokens)"), "50000");
    await type(field("Max runs per hour"), "4");
    await type(field("Failures in a row before it stops"), "5");
    const skill = [...b.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent.includes("/review"))!;
    await act(() => { skill.click(); });
    const full = [...b.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")!.textContent.includes("Make changes in Mini"))!;
    await act(() => { full.click(); });
    expect(b.querySelector(".bs-badge.warn")!.textContent).toContain("without asking");
    const ask = [...b.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")!.textContent.includes("Ask first"))!;
    await act(() => { ask.click(); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(b.textContent).toContain("Saved.");
    expect(stored(data, id)).toMatchObject({ botMode: "ask", botPersona: "skeptical", botFallbackModel: "test::deep", botThinking: "hard", botMaxSteps: 12, botTokenBudget: 50000, botMaxRunsPerHour: 4, botCircuitThreshold: 5, botSkills: ["review"] });
    expect(stored(data, id).botInstructions).toContain("Tone: skeptical.");
  });

  it("Save is disabled while the bot is running", async () => {
    const { c, id } = await setup();
    await act(() => { c.set({ sessions: { [id]: { running: true } as never } }); c.openBotStudio(id, "builder"); });
    await show(c);
    expect(btn("Save bot settings")!.disabled).toBe(true);
    expect(panel("builder").textContent).toContain("Scout is working");
  });
});

describe("Bot Studio v2: Triggers & Handoffs", () => {
  it("builds a schedule in place, previews it in words and creates it through Recipes", async () => {
    const { c, invoked, id } = await setup({ invoke: (a) => (a === "recipes.routine.list.v1" ? { status: "ok", output: { routines: [] } } : { status: "ok", output: {} }) });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await show(c);
    const p = panel("triggers");
    const how = p.querySelector<HTMLElement>('[role="radiogroup"][aria-label="How often"]')!;
    expect([...how.querySelectorAll("button")].map((x) => x.textContent)).toEqual(["Repeating", "Daily", "Weekdays", "Custom days"]);
    expect(p.querySelector(".bs-preview-card")!.textContent).toContain("Weekdays at 09:00");
    await act(() => { btn("Custom days", how)!.click(); });
    expect(p.querySelector(".bs-preview-card")!.textContent).toContain("Mon, Wed and Fri at 09:00");
    await act(() => { btn("Tue", p)!.click(); });
    await act(() => { btn("Thu", p)!.click(); });
    expect(p.querySelector(".bs-preview-card")!.textContent).toContain("Weekdays at 09:00");
    await type(byLabel<HTMLInputElement>("Time of day")!, "08:30");
    await type(byLabel<HTMLInputElement>("Schedule prompt")!, "Triage the board");
    expect(p.querySelector(".bs-preview-card")!.textContent).toContain("Weekdays at 08:30 — “Triage the board”");
    const spy = vi.spyOn(c, "createCustomSchedule");
    await act(async () => { btn("Create schedule")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(spy).toHaveBeenCalledWith(id, { daily: "08:30", weekdays: true }, "Weekdays at 08:30", "Triage the board");
    expect(invoked.find((x) => x.action === "recipes.routine.create.v1")!.input).toMatchObject({ conversationId: id, label: "Scout", prompt: "Triage the board", daily: "08:30", weekdays: true, mode: "ask" });
    expect(p.textContent).toContain("Schedule created: Weekdays at 08:30.");
    // an interval, and a draft that is not a schedule
    await act(() => { btn("Repeating", how)!.click(); });
    expect(p.querySelector(".bs-preview-card")!.textContent).toContain("Every 30 minutes");
    await type(byLabel<HTMLInputElement>("Every")!, "0");
    expect(btn("Create schedule")!.disabled).toBe(true);
    expect(p.querySelector('section[aria-label="Responsibilities"]')).not.toBeNull();
  });

  it("adds webhook and event triggers with a filter, stop condition and policies; toggles and deletes them", async () => {
    const { c, data, id } = await setup();
    await act(() => { c.openBotStudio(id, "triggers"); });
    await show(c);
    await choose("Trigger kind", "webhook");
    await type(byLabel<HTMLInputElement>("Trigger label")!, "Deploys");
    await type(byLabel<HTMLInputElement>("Event topic")!, "deploy.finished");
    await type(byLabel<HTMLInputElement>("Only when it contains")!, "status=failed, branch=main");
    await type(byLabel<HTMLInputElement>("Stop condition")!, "the deploy is green again");
    await choose("If a firing was missed", "run_once");
    await choose("If over the run limit", "skip");
    await act(async () => { btn("Add trigger")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    // nothing is written until Save
    expect(stored(data, id).botTriggers).toBeUndefined();
    await saveAutomation();
    expect(stored(data, id).botTriggers).toEqual([expect.objectContaining({ kind: "webhook", label: "Deploys", enabled: true, eventTopic: "deploy.finished", filter: { status: "failed", branch: "main" }, stopCondition: "the deploy is green again", missedPolicy: "run_once", limitPolicy: "skip" })]);
    // an event trigger needs its topic, and a filter must be key=value
    await choose("Trigger kind", "event");
    await act(async () => { btn("Add trigger")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(panel("triggers").querySelector('[role="alert"]')!.textContent).toContain("event topic");
    const why = (label: string) => document.getElementById(byLabel<HTMLInputElement>(label)!.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(why("Event topic")).toContain("event topic");
    await type(byLabel<HTMLInputElement>("Event topic")!, "teamboard.card.created");
    await type(byLabel<HTMLInputElement>("Only when it contains")!, "nonsense");
    await act(async () => { btn("Add trigger")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(panel("triggers").querySelector('[role="alert"]')!.textContent).toContain("not key=value");
    expect([why("Only when it contains"), why("Event topic")]).toEqual([expect.stringContaining("not key=value"), undefined]);
    await type(byLabel<HTMLInputElement>("Only when it contains")!, "");
    await act(async () => { btn("Add trigger")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(stored(data, id).botTriggers).toHaveLength(1);
    await saveAutomation();
    expect(stored(data, id).botTriggers.map((t: { kind: string }) => t.kind)).toEqual(["webhook", "event"]);
    expect(root.querySelectorAll(".bs-trigger-card")).toHaveLength(2);
    await act(async () => { byLabel<HTMLButtonElement>("Turn off trigger: Deploys")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(stored(data, id).botTriggers[0].enabled).toBe(true);
    await saveAutomation();
    expect(stored(data, id).botTriggers[0].enabled).toBe(false);
    await act(async () => { byLabel<HTMLButtonElement>("Delete trigger: Deploys")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(stored(data, id).botTriggers.map((t: { kind: string }) => t.kind)).toEqual(["webhook", "event"]);
    await saveAutomation();
    expect(stored(data, id).botTriggers.map((t: { kind: string }) => t.kind)).toEqual(["event"]);
  });

  it("adds a bot-to-bot handoff with a keyword, an instruction and a hop limit", async () => {
    const { c, data, id, relay } = await setup();
    await act(() => { c.openBotStudio(id, "triggers"); });
    await show(c);
    const spy = vi.spyOn(c, "saveBotHandoffs");
    await choose("When", "keyword");
    await act(async () => { btn("Add handoff")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(spy).not.toHaveBeenCalled();
    await type(byLabel<HTMLInputElement>("Handoff keyword")!, "needs-review");
    await type(byLabel<HTMLInputElement>("Handoff instruction")!, "Review what Scout found");
    await choose("Loop guard", "2");
    expect([...field<HTMLSelectElement>("Loop guard").options].map((o) => o.value)).toEqual(["1", "2", "3"]);
    await act(async () => { btn("Add handoff")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(spy).not.toHaveBeenCalled();
    await saveAutomation();
    expect(stored(data, id).botHandoffs).toEqual([expect.objectContaining({ targetBotId: relay, targetBotTitle: "Relay", on: "keyword", keyword: "needs-review", instruction: "Review what Scout found", maxHops: 2 })]);
    expect(root.querySelector(".bs-handoff-row")!.textContent).toContain("On keyword “needs-review” → hand off to Relay");
    await act(async () => { byLabel<HTMLButtonElement>("Delete handoff to Relay")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(stored(data, id).botHandoffs).toHaveLength(1);
    await saveAutomation();
    expect(stored(data, id).botHandoffs).toBeUndefined();
  });
});

describe("Bot Studio v2: Playground", () => {
  it("runs a dry run with a sample payload and shows the run's output in place", async () => {
    const { c, id } = await setup();
    await act(() => { c.openBotStudio(id, "playground"); });
    await show(c);
    const p = panel("playground");
    expect(p.querySelector(".bs-playground")).not.toBeNull();
    const dry = [...p.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent.includes("Dry run (read-only, no writes)"))!;
    expect(dry.checked).toBe(true);
    expect(btn("Run test")!.disabled).toBe(true);
    expect(btn("Stop")).toBeUndefined(); // nothing to stop until a test runs
    await type(field<HTMLTextAreaElement>("Test prompt"), "Check the build");
    await type(field<HTMLTextAreaElement>("Sample event or webhook data (optional JSON)"), "{ nope");
    expect(p.querySelector('[role="alert"]')!.textContent).toContain("not valid JSON");
    expect(document.getElementById(field<HTMLTextAreaElement>("Sample event or webhook data (optional JSON)").getAttribute("aria-describedby") ?? "")?.textContent).toContain("not valid JSON");
    expect(btn("Run test")!.disabled).toBe(true);
    await type(field<HTMLTextAreaElement>("Sample event or webhook data (optional JSON)"), '{"status":"failed"}');
    const spy = vi.spyOn(c, "runBotPlayground");
    await act(async () => { btn("Run test")!.click(); await new Promise((r) => setTimeout(r, 80)); });
    expect(spy).toHaveBeenCalledWith(id, "Check the build", { payloadJson: '{"status":"failed"}', dryRun: true });
    await settle(40);
    const run = c.state.runs[c.state.playgroundRunId!];
    expect(run).toMatchObject({ conversationId: id, dryRun: true });
    expect(c.state.playgroundRunning).toBe(false);
    expect(p.querySelector(".bs-play-out")!.textContent).toContain("On it.");
    expect(p.querySelector(".bs-play-out")!.textContent).toContain("Dry run");
  });

  it("a live test warns, and Stop stops the run", async () => {
    const { c, id } = await setup();
    await act(() => { c.openBotStudio(id, "playground"); });
    await show(c);
    const p = panel("playground");
    const dry = [...p.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent.includes("Dry run"))!;
    await act(() => { dry.click(); });
    expect(p.querySelector(".bs-badge.warn")!.textContent).toContain("Live test");
    const stop = vi.spyOn(c, "stopBotPlayground");
    await act(() => { c.set({ playgroundRunning: true }); });
    expect(btn("Run test")).toBeUndefined();
    expect(btn("Running…")!.disabled).toBe(true);
    await act(() => { btn("Stop")!.click(); });
    expect(stop).toHaveBeenCalled();
  });
});

describe("Bot Studio v2: health, runs and dead letters", () => {

  it("separates a failed run history read from an empty one and retries the list", async () => {
    const { c, id, relay } = await setup();
    let failFirst!: (e: Error) => void;
    const first = new Promise<never>((_, reject) => { failFirst = reject; });
    const reads = vi.spyOn(c.store, "listRuns").mockReturnValueOnce(first);
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    const runs = () => panel("runs").querySelector<HTMLElement>('section[aria-label="Runs"]')!;
    const failure = () => runs().querySelector('[role="alert"]');
    expect(runs().textContent).toContain("Loading runs…");
    await act(async () => {
      failFirst(new Error("Fixture could not read runs"));
      await vi.waitFor(() => expect(c.state.tasks.readError).toBe(true));
    });
    expect(failure()?.textContent ?? "").toContain("Could not load runs");
    expect(runs().textContent).not.toContain("Loading runs…");
    expect(runs().textContent).not.toContain("Scout has not run yet.");
    expect(reads).toHaveBeenCalledTimes(1);

    await act(async () => {
      btn("Retry", runs())!.click();
      await vi.waitFor(() => expect(c.state.tasks.readError).toBeUndefined());
    });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(failure()).toBeNull();
    expect(runs().textContent).toContain("Scout has not run yet.");

    reads.mockRejectedValueOnce(new Error("Fixture could not refresh runs"));
    await act(async () => { tabs().find((tab) => tab.textContent === "Profile")!.click(); });
    await act(async () => { tabs().find((tab) => tab.textContent === "Activity")!.click(); });
    await vi.waitFor(() => expect(failure()?.textContent ?? "").toContain("Could not load runs"));
    expect(reads).toHaveBeenCalledTimes(3);
    expect(runs().textContent).not.toContain("Scout has not run yet.");

    const summary = { title: "Checked an old build", status: "done", startedAt: 1, steps: 2, tokens: { inputTokens: 0, outputTokens: 0 }, origin: "worker" } as const;
    reads.mockResolvedValueOnce([
      { ...summary, id: "scout-run", conversationId: id },
      { ...summary, id: "relay-run", conversationId: relay, title: "Checked another build" },
    ]);
    await act(async () => {
      btn("Retry", runs())!.click();
      await vi.waitFor(() => expect(c.state.tasks.readError).toBeUndefined());
    });
    expect(reads).toHaveBeenCalledTimes(4);
    expect(failure()).toBeNull();
    expect([...runs().querySelectorAll("tbody button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Inspect trace: Checked an old build"]);
  });
  it("shows the open circuit and resets it", async () => {
    const { c, data, id } = await setup();
    const botHealth = { consecutiveFailures: 3, circuitOpen: true, circuitOpenedAt: Date.now(), circuitReason: "3 failures in a row.", totalRuns: 4, successRuns: 1, failedRuns: 3, totalTokens: 12_000 };
    data.set(`conv:${id}`, { ...stored(data, id), botHealth });
    await act(() => { c.set({ conv: { ...c.state.conv!, botHealth }, convs: c.state.convs.map((x) => (x.id === id ? { ...x, botHealth } : x)) }); c.openBotStudio(id, "runs"); });
    await show(c);
    const o = panel("runs");
    expect(o.querySelector(".bs-health-strip")!.textContent).toContain("Success rate25%");
    expect(o.querySelector(".bs-health-strip")!.textContent).toContain("Consecutive failures3");
    expect(o.querySelector('.bs-circuit[role="alert"]')!.textContent).toContain("3 failures in a row.");
    expect(root.querySelector('.bs-bot[aria-current="true"] .bs-dot.danger')?.getAttribute("aria-label")).toBe("Stopped after repeated failures");
    const spy = vi.spyOn(c, "resetBotCircuitBreaker");
    await act(async () => { btn("Let it run again")!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(spy).toHaveBeenCalledWith(id);
    expect(o.querySelector(".bs-circuit")).toBeNull();
    expect(stored(data, id).botHealth).toMatchObject({ consecutiveFailures: 0, totalRuns: 4 });
    expect(stored(data, id).botHealth.circuitOpen).toBeUndefined();
    expect(root.querySelector('.bs-bot[aria-current="true"] .bs-dot.danger')).toBeNull();
    expect(o.textContent).toContain("Scout runs by itself again.");
  });

  it("lists dead letters with their error and attempts; Discard and Retry now act on them; runs are listed", async () => {
    const { c, data, id, relay } = await setup();
    const dl = (n: string, conversationId = id): DeadLetterEntry => ({ id: `dlq_${n}`, conversationId, source: "schedule", prompt: `Check ${n}`, error: `Model ${n} timed out`, failedAt: Date.now(), attempts: 2, status: "pending" });
    data.set("bot-dlq:v2", [dl("alpha"), dl("beta"), dl("other", relay)]);
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    await settle();
    const rows = () => [...root.querySelectorAll<HTMLElement>(".bs-dlq-row")];
    expect(rows().map((r) => r.querySelector(".bd-t")!.textContent)).toEqual(["Check alpha", "Check beta"]);
    expect(rows()[0].textContent).toContain("Model alpha timed out");
    expect(rows()[0].textContent).toContain("2 attempts");
    const discard = vi.spyOn(c, "discardDeadLetter");
    await act(async () => { btn("Discard", rows()[1])!.click(); await new Promise((r) => setTimeout(r, 30)); });
    // It asks first: nothing is discarded until the dialog's own button is pressed.
    expect(discard).not.toHaveBeenCalled();
    await act(async () => { btn("Discard run")?.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect(discard).toHaveBeenCalledWith("dlq_beta");
    expect(rows().map((r) => r.querySelector(".bd-t")!.textContent)).toEqual(["Check alpha"]);
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[]).find((e) => e.id === "dlq_beta")!.status).toBe("discarded");
    const retry = vi.spyOn(c, "retryDeadLetter");
    await act(async () => { btn("Retry now", rows()[0])!.click(); await new Promise((r) => setTimeout(r, 120)); });
    expect(retry).toHaveBeenCalledWith("dlq_alpha");
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[]).find((e) => e.id === "dlq_alpha")).toMatchObject({ status: "resolved", attempts: 3 });
    expect(rows()).toHaveLength(0);
    expect(panel("runs").textContent).toContain("Nothing waiting.");
    // the retried run is in the bot's runs, with where it came from, and opens its trace
    await act(async () => { await c.loadTasks(); });
    const table = panel("runs").querySelector(".bs-runs")!;
    expect([...table.querySelectorAll("th")].map((x) => x.textContent)).toEqual(["Status", "Trigger", "Started", "Duration", "Steps", "Tokens", "Trace"]);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(table.querySelector("tbody tr")!.textContent).toContain("deadletter:dlq_alpha");
    const filter = panel("runs").querySelector<HTMLElement>('[role="radiogroup"][aria-label="Filter runs"]')!;
    await act(() => { btn("Failed", filter)!.click(); });
    expect(panel("runs").textContent).toContain("No runs match this filter.");
  });

  it("offers the older version's import even when 200 entries of this version fill the capped list and hide it", async () => {
    const { c, data, id, relay } = await setup();
    const at = Date.now();
    const dl = (n: number, conversationId = id): DeadLetterEntry => ({ id: `dlq_${n}`, conversationId, source: "schedule", prompt: `Check ${n}`, error: "timed out", failedAt: at - n, attempts: 1, status: "pending" });
    data.set("bot-dlq:v2", Array.from({ length: 200 }, (_, i) => dl(i)));
    // One older entry, kept by the older version for this bot: listed only after the 200, so past the cap.
    data.set("bot-dlq", [{ ...dl(999), id: "dlq_old" }]);
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    await settle();
    expect(c.state.deadLetters).toHaveLength(200);
    expect(c.state.deadLetters.some((d) => d.legacy)).toBe(false);
    expect(c.state.legacyDeadLetters).toBe(1);
    const legacy = () => byLabel("Import older undelivered runs");
    expect(legacy()?.textContent).toContain("Failed runs kept by an older version: 1");

    // Another bot's older entry is offered too: the import is workspace-wide, whatever bot is open.
    data.set("bot-dlq:v2", []);
    data.set("bot-dlq", [{ ...dl(5, relay), id: "dlq_relay_old" }]);
    await act(async () => { await c.loadDeadLetters(id); });
    expect(c.state.deadLetters).toHaveLength(0);
    expect(legacy()).not.toBeNull();

    await act(() => { legacy()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    await act(async () => { btn("Import older undelivered runs", legacy()!)!.click(); await new Promise((r) => setTimeout(r, 30)); });
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[]).map((e) => e.id)).toEqual(["dlq_relay_old"]);
    expect(c.state.legacyDeadLetters).toBe(0);
    expect(legacy()).toBeNull();
    expect(panel("runs").textContent).toContain("Imported 1.");
  });
});

describe("agent.css", () => {
  const css = ["agent", "chatList"].map((f) => readFileSync(`src/ui/${f}.css`, "utf8")).join("\n");
  it("has no literal hex colours", () => {
    // Literal colours live only in the backdrop artwork's own palette (`--art-*`, `--orb-*`: dark in both themes).
    expect(css.replace(/--(?:art|orb)-[a-z0-9-]+:\s*#[0-9a-fA-F]{3,8};/g, "").match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(css).toMatch(/\.todo li\.done \.box \{[^}]*color: var\(--on-accent\)/);
  });
  it("styles every v2 class, and keeps the rules older tests rely on", () => {
    const classes = [
      "ag-workspace", "ag-topbar", "ag-topbar-badges", "ag-filter-bar", "ag-status-dot", "ag-fork-badge", "ag-branch-bar", "ag-turn-actions",
      "ag-inspector", "ag-inspector-sheet", "ag-inspector-body", "ag-ctx-breakdown", "mem-bar", "mem-parts", "mem-ways", "ag-pin-list", "ag-rule-list", "ag-checkpoint-list",
      "ag-plus-menu", "ag-queue-tray", "ag-queue-chip", "ag-mention-menu", "ag-slash-group",
      "ag-palette-backdrop", "ag-palette", "ag-palette-input", "ag-palette-list", "ag-palette-item", "ag-shortcuts-grid",
      "md-table-wrap", "md-quote", "md-hr", "md-task", "md-lang", "md-code-head", "diff-card", "diff-head", "diff-table", "diff-add", "diff-del", "diff-hunk",
      "plan-card", "review-card", "review-finding", "term-view", "read-view", "subagent-card", "run-foot", "run-step-detail", "run-attempts", "ask-part",
      "bs-studio", "bs-sidebar", "bs-main", "bs-tabs", "bs-grid", "bs-card", "bs-health-strip", "bs-dlq-row", "bs-trigger-card", "bs-playground", "bs-handoff-row", "bs-preview-card",
    ];
    for (const k of classes) expect(css, k).toMatch(new RegExp(`\\.${k}(?![\\w-])[^{}]*\\{`));
    expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{ \.ag-list \.del \{ opacity: 1; \} \}/);
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*\.mini \.send \{ width: 40px; height: 40px/);
    expect(css).toMatch(/\.ag-shell\.list-drawer \.ag-list \{ position: absolute/);
    expect(css).toMatch(/@container bs-studio \(max-width: 720px\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.ag-turn-actions/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.ag-turn-actions/);
    expect(css).toMatch(/@media \(forced-colors: active\) \{\s*\.bs-sidebar/);
    expect(css).toMatch(/\.bs-bot:focus-visible/);
  });
  it("uses only custom properties the kit defines", () => {
    // The kit keeps its colours and sizes in one sheet and its durations and curves in another.
    const tokens = ["tokens", "motion"].map((f) => readFileSync(`../../ui/kit/src/${f}.css`, "utf8")).join("\n");
    const used = [...new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))];
    // A property the sheet declares for itself (the hero card's glass, the artwork palette) is as defined as the kit's.
    const own = (v: string) => new RegExp(`${v}\\s*:`).test(css);
    // A look variable (--c-*) is emitted by the shell and the SDK, not declared in the kit; each is read with a fallback (tools/check-look-adoption.mjs).
    const look = (v: string) => v.startsWith("--c-");
    expect(used.filter((v) => !look(v) && !tokens.includes(`${v}:`) && !tokens.includes(`${v} :`) && !own(v))).toEqual([]);
  });
});

describe("Bot Studio dead-letter retries are fenced", () => {
  const dl = (conversationId: string, patch: Partial<DeadLetterEntry> = {}): DeadLetterEntry => ({ id: "dlq_a", conversationId, source: "schedule", prompt: "Check a", error: "timed out", failedAt: 1, attempts: 1, status: "pending", ...patch });

  it("a discard made while the view's admitted retry runs is refused, and a second retry is refused while it runs", async () => {
    const { c, data, id, mini } = await setup();
    data.set("bot-dlq:v2", [dl(id)]);
    let release!: () => void;
    const gateOpen = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const reached = new Promise<void>((r) => { started = r; });
    mini.capStream = async function* () { started(); await gateOpen; yield { type: "text", text: "Done." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; };
    const retry = c.retryDeadLetter("dlq_a");
    await reached;
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "retrying", retryAttempt: { runId: expect.stringMatching(/^run_/) } });
    await expect(c.retryDeadLetter("dlq_a")).rejects.toThrow("already being retried");
    // Admitted to a run: its attempt is the evidence of which run may do the work, so it cannot be discarded now.
    await expect(c.discardDeadLetter("dlq_a")).rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_admitted" } });
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "retrying", retryAttempt: { runId: expect.stringMatching(/^run_/) } });
    release();
    await retry;
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "resolved" });
  });

  it("a retry whose run ends stopped is not resolved: it waits again with the attempt counted", async () => {
    const { c, data, id } = await setup();
    data.set("bot-dlq:v2", [dl(id)]);
    // The run seam: admitted under its claim, then it ends stopped (a budget or a stop ended it before it finished).
    // The bot actions load on first use: load them, then reach their host.
    const h = (await (c as unknown as { loadBots: () => Promise<{ h: { runBotTurn: (...a: any[]) => Promise<unknown> } }> }).loadBots()).h;
    h.runBotTurn = async (_conv: string, _text: string, extra: { admission: { admit: (runId: string) => Promise<void> } }) => {
      await extra.admission.admit("run_s");
      return { run: { id: "run_s", status: "stopped", steps: [] }, conversation: {} };
    };
    await c.retryDeadLetter("dlq_a");
    const [entry] = data.get("bot-dlq:v2") as DeadLetterEntry[];
    expect(entry).toMatchObject({ status: "pending", attempts: 2, lastRunId: "run_s", error: expect.stringMatching(/stopped/) });
    expect(entry).not.toHaveProperty("retryAttempt");
  });

  it("reviews and opens only the exact uncertain retry trace, then lets a person confirm its outcome", async () => {
    const { c, data, id, views, invoked, mini } = await setup();
    const attempt = { id: "try_1", at: 1, runId: "run_gone" };
    data.set("bot-dlq:v2", [dl(id, { status: "retrying", retryAttempt: attempt,
      outcomeUnknown: { at: 2, runId: attempt.runId, error: "An action's outcome is unknown." } })]);
    data.set("run:run_gone", { id: attempt.runId, conversationId: id, triggerSource: "deadletter:dlq_a", status: "failed", startedAt: 1, steps: [] });
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    await settle();
    const row = root.querySelector<HTMLElement>(".bs-dlq-row")!;
    const baselineInvocations = invoked.length;
    const model = vi.spyOn(mini, "capStream");
    expect(row.textContent).toContain("retry outcome unknown");
    expect(btn("Retry now", row)).toBeUndefined();
    expect(btn("Allow retry later…", row)).toBeUndefined();
    await act(async () => { btn("Review retry outcome", row)!.click(); });
    await settle();
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "retrying", retryAttempt: attempt });
    await act(async () => { btn("Inspect retry trace", row)!.click(); });
    await settle();
    expect(views.at(-1)).toMatchObject({ view: "run", params: { runId: attempt.runId } });
    await act(() => { btn("Allow retry later…", row)!.click(); });
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0].status).toBe("retrying");
    await act(async () => { btn("Allow retry later")!.click(); });
    await settle();
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "pending", lastRunId: attempt.runId });
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).not.toHaveProperty("outcomeUnknown");
    expect(invoked).toHaveLength(baselineInvocations);
    expect(model).not.toHaveBeenCalled();
  });

  it("won’t record a reviewed result after another pane replaces the attempt", async () => {
    const { c, data, id, mini } = await setup();
    const first = { id: "try_1", at: 1, runId: "run_a" };
    const second = { id: "try_2", at: 3, runId: "run_b" };
    const pending = (attempt: typeof first) => dl(id, { status: "retrying", retryAttempt: attempt,
      outcomeUnknown: { at: attempt.at + 1, runId: attempt.runId, error: "Unknown." } });
    data.set("bot-dlq:v2", [pending(first)]);
    data.set("run:run_a", { id: first.runId, conversationId: id, triggerSource: "deadletter:dlq_a", status: "failed", startedAt: 1, steps: [] });
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    await settle();
    const row = root.querySelector<HTMLElement>(".bs-dlq-row")!;
    const model = vi.spyOn(mini, "capStream");
    await act(async () => { btn("Review retry outcome", row)!.click(); });
    await settle();
    await act(() => { btn("Mark work done…", row)!.click(); });
    data.set("bot-dlq:v2", [pending(second)]);
    await act(async () => { btn("Mark work done")!.click(); });
    await settle();
    expect(root.textContent).toContain("This retry changed");
    expect(c.state.deadLetters[0]?.retryAttempt).toEqual(second);
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "retrying", retryAttempt: second });
    expect(model).not.toHaveBeenCalled();
  });

  it("does not substitute another bot's trace or permit an unverified retry", async () => {
    const { c, data, id, relay, views, invoked, mini } = await setup();
    const attempt = { id: "try_1", at: 1, runId: "run_gone" };
    data.set("bot-dlq:v2", [dl(id, { status: "retrying", retryAttempt: attempt,
      outcomeUnknown: { at: 2, runId: attempt.runId, error: "Unknown." } })]);
    data.set("run:run_gone", { id: attempt.runId, conversationId: relay, triggerSource: "deadletter:dlq_a", status: "failed", startedAt: 1, steps: [] });
    await act(() => { c.openBotStudio(id, "runs"); });
    await show(c);
    await settle();
    const row = root.querySelector<HTMLElement>(".bs-dlq-row")!;
    const baselineInvocations = invoked.length;
    const model = vi.spyOn(mini, "capStream");
    for (const missing of [false, true]) {
      if (missing) data.delete("run:run_gone");
      await act(async () => { btn("Review retry outcome", row)!.click(); });
      await settle();
      expect(row.textContent).toContain("can’t verify a trace");
      expect(btn("Inspect retry trace", row)).toBeUndefined();
      expect(btn("Allow retry later…", row)).toBeUndefined();
    }
    expect(views).toHaveLength(0);
    expect(invoked).toHaveLength(baselineInvocations);
    expect(model).not.toHaveBeenCalled();
    expect((data.get("bot-dlq:v2") as DeadLetterEntry[])[0]).toMatchObject({ status: "retrying", retryAttempt: attempt });
  });
});
