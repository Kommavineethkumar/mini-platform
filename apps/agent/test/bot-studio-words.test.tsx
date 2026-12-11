// @vitest-environment happy-dom
// The Studio talks in a person's words, and keeps the settings only some bots need behind an "Advanced" disclosure that
// never hides what is set: it starts open when anything inside it is not the default, closed otherwise.
import { describe, expect, it } from "vitest";
import { K } from "../src/core/store";
import type { BotHandoffRule, BotTrigger, DeadLetterEntry } from "../src/core/types";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

/** Words that belong to the engine, not to the person reading the screen. */
const ENGINE_WORDS: [string, RegExp][] = [
  ["dead letter", /dead[\s-]?letter/i], ["circuit", /circuit/i], ["idempotency", /idempoten/i], ["payload", /payload/i],
  ["heartbeat", /heartbeat/i], ["hop", /\bhops?\b/i], ["scope", /\bscopes?\b/i], ["persona", /\bpersona\b/i],
  ["token budget", /token budget/i], ["legacy", /legacy/i], ["reconcile", /reconcil/i], ["working state", /working state/i],
];

/** Everything a person can read or hear in the Studio: text, and the names, titles and placeholders of controls. */
const readable = (root: HTMLElement) => {
  // {{payload}} and friends are template tokens a person types as they are: code, not prose.
  const out = [root.textContent ?? ""];
  for (const el of root.querySelectorAll("[aria-label],[title],[placeholder]")) {
    for (const a of ["aria-label", "title", "placeholder"]) { const v = el.getAttribute(a); if (v) out.push(v); }
  }
  return out.map((t) => t.replace(/\{\{[^}]*\}\}/g, ""));
};

const webhook: BotTrigger = { id: "t_web", kind: "webhook", label: "Deploys", enabled: true, eventTopic: "deploy.finished", filter: { status: "failed" }, missedPolicy: "run_once", limitPolicy: "wait" };
const checkIn: BotTrigger = { id: "t_beat", kind: "heartbeat", label: "Morning look", enabled: true, missedPolicy: "skip", limitPolicy: "wait" };
const every: BotTrigger = { id: "t_every", kind: "schedule", label: "Hourly", enabled: true, scheduleHint: "every hour", missedPolicy: "run_once", limitPolicy: "wait" };
const letter = (id: string, conversationId: string, extra: Partial<DeadLetterEntry> = {}): DeadLetterEntry =>
  ({ id, conversationId, source: "trigger", prompt: "Check the deploys", error: "The model did not answer", failedAt: 1_700_000_000_000, attempts: 1, status: "pending", ...extra });

describe("the Studio's words", () => {
  it("shows a bot that has everything set without a single engine word on any of its five tabs", async () => {
    const { c, data, scout, relay } = await h.setup();
    const handoff: BotHandoffRule = { id: "h1", targetBotId: relay, targetBotTitle: "Relay", on: "keyword", keyword: "escalate", maxHops: 2 };
    await h.patchBot(c, data, scout, {
      botHealth: { consecutiveFailures: 3, totalRuns: 4, successRuns: 1, failedRuns: 3, totalTokens: 90, circuitOpen: true, circuitOpenedAt: 1_700_000_000_000, circuitReason: "It failed 3 times in a row" },
      botTriggers: [webhook, checkIn, every], botHandoffs: [handoff], botFallbackModel: "deep", botTriageModel: "deep", botAllowedActions: ["notes.create.v1"],
      botTokenBudget: 5000, botCircuitThreshold: 4, botPersona: "concise",
    });
    data.set(K.botDlq, [letter("dlq_1", scout)]);
    data.set(K.botDlqLegacy, [letter("dlq_old", scout)]);
    await h.open(c, scout);
    const seen: string[] = [];
    for (const label of ["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]) {
      await h.goTab(label);
      seen.push(...readable(h.root()));
    }
    // The seeds must have reached the screen, or an empty screen would pass for clean.
    const all = seen.join("\n");
    expect(all).toContain("Deploys");
    expect(all).toContain("Check the deploys");
    expect(all).toContain("It failed 3 times in a row");
    const found = ENGINE_WORDS.filter(([, re]) => seen.some((t) => re.test(t))).map(([name]) => name);
    expect(found).toEqual([]);
  });
});

describe("Behaviour: Advanced", () => {
  const advanced = () => h.panel("builder").querySelector<HTMLDetailsElement>("details.bot-advanced");
  const summary = () => advanced()?.querySelector("summary")?.textContent?.trim();

  it("is closed for a plain bot, the essentials are outside it, and its fields are still there and still save", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    const d = advanced();
    expect(summary()).toBe("Advanced");
    expect(d?.hasAttribute("open")).toBe(false);
    const panel = h.panel("builder");
    for (const label of ["Model", "Role", "Instructions"]) expect(d?.contains(h.field(label, panel))).toBe(false);
    for (const text of ["How much it may do", "Skills", "Insert tone snippet"]) expect(d?.textContent, text).not.toContain(text);
    expect(panel.textContent).toContain("How much it may do");
    for (const label of ["Fallback model (optional)", "Check-in model (optional)", "Thinking", "Max steps", "Usage limit per run (tokens)", "Max runs per hour", "Failures in a row before it stops"]) {
      expect(d?.contains(h.field(label, panel))).toBe(true);
    }
    expect(d?.textContent).toContain("Apps it may use");
    await h.type(h.field("Max steps", panel), "7");
    await h.click(h.button("Save bot settings", panel));
    expect(h.stored(data, scout)?.botMaxSteps).toBe(7);
  });

  it("is named for what the cards outside it hold", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "builder");
    const names = h.sections("builder");
    expect(names).toContain("Role and instructions");
    expect(names.join("|")).not.toMatch(/persona|scopes/i);
  });

  it.each([
    ["a fallback model", { botFallbackModel: "deep" }],
    ["a check-in model", { botTriageModel: "deep" }],
    ["thinking", { botThinking: "on" as const }],
    ["a step limit", { botMaxSteps: 5 }],
    ["a usage limit", { botTokenBudget: 1000 }],
    ["a runs-per-hour limit", { botMaxRunsPerHour: 3 }],
    ["a failure limit", { botCircuitThreshold: 5 }],
    ["apps it may use", { botAllowedActions: ["notes.create.v1"] }],
  ])("opens with Advanced showing for a bot with %s", async (_name, patch) => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, patch);
    await h.open(c, scout, "builder");
    expect(advanced()?.hasAttribute("open")).toBe(true);
  });

  it("keeps a person's own open and close while the tab stays", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "builder");
    const d = advanced();
    if (!d) throw new Error("No Advanced");
    d.open = true;
    await h.settle();
    await h.type(h.field("Role", h.panel("builder")), "Scout, again");
    expect(advanced()?.hasAttribute("open")).toBe(true);
  });

  it("still says something inside it is set after a person closes it", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botFallbackModel: "deep" });
    await h.open(c, scout, "builder");
    const d = advanced();
    if (!d) throw new Error("No Advanced");
    d.open = false;
    await h.settle();
    expect(advanced()?.hasAttribute("open")).toBe(false);
    expect(summary()).toBe("Advanced (in use)");
  });
});

describe("Automation: Advanced", () => {
  const advanced = () => h.panel("triggers").querySelector<HTMLDetailsElement>("details.bot-advanced");

  it("puts schedules first, outside Advanced, and starts closed for a bot with only a schedule", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botTriggers: [every] });
    await h.open(c, scout, "triggers");
    const d = advanced();
    expect(d?.querySelector("summary")?.textContent?.trim()).toBe("Advanced");
    expect(d?.hasAttribute("open")).toBe(false);
    const names = h.sections("triggers");
    expect(names.indexOf("Schedule builder")).toBe(0);
    expect(names.indexOf("Schedules")).toBe(1);
    for (const name of ["Schedule builder", "Schedules", "Mail address", "Work", "Work rules"]) {
      const s = h.section("triggers", name);
      expect(s, name).toBeTruthy();
      expect(d?.contains(s ?? null), name).toBe(false);
    }
    expect(h.section("triggers", "Schedules")?.textContent).toContain("Hourly");
    for (const name of ["Triggers", "Handoffs"]) expect(d?.contains(h.section("triggers", name) ?? null), name).toBe(true);
  });

  it("opens with Advanced showing for a bot with a webhook trigger", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botTriggers: [webhook] });
    await h.open(c, scout, "triggers");
    expect(advanced()?.hasAttribute("open")).toBe(true);
    expect(h.section("triggers", "Triggers")?.textContent).toContain("Deploys");
  });

  it("opens with Advanced showing for a bot with a handoff", async () => {
    const { c, data, scout, relay } = await h.setup();
    await h.patchBot(c, data, scout, { botHandoffs: [{ id: "h1", targetBotId: relay, targetBotTitle: "Relay", on: "always" }] });
    await h.open(c, scout, "triggers");
    expect(advanced()?.hasAttribute("open")).toBe(true);
  });
});
