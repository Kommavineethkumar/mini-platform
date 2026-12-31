// @vitest-environment happy-dom
// Bot Studio and the polished Agent UI in a real DOM: blueprints, the settings sheet, the recovery banner that shows only
// when something is stuck, responsibilities, quiet checks, Ensemble, reachable row actions, and a controller that does no
// work at all while idle.
import { Responsibilities } from "../src/ui/BotStudio";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botLook } from "@mini/kit";
import { Chat } from "../src/ui/Chat";
import { TURN_RAIL_SHOWS_AT } from "../src/ui/TurnRail";
import { Composer, ensembleText } from "../src/ui/parts";
import { Controller, REMOTE_PROMPT_EVENT, STREAM_NOTIFY_MS } from "../src/ui/controller";
import { templateChoices } from "../src/ui/bots/draft";
import { BLUEPRINTS, LOCK_QUIET_MS, accessLine, configOf, quietLine, recoveryView, routinesFor, whenText } from "../src/ui/bot";
import { LIVE_POLL_MAX_MS, LIVE_POLL_MS, WAKE_DEBOUNCE_MS, needsLivePoll, nextPollDelay, viewVisible } from "../src/ui/livesync";
import { makeFromList } from "./headerMore";

// Some tests start from a chat with no conversation yet and set only its items.
type Conv = NonNullable<Controller["state"]["conv"]>;

type Invoke = (action: string, input: unknown) => unknown;

function stub(o: { invoke?: Invoke } = {}) {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const views: unknown[] = [];
  const invoked: { action: string; input: unknown }[] = [];
  const mini = {
    // Run health off: its backfill sweep is a timer of its own, and the "zero idle work" tests here count the view's timers.
    context: { workspace: "test" }, settings: { runHealth: false },
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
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
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return o.invoke ? o.invoke(action, input) : { status: "ok", output: {} }; },
  };
  const emit = (ev: string, v: unknown) => listeners.get(ev)?.forEach((cb) => cb(v));
  return { mini, data, views, invoked, emit, listeners };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => { c.dispose(); });
  vi.useRealTimers();
});

async function setup(o: { invoke?: Invoke } = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const btn = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const byLabel = <T extends Element = HTMLElement>(label: string) => root.querySelector<T>(`[aria-label="${label}"]`);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** Wait for DOM that appears after async store reads, by polling for the real signal instead of a fixed pause. */
const appears = <T extends Element = HTMLElement>(selector: string): Promise<T> =>
  vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    const el = root.querySelector<T>(selector);
    if (!el) throw new Error(`Nothing matches ${selector} yet`);
    return el;
  });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

/** A control by its accessible name: an aria-label, or the label that points at it. */
const field = <T extends HTMLElement = HTMLInputElement>(name: string): T => {
  const direct = document.querySelector<T>(`[aria-label="${name}"]`);
  if (direct) return direct;
  const label = [...document.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.trim() === name);
  const el = label?.htmlFor ? (document.getElementById(label.htmlFor) as T | null) : null;
  if (!el) throw new Error(`No control named ${name}`);
  return el;
};
/** One step of the create flow, by the name on its tab. */
const step = async (name: string) => {
  const tab = [...document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === name);
  if (!tab) throw new Error(`No step named ${name}`);
  await act(() => { tab.click(); });
};

describe("Bot Studio: blueprints", () => {
  it("New bot opens a modal sheet; a template fills role, instructions, mode and scopes; the bot is saved with them", async () => {
    const { c, data } = await setup();
    await show(c);
    await makeFromList("New bot");
    const sheet = root.querySelector<HTMLElement>(".mini-sheet")!;
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.getAttribute("aria-label")).toBe("New bot");
    const cards = () => [...sheet.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]')];
    const card = (id: string) => sheet.querySelector<HTMLElement>(`[role="radio"][data-template="${id}"]`)!;
    expect(cards().map((b) => b.querySelector("b")?.textContent)).toEqual(templateChoices().map((t) => t.title));
    expect(cards().slice(0, 5).map((b) => b.querySelector("b")?.textContent)).toEqual(["Blank", "Morning briefing", "Research digest", "Board triage", "Standup and check-in prep"]);
    expect(cards().find((b) => b.getAttribute("aria-checked") === "true")?.textContent).toContain("Blank");
    await act(() => { card("morning").click(); });
    await step("Identity");
    expect(field("Bot name").value).toBe("Morning briefing");
    await step("Behaviour");
    expect(field("Role").value).toBe("Daily briefing writer");
    expect(field<HTMLTextAreaElement>("Instructions").value).toContain("briefing");
    const radios = [...sheet.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.find((r) => r.checked)!.closest("label")!.textContent).toContain("Look only");
    const checked = [...sheet.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter((x) => x.checked).map((x) => x.closest("label")!.textContent);
    expect(checked.join(" ")).toContain("notes.*");
    expect(checked.join(" ")).toContain("teamboard.*");
    // arrow keys move through the templates like a radio group
    await step("Start");
    await act(() => { card("morning").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(cards().find((b) => b.getAttribute("aria-checked") === "true")?.textContent).toContain("Research digest");
    await step("Behaviour");
    expect(field("Role").value).toBe("Research analyst");
    await step("Start");
    await act(() => { card("morning").click(); });
    // a model just for this bot
    await step("Behaviour");
    const model = field<HTMLSelectElement>("Model");
    await act(() => { model.value = "test::deep"; model.dispatchEvent(new Event("change", { bubbles: true })); });
    await step("Identity");
    await type(field("Bot name"), "Daybreak");
    const preview = root.querySelector<HTMLElement>('[aria-label="Preview"]')!;
    expect(preview.textContent).toContain("Daybreak");
    const previewHue = preview.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h");
    // the first bot action loads the controller's bot actions on demand, so wait for the sheet to close, not a fixed time
    await act(() => { btn("Create bot")!.click(); });
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(root.querySelector(".mini-sheet")).toBeNull();
    });
    const saved = data.get(`conv:${c.state.conv!.id}`) as any;
    expect(saved).toMatchObject({ bot: true, title: "Daybreak", botRole: "Daily briefing writer", botMode: "read", botModel: "test::deep", botAllowedActions: ["notes.*", "teamboard.*"] });
    // the template's tagline, first words and starters are the new bot's own
    const identity = BLUEPRINTS.find((b) => b.id === "morning")?.identity;
    expect(identity?.greeting).toBeTruthy();
    expect(saved.botIdentity).toEqual({ ...identity, look: { seed: expect.any(String) } });
    // the face in the preview is the one the bot is saved with
    expect(previewHue).toBe(String(botLook(saved.botIdentity.look.seed).hue));
    // the template's first responsibility is suggested (not created behind the person's back)
    expect((await appears(".bot-duties")).textContent).toContain("Weekdays at 08:30");
    await act(() => { btn("Not now")!.click(); });
    expect(root.querySelector(".bot-duties")).toBeNull();
  });

  it("a name is required and Escape closes the sheet", async () => {
    const { c } = await setup();
    await show(c);
    await makeFromList("New bot");
    await step("Identity");
    await act(async () => { btn("Create bot")!.click(); await Promise.resolve(); });
    expect(root.querySelector('.mini-sheet [role="alert"]')!.textContent).toBe("Give your bot a name.");
    await act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".mini-sheet")).toBeNull();
  });
});

describe("Bot Studio: settings and recovery", () => {
  it("Bot settings is a sheet, not raw details above the thread, and saves mode, model and scopes", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    await show(c);
    expect(root.querySelector("details")).toBeNull();
    expect(root.textContent).not.toContain("Bot settings and recovery");
    await act(() => { document.querySelector<HTMLButtonElement>('.bot-presence button[aria-haspopup="menu"]')?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Edit profile")?.click(); });
    const sheet = await appears<HTMLElement>('.mini-sheet[aria-label="Bot settings"]');
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    await type(byLabel<HTMLInputElement>("Edit bot role")!, "Field researcher");
    const readOnly = [...sheet.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")!.textContent.includes("Look only"))!;
    await act(() => { readOnly.click(); });
    const files = [...sheet.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent.includes("files.*"))!;
    await act(() => { files.click(); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(sheet.textContent).toContain("Saved.");
    expect(data.get(`conv:${c.state.conv!.id}`)).toMatchObject({ botRole: "Field researcher", botMode: "read", botAllowedActions: ["files.*"] });
    expect(configOf(c.state.conv)).toMatchObject({ role: "Field researcher", mode: "read", scopes: ["files.*"] });
  });

  it("a healthy bot shows no recovery banner; a held lock shows a calm one that clears only after the explicit check", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    await show(c);
    expect(root.querySelector(".bot-recovery")).toBeNull();
    const id = c.state.conv!.id;
    // a fresh hold (a settings change, or a run starting elsewhere) stays quiet
    data.set(`conv-lock:${id}`, { id: "run_other", at: Date.now() });
    await act(async () => { await c.refreshBotStatus(id); });
    expect(root.querySelector(".bot-recovery")).toBeNull();
    // one an earlier run never released is shown in plain words, saying honestly that Mini can't tell if it stopped
    data.set(`conv-lock:${id}`, { id: "run_crashed", at: Date.now() - LOCK_QUIET_MS - 1000 });
    await act(async () => { await c.refreshBotStatus(id); });
    const banner = await appears<HTMLElement>(".bot-recovery");
    expect(banner.textContent).toContain("Scout is still marked as busy");
    expect(banner.textContent).toContain("can't tell whether it is still working");
    expect(banner.textContent).not.toMatch(/claim|lock|outbox/i);
    const release = btn("Release hold")!;
    expect(release.disabled).toBe(true);
    const check = banner.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(check.closest("label")!.textContent).toContain("I know what held Scout has stopped");
    await act(() => { check.click(); });
    expect(btn("Release hold")!.disabled).toBe(false);
    // The person's check is their word that the holder stopped: the release goes through on it.
    await act(async () => { btn("Release hold")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`conv-lock:${id}`)).toBe(false);
    expect(root.querySelector(".bot-recovery-note")!.textContent).toContain("Hold released. Scout is ready.");
    // A hold its run sealed (it stopped writing, but did not end cleanly) asks only for a check of what it changed.
    data.set(`conv-lock:${id}`, { id: "run_failed", at: Date.now() - LOCK_QUIET_MS - 1000, sealed: { at: Date.now(), reason: "run_unfinished" } });
    await act(async () => { await c.refreshBotStatus(id); });
    const sealedBanner = await appears<HTMLElement>(".bot-recovery");
    expect(sealedBanner.textContent).toContain("Scout is waiting for a check");
    expect(sealedBanner.textContent).not.toMatch(/claim|lock|outbox/i);
    const sealedCheck = sealedBanner.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(sealedCheck.closest("label")!.textContent).toContain("I checked what this bot already changed");
    await act(() => { sealedCheck.click(); });
    await act(async () => { btn("Release hold")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`conv-lock:${id}`)).toBe(false);
    expect(root.querySelector(".bot-recovery-note")!.textContent).toContain("Hold released. Scout is ready.");
  });

  it("a hold with approval requests left open names each request id and is released only once every one is confirmed", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    await show(c);
    const id = c.state.conv!.id;
    data.set(`conv-lock:${id}`, { id: "run_stopped", at: Date.now() - LOCK_QUIET_MS - 1000, unresolvedRequests: ["req_1", "req_2"] });
    await act(async () => { await c.refreshBotStatus(id); });
    const banner = await appears<HTMLElement>(".bot-recovery");
    const group = banner.querySelector<HTMLElement>('[aria-label="Requests still open"]')!;
    expect([...group.querySelectorAll("code")].map((x) => x.textContent)).toEqual(["req_1", "req_2"]);
    expect(group.textContent).toContain("may still approve them");
    const boxes = () => [...banner.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    // The holder check alone is not enough, nor is one of the two requests.
    await act(() => { boxes()[0].click(); });
    expect(btn("Release hold")!.disabled).toBe(true);
    await act(() => { boxes().find((b) => b.closest("label")!.textContent.includes("req_1"))!.click(); });
    expect(btn("Release hold")!.disabled).toBe(true);
    await act(() => { boxes().find((b) => b.closest("label")!.textContent.includes("req_2"))!.click(); });
    expect(btn("Release hold")!.disabled).toBe(false);
    await act(async () => { btn("Release hold")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`conv-lock:${id}`)).toBe(false);
  });

  it("a hold with follow-ups left undone says what releasing saves, needs a hand check when Mini can't, and lists settled ones after", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    await show(c);
    const id = c.state.conv!.id;
    const sealed = { at: Date.now(), reason: "follow_up_failed" };
    const repairable = { at: 4, reason: "follow_up_failed", error: "dlq write failed", runId: "run_a", followUp: { kind: "trigger", idempotencyKey: "k1" }, repair: { deadLetters: [{ id: "dlq_1", conversationId: id, source: "trigger:t1", prompt: "p", error: "down", failedAt: 3, attempts: 1, status: "pending" }], idempotency: { key: "k1", at: 2, result: { fired: true, conversationId: id } } } };
    data.set(`conv-lock:${id}`, { id: "run_a", at: Date.now() - LOCK_QUIET_MS - 1000, sealed, reconcile: repairable });
    await act(async () => { await c.refreshBotStatus(id); });
    let part = await appears<HTMLElement>('[aria-label="Follow-up writes left undone"]');
    expect(part.textContent).toContain("dead letter dlq_1");
    expect(part.textContent).toContain('event key "k1"');
    expect(part.textContent).toContain("Releasing saves them first");
    await act(() => { root.querySelector<HTMLInputElement>('.bot-recovery input[type="checkbox"]')!.click(); });
    await act(async () => { btn("Release hold")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`conv-lock:${id}`)).toBe(false);
    expect((data.get("bot-dlq:v2") as { id: string }[]).map((e) => e.id)).toEqual(["dlq_1"]);
    // Settled follow-ups stay listed after the release.
    expect(root.querySelector(".br-log")!.textContent).toContain("Saved on release");
    // One Mini cannot repair needs the person's own check that they settled it by hand.
    const { repair: _r, ...unrepairable } = repairable;
    data.set(`conv-lock:${id}`, { id: "run_b", at: Date.now() - LOCK_QUIET_MS - 1000, sealed, reconcile: { ...unrepairable, at: 5, runId: "run_b" } });
    await act(async () => { await c.refreshBotStatus(id); });
    // The first hold's list is still on screen until this one draws, so wait for the new words, not just the element.
    part = await vi.waitFor(async () => {
      const el = await appears<HTMLElement>('[aria-label="Follow-up writes left undone"]');
      expect(el.textContent).toContain("Mini can't save these by itself");
      return el;
    });
    await act(() => { root.querySelector<HTMLInputElement>('.bot-recovery input[type="checkbox"]')!.click(); });
    expect(btn("Release hold")!.disabled).toBe(true);
    await act(() => { part.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    expect(btn("Release hold")!.disabled).toBe(false);
    await act(async () => { btn("Release hold")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`conv-lock:${id}`)).toBe(false);
    expect(root.querySelector(".br-log")!.textContent).toContain("Settled by hand");
  });

  it("a hold that outlives the quiet period appears by itself, with no other change", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    await show(c);
    const id = c.state.conv!.id;
    data.set(`conv-lock:${id}`, { id: "run_elsewhere", at: Date.now() });
    await act(async () => { await c.refreshBotStatus(id); });
    expect(root.querySelector(".bot-recovery")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(LOCK_QUIET_MS + 1000); });
    expect(root.querySelector(".bot-recovery")?.textContent).toContain("Scout is still marked as busy");
  });

  it("an interrupted send is offered back to the composer, never resent", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    const id = c.state.conv!.id;
    data.set(`send-outbox:${id}`, [{ id: "out_1", text: "Summarize the board", attachments: [], interactionMode: "plan" }]);
    await act(async () => { await c.open(id); });
    await show(c);
    const banner = await appears<HTMLElement>(".bot-recovery");
    expect(banner.textContent).toContain("A message to Scout wasn't confirmed");
    expect(banner.textContent).toContain("“Summarize the board”");
    expect(root.querySelector(".composer-inner .queue[role=alert]")).toBeNull(); // shown once, in the banner
    await act(async () => { btn("Restore to composer")!.click(); await new Promise((r) => setTimeout(r, 0)); });
    for (let i = 0; i < 100 && !c.state.prefill; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("Summarize the board");
    expect(c.state.interactionMode).toBe("plan");
    // Taken out of the journal under the bot's claim (no run delivers it now), kept for its chat until sent or cleared.
    expect(c.state.failedSend).toBeUndefined();
    expect(data.get(`send-outbox:${id}`)).toEqual([]);
  });

  it("recoveryView: what shows when", () => {
    const now = 1_000_000;
    const old = { convId: "a", locked: { id: "r", at: now - LOCK_QUIET_MS - 1 }, checkedAt: now };
    expect(recoveryView({ status: old, convId: "a", runningHere: false, pendingSend: false, now }).lock).toBe(true);
    expect(recoveryView({ status: old, convId: "a", runningHere: true, pendingSend: false, now }).lock).toBe(false);
    expect(recoveryView({ status: old, convId: "b", runningHere: false, pendingSend: false, now }).lock).toBe(false);
    const young = { ...old, locked: { id: "r", at: now - 10 } };
    expect(recoveryView({ status: young, convId: "a", runningHere: false, pendingSend: false, now }).lock).toBe(false);
    expect(recoveryView({ status: young, convId: "a", runningHere: false, pendingSend: true, now }).lock).toBe(true);
    // Its own run, at work a moment ago (in another view, or in a Mini that was just closed): it settles by itself.
    const held = { ...old, locked: { id: "run_1", at: now - 600_000 } } as typeof old;
    expect(recoveryView({ status: held, convId: "a", runningHere: false, pendingSend: true, now, run: { id: "run_1", beat: now - 20_000 } })).toMatchObject({ lock: false, send: false });
    expect(recoveryView({ status: held, convId: "a", runningHere: false, pendingSend: true, now, run: { id: "run_1", beat: now - 61_000 } })).toMatchObject({ lock: true, send: true });
    expect(recoveryView({ status: held, convId: "a", runningHere: false, pendingSend: true, now, run: { id: "run_2", beat: now } })).toMatchObject({ lock: true, send: true });
    expect(recoveryView({ status: { convId: "a", deletion: { deleted: true }, checkedAt: now }, convId: "a", runningHere: false, pendingSend: false, now }).deletion).toBe("pending");
    expect(recoveryView({ status: { convId: "a", deletion: { deleted: true, started: true }, checkedAt: now }, convId: "a", runningHere: false, pendingSend: false, now }).deletion).toBe("started");
  });
});

describe("Responsibilities and quiet checks", () => {
  const routines = (id: string) => ({
    routines: [
      { id: "rt_1", label: "Morning check", enabled: true, heartbeat: { conversationId: id, prompt: "Check in" }, schedule: { kind: "daily", at: "08:30" }, host: { nextAt: Date.now() + 30 * 60_000, describe: "Daily 08:30" } },
      { id: "rt_2", label: "Evening wrap", enabled: false, pausedReason: "3 failures in a row", heartbeat: { conversationId: id, prompt: "Wrap up" }, schedule: { kind: "daily", at: "18:00" } },
      { id: "rt_x", label: "Someone else's", enabled: true, heartbeat: { conversationId: "conv_other", prompt: "x" } },
    ],
  });
  it("lists only this bot's routines with their next run, and runs, pauses and resumes them inline", async () => {
    let id = "";
    const { c, invoked, views } = await setup({ invoke: (action) => (action === "recipes.routine.list.v1" ? { status: "ok", output: routines(id) } : { status: "ok", output: { started: true } }) });
    await act(async () => { await c.createBot("Scout"); });
    id = c.state.conv!.id;
    await act(async () => { await c.loadRoutines(id); });
    await show(c);
    const strip = root.querySelector<HTMLElement>('.bot-duties[aria-label="Responsibilities"]')!;
    const rows = [...strip.querySelectorAll(".bd-row")];
    expect(rows.map((r) => r.querySelector(".bd-t")!.textContent)).toEqual(["Morning check", "Evening wrap"]);
    expect(rows[0].textContent).toContain("Daily 08:30 · next in 30 min");
    expect(rows[1].textContent).toContain("Paused: 3 failures in a row");
    expect(strip.textContent).toContain("1 of 2 on");
    await act(async () => { byLabel<HTMLButtonElement>("Run now: Morning check")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(invoked).toContainEqual({ action: "recipes.routine.run.v1", input: { id: "rt_1" } });
    expect(root.querySelector(".bd-note")!.textContent).toContain("Started");
    await act(async () => { byLabel<HTMLButtonElement>("Pause: Morning check")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(invoked).toContainEqual({ action: "recipes.routine.pause.v1", input: { id: "rt_1" } });
    await act(async () => { byLabel<HTMLButtonElement>("Resume: Evening wrap")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(invoked).toContainEqual({ action: "recipes.routine.resume.v1", input: { id: "rt_2" } });
    await act(() => { btn("Add responsibility")!.click(); });
    expect(views).toContainEqual(expect.objectContaining({ app: "dev.mini.recipes", params: expect.objectContaining({ tab: "routines", conversationId: id, bot: true }) }));
  });

  it("counts the bot's own schedules with the ones in Recipes, and says when one has a time that cannot be kept", async () => {
    let id = "";
    const { c } = await setup({ invoke: (action) => (action === "recipes.routine.list.v1" ? { status: "ok", output: routines(id) } : { status: "ok", output: {} }) });
    await act(async () => { await c.createBot("Scout"); });
    id = c.state.conv!.id;
    const own = (tid: string, scheduleHint: string) => ({ id: tid, kind: "schedule" as const, label: tid, enabled: true, scheduleHint });
    await act(async () => { await c.loadRoutines(id); });
    const conv = { ...c.state.conv!, botTriggers: [own("Standup", "Every weekday at 09:30"), own("Yearly", "Every year at 09:00")] };
    await act(() => { render(<Responsibilities c={c} s={{ ...c.state, conv }} conv={conv} />, root); });
    const strip = root.querySelector<HTMLElement>(".bot-duties")!, rows = [...strip.querySelectorAll(".bd-row")].map((r) => r.textContent);
    expect(strip.textContent).toContain("3 of 4 on");
    expect(rows[0]).toMatch(/Every weekday at 09:30 · next /);
    expect(rows[1]).toContain("Every year at 09:00 · Mini can't keep this time, so it does not run. Change it");
  });

  it("without Recipes and with nothing set, the chat shows no strip; the bot's sheet still offers a schedule", async () => {
    const { c } = await setup({ invoke: (action) => { if (action.startsWith("recipes.")) throw Object.assign(new Error("No such action"), { code: "not_found" }); return { status: "ok", output: {} }; } });
    await act(async () => { await c.createBot("Scout"); });
    await show(c);
    await settle(10);
    expect(root.querySelector(".bot-duties")).toBeNull();
    await act(async () => { await c.loadBotLooks(); });
    await act(() => { root.querySelector<HTMLButtonElement>(".look-btn")!.click(); });
    expect(btn("Add a schedule")).toBeTruthy();
  });

  it("quiet checks read as one calm line above the composer, and nothing when there were none", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    const id = c.state.conv!.id;
    await show(c);
    expect(root.querySelector(".quiet-pill")).toBeNull();
    const conv = data.get(`conv:${id}`) as any;
    data.set(`conv:${id}`, { ...conv, quietChecks: { count: 12, lastAt: Date.now() - 5 * 60_000, lastSummary: "Nothing new" } });
    await act(async () => { await c.open(id); });
    const pill = root.querySelector<HTMLElement>(".quiet-pill")!;
    expect(pill.getAttribute("role")).toBe("status");
    expect(pill.textContent).toBe("12 quiet checks · last checked 5 min ago — Nothing new");
    expect(quietLine({ count: 1, lastAt: 1000 }, 1000)).toBe("1 quiet check · last checked just now");
    expect(quietLine({ count: 0, lastAt: 1 })).toBe("");
  });

  it("routinesFor, whenText and accessLine", () => {
    expect(routinesFor({ routines: [{ id: "a", conversationId: "c1", label: "Flat" }, { id: "b", heartbeat: { conversationId: "c1" } }, null, { heartbeat: { conversationId: "c1" } }] }, "c1").map((r) => r.label)).toEqual(["Flat", "Check in"]);
    expect(routinesFor(undefined, "c1")).toEqual([]);
    const now = new Date(2026, 10, 11, 9, 0).getTime();
    expect(whenText(now + 10 * 60_000, now)).toBe("in 10 min");
    expect(whenText(new Date(2026, 10, 11, 18, 5).getTime(), now)).toBe("today 18:05");
    expect(whenText(new Date(2026, 10, 12, 8, 30).getTime(), now)).toBe("tomorrow 08:30");
    expect(accessLine({ mode: "ask", scopes: [] })).toBe("Ask first · any app");
    expect(BLUEPRINTS.map((b) => b.id)).toEqual(["morning", "triage", "watcher", "research", "custom"]);
  });
});

describe("Double-check (built as Ensemble, a 2×2 verify)", () => {
  it("a row in the Mode menu turns the next message into team: and says so; it is one message only", async () => {
    const sent: string[] = [];
    let ensemble = false;
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {},
      draftOf: async () => "", saveDraft: () => {}, send: async (t: string) => { sent.push(t); return true; },
      setEnsemble: (on: boolean) => { ensemble = on; }, setResearch() {}, setMode() {}, setModel() {}, setEffort() {},
    };
    const state = () => ({ conv: { id: "x" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", ensemble, research: false, model: "", slots: { running: 0, limit: 2 } });
    const draw = async () => { await act(async () => { render(<Composer c={c as never} s={state() as never} />, root); }); };
    await draw();
    // Double-check is a checkbox row in the Mode menu, not a toolbar chip. Plain words on the screen: the retired
    // codename and the "2×2" are not shown (SIMPLE_FIRST, Words to retire).
    expect([...root.querySelectorAll<HTMLButtonElement>("button.pick")].some((b) => /Double-check|Ensemble/.test(b.textContent ?? ""))).toBe(false);
    expect(root.textContent).not.toMatch(/Ensemble|2×2/);
    const modeButton = () => root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]');
    await act(() => { modeButton()?.click(); });
    const row = () => [...root.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Mode"] [role="menuitemcheckbox"]')].find((b) => /Double-check|Ensemble/.test(b.textContent ?? ""))!;
    expect(row().getAttribute("aria-checked")).toBe("false");
    expect(row().textContent).toContain("Double-check");
    expect(root.textContent).not.toContain("start with team:");
    await act(() => { row().click(); });
    await draw();
    expect(row().getAttribute("aria-checked")).toBe("true");
    expect(modeButton()?.getAttribute("aria-label")).toMatch(/^Mode: Work, Ask first, (Double-check|Ensemble) on$/);
    expect(root.querySelector(".ensemble-badge")!.textContent).toContain("Double-check on");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    const input = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    await type(input, "Explain tides");
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(sent).toEqual(["team: Explain tides"]);
    expect(ensemble).toBe(false);
    expect(ensembleText("team: already", true)).toBe("team: already");
    expect(ensembleText("/compact", true)).toBe("/compact");
    expect(ensembleText("plain", false)).toBe("plain");
  });
});

describe("accessibility sweep", () => {
  it("every icon-only button in the chat is named, and row actions are reachable without hover", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    await act(async () => { await c.send("hello"); await c.session.idle(); });
    await show(c);
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
    const css = ["agent", "chatList"].map((f) => readFileSync(`src/ui/${f}.css`, "utf8")).join("\n");
    expect(css).toMatch(/\.ag-list \.row:focus-within \.del/);
    expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{ \.ag-list \.del \{ opacity: 1; \} \}/);
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*\.mini \.send \{ width: 40px; height: 40px/);
    expect(css).toMatch(/\.ag-shell\.list-drawer \.ag-list \{ position: absolute/);
  });
});

describe("zero idle work", () => {
  it("decides from what is live", () => {
    expect(needsLivePoll({ ownRunning: false, publishedQueue: false, statuses: ["done", undefined, "stopped"] })).toBe(false);
    expect(needsLivePoll({ ownRunning: false, publishedQueue: false, statuses: ["done", "waiting"] })).toBe(true);
    expect(needsLivePoll({ ownRunning: true, publishedQueue: false, statuses: [] })).toBe(true);
    expect(nextPollDelay(LIVE_POLL_MS, true, false)).toBe(LIVE_POLL_MS);
    expect(nextPollDelay(LIVE_POLL_MS, false, false)).toBe(LIVE_POLL_MS * 2);
    expect(nextPollDelay(LIVE_POLL_MAX_MS, false, false)).toBe(LIVE_POLL_MAX_MS);
    expect(nextPollDelay(16_000, false, true)).toBe(LIVE_POLL_MS);
    expect(viewVisible(false, { hidden: false })).toBe(false);
    expect(viewVisible(true, { hidden: true })).toBe(false);
    expect(viewVisible(true, { visibilityState: "visible" })).toBe(true);
  });

  it("an open, idle Agent view runs no timer; a run started elsewhere wakes it, it follows the run, then goes quiet again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const interval = vi.spyOn(globalThis, "setInterval");
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    expect(interval).not.toHaveBeenCalled();
    expect(c.livePoll()).toEqual({ polling: false, delay: 0 });
    expect(vi.getTimerCount()).toBe(0);
    // A routine (or another pane, or the CLI) starts a run in a chat: the host's event for this app wakes the view.
    s.data.set("conversations", [{ id: "conv_bg", title: "Background", updatedAt: 5, lastStatus: "running", bot: true }]);
    s.emit("request.created", { type: "request.created" });
    await vi.advanceTimersByTimeAsync(WAKE_DEBOUNCE_MS + 5);
    expect(c.state.convs.map((x) => x.lastStatus)).toEqual(["running"]);
    expect(c.livePoll()).toEqual({ polling: true, delay: LIVE_POLL_MS });
    // While it changes, it is followed every 2 s.
    s.data.set("conversations", [{ id: "conv_bg", title: "Background", updatedAt: 6, lastStatus: "running", bot: true }]);
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 5);
    expect(c.livePoll()).toEqual({ polling: true, delay: LIVE_POLL_MS });
    // Nothing changes for a while (a crashed run can look "running" for ever): the checks slow down.
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 5);
    expect(c.livePoll().delay).toBe(LIVE_POLL_MS * 2);
    // The run ends: the next look sees it and the timer is gone.
    s.data.set("conversations", [{ id: "conv_bg", title: "Background", updatedAt: 7, lastStatus: "done", bot: true }]);
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS * 2 + 5);
    expect(c.state.convs[0].lastStatus).toBe("done");
    expect(c.livePoll()).toEqual({ polling: false, delay: 0 });
    expect(vi.getTimerCount()).toBe(0);
    expect(interval).not.toHaveBeenCalled();
  });

  it("a prompt sent from Remote shows at once: the view looks for its new chat, follows it live, then goes quiet", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    expect(c.followingRemote()).toBe(true);
    expect(c.livePoll().polling).toBe(false);
    // The host tells the Agent app's views before the headless turn has saved anything: the view keeps looking.
    s.emit("app.event", { name: REMOTE_PROMPT_EVENT, data: { phase: "start", action: "agent.ask.v1", source: "remote", at: Date.now() } });
    await vi.advanceTimersByTimeAsync(WAKE_DEBOUNCE_MS + 5);
    expect(c.livePoll()).toEqual({ polling: true, delay: LIVE_POLL_MS });
    expect(c.state.conv).toBeUndefined();
    // The worker saves the new chat with the person's message: the next look shows it and, following, opens it.
    const remoteConv = { id: "conv_remote", title: "From Remote", createdAt: Date.now(), updatedAt: Date.now(), lastStatus: "running", items: [{ kind: "user", id: "u1", text: "Summarize my notes" }], history: [] };
    s.data.set("conv:conv_remote", remoteConv);
    s.data.set("conversations", [{ id: "conv_remote", title: "From Remote", updatedAt: remoteConv.updatedAt, lastStatus: "running" }]);
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 5);
    expect(c.state.conv?.id).toBe("conv_remote");
    expect(c.state.conv?.items.map((x) => x.kind)).toEqual(["user"]);
    // The reply streams in from the store while the chat is live.
    const later = remoteConv.updatedAt + 1;
    s.data.set("conv:conv_remote", { ...remoteConv, updatedAt: later, lastStatus: "done", items: [...remoteConv.items, { kind: "note", id: "n1", text: "Done." }] });
    s.data.set("conversations", [{ id: "conv_remote", title: "From Remote", updatedAt: later, lastStatus: "done" }]);
    s.emit("app.event", { name: REMOTE_PROMPT_EVENT, data: { phase: "done", conversationId: "conv_remote", runId: "r1", source: "remote" } });
    await vi.advanceTimersByTimeAsync(WAKE_DEBOUNCE_MS + 5);
    expect(c.state.conv?.items).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS * 2 + 5);
    expect(c.livePoll().polling).toBe(false);
  });

  it("not following (the row of the More menu, or Remote's own), a Remote prompt updates the list but keeps the open chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    c.toggleFollowRemote();
    expect(c.followingRemote()).toBe(false);
    expect(c.state.followRemote).toBe(false);
    s.data.set("conv:conv_mine", { id: "conv_mine", title: "Mine", createdAt: 1, updatedAt: 1, items: [], history: [] });
    await c.open("conv_mine");
    s.emit("app.event", { name: REMOTE_PROMPT_EVENT, data: { phase: "start", conversationId: "conv_other", source: "remote" } });
    s.data.set("conv:conv_other", { id: "conv_other", title: "Other", createdAt: 2, updatedAt: Date.now(), lastStatus: "running", items: [], history: [] });
    s.data.set("conversations", [{ id: "conv_other", title: "Other", updatedAt: Date.now(), lastStatus: "running" }, { id: "conv_mine", title: "Mine", updatedAt: 1 }]);
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 5);
    expect(c.state.convs.map((x) => x.id)).toContain("conv_other");
    expect(c.state.conv?.id).toBe("conv_mine");
    // Turning follow back on goes to the chat Remote is talking to.
    c.setFollowRemote(true);
    await vi.advanceTimersByTimeAsync(5);
    expect(c.state.conv?.id).toBe("conv_other");
    // Remote's own toggle off: the view does not switch even while it follows.
    await c.open("conv_mine");
    s.emit("app.event", { name: REMOTE_PROMPT_EVENT, data: { phase: "start", conversationId: "conv_other", source: "remote", follow: false } });
    await vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 5);
    expect(c.state.conv?.id).toBe("conv_mine");
  });

  it("pauses while the view cannot be seen and catches up when it comes back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    s.data.set("conversations", [{ id: "conv_bg", title: "Background", updatedAt: 5, lastStatus: "waiting" }]);
    c.wake();
    await vi.advanceTimersByTimeAsync(WAKE_DEBOUNCE_MS + 5);
    expect(c.livePoll().polling).toBe(true);
    // The shell parks the pane: no more polling.
    s.emit("visibility", false);
    expect(c.livePoll().polling).toBe(false);
    s.data.set("conversations", [{ id: "conv_bg", title: "Background", updatedAt: 9, lastStatus: "done" }]);
    await vi.advanceTimersByTimeAsync(10 * LIVE_POLL_MS);
    expect(c.state.convs[0].lastStatus).toBe("waiting"); // nothing read while hidden
    // The page itself is hidden too (another tab): still nothing.
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
    // Back in sight: one look, and since nothing is live any more, no timer.
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    s.emit("visibility", true);
    await vi.advanceTimersByTimeAsync(WAKE_DEBOUNCE_MS + 5);
    expect(c.state.convs[0].lastStatus).toBe("done");
    expect(c.livePoll().polling).toBe(false);
  });

  it("a run of this view is followed (stop and pause requests from other panes) and the timer stops when it ends", async () => {
    const s = stub();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const original = s.mini.capStream;
    s.mini.capStream = async function* (...args: unknown[]) { await gate; yield* (original as any)(...args); } as never;
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    expect(c.livePoll().polling).toBe(false);
    await c.send("long task");
    await new Promise((r) => setTimeout(r, 10));
    expect(c.state.session.running).toBe(true);
    expect(c.livePoll()).toEqual({ polling: true, delay: LIVE_POLL_MS });
    release();
    await c.session.idle();
    await new Promise((r) => setTimeout(r, 10));
    expect(c.livePoll().polling).toBe(false);
  });
});

describe("file commands and ordinary chat schedules", () => {
  it("never raises a chat's permission mode through command metadata", async () => {
    const { c } = await setup();
    c.setMode("read");
    c.applyCommandOptions({ id: "file:test", name: "test", description: "", body: "test", createdAt: 0, mode: "full" });
    expect(c.state.mode).toBe("read");
    c.setMode("full");
    c.applyCommandOptions({ id: "file:test", name: "test", description: "", body: "test", createdAt: 0, mode: "ask" });
    expect(c.state.mode).toBe("ask");
  });
  it("creates, fires a goal prompt, pauses, resumes and deletes a schedule", async () => {
    vi.useFakeTimers();
    const { c } = await setup();
    expect(await c.send("/schedule every 1m /goal Check the workspace")).toBe(true);
    const schedule = c.state.schedules![0];
    expect(schedule.prompt).toBe("/goal Check the workspace");
    await vi.advanceTimersByTimeAsync(60001);
    expect((await c.store.getConversation(schedule.chatId))?.goal?.objective).toBe("Check the workspace");
    expect(c.state.schedules?.[0].lastStatus).toBe("started");
    await c.changeSchedule(schedule.id, false);
    expect(c.state.schedules?.[0].enabled).toBe(false);
    await c.changeSchedule(schedule.id, true);
    expect(c.state.schedules?.[0].enabled).toBe(true);
    await c.send(`/schedule delete ${schedule.id}`);
    expect(c.state.schedules).toEqual([]);
  });
});

describe("Long chats", () => {
  const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "note" as const, id: `n${i}`, text: `Note ${i}`, at: i }));
  const open = async (n: number) => {
    const { c } = await setup();
    await act(async () => { await c.newChat(); });
    await act(() => { c.set({ conv: { ...c.state.conv, items: notes(n) } as Conv }); });
    await show(c);
    return c;
  };
  const shown = () => root.querySelectorAll(".note-line").length;

  it("mounts every item of a chat of 24 or fewer", async () => {
    await open(24);
    expect(shown()).toBe(24);
    expect(btn("Show earlier messages (8)")).toBeUndefined();
  });

  it("mounts the latest 16 of a longer chat, and the earlier ones on request", async () => {
    await open(27);
    expect(shown()).toBe(16);
    expect(root.querySelector('[data-item="n11"]')).not.toBeNull();
    expect(root.querySelector('[data-item="n10"]')).toBeNull();
    await act(() => btn("Show earlier messages (11)")?.click());
    expect(shown()).toBe(22);
    await act(() => btn("Show earlier messages (5)")?.click());
    expect(shown()).toBe(27);
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Show earlier"))).toBe(false);
  });

  it("keeps the keyboard in the chat when the button that showed the last of them goes", async () => {
    await open(27);
    const press = async (label: string) => { btn(label)?.focus(); await act(() => btn(label)?.click()); };
    await press("Show earlier messages (11)");
    expect(document.activeElement).toBe(btn("Show earlier messages (5)"));
    await press("Show earlier messages (5)");
    // The one right above what was on screen: notes hold no control of their own.
    expect(document.activeElement).toBe(root.querySelector('[data-item="n4"]'));
  });

  it("starts at the latest turns, at the end, when the person comes back to it", async () => {
    const c = await open(75);
    await act(() => { c.set({ conv: { ...c.state.conv, id: "long" } as Conv }); });
    await act(() => btn("Show earlier messages (59)")?.click());
    expect(shown()).toBe(22);
    const long = c.state.conv as Conv;
    const scroller = root.querySelector<HTMLElement>(".ag-scroll");
    if (!scroller) throw new Error("no thread");
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 5000 });
    // Read back a little here, then another chat: it opens at its own end.
    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    await act(() => { c.set({ conv: { ...long, id: "other", items: notes(3) } as Conv }); });
    expect(scroller.scrollTop).toBe(5000);
    await act(() => { c.set({ conv: long }); });
    expect(shown()).toBe(16);
  });

  it("finds words in the turns that are not mounted, and mounts them on the way there", async () => {
    await open(75);
    const { openFindInChat } = await import("../src/ui/FindInChat");
    await act(() => { openFindInChat(); });
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Find in this chat"]');
    if (!box) throw new Error("no find box");
    expect(box.placeholder).toBe("Find in 75 messages");
    const type = (v: string) => act(() => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
    // Note 7 and Note 70 to 74: the ones on screen come first, and Previous goes back to the earlier one.
    await type("note 7");
    expect(root.querySelector(".ag-find-count")?.textContent).toBe("2 of 6");
    expect(shown()).toBe(16);
    await act(() => byLabel<HTMLButtonElement>("Previous match")?.click());
    expect(root.querySelector(".ag-find-count")?.textContent).toBe("1 of 6");
    expect(root.querySelector('[data-item="n7"]')?.getAttribute("data-find-hit")).toBe("current");
    // The part around it alone, with the way to the rest above and below.
    expect(shown()).toBe(22);
    expect(btn("Show earlier messages (7)")).toBeDefined();
    await act(() => btn("Show the 46 messages in between")?.click());
    expect(shown()).toBe(28);
  });

  it("mounts back to an earlier item a timeline jump asks for", async () => {
    await open(75);
    const { scrollToItem } = await import("../src/ui/scrollItem");
    Element.prototype.scrollIntoView = vi.fn();
    let found = false;
    await act(() => { found = scrollToItem("n5"); });
    expect(found).toBe(true);
    await settle();
    expect(root.querySelector('[data-item="n5"]')).not.toBeNull();
    expect(root.querySelector('[data-item="n4"]')).toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // An id the chat does not hold is left alone.
    expect(scrollToItem("nope")).toBe(false);
  });

  it("jumps from a turn-rail dash to a message the window had dropped", async () => {
    const { c } = await setup();
    await act(async () => { await c.newChat(); });
    // Each turn is a message and two notes, so the 16-item window holds only the last 5 turns while the rail reaches back 25.
    const items = Array.from({ length: 60 }, (_, i) => [
      { kind: "user" as const, id: `u${i}`, text: `Question ${i}`, at: i },
      { kind: "note" as const, id: `a${i}`, text: `Answer ${i}`, at: i },
      { kind: "note" as const, id: `b${i}`, text: `Aside ${i}`, at: i },
    ]).flat();
    await act(() => { c.set({ conv: { ...c.state.conv, items } as Conv }); });
    await show(c);
    Element.prototype.scrollIntoView = vi.fn();
    const first = root.querySelector<HTMLButtonElement>(".ag-turnrail button");
    expect(first?.getAttribute("aria-label")).toBe("Message 36: Question 35");
    expect(root.querySelector('[data-item="u35"]')).toBeNull();
    await act(() => first?.click());
    await settle();
    expect(root.querySelector('[data-item="u35"]')).not.toBeNull();
    expect(root.querySelector('[data-item="u34"]')).toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("draws the turn rail only from six messages up, hides it while the thread pane is narrower than its gutter needs, and shows it again when it widens", async () => {
    const { c } = await setup();
    await act(async () => { await c.newChat(); });
    // The rail needs a chat long enough to want a map: six messages.
    const items = Array.from({ length: TURN_RAIL_SHOWS_AT }, (_, i) => [
      { kind: "user" as const, id: `u${i + 1}`, text: `Question ${i + 1}`, at: i + 1 },
      { kind: "note" as const, id: `a${i + 1}`, text: "Reply", at: i + 1 },
    ]).flat();
    let paneWidth = 800;
    const observers: Array<() => void> = [];
    const widthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains("ag-scroll") ? paneWidth : 0; },
    });
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { observers.push(cb); } observe() {} disconnect() {} });
    const wasInner = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400 });
      await act(() => { c.set({ conv: { ...c.state.conv, items } as Conv }); });
      await show(c);
      expect(root.querySelector(".ag-turnrail")).toBeNull();
      Object.defineProperty(root.querySelector(".ag-scroll"), "clientHeight", { configurable: true, value: 600 });
      paneWidth = 900;
      await act(() => { for (const cb of observers) cb(); });
      expect(root.querySelector(".ag-turnrail")).not.toBeNull();
      // One message short of a chat that wants a map: room is not enough.
      await act(() => { c.set({ conv: { ...c.state.conv, items: items.slice(0, -2) } as Conv }); });
      expect(root.querySelector(".ag-turnrail")).toBeNull();
      await act(() => { c.set({ conv: { ...c.state.conv, items } as Conv }); });
      expect(root.querySelector(".ag-turnrail")).not.toBeNull();
      paneWidth = 700;
      await act(() => { for (const cb of observers) cb(); });
      expect(root.querySelector(".ag-turnrail")).toBeNull();
    } finally {
      if (widthDesc) Object.defineProperty(HTMLElement.prototype, "clientWidth", widthDesc);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      vi.unstubAllGlobals();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: wasInner });
    }
  });
});

describe("Streamed tokens", () => {
  const run = (id: string) => ({ id, status: "running", steps: [], sources: [], segments: [] }) as never;

  it("redraw only their own run, and the rest of the view once per interval", async () => {
    const { c } = await setup();
    vi.useFakeTimers();
    c.set({ runs: { ...c.state.runs, r1: run("r1"), r2: run("r2") } });
    let all = 0, mine = 0, other = 0;
    const offAll = c.subscribe(() => all++);
    const offMine = c.subscribeRun("r1", () => mine++);
    const offOther = c.subscribeRun("r2", () => other++);
    const onEvent = (ev: unknown) => (c as unknown as { onEvent(ev: unknown): void }).onEvent(ev);
    for (let i = 0; i < 50; i++) onEvent({ type: "text", runId: "r1", delta: `${i} ` });
    onEvent({ type: "thinking", runId: "r1", delta: "hm" });
    expect(mine).toBe(0);
    vi.advanceTimersToNextFrame();
    expect(mine).toBe(1);
    expect(other).toBe(0);
    expect(all).toBe(0);
    expect(c.state.runs.r1.segments.map((s) => s.type)).toEqual(["text", "thinking"]);
    expect((c.state.runs.r1.segments[0] as { text?: string }).text).toBe(Array.from({ length: 50 }, (_, i) => `${i} `).join(""));
    vi.advanceTimersByTime(STREAM_NOTIFY_MS);
    expect(all).toBe(1);
    // Any other change catches the view up at once, and the pending catch-up is dropped.
    onEvent({ type: "text", runId: "r1", delta: "more" });
    c.set({ error: undefined });
    expect(all).toBe(2);
    vi.advanceTimersByTime(STREAM_NOTIFY_MS * 2);
    expect(all).toBe(2);
    offMine();
    onEvent({ type: "text", runId: "r1", delta: "!" });
    vi.advanceTimersToNextFrame();
    expect(mine).toBe(1);
    onEvent({ type: "text", runId: "r2", delta: "pending" });
    await c.dispose();
    vi.advanceTimersToNextFrame();
    expect(other).toBe(0);
    offAll(); offOther();
  });

  it("show in the chat's running message before the rest of the view redraws", async () => {
    const { c } = await setup();
    await act(async () => { await c.newChat(); });
    await act(() => { c.set({ runs: { ...c.state.runs, r1: run("r1") }, conv: { ...c.state.conv, items: [{ kind: "run", id: "i1", runId: "r1" } as never] } as Conv }); });
    await show(c);
    vi.useFakeTimers();
    await act(() => { (c as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "text", runId: "r1", delta: "Hello there" }); });
    await act(() => { vi.advanceTimersToNextFrame(); });
    expect(root.querySelector('[data-item="i1"]')?.textContent).toContain("Hello there");
  });
});
