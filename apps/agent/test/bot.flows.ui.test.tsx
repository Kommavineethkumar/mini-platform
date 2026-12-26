// @vitest-environment happy-dom
// Consolidated Agent Bot test suite (studio-saving, studio-tabs, studio-truth, studio-words, thread, ui, wakes-ui, working).
import { WAKE_PREFIX, botWakesKey } from "../src/core/bot-wakes";
import { parseLaunch } from "../src/core/launch";
import { AgentStore, K, MemoryKv, convKeys } from "../src/core/store";
import type { BotHandoffRule, BotIdentity, BotTrigger, Conversation, DeadLetterEntry, Run, Step } from "../src/core/types";
import { BotFace } from "../src/ui/BotFace";
import { BotStudioModal } from "../src/ui/BotStudio";
import { Chat } from "../src/ui/Chat";
import { RunView } from "../src/ui/RunView";
import { TimeZoneSelect, TriggerSnippet } from "../src/ui/bots/Workflow";
import { BotWorking } from "../src/ui/bots/Working";
import { templateChoices } from "../src/ui/bots/draft";
import { editList, layOver } from "../src/ui/bots/listDraft";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { RunBody, SubagentCard } from "../src/ui/parts";
import { action } from "./fake";
import { studioHarness } from "./studioHarness";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useStainCardEnv, STAIN_INIT as init } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Bot · studio-saving", () => {
  const h = studioHarness();

  const behaviour = () => h.panel("builder");
  const automation = () => h.panel("triggers");
  const role = () => h.field("Edit bot role", behaviour());
  const instructions = () => h.field<HTMLTextAreaElement>("Edit bot instructions", behaviour());
  const saveBehaviour = () => h.button("Save bot settings", behaviour());
  const said = (panel: HTMLElement) => [...panel.querySelectorAll('[role="status"]')].map((x) => x.textContent?.trim() ?? "");
  const waiting = (panel: HTMLElement) => said(panel).includes("Unsaved changes");
  const snapshot = (data: Map<string, unknown>, id: string) => JSON.stringify(h.stored(data, id));
  /** A change to the stored bot that the open Studio has not been told about, as another window would make it. */
  const behindBack = (data: Map<string, unknown>, id: string, patch: Record<string, unknown>) => { data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), ...patch }); };

  /** One of a stored bot's lists (empty when it has none). */
  const listOf = <T,>(data: Map<string, unknown>, id: string, key: "botTriggers" | "botHandoffs") => (h.stored(data, id)?.[key] ?? []) as T[];

  const deploys = { id: "trg_dep", kind: "event" as const, label: "Deploys", enabled: true, eventTopic: "deploy.finished" };
  const alerts = { id: "trg_alert", kind: "event" as const, label: "Alerts", enabled: true, eventTopic: "alert.raised" };

  /** Fill in and press "Add trigger" on the Automation tab. */
  const addTrigger = async (label: string, topic: string) => {
    await h.type(h.field("Trigger label", automation()), label);
    await h.type(h.field("Event topic", automation()), topic);
    await h.click(h.button("Add trigger", automation()));
  };

  describe("Behaviour keeps what a person changed until they save it", () => {
    it("writes nothing when a field is edited, says so, and saves on Save", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      const before = snapshot(data, scout);
      expect(waiting(behaviour())).toBe(false);
      expect(saveBehaviour()?.disabled).toBe(true);
      await h.type(role(), "Analyst");
      expect(snapshot(data, scout)).toBe(before);
      expect(waiting(behaviour())).toBe(true);
      expect(h.button("Discard changes", behaviour())).toBeTruthy();
      await h.click(saveBehaviour());
      expect(h.stored(data, scout)?.botRole).toBe("Analyst");
      expect(waiting(behaviour())).toBe(false);
      expect(said(behaviour())).toContain("Saved. The next run uses these settings.");
      expect(role().value).toBe("Analyst");
    });

    it("puts the field back on Discard and writes nothing", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      const before = snapshot(data, scout);
      await h.type(role(), "Analyst");
      await h.click(h.button("Discard changes", behaviour()));
      expect(role().value).toBe("Researcher");
      expect(waiting(behaviour())).toBe(false);
      expect(snapshot(data, scout)).toBe(before);
    });

    it("is not waiting on a change that was typed back to what the bot has", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "builder");
      await h.type(role(), "Analyst");
      await h.type(role(), "Researcher");
      expect(waiting(behaviour())).toBe(false);
    });

    it("saves a setting changed elsewhere as it is now, next to the one changed here (as the chat's settings would)", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      await h.type(role(), "Analyst");
      await h.patchBot(c, data, scout, { botInstructions: "Changed in the chat." });
      await h.click(saveBehaviour());
      expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botInstructions: "Changed in the chat." });
    });

    it("reads the bot again on Save, even when this view was never told it changed", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      await h.type(role(), "Analyst");
      behindBack(data, scout, { botInstructions: "Changed in another window." });
      await h.click(saveBehaviour());
      expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botInstructions: "Changed in another window." });
    });

    it("does not write triggers, handoffs or identity back from an older copy", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      await h.type(role(), "Analyst");
      behindBack(data, scout, { botTriggers: [deploys], botHandoffs: [{ id: "hof_1", targetBotId: "x", on: "always" }], botIdentity: { tagline: "Finds things" } });
      await h.click(saveBehaviour());
      expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botTriggers: [deploys], botIdentity: { tagline: "Finds things" } });
      expect(h.stored(data, scout)?.botHandoffs).toHaveLength(1);
    });

    it("shows what the chat changed in a field nobody touched here", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "builder");
      await h.type(role(), "Analyst");
      await h.patchBot(c, data, scout, { botInstructions: "Changed in the chat." });
      expect(instructions().value).toBe("Changed in the chat.");
      expect(role().value).toBe("Analyst");
    });
  });

  describe("Automation keeps its changes until they are saved", () => {
    it("adds a trigger to a draft, writes it only on Save, and Discard puts the list back", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      const before = snapshot(data, scout);
      await addTrigger("Deploys", "deploy.finished");
      expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeTruthy();
      expect(snapshot(data, scout)).toBe(before);
      expect(waiting(automation())).toBe(true);
      await h.click(h.button("Discard changes", automation()));
      expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeNull();
      expect(waiting(automation())).toBe(false);
      await addTrigger("Deploys", "deploy.finished");
      await h.click(h.button("Save automation", automation()));
      expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label)).toEqual(["Deploys"]);
      expect(waiting(automation())).toBe(false);
      expect(said(automation())).toContain("Saved.");
    });

    it("removes and switches a trigger in the draft, and writes neither until Save", async () => {
      const { c, data, scout } = await h.setup();
      await c.saveBotTriggers(scout, [deploys, alerts]);
      await h.open(c, scout, "triggers");
      const before = snapshot(data, scout);
      await h.click(h.field("Delete trigger: Deploys", automation()));
      await h.click(h.field("Turn off trigger: Alerts", automation()));
      expect(snapshot(data, scout)).toBe(before);
      expect(waiting(automation())).toBe(true);
      await h.click(h.button("Save automation", automation()));
      expect(h.stored(data, scout)?.botTriggers).toEqual([{ ...alerts, enabled: false }]);
    });

    it("puts a removed trigger back on Discard", async () => {
      const { c, data, scout } = await h.setup();
      await c.saveBotTriggers(scout, [deploys]);
      await h.open(c, scout, "triggers");
      const before = snapshot(data, scout);
      await h.click(h.field("Delete trigger: Deploys", automation()));
      expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeNull();
      await h.click(h.button("Discard changes", automation()));
      expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeTruthy();
      expect(snapshot(data, scout)).toBe(before);
    });

    it("adds and removes a handoff in the draft, and writes only on Save", async () => {
      const { c, data, relay, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      const before = snapshot(data, scout);
      await h.click(h.button("Add handoff", automation()));
      expect(automation().querySelector('[aria-label="Delete handoff to Relay"]')).toBeTruthy();
      expect(snapshot(data, scout)).toBe(before);
      expect(waiting(automation())).toBe(true);
      await h.click(h.button("Discard changes", automation()));
      expect(automation().querySelector('[aria-label="Delete handoff to Relay"]')).toBeNull();
      await h.click(h.button("Add handoff", automation()));
      await h.click(h.button("Save automation", automation()));
      expect(h.stored(data, scout)?.botHandoffs).toMatchObject([{ targetBotId: relay, on: "always" }]);
      await h.click(h.field("Delete handoff to Relay", automation()));
      expect(h.stored(data, scout)?.botHandoffs).toHaveLength(1);
      await h.click(h.button("Save automation", automation()));
      expect(h.stored(data, scout)?.botHandoffs ?? []).toHaveLength(0);
    });

    it("writes only the list that changed", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      const triggers = vi.spyOn(c, "saveBotTriggers");
      const handoffs = vi.spyOn(c, "saveBotHandoffs");
      await h.click(h.button("Add handoff", automation()));
      await h.click(h.button("Save automation", automation()));
      expect(handoffs).toHaveBeenCalledTimes(1);
      expect(triggers).not.toHaveBeenCalled();
    });

    it("saves a trigger added elsewhere next to the one added here", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      await addTrigger("Deploys", "deploy.finished");
      behindBack(data, scout, { botTriggers: [alerts] });
      await h.click(h.button("Save automation", automation()));
      expect(listOf<{ id: string }>(data, scout, "botTriggers").map((t) => t.id)).toEqual(expect.arrayContaining(["trg_alert", expect.stringMatching(/^trg_(?!alert$)/)]));
      expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label).sort()).toEqual(["Alerts", "Deploys"]);
    });

    it("keeps a schedule made by Create schedule while a draft is waiting", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      await addTrigger("Deploys", "deploy.finished");
      await c.saveBotTriggers(scout, [{ id: "trg_sched", kind: "schedule", label: "Weekdays 09:00", enabled: true, scheduleHint: "weekdays at 09:00" }]);
      await h.click(h.button("Save automation", automation()));
      expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label).sort()).toEqual(["Deploys", "Weekdays 09:00"]);
    });

    it("says why when another change already filled the list", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      await addTrigger("Deploys", "deploy.finished");
      behindBack(data, scout, { botTriggers: Array.from({ length: 16 }, (_, i) => ({ ...alerts, id: `trg_x${i}`, label: `X${i}` })) });
      await h.click(h.button("Save automation", automation()));
      expect(automation().querySelector('[role="alert"]')?.textContent).toMatch(/at most/);
      expect(h.stored(data, scout)?.botTriggers).toHaveLength(16);
    });
  });

  describe("the tab strip", () => {
    const marked = () => h.unsavedTabs();

    it("marks Behaviour and Automation while each has unsaved changes, and clears the mark after Save and after Discard", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "builder");
      expect(marked()).toEqual([]);
      await h.type(role(), "Analyst");
      expect(marked()).toEqual(["Behaviour"]);
      expect(h.tabs().find((t) => t.textContent?.includes("Behaviour"))?.textContent).toContain("unsaved changes");
      await h.goTab("Automation");
      await addTrigger("Deploys", "deploy.finished");
      expect(marked()).toEqual(["Behaviour", "Automation"]);
      await h.click(h.button("Save automation", automation()));
      expect(marked()).toEqual(["Behaviour"]);
      await h.goTab("Behaviour");
      await h.click(h.button("Discard changes", behaviour()));
      expect(marked()).toEqual([]);
      await h.type(role(), "Analyst");
      await h.click(saveBehaviour());
      expect(marked()).toEqual([]);
    });

    it("asks before unsaved changes are lost to Escape, Close or another bot, and leaves at once with none", async () => {
      const { c, scout, relay } = await h.setup();
      await h.open(c, scout, "builder");
      const asks = () => document.querySelector(".mini-dialog")?.textContent ?? "";
      const answer = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find((b) => b.textContent === name)?.click(); }); await h.settle(60); };
      const pressEscape = async () => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await h.settle(); };
      const pick = (name: string) => h.click([...document.querySelectorAll<HTMLButtonElement>(".bs-bot")].find((b) => b.textContent?.includes(name)));
      await h.type(instructions(), "Three careful paragraphs"); instructions().focus();
      await pressEscape();
      expect(asks()).toContain("Leave without saving?What you changed here will be lost.");
      await answer("Keep editing");
      expect([c.state.studioOpen, instructions().value]).toEqual([true, "Three careful paragraphs"]);
      await pick("Relay");
      expect([asks().includes("Leave without saving?"), c.state.studioBotId]).toEqual([true, scout]);
      await answer("Discard");
      expect(c.state.studioBotId).toBe(relay);
      await pick("Scout");
      expect([asks(), c.state.studioBotId]).toEqual(["", scout]);
      await h.goTab("Behaviour");
      expect(instructions().value).toBe("Be brief");
      await h.type(role(), "Analyst"); await h.click(saveBehaviour());
      await h.click([...document.querySelectorAll<HTMLButtonElement>(".mini-sheet .df button")].find((b) => b.textContent === "Close"));
      expect([asks(), c.state.studioOpen]).toEqual(["", false]);
    });

    it("marks Profile too", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "overview");
      await h.type(h.field("Name", h.panel("overview")), "Scout 2");
      expect(marked()).toEqual(["Profile"]);
      await h.click(h.button("Discard changes", h.panel("overview")));
      expect(marked()).toEqual([]);
    });
  });

  type Item = { id: string; label?: string; enabled?: boolean; fireCount?: number };

  describe("laying one person's changes over a list as it is now", () => {
    const a: Item = { id: "a", label: "A", enabled: true, fireCount: 1 };
    const b: Item = { id: "b", label: "B", enabled: true };
    const c: Item = { id: "c", label: "C", enabled: true };
    const d: Item = { id: "d", label: "D", enabled: true };
    const ids = (xs: Item[]) => xs.map((x) => x.id);

    it("removes what this person removed and keeps what was added elsewhere", () => {
      const r = layOver([a, b, c], [a, c], [a, b, c, d], 20);
      expect(ids(r.list)).toEqual(["a", "c", "d"]);
      expect(r.left).toEqual([]);
    });

    it("applies only the fields this person changed to the item as it is now", () => {
      const r = layOver([a], [{ ...a, enabled: false }], [{ ...a, fireCount: 5 }], 20);
      expect(r.list).toEqual([{ id: "a", label: "A", enabled: false, fireCount: 5 }]);
    });

    it("drops a field this person cleared", () => {
      const r = layOver([a], [{ id: "a", label: "A", enabled: true }], [{ ...a, fireCount: 5 }], 20);
      expect(r.list).toEqual([{ id: "a", label: "A", enabled: true }]);
    });

    it("appends what was added here, once, after what is there now", () => {
      const r = layOver([a], [a, b, c], [a, d, b], 20);
      expect(ids(r.list)).toEqual(["a", "d", "b", "c"]);
    });

    it("leaves an item removed elsewhere removed, even if this person edited it", () => {
      const r = layOver([a, b], [a, { ...b, label: "B2" }], [a], 20);
      expect(r.list).toEqual([a]);
    });

    it("keeps to the limit and hands back what did not fit", () => {
      const x = { id: "x" };
      const y = { id: "y" };
      const full = layOver([a], [a, x, y], [a, b, c], 3);
      expect(ids(full.list)).toEqual(["a", "b", "c"]);
      expect(ids(full.left)).toEqual(["x", "y"]);
      const room = layOver([a], [a, x, y], [a, b], 3);
      expect(ids(room.list)).toEqual(["a", "b", "x"]);
      expect(ids(room.left)).toEqual(["y"]);
    });

    it("starts an edit from the list as it is, and a later edit of an item added elsewhere sticks", () => {
      const first = editList<Item>(undefined, [a], (list) => list.filter((x) => x.id !== "a"));
      expect(first).toEqual({ was: [a], list: [] });
      const now = [a, b];
      const shown = layOver(first.was, first.list, now, 20).list;
      expect(ids(shown)).toEqual(["b"]);
      const second = editList(first, now, (list) => list.map((x) => (x.id === "b" ? { ...x, enabled: false } : x)));
      const saved = layOver(second.was, second.list, [a, b, d], 20).list;
      expect(saved).toEqual([{ ...b, enabled: false }, d]);
    });
  });
});

describe("Bot · studio-tabs", () => {
  const h = studioHarness();

  describe("Bot Studio's tabs", () => {
    it("are Profile, Behaviour, Automation, Test, Activity and Memory, and open on Profile", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      expect(h.tabs().map((t) => t.textContent)).toEqual(["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]);
      expect(h.tabs()[0]?.getAttribute("aria-selected")).toBe("true");
      expect(h.panel("overview").hidden).toBe(false);
      expect(h.panel("overview").getAttribute("aria-label")).toBe("Profile");
    });

    it("name each panel after its tab", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      const names = (["overview", "builder", "triggers", "playground", "runs", "memory"] as const).map((t) => h.panel(t).getAttribute("aria-label"));
      expect(names).toEqual(["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]);
    });

    it("Profile is who the bot is and a way to take it elsewhere, with no run numbers", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
      expect(h.panel("overview").querySelector(".bs-health-strip")).toBeNull();
    });

    it("Behaviour holds how it acts, and no longer its memory", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "builder");
      expect(h.sections("builder")).toEqual(["Role and instructions", "Model and access", "Skills", "Models and thinking", "Limits", "Apps it may use"]);
    });

    it("Memory (AGT-47) holds the working memory inspector, opened from the tab strip", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.goTab("Memory");
      expect(h.panel("memory").hidden).toBe(false);
      expect(h.sections("memory")).toEqual(["Working memory inspector"]);
    });

    it("Automation holds everything that makes the bot run without being asked: schedules, triggers, handoffs, mail and team work", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      const names = h.sections("triggers");
      for (const name of ["Mail address", "Work", "Work rules"]) expect(names).toContain(name);
      expect(names.indexOf("Schedule builder")).toBeLessThan(names.indexOf("Triggers"));
      await h.goTab("Profile");
      expect(h.section("overview", "Mail address")).toBeNull();
    });

    it("Activity starts with the runs, then how they have gone, then what the bot is keeping between runs", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "runs");
      const names = h.sections("runs");
      expect(names[0]).toBe("Runs");
      expect(names.indexOf("Health and metrics")).toBeGreaterThan(0);
      expect(names).toContain("What it keeps between runs");
      expect(h.section("runs", "Health and metrics")?.querySelector(".bs-health-strip")?.textContent).toContain("Total runs");
    });

    it("the alert for a bot that stopped itself comes before the runs, with the way to start it again", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, { botHealth: { consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3, totalTokens: 0, circuitOpen: true, circuitOpenedAt: Date.now(), circuitReason: "It failed 3 times in a row." } });
      await h.open(c, scout, "runs");
      const alert = h.panel("runs").querySelector('[role="alert"].bs-circuit');
      expect(alert?.textContent).toContain("Scout stopped running by itself");
      const runs = h.section("runs", "Runs");
      if (!alert || !runs) throw new Error("No alert or no runs");
      expect(alert.compareDocumentPosition(runs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(h.button("Let it run again", h.panel("runs"))).toBeDefined();
    });
  });
});

describe("Bot · studio-truth", () => {
  const h = studioHarness();

  const runs = () => h.panel("runs");
  const automation = () => h.panel("triggers");
  const text = (el: Element) => el.textContent ?? "";
  /** The question being asked, which must be an alert dialog. */
  const dialog = () => {
    const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
    if (!el) throw new Error("No alert dialog is open");
    return el;
  };
  const noDialog = () => document.querySelector('[role="alertdialog"]') === null;

  /** A failed run of one bot, waiting to be retried. */
  const failedRun = (conversationId: string, n = 1): DeadLetterEntry => ({
    id: `dlq_${n}`, conversationId, source: "schedule", prompt: `Check ${n}`, error: "timed out", failedAt: Date.now() - n, attempts: 1, status: "pending",
  });

  describe("retrying an undelivered run", () => {
    it("says it went through when the run ended well", async () => {
      const { c, data, scout } = await h.setup();
      data.set("bot-dlq:v2", [failedRun(scout)]);
      await h.open(c, scout, "runs");
      await h.click(h.button("Retry now", runs()));
      expect(text(runs())).toContain("Delivered: the run went through this time.");
      expect(text(runs())).not.toContain("Retried.");
    });

    it("says it failed again, with the reason, and keeps the run listed", async () => {
      const { c, data, mini, scout } = await h.setup();
      // biome-ignore lint/correctness/useYield: a model that fails before it says anything
      mini.capStream = async function* () { throw new Error("The model is out of quota."); };
      data.set("bot-dlq:v2", [failedRun(scout)]);
      await h.open(c, scout, "runs");
      await h.click(h.button("Retry now", runs()));
      const said = text(runs());
      expect(said).not.toContain("Retried.");
      expect(said).toContain("Tried again and it failed again: ");
      expect(said).toContain("out of quota");
      expect(runs().querySelectorAll(".bs-dlq-row")).toHaveLength(1);
    });
  });

  describe("creating a schedule", () => {
    const create = async () => h.click(h.button("Create schedule", automation()));
    const note = () => text(automation().querySelector(".bs-schedule") ?? automation());

    it("says Waiting for approval, not created, when the host holds it for an OK", async () => {
      const { c, scout } = await h.setup({ invoke: (action) => (action === "recipes.routine.create.v1" ? { status: "pending" } : { status: "ok", output: {} }) });
      await h.open(c, scout, "triggers");
      await create();
      expect(note()).toContain("Waiting for approval");
      expect(note()).not.toContain("Schedule created");
    });

    it("says Schedule created when it was made", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "triggers");
      await create();
      expect(note()).toContain("Schedule created: Weekdays at 09:00.");
    });

    it("shows why it failed from its own call, even when another bot's chat is the open one", async () => {
      const { c, relay, scout } = await h.setup({
        invoke: (action) => (action === "recipes.routine.create.v1" ? { status: "error", error: { code: "denied", message: "Recipes allows 5 routines and you have 5." } } : { status: "ok", output: {} }),
      });
      await c.open(relay);
      await h.open(c, scout, "triggers");
      await create();
      expect(note()).toContain("Recipes allows 5 routines and you have 5.");
      expect(note()).not.toContain("could not be created.");
    });
  });

  describe("a time zone Mini does not know", () => {
    it("is refused before anything is made, and says which zone", async () => {
      const { c, invoked, data, scout } = await h.setup();
      const before = JSON.stringify([...data.entries()]);
      const outcome = await c.createCustomSchedule(scout, { daily: "09:00" }, "Daily at 09:00", "", "Mars/Olympus");
      expect(outcome).toMatchObject({ status: "failed", field: "timeZone" });
      expect(JSON.stringify(outcome)).toContain("Mars/Olympus");
      expect(invoked.some((x) => x.action === "recipes.routine.create.v1")).toBe(false);
      expect(JSON.stringify([...data.entries()])).toBe(before);
    });
  });

  describe("the time zone field", () => {
    it("carries the error: marked invalid, with the message read with it", () => {
      const root = document.createElement("div");
      render(<TimeZoneSelect value="Mars/Olympus" onChange={() => {}} error={'Mini does not know the time zone "Mars/Olympus".'} />, root);
      const select = root.querySelector("select");
      expect(select?.getAttribute("aria-invalid")).toBe("true");
      const said = document.createElement("div");
      said.append(...root.children);
      const described = select?.getAttribute("aria-describedby");
      expect(described).toBeTruthy();
      expect(said.querySelector(`[id="${described}"]`)?.textContent).toContain("Mars/Olympus");
    });

    it("is not marked when there is no error", () => {
      const root = document.createElement("div");
      render(<TimeZoneSelect value="" onChange={() => {}} />, root);
      expect(root.querySelector("select")?.getAttribute("aria-invalid")).toBeNull();
      expect(root.querySelector("select")?.getAttribute("aria-describedby")).toBeNull();
    });
  });

  describe("a read that fails is not an empty list", () => {
    /** A host whose storage refuses to read the keys that start with any of `broken`, until the test empties it. */
    const flaky = () => {
      const broken = new Set<string>();
      const kvGet = (key: string, stored: unknown) => {
        if ([...broken].some((p) => key.startsWith(p))) throw new Error("The storage is not answering.");
        return stored;
      };
      return { broken, kvGet };
    };
    const failedBlock = (panel: HTMLElement, what: string) => [...panel.querySelectorAll('[role="alert"]')].find((x) => text(x).includes(`Could not load ${what}.`));

    it("undelivered runs: says it could not load, with a Retry, and lists them once it can", async () => {
      const { broken, kvGet } = flaky();
      const { c, data, scout } = await h.setup({ kvGet });
      data.set("bot-dlq:v2", [failedRun(scout)]);
      broken.add("bot-dlq");
      await h.open(c, scout, "runs");
      const block = failedBlock(runs(), "undelivered runs");
      expect(block).toBeTruthy();
      expect(text(block as Element)).toContain("The storage is not answering.");
      expect(text(runs())).not.toContain("Nothing waiting.");
      broken.clear();
      await h.click(h.button("Retry", block as Element));
      expect(failedBlock(runs(), "undelivered runs")).toBeUndefined();
      expect(runs().querySelectorAll(".bs-dlq-row")).toHaveLength(1);
    });

    it("what it keeps between runs: says it could not load, not that it keeps nothing", async () => {
      const { broken, kvGet } = flaky();
      const { c, data, scout } = await h.setup({ kvGet });
      data.set(`bot-state:${scout}`, JSON.stringify({ cursor: 7 }));
      broken.add("bot-state:");
      await h.open(c, scout, "runs");
      const keeps = h.section("runs", "What it keeps between runs") as HTMLElement;
      const block = failedBlock(keeps, "what it keeps between runs");
      expect(block).toBeTruthy();
      expect(text(keeps)).not.toContain("No saved check-in state yet.");
      broken.clear();
      await h.click(h.button("Retry", block as Element));
      expect(text(keeps)).toContain("cursor");
    });

    it("held keys: says it could not load, not that no key is waiting", async () => {
      const { broken, kvGet } = flaky();
      const { c, scout } = await h.setup({ kvGet });
      broken.add("bot-idem:");
      await h.open(c, scout, "runs");
      const held = h.section("runs", "Held trigger keys") as HTMLElement;
      const block = failedBlock(held, "held trigger keys");
      expect(block).toBeTruthy();
      expect(text(held)).not.toContain("Nothing is stuck");
      broken.clear();
      await h.click(h.button("Retry", block as Element));
      // Nothing is held: the card is for a decision, so it is gone.
      expect(h.section("runs", "Held trigger keys")).toBeNull();
    });

    it("a bot with nothing to decide shows no card about undelivered runs or held keys", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout, "runs");
      expect(h.section("runs", "Runs")).toBeTruthy();
      expect(h.section("runs", "Undelivered runs")).toBeNull();
      expect(h.section("runs", "Held trigger keys")).toBeNull();
    });
  });

  describe("asking before something that cannot be undone", () => {
    const rows = () => [...runs().querySelectorAll(".bs-dlq-row")];
    const keeps = () => h.section("runs", "What it keeps between runs") as HTMLElement;
    const seedKept = (data: Map<string, unknown>, scout: string) => data.set(`bot-state:${scout}`, JSON.stringify({ cursor: 7 }));

    it("discarding a run asks first, naming the run, and discards nothing until the dialog's button is pressed", async () => {
      const { c, data, scout } = await h.setup();
      data.set("bot-dlq:v2", [failedRun(scout)]);
      const discard = vi.spyOn(c, "discardDeadLetter");
      await h.open(c, scout, "runs");
      await h.click(h.button("Discard", runs()));
      expect(discard).not.toHaveBeenCalled();
      expect(text(dialog())).toContain('Discard the run "Check 1"?');
      expect(text(dialog())).toContain("cannot be undone");
      await h.click(h.button("Discard run", dialog()));
      expect(discard).toHaveBeenCalledWith("dlq_1");
      expect(noDialog()).toBe(true);
      expect(rows()).toHaveLength(0);
      expect(text(runs())).toContain("Discarded.");
    });

    it("cancelling the discard calls nothing and leaves the run listed", async () => {
      const { c, data, scout } = await h.setup();
      data.set("bot-dlq:v2", [failedRun(scout)]);
      const discard = vi.spyOn(c, "discardDeadLetter");
      await h.open(c, scout, "runs");
      await h.click(h.button("Discard", runs()));
      await h.click(h.button("Cancel", dialog()));
      expect(noDialog()).toBe(true);
      expect(discard).not.toHaveBeenCalled();
      expect(rows()).toHaveLength(1);
    });

    it("a discard that fails says why inside the dialog and keeps it open", async () => {
      const { c, data, scout } = await h.setup();
      data.set("bot-dlq:v2", [failedRun(scout)]);
      vi.spyOn(c, "discardDeadLetter").mockRejectedValue(new Error("A retry is already running."));
      await h.open(c, scout, "runs");
      await h.click(h.button("Discard", runs()));
      await h.click(h.button("Discard run", dialog()));
      expect(text(dialog())).toContain("A retry is already running.");
      expect(rows()).toHaveLength(1);
    });

    it("clearing what it keeps asks first, naming the bot, and clears nothing until the dialog's button is pressed", async () => {
      const { c, data, scout } = await h.setup();
      seedKept(data, scout);
      const clear = vi.spyOn(c, "clearBotState");
      await h.open(c, scout, "runs");
      await h.click(h.button("Clear state", keeps()));
      expect(clear).not.toHaveBeenCalled();
      expect(text(dialog())).toContain("Clear what Scout keeps between runs?");
      expect(text(dialog())).toContain("cannot be undone");
      await h.click(h.button("Clear what it keeps", dialog()));
      expect(clear).toHaveBeenCalledWith(scout);
      expect(noDialog()).toBe(true);
      expect(text(keeps())).toContain("starts fresh");
    });

    it("cancelling the clear calls nothing and keeps what it holds", async () => {
      const { c, data, scout } = await h.setup();
      seedKept(data, scout);
      const clear = vi.spyOn(c, "clearBotState");
      await h.open(c, scout, "runs");
      await h.click(h.button("Clear state", keeps()));
      await h.click(h.button("Cancel", dialog()));
      expect(noDialog()).toBe(true);
      expect(clear).not.toHaveBeenCalled();
      expect(text(keeps())).toContain("cursor");
    });

    it("a clear that fails says why inside the dialog and keeps it open", async () => {
      const { c, data, scout } = await h.setup();
      seedKept(data, scout);
      vi.spyOn(c, "clearBotState").mockRejectedValue(new Error("The storage is not answering."));
      await h.open(c, scout, "runs");
      await h.click(h.button("Clear state", keeps()));
      await h.click(h.button("Clear what it keeps", dialog()));
      expect(text(dialog())).toContain("The storage is not answering.");
      expect(text(keeps())).toContain("cursor");
    });
  });

  describe("a model that is no longer in the list", () => {
    const builder = () => h.panel("builder");
    const selectOf = (label: string) => h.field<HTMLSelectElement>(label, builder());
    const shownOption = (sel: HTMLSelectElement) => sel.selectedOptions[0]?.textContent ?? "";
    const hint = (sel: HTMLSelectElement) => {
      const id = sel.getAttribute("aria-describedby");
      return (id && document.getElementById(id)?.textContent) || "";
    };
    const gone = { botFallbackModel: "test::retired", botTriageModel: "test::retired-check", botModel: "test::retired-main" };

    it("the fallback select shows it selected, says it is no longer available, and is marked invalid", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, gone);
      await h.open(c, scout, "builder");
      const sel = selectOf("Backup model (optional)");
      expect(sel.value).toBe("test::retired");
      expect(shownOption(sel)).toBe("retired (no longer available)");
      expect(sel.getAttribute("aria-invalid")).toBe("true");
      expect(hint(sel)).toContain("fall back to the default");
    });

    it("the check-in and main model selects do the same", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, gone);
      await h.open(c, scout, "builder");
      for (const [label, key, name] of [["Check-in model (optional)", "test::retired-check", "retired-check"], ["Model", "test::retired-main", "retired-main"]] as const) {
        const sel = selectOf(label);
        expect(sel.value).toBe(key);
        expect(shownOption(sel)).toBe(`${name} (no longer available)`);
        expect(sel.getAttribute("aria-invalid")).toBe("true");
      }
    });

    it("a model that is in the list is not marked", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, { botFallbackModel: "test::deep" });
      await h.open(c, scout, "builder");
      const sel = selectOf("Backup model (optional)");
      expect(sel.value).toBe("test::deep");
      expect(sel.getAttribute("aria-invalid")).toBeNull();
      expect([...sel.options].some((o) => /no longer available/.test(o.textContent ?? ""))).toBe(false);
    });

    it("saving without touching it keeps the value", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, gone);
      await h.open(c, scout, "builder");
      await h.type(h.field<HTMLInputElement>("Role", builder()), "Field researcher");
      await h.click(h.button("Save bot settings"));
      expect(h.stored(data, scout)).toMatchObject({ botRole: "Field researcher", botFallbackModel: "test::retired" });
    });

    it("choosing None then saving clears it, and the missing option goes away", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, gone);
      await h.open(c, scout, "builder");
      await h.choose(selectOf("Backup model (optional)"), "");
      const sel = selectOf("Backup model (optional)");
      expect(sel.getAttribute("aria-invalid")).toBeNull();
      await h.click(h.button("Save bot settings"));
      expect(h.stored(data, scout)?.botFallbackModel).toBeUndefined();
    });
  });

  describe("Release hold says what is still to tick", () => {
    const LOCK = { id: "run_stopped", at: 1, sealed: { at: 2, reason: "run_unfinished" } };
    const banner = () => {
      const el = document.querySelector<HTMLElement>(".bot-recovery");
      if (!el) throw new Error("No recovery banner");
      return el;
    };
    const release = () => {
      const b = h.button("Release hold", banner());
      if (!b) throw new Error("No Release hold button");
      return b;
    };
    const why = () => {
      const id = release().getAttribute("aria-describedby");
      return id ? document.getElementById(id) : null;
    };
    const boxes = () => [...banner().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    const hold = async (lock: object) => {
      const ctx = await h.setup();
      ctx.data.set(`conv-lock:${ctx.scout}`, lock);
      await h.open(ctx.c, ctx.scout, "runs");
      await act(async () => { await ctx.c.refreshBotStatus(ctx.scout); });
      return ctx;
    };

    it("with the one box unticked: disabled, described by a line that says to tick it, gone once ticked", async () => {
      await hold(LOCK);
      expect(release().disabled).toBe(true);
      expect(why()?.textContent).toBe("Tick the box above first.");
      expect(release().hasAttribute("title")).toBe(false);
      await h.click(boxes()[0]);
      expect(release().disabled).toBe(false);
      expect(release().hasAttribute("aria-describedby")).toBe(false);
      expect(text(banner())).not.toContain("Tick the box above first.");
    });

    it("with several left: names each of them, and the line shrinks as they are ticked", async () => {
      await hold({ ...LOCK, unresolvedRequests: ["req_1", "req_2"] });
      expect(release().disabled).toBe(true);
      expect(why()?.textContent).toBe("Still to tick: what it already changed, 2 approval requests.");
      await h.click(boxes()[0]);
      expect(why()?.textContent).toBe("Still to tick: 2 approval requests.");
      await h.click(boxes()[1]);
      expect(why()?.textContent).toBe("Tick the box above first.");
      await h.click(boxes()[2]);
      expect(release().disabled).toBe(false);
      expect(why()).toBeNull();
    });
  });

  it("does not copy a retired trigger call after a Clipboard API refusal", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const command = Object.getOwnPropertyDescriptor(document, "execCommand");
    let refuse!: (reason: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    const writeText = vi.fn(async (_text: string) => {}).mockImplementationOnce(() => held);
    const fallback = vi.fn(() => true);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    const show = (id: string) => act(() => render(<TriggerSnippet botId="fixture-bot" trigger={{ id, kind: "event", label: id, enabled: true, eventTopic: id }} />, root));
    const copy = () => {
      const button = Array.from(root.querySelectorAll("button")).find(b => b.textContent === "Copy trigger call");
      if (!button) throw new Error("Missing Copy trigger call");
      button.click();
    };
    try {
      await show("old-topic");
      await act(copy);
      expect(writeText.mock.calls[0]?.[0]).toContain("old-topic");
      await show("new-topic");
      await act(async () => { refuse(new Error("Fixture clipboard denied")); await held.catch(() => {}); });
      expect(fallback).not.toHaveBeenCalled();
      expect(root.querySelector('[role="status"]')).toBeNull();
      await act(copy);
      expect(writeText.mock.calls[1]?.[0]).toContain("new-topic");
      await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe("Copied the trigger call."));
    } finally {
      refuse(new Error("Fixture reset"));
      await act(() => render(null, root));
      root.remove();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
      if (command) Object.defineProperty(document, "execCommand", command); else Reflect.deleteProperty(document, "execCommand");
    }
  });
});

describe("Bot · studio-words", () => {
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
      for (const label of ["Backup model (optional)", "Check-in model (optional)", "Thinking", "Max steps", "Usage limit per run (tokens)", "Max runs per hour", "Failures in a row before it stops"]) {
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
});

describe("Bot · thread", () => {
  /** A host whose model answers "On it." once `hold` lets it (open by default). */
  function stub() {
    const data = new Map<string, unknown>();
    const hold: { wait: Promise<void> } = { wait: Promise.resolve() };
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { await hold.wait; yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data, hold };
  }

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const one = <T extends Element = HTMLElement>(sel: string) => env.root.querySelector<T>(sel);
  const all = <T extends Element = HTMLElement>(sel: string) => [...env.root.querySelectorAll<T>(sel)];
  const text = (sel: string) => one(sel)?.textContent?.trim();

  /** A controller with the bot Scout open, given this identity, and the whole chat drawn. */
  async function scout(identity?: BotIdentity) {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const id = c.state.conv?.id ?? "";
    if (identity) {
      await c.store.updateConversation(id, { botIdentity: identity });
      await act(async () => { await c.open(id); });
    }
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return { c, id, ...s };
  }

  /** A controller with no bot and no chat open, and the whole chat drawn. */
  async function plain() {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return { c, ...s };
  }

  const said = async (c: Controller, words: string) => {
    await act(async () => { await c.send(words); });
    await settle(60);
  };

  describe("A bot's empty chat introduces it", () => {
    it("shows the bot large, with its name, its tagline, its greeting as the opening bubble and its starters as buttons", async () => {
      await scout({ tagline: "Finds things out", greeting: "Hello. What should I look into?", starters: ["Find the latest release notes", "Summarize my inbox"] });
      const face = one(".bot-welcome .mini-bot");
      expect(face?.style.getPropertyValue("--bot-size")).toBe("64px");
      expect(text(".bot-welcome-name")).toBe("Scout");
      expect(text(".bot-welcome-tagline")).toBe("Finds things out");
      expect(text(".bot-welcome .msg-agent")).toBe("Hello. What should I look into?");
      expect(all<HTMLButtonElement>(".bot-starters button").map((b) => b.textContent?.trim())).toEqual(["Find the latest release notes", "Summarize my inbox"]);
      expect(one(".bot-starters")?.getAttribute("aria-label")).toBe("Ways to start with Scout");
    });

    it("sends the starter that is chosen, and the introduction gives way to the conversation", async () => {
      const { c } = await scout({ greeting: "Hello.", starters: ["Summarize my inbox"] });
      await act(() => { all<HTMLButtonElement>(".bot-starters button")[0]?.click(); });
      await vi.waitFor(() => {
        expect(c.state.conv?.items[0]).toMatchObject({ kind: "user", text: "Summarize my inbox" });
        expect(one(".bot-welcome")).toBeNull();
        expect(text(".msg-agent")).toBe("On it.");
      });
    });

    it("with no greeting and no starters still shows the avatar, the name and what the bot is for", async () => {
      await scout();
      expect(one(".bot-welcome .mini-bot")).not.toBeNull();
      expect(text(".bot-welcome-name")).toBe("Scout");
      expect(text(".bot-welcome-tagline")).toBe("Researcher");
      expect(one(".bot-welcome .msg-agent")).toBeNull();
      expect(one(".bot-starters")).toBeNull();
    });

    it("leaves out a greeting and starters that are only spaces", async () => {
      await scout({ greeting: "   ", starters: [" ", "Check the build"] });
      expect(one(".bot-welcome .msg-agent")).toBeNull();
      expect(all(".bot-starters button").map((b) => b.textContent?.trim())).toEqual(["Check the build"]);
    });
  });

  describe("A bot's turns are its own", () => {
    it("puts its avatar and name once before its reply", async () => {
      const { c } = await scout();
      await said(c, "Hello");
      expect(all(".bot-turn")).toHaveLength(1);
      expect(text(".bot-turn")).toBe("Scout");
      expect(one(".bot-turn .mini-bot")?.getAttribute("data-state")).toBe("idle");
      await said(c, "And again");
      expect(all(".bot-turn")).toHaveLength(2);
      // The name comes before the reply it belongs to.
      const thread = one(".ag-thread");
      const order = [...(thread?.querySelectorAll(".bot-turn, .msg-agent, .msg-user") ?? [])].map((el) => el.className.split(" ")[0]);
      expect(order).toEqual(["msg-user", "bot-turn", "msg-agent", "msg-user", "bot-turn", "msg-agent"]);
    });

    it("shows its avatar in its live state and what it is doing in words while it works", async () => {
      const { c, hold } = await scout();
      let release = () => {};
      hold.wait = new Promise<void>((r) => { release = r; });
      await act(async () => { void c.send("Hello"); await new Promise((r) => setTimeout(r, 40)); });
      const row = one(".run-working");
      // Said once by the chat's announcer: the row itself, with its clock, is not a live region.
      expect(row?.hasAttribute("role")).toBe(false);
      expect(one("[data-run-said]")?.textContent).toBe("Scout is working.");
      expect(row?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("thinking");
      expect(row?.textContent).toContain("Thinking");
      release();
      await settle(80);
      expect(one(".run-working")).toBeNull();
      expect(text(".msg-agent")).toBe("On it.");
    });

    it("names the bot when its run fails", async () => {
      const { c } = await scout();
      await said(c, "Hello");
      const run = Object.values(c.state.runs)[0];
      if (!run) throw new Error("No run to fail");
      const failed = { ...run, status: "error" as const, error: "the model went away" };
      const host = document.createElement("div");
      env.root.append(host);
      await act(() => render(<RunBody run={failed} c={c} by={{ name: "Scout", face: <BotFace s={c.state} bot={{ id: "x" }} />, line: "Last run failed" }} />, host));
      expect(host.textContent).toContain("Scout's run failed: the model went away");
      await act(() => render(<RunBody run={failed} c={c} />, host));
      expect(host.textContent).toContain("The run failed: the model went away");
      await act(() => render(null, host));
    });

    it("addresses the composer to the bot", async () => {
      await scout();
      const box = one<HTMLTextAreaElement>("#ag-input");
      expect(box?.getAttribute("placeholder")).toBe("Message Scout");
      expect(text('label[for="ag-input"]')).toBe("Message Scout");
    });
  });

  describe("A plain chat is unchanged", () => {
    it("has no introduction, no name on its turns, and the composer's own words", async () => {
      const { c } = await plain();
      expect(text('label[for="ag-input"]')).toBe("Message the agent");
      await said(c, "Hello");
      expect(c.state.conv?.bot).toBeFalsy();
      expect(text(".msg-agent")).toBe("On it.");
      expect(one(".bot-welcome")).toBeNull();
      expect(all(".bot-turn")).toHaveLength(0);
      expect(one<HTMLTextAreaElement>("#ag-input")?.getAttribute("placeholder")).not.toContain("Message ");
    });

    it("keeps the spinner on its working row", async () => {
      const { c, hold } = await plain();
      let release = () => {};
      hold.wait = new Promise<void>((r) => { release = r; });
      await act(async () => { void c.send("Hello"); await new Promise((r) => setTimeout(r, 40)); });
      expect(one(".run-working .mini-bot")).toBeNull();
      expect(one(".run-working")?.textContent).toContain("Thinking…");
      release();
      await settle(80);
    });
  });
});

describe("Bot · ui", () => {
  it("creates and chats with a bot through the rendered interface", async () => {
    const data = new Map<string, unknown>();
    const views: unknown[] = [];
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: any) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { yield { type: "text", text: "Hello from fake model" }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView(v: unknown) { views.push(v); } }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never);
    await c.load();
    await act(async () => { await c.createBot("Scout"); });
    const root = document.createElement("div"); document.body.append(root);
    await act(() => render(<Chat c={c} />, root));
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "New bot")!.click(); });
    // Making a bot is a guided flow in a modal kit sheet, starting from a template, not a cramped form in the chat list.
    const sheet = root.querySelector<HTMLElement>(".mini-sheet")!;
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.querySelectorAll('[role="radiogroup"] [role="radio"]')).toHaveLength(templateChoices().length);
    expect(root.querySelector(".ag-list .bot-create, .ag-list form")).toBeNull();
    await act(() => { [...sheet.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === "Identity")!.click(); });
    const name = root.querySelector<HTMLInputElement>('[aria-label="Bot name"]')!;
    await act(() => { name.value = "Orion"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    // the bot as its chat will show it, before it exists
    expect(root.querySelector('[aria-label="Preview"]')?.textContent).toContain("Orion");
    expect(root.querySelector('[aria-label="Preview"] .mini-bot')?.getAttribute("data-state")).toBe("idle");
    expect(root.querySelector(".bot-presence")?.textContent).toContain("New");
    // Cancel is on the first step; later steps offer Back
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Back")!.click(); });
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel")!.click(); });
    expect(root.querySelector(".mini-sheet")).toBeNull();
    // A healthy bot: everything behind one menu button, no recovery banner, no raw details.
    expect(root.querySelector('.bot-presence button[aria-label="More for Scout"]')).not.toBeNull();
    expect(root.querySelector(".bot-recovery")).toBeNull();
    expect(root.querySelector("details")).toBeNull();
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')!.click(); });
    await act(async () => { await c.loadTasks(); });
    expect(root.textContent).toContain("Last 7 days");
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')!.click(); });
    expect(root.querySelector("textarea")).not.toBeNull();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Add responsibility")).toBe(false);
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "New bot")).toBe(true);
    c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "output", text: "private" }] }));
    const originalCap = mini.cap;
    mini.cap = async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange" && arg.key.startsWith("send-outbox:")) throw new Error("injected");
      return originalCap(cap, op, arg);
    };
    const input = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    // The box takes typing only once the chat's saved draft has been read.
    await vi.waitFor(() => expect(input.readOnly).toBe(false));
    await act(async () => {
      input.value = "keep composer";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      root.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(input.value).toBe("keep composer");
    expect(c.state.attachments[0].text).toBe("private");
    expect(root.textContent).toContain("Could not safely save");
    mini.cap = originalCap;
    await act(async () => { await c.send("Hello"); await c.session.idle(); });
    expect(root.textContent).toContain("Hello from fake model");
    expect(root.querySelector(".bot-presence-state")?.textContent).toBe("Ready");
    await act(() => render(null, root)); root.remove(); c.dispose();
  });
});

describe("Bot · wakes-ui", () => {
  const MIN = 60_000;

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const sched: unknown[] = [];
    const mini = {
      context: { workspace: "test", account: "a", org: "o1" }, settings,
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
        return { actions: [action("notes.list.v1")] };
      },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async (name: string, input: unknown) => { sched.push({ name, input }); return { status: "ok", output: {} }; },
    };
    return { mini, data, sched };
  }

  async function setup(settings: Record<string, unknown>, waits: { id: string; at: number; note: string }[] = []) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher"); });
    const id = c.state.conv?.id ?? "";
    if (waits.length) s.data.set(botWakesKey(id), waits.map((w) => ({ id: `${WAKE_PREFIX}${w.id}`, at: w.at, note: w.note, createdAt: w.at - 60 * MIN })));
    return { c, id, ...s };
  }

  function Studio({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <BotStudioModal c={c} s={s} />;
  }
  const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const card = () => document.querySelector('section[aria-label="Wake-ups it set"]');

  describe("the wake-ups card in Bot Studio (Labs: Wake me later)", () => {
    it("lists what the bot noted to itself and cancels one on a click, taking its host entry away", async () => {
      const at = Date.now() + 90 * MIN;
      const { c, id, data, sched } = await setup({ labsWakeLater: true }, [{ id: "a", at, note: "Check the build" }, { id: "b", at: at + 60 * MIN, note: "Ask about the release" }]);
      await act(async () => { render(<Studio c={c} />, env.root); });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await settle();
      const el = card();
      expect(el?.textContent).toContain("Check the build");
      expect(el?.textContent).toContain("Ask about the release");
      const cancel = el?.querySelector<HTMLButtonElement>('button[aria-label^="Cancel the wake-up at"]');
      expect(cancel).toBeTruthy();
      await act(async () => { cancel?.click(); });
      for (let i = 0; i < 20 && card()?.textContent?.includes("Check the build"); i++) await settle(50);
      expect(card()?.textContent).not.toContain("Check the build");
      expect(card()?.textContent).toContain("Ask about the release");
      expect(JSON.stringify(data.get(botWakesKey(id)))).not.toContain("Check the build");
      // the host's schedules were re-synced, so its entry for the cancelled wake-up goes at once
      expect(sched).toContainEqual(expect.objectContaining({ name: "agent.bot.work.v1", input: expect.objectContaining({ op: "schedules" }) }));
    });

    it("offers a read-only retry when the first wake-ups read fails", async () => {
      const { c, id } = await setup({ labsWakeLater: true }, [{ id: "a", at: Date.now() + 90 * MIN, note: "Check the build" }]);
      const read = vi.spyOn(c, "getBotWakes").mockRejectedValueOnce(new Error("Temporary storage error"));
      const cancel = vi.spyOn(c, "cancelBotWake");
      await act(async () => { render(<Studio c={c} />, env.root); });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await settle();
      expect(card()?.querySelector('[role="alert"]')?.textContent ?? "").toContain("Temporary storage error");
      const retry = [...(card()?.querySelectorAll("button") ?? [])].find(button => button.textContent?.trim() === "Retry wake-ups");
      await act(() => retry?.click());
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      expect(card()?.textContent).toContain("Check the build");
      expect(card()?.querySelector('[role="alert"]')).toBeNull();
      expect(cancel).not.toHaveBeenCalled();
    });

    it("is absent with the lab off, even for a bot that has wake-ups on record", async () => {
      const { c, id } = await setup({}, [{ id: "a", at: Date.now() + 90 * MIN, note: "Check the build" }]);
      await act(async () => { render(<Studio c={c} />, env.root); });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await settle();
      expect(card()).toBeNull();
      expect(document.body.textContent).not.toContain("Check the build");
    });

    it("says so when none are waiting", async () => {
      const { c, id } = await setup({ labsWakeLater: true });
      await act(async () => { render(<Studio c={c} />, env.root); });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await settle();
      expect(card()?.textContent).toContain("No wake-ups waiting");
    });
  });

  describe("the lab switch turning while the Agent is open (Labs: Wake me later)", () => {
    it("registers the bots' schedules with the host again, so wake-ups join or leave it at once", async () => {
      const s = stub({ labsWakeLater: true });
      const heard: ((v: Record<string, unknown>) => void)[] = [];
      const mini = { ...s.mini, on: (ev: string, fn: (v: Record<string, unknown>) => void) => { if (ev === "settings") heard.push(fn); return () => {}; } };
      const c = new Controller(mini as never, init);
      env.controllers.push(c);
      await c.load();
      const syncs = () => s.sched.filter((x) => (x as { name: string; input: { op?: string } }).name === "agent.bot.work.v1" && (x as { input: { op?: string } }).input.op === "schedules").length;
      const before = syncs();

      for (const fn of heard) fn({ labsWakeLater: true, maxRuns: 2 });
      await settle(10);
      expect(syncs()).toBe(before);

      for (const fn of heard) fn({ labsWakeLater: false });
      await settle(10);
      expect(syncs()).toBe(before + 1);

      for (const fn of heard) fn({ labsWakeLater: true });
      await settle(10);
      expect(syncs()).toBe(before + 2);
    });
  });

  describe("a bot's wake-ups and its deletion", () => {
    it("are part of what goes with the bot, whatever the lab says by then", async () => {
      const kv = new MemoryKv();
      const store = new AgentStore(kv);
      const bot = { id: "b1", bot: true, title: "Scout", titleSet: true, createdAt: 1, updatedAt: 2, items: [], history: [] } as unknown as Conversation;
      await store.saveConversation(bot);
      await kv.set(botWakesKey("b1"), [{ id: `${WAKE_PREFIX}a`, at: Date.now() + 90 * MIN, note: "Check the build", createdAt: 1 }]);
      await kv.set(botWakesKey("other"), [{ id: `${WAKE_PREFIX}z`, at: Date.now() + 90 * MIN, note: "Not mine", createdAt: 1 }]);
      expect(K.botWakes("b1")).toBe(botWakesKey("b1"));
      expect(convKeys("b1")).toContain(botWakesKey("b1"));
      await store.deleteConversation("b1");
      expect(await kv.get(botWakesKey("b1"))).toBeUndefined();
      expect(await kv.get(botWakesKey("other"))).toBeDefined();
    });
  });
});

describe("Bot · working", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const toasts: string[] = [];
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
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
      activity: { list: async (_q: { actor?: string }): Promise<unknown[]> => [] },
      ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data, toasts };
  }

  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const one = (sel: string) => env.root.querySelector<HTMLElement>(sel);
  const all = (sel: string) => [...env.root.querySelectorAll<HTMLElement>(sel)];
  const text = (sel: string) => all(sel).map((el) => el.textContent?.trim() ?? "");

  /** A controller with two bots: Relay, then Scout (the open chat), and what the shell was asked to open. */
  async function setup() {
    const s = stub();
    const opened: { view: string; params?: Record<string, unknown> }[] = [];
    s.mini.ui.openView = ((spec: { view: string; params?: Record<string, unknown> }) => { opened.push(spec); }) as never;
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Relay", "Escalations"); });
    const relay = c.state.conv?.id ?? "";
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const scout = c.state.conv?.id ?? "";
    return { c, ...s, opened, scout, relay };
  }

  const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
    id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
    steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  /** A run Scout handed to Relay. One still going carries a report its owner made just now. */
  const handed = (id: string, relay: string, scout: string, o: Partial<Run> = {}): Run => run(id, relay, {
    origin: "worker", triggerSource: `handoff:${scout}`,
    ...(o.status === "running" ? { endedAt: undefined, startedAt: Date.now() - 5000, resume: { heartbeatAt: Date.now() } as Run["resume"] } : {}),
    ...o,
  });

  /** The strip for the open chat, following the controller. */
  async function strip(c: Controller) {
    const Host = () => { const s = useCtl(c); return s.conv?.bot ? <BotWorking c={c} s={s} conv={s.conv} /> : null; };
    await act(() => render(<Host />, env.root));
    await settle(); // the handed-over runs are read
  }

  describe("the strip of work a bot started elsewhere", () => {
    it("is not drawn for a bot that started nothing", async () => {
      const { c } = await setup();
      await strip(c);
      expect(one(".bot-working")).toBeNull();
    });

    it("lists a piece that is going: what it is, who is doing it, and its state in words", async () => {
      const { c, scout, relay } = await setup();
      await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Escalate the outage" }));
      await strip(c);
      expect(one(".bot-working")?.getAttribute("aria-label")).toBe("Work Scout started elsewhere");
      expect(one(".bot-working-head")?.textContent).toBe("Working on");
      expect(text(".bot-working-item .bot-working-title")).toEqual(["Escalate the outage"]);
      expect(text(".bot-working-item .bot-working-who")).toEqual(["Handed to Relay"]);
      expect(text(".bot-working-item .bot-working-state")).toEqual(["Running"]);
      expect(one(".bot-working-item")?.getAttribute("data-state")).toBe("running");
      expect(one(".bot-working-item .mini-bot")).not.toBeNull(); // Relay's avatar
    });

    it("keeps known handoff work on a failed refresh and clears it on a confirmed empty read", async () => {
      const { c, scout, relay } = await setup();
      await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Recorded handoff" }));
      await strip(c);
      expect(text(".bot-working-item .bot-working-title")).toEqual(["Recorded handoff"]);
      const read = vi.spyOn(c.store, "listRuns").mockRejectedValueOnce(new Error("Storage temporarily unavailable"));
      await act(async () => { await c.loadBotStarted(); });
      expect(read).toHaveBeenCalled();
      expect(text(".bot-working-item .bot-working-title")).toEqual(["Recorded handoff"]);
      read.mockResolvedValueOnce([]);
      await act(async () => { await c.loadBotStarted(); });
      expect(one(".bot-working")).toBeNull();
    });

    it("opens the piece's run when it is chosen", async () => {
      const { c, scout, relay, opened } = await setup();
      await c.store.saveRun(handed("run_h", relay, scout, { status: "running" }));
      await strip(c);
      await act(async () => { one("button.bot-working-open")?.click(); });
      expect(opened).toEqual([{ view: "run", params: { runId: "run_h" }, slot: "pane" }]);
    });

    it("folds pieces that ended into a count, which opens to list them with how each ended", async () => {
      const { c, scout, relay } = await setup();
      await c.store.saveRun(handed("run_a", relay, scout, { title: "First", startedAt: 1000, endedAt: 2000 }));
      await c.store.saveRun(handed("run_b", relay, scout, { title: "Second", status: "error", error: "The model went away", startedAt: 3000, endedAt: 4000 }));
      await strip(c);
      expect(one(".bot-working-head")).toBeNull(); // nothing is going
      expect(all(".bot-working-item")).toHaveLength(0);
      const more = one("button.bot-working-more");
      expect(more?.textContent).toBe("2 ended · 1 did not finish");
      expect(more?.getAttribute("aria-expanded")).toBe("false");
      await act(async () => { more?.click(); });
      expect(one("button.bot-working-more")?.getAttribute("aria-expanded")).toBe("true");
      expect(text(".bot-working-item .bot-working-title")).toEqual(["Second", "First"]);
      expect(text(".bot-working-item .bot-working-state")).toEqual(["Failed", "Done"]);
    });

    it("does not list as going a piece whose owner stopped reporting, and says it is lost", async () => {
      const { c, scout, relay } = await setup();
      await c.store.saveRun(handed("run_dead", relay, scout, { status: "running", resume: { heartbeatAt: 1000 } as Run["resume"] }));
      await strip(c);
      expect(one(".bot-working-head")).toBeNull();
      expect(one("button.bot-working-more")?.textContent).toBe("1 ended · 1 did not finish");
      await act(async () => { one("button.bot-working-more")?.click(); });
      expect(text(".bot-working-item .bot-working-state")[0]).not.toBe("Running");
    });

    it("keeps the newest few of a long list and says how many more there are", async () => {
      const { c, scout, relay } = await setup();
      for (let i = 0; i < 11; i++) await c.store.saveRun(handed(`run_${i}`, relay, scout, { title: `Piece ${i}`, startedAt: 1000 * (i + 1), endedAt: 1000 * (i + 1) + 500 }));
      await strip(c);
      await act(async () => { one("button.bot-working-more")?.click(); });
      expect(all(".bot-working-item")).toHaveLength(8);
      expect(text(".bot-working-item .bot-working-title")[0]).toBe("Piece 10");
      expect(one(".bot-working-earlier")?.textContent).toBe("and 3 earlier");
    });

    it("sits under the header of the bot's chat, where the bot reads as working while the piece is going", async () => {
      const { c, scout, relay } = await setup();
      await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Escalate the outage" }));
      await act(() => render(<Chat c={c} />, env.root));
      await settle();
      await act(async () => { await c.loadBotStarted(); });
      expect(one(".bot-presence-state")?.textContent).toBe("1 task running");
      expect(one(".bot-presence .mini-bot")?.getAttribute("data-state")).toBe("working");
      expect(text(".bot-working-item .bot-working-title")).toEqual(["Escalate the outage"]);
      const order = all(".bot-presence, .bot-working").map((el) => el.className.split(" ")[0]);
      expect(order).toEqual(["bot-presence", "bot-working"]);
    });
  });

  describe("the sub-task card", () => {
    const step: Step = { id: "st1", kind: "tool", title: "Look into the logs", status: "running", startedAt: 1000, virtual: "delegate", subRunId: "sub_1", subRole: "researcher" } as Step;

    async function card(parent: Partial<Run>) {
      const { c, scout } = await setup();
      await c.store.saveRun(run("r1", scout, { steps: [step], ...parent }));
      await c.store.saveRun(run("sub_1", "sub_conv", { status: "running", endedAt: undefined, parentRunId: "r1", parentStepId: "st1", rootConversationId: scout, title: "Look into the logs" }));
      await act(async () => { await c.loadRun("r1"); await c.loadRun("sub_1"); });
      const Host = () => { const s = useCtl(c); return <SubagentCard step={step} sub={s.runs.sub_1} c={c} />; };
      await act(() => render(<Host />, env.root));
      return c;
    }

    it("says a piece is working while the run that started it is going", async () => {
      await card({ status: "running", endedAt: undefined, resume: { heartbeatAt: Date.now() } as Run["resume"] });
      expect(one(".sub-card")?.textContent).toContain("Working");
      expect(text(".sub-card button")).toContain("Stop");
    });

    it("distinguishes an unreadable starting run from a lost sub-task and retries only the read", async () => {
      const { c, scout, mini } = await setup();
      const starter = run("starter", scout, { status: "running", endedAt: undefined,
        resume: { heartbeatAt: Date.now() } as Run["resume"] });
      const sub = run("sub_1", "sub_conv", {
        status: "running", endedAt: undefined, parentRunId: starter.id, parentStepId: step.id,
        rootConversationId: scout, title: "Tidy the draft notes",
      });
      await c.store.saveRun(starter);
      let reads = 0, refuse: (() => void) | undefined, finish: (() => void) | undefined;
      const saved = c.store.getRun.bind(c.store);
      vi.spyOn(c.store, "getRun").mockImplementation(async (id) => {
        if (id !== starter.id) return saved(id);
        if (++reads === 1) return new Promise<never>((_, reject) => { refuse = () => reject(new Error("Temporary read failure")); });
        await new Promise<void>((resolve) => { finish = resolve; });
        return saved(id);
      });
      const load = vi.spyOn(c, "loadRun");
      const invoke = vi.spyOn(mini, "invoke");
      const stop = vi.spyOn(c, "requestStop");
      const Host = () => { useCtl(c); return <SubagentCard step={step} sub={sub} c={c} />; };
      await act(() => render(<Host />, env.root));
      await vi.waitFor(() => expect(reads).toBe(1));
      const first = load.mock.results[0];
      if (!refuse || first?.type !== "return") throw new Error("Expected the original read to be pending");
      await act(async () => { refuse?.(); await first.value; });
      expect(one(".sub-state")?.textContent).toBe("Status unconfirmed");
      expect(one(".sub-lost")).toBeNull();
      expect(text(".sub-card button")).toContain("See steps");
      expect(text(".sub-card button")).not.toContain("Stop");

      const retry = all(".sub-card button").find((button) => button.textContent?.trim() === "Retry status");
      if (!retry) throw new Error("Missing Retry status");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(reads).toBe(2));
      expect(one(".sub-state")?.textContent).toBe("Checking status…");
      await act(() => { finish?.(); });
      await vi.waitFor(() => expect(one(".sub-state")?.textContent).toBe("Working"));
      expect(text(".sub-card button")).toContain("Stop");
      expect(text(".sub-card button")).not.toContain("Retry status");
      expect(load.mock.calls).toEqual([[starter.id], [starter.id]]);
      expect(invoke).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
    });

    it("says a piece is lost when the run that started it ended and it never reported back", async () => {
      await card({ status: "done" });
      expect(one(".sub-card")?.textContent).not.toContain("Working");
      expect(one(".sub-card")?.textContent).toContain("Lost");
      expect(one(".sub-card .sub-lost")?.textContent).toBe("The run that started it ended before it reported back.");
      expect(text(".sub-card button")).not.toContain("Stop");
      expect(text(".sub-card button")).toContain("See steps");
    });
  });

  describe("the way back from an opened piece", () => {
    async function page(c: Controller, r: Run) {
      await c.store.saveRun(r);
      await act(() => render(<RunView c={c} runId={r.id} />, env.root));
      await settle();
      await settle();
    }
    const click = async (el: HTMLElement | null) => { if (!el) throw new Error("Nothing to click"); await act(async () => { el.click(); }); };

    it("a run handed over by a bot leads back to that bot's chat, under its avatar", async () => {
      const { c, scout, relay, opened } = await setup();
      await page(c, handed("run_h", relay, scout));
      const back = one("button.run-started");
      expect(back?.textContent).toBe("Handed over by Scout");
      expect(back?.querySelector(".mini-bot")).not.toBeNull();
      await click(back);
      expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
    });

    it("a sub-task's run says which bot started it and leads back to that bot's chat", async () => {
      const { c, scout, opened } = await setup();
      await page(c, run("sub_1", "sub_conv", { parentRunId: "r1", parentStepId: "st1", rootConversationId: scout }));
      const back = one("button.run-started");
      expect(back?.textContent).toBe("Started by Scout");
      expect(back?.querySelector(".mini-bot")).not.toBeNull();
      await click(back);
      expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
    });

    it("Open chat on a sub-task's run opens the chat it belongs to, not the sub-task's own", async () => {
      const { c, scout, opened } = await setup();
      await page(c, run("sub_1", "sub_conv", { parentRunId: "r1", rootConversationId: scout }));
      await click(all("button").find((b) => b.textContent?.trim() === "Open chat") ?? null);
      expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
    });

    it("a sub-task of a plain chat's run leads back to the run that started it", async () => {
      const { c, opened } = await setup();
      await c.store.saveConversation({ id: "conv_plain", title: "Notes", createdAt: 1, updatedAt: 1, items: [], history: [] } as never);
      await page(c, run("sub_2", "sub_conv2", { parentRunId: "r9", rootConversationId: "conv_plain" }));
      const back = one("button.run-started");
      expect(back?.textContent).toBe("Started by another run");
      expect(back?.querySelector(".mini-bot")).toBeNull();
      await click(back);
      expect(opened).toEqual([{ view: "run", params: { runId: "r9" }, slot: "pane" }]);
    });

    it("an ordinary run has no way back to offer", async () => {
      const { c, scout } = await setup();
      await page(c, run("run_1", scout));
      expect(one("button.run-started")).toBeNull();
      expect(one(".run-started")?.textContent).toBe("Asked by you");
    });
  });
});
