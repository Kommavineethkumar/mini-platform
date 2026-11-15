// @vitest-environment happy-dom
// Wave 2 of the Agent UI in a real DOM: the Tasks view without a timer, one-click schedules, Save as recipe through
// Recipes, images in the composer and the thread, questions answered inline through the shell, Continue / Retry /
// Edit & resend, the check-in model with app scopes and the bot's working state, and the side panel's switcher.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runSummary } from "../src/core/store";
import type { Queued } from "../src/core/loop";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { ANSWER_TIMEOUT_MS } from "../src/ui/askBridge";
import { looksLikeSecret } from "../src/ui/AskCard";
import { BLUEPRINTS, DEFAULT_CHECKIN_PROMPT, accessLine, availableBotScopes, botExtras, botWorking, scheduleArgsFromHint, scheduleSuggestion } from "../src/ui/bot";
import { TRIAGE_HINT } from "../src/ui/BotStudio";
import { Chat } from "../src/ui/Chat";
import { displayModelName } from "../src/ui/Composer";
import { Controller, recipeIdFor } from "../src/ui/controller";
import { ORB_SIZE, THREAD_ALPHA_LANE, THREAD_ALPHA_OPEN, paintDither, paintOrb, threadAlpha } from "../src/ui/DitherBackdrop";
import { COMPACT_IMAGE_BYTES, IMAGE_ERRORS, MAX_IMAGES, base64Bytes, imageFromOutput, parseDataUrl, readImage, toBase64 } from "../src/ui/images";
import { Panel } from "../src/ui/Panel";
import { RunBody } from "../src/ui/parts";
import { contextsOf, rewindTo } from "../src/ui/rewind";
import { RunView } from "../src/ui/RunView";
import { Tasks } from "../src/ui/Tasks";
import { action } from "./fake";

type Invoke = (action: string, input: any) => any;

function stub(o: { invoke?: Invoke; actions?: unknown[]; settings?: Record<string, unknown> } = {}) {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const views: any[] = [];
  const toasts: string[] = [];
  const invoked: { action: string; input: any }[] = [];
  const mini = {
    context: { workspace: "test" }, settings: o.settings ?? {},
    on(ev: string, cb: (v: any) => void) {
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
      return { actions: o.actions ?? [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => o.actions ?? [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: any) => { invoked.push({ action, input }); return o.invoke ? o.invoke(action, input) : { status: "ok", output: {} }; },
  };
  const emit = (ev: string, v: unknown) => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(v); };
  return { mini, data, views, toasts, invoked, emit };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
let parentDesc: PropertyDescriptor | undefined;
const controllers: Controller[] = [];
beforeAll(() => { parentDesc = Object.getOwnPropertyDescriptor(window, "parent"); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
  if (parentDesc) Object.defineProperty(window, "parent", parentDesc);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(o: Parameters<typeof stub>[0] = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const btnStarting = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
const byLabel = <T extends Element = HTMLElement>(label: string) => document.querySelector<T>(`[aria-label="${label}"]`);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const idle = async (c: Controller) => { await act(async () => { for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 5)); await c.session.idle(); } }); };

// ---- fixtures
const user = (id: string, text: string, attachments?: { kind: string; label: string; mediaType?: string; data?: string }[]): ConvItem => ({ kind: "user", id, text, at: 1, ...(attachments ? { attachments } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes and tag them", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const chat = (items: ConvItem[], history: ModelMessage[], o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items, history, ...o });
const assistant = (text: string): ModelMessage => ({ role: "assistant", content: [{ type: "text", text }] });

/** Put a chat and its runs in storage, as the loop would have left them. */
async function seed(c: Controller, conv: Conversation, runs: Run[] = []) {
  for (const r of runs) {
    await c.store.saveRun(r);
  }
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open(conv.id); });
}

const B64 = toBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]));
const png = (bytes = 64, name = "image.png", typ = "image/png") => new File([new Uint8Array(bytes).fill(7)], name, { type: typ });

// ===========================================================================================================================

describe("1 · Tasks: loaded when it opens, refreshed by events, no timer while idle", () => {
  it("refreshes once per burst of run events and leaves no timer behind; closed, it does nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const interval = vi.spyOn(globalThis, "setInterval");
    const { c } = await setup();
    const load = vi.spyOn(c, "loadTasks");
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Last 7 days");
    expect(vi.getTimerCount()).toBe(0);
    const ev = (c as unknown as { onEvent(e: unknown): void });
    for (let i = 0; i < 5; i++) ev.onEvent({ type: "run", run: run("run_live", { status: "running" }) });
    expect(vi.getTimerCount()).toBe(1); // one coalesced refresh, not five
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(load).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    ev.onEvent({ type: "conversation", conversation: chat([], []) });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(load).toHaveBeenCalledTimes(3);
    await act(() => render(null, root));
    ev.onEvent({ type: "run", run: run("run_live", { status: "done" }) });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(load).toHaveBeenCalledTimes(3);
    expect(interval).not.toHaveBeenCalled();
  });

  it("a run started here shows up in the open Tasks view without any polling interval", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    const { c } = await setup();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await settle(5);
    expect(root.textContent).toContain("Nothing is running");
    await act(async () => { await c.send("Write the weekly summary"); });
    await idle(c);
    await settle(400);
    expect(root.querySelector(".trow .t")?.textContent).toBe("Write the weekly summary");
    expect(interval).not.toHaveBeenCalled();
  });
});

// ===========================================================================================================================

describe("2 · Bot Studio: a suggested schedule turns on in one click", () => {
  it("scheduleArgsFromHint reads the plain schedules blueprints and bots suggest", () => {
    expect(scheduleArgsFromHint("Weekdays 09:00")).toEqual({ daily: "09:00", weekdays: true });
    expect(scheduleArgsFromHint("Weekdays at 08:30")).toEqual({ daily: "08:30", weekdays: true });
    expect(scheduleArgsFromHint("Daily 08:30")).toEqual({ daily: "08:30" });
    expect(scheduleArgsFromHint("Daily at 18:00")).toEqual({ daily: "18:00" });
    expect(scheduleArgsFromHint("Every 30m")).toEqual({ every: "30m" });
    expect(scheduleArgsFromHint("Every 2 hours")).toEqual({ every: "2h" });
    expect(scheduleArgsFromHint("Every 15 minutes")).toEqual({ every: 15 });
    expect(scheduleArgsFromHint("Mon 09:00")).toEqual({ daily: "09:00", days: [1] });
    expect(scheduleArgsFromHint("Every hour")).toEqual({ every: "1h" });
    expect(scheduleArgsFromHint("hourly")).toEqual({ every: "1h" });
    expect(scheduleArgsFromHint("Mon, Wed and Fri at 9")).toEqual({ daily: "09:00", days: [1, 3, 5] });
    expect(scheduleArgsFromHint("Tue Thu 7:05pm")).toEqual({ daily: "19:05", days: [2, 4] });
    expect(scheduleArgsFromHint("Every day at 6:30 am")).toEqual({ daily: "06:30" });
    expect(scheduleArgsFromHint("Mon-Fri 07:15")).toEqual({ daily: "07:15", weekdays: true });
    expect(scheduleArgsFromHint("Mon, Tue, Wed, Thu, Fri 10:00")).toEqual({ daily: "10:00", weekdays: true });
    expect(scheduleArgsFromHint("Weekends 10:00")).toEqual({ daily: "10:00", days: [0, 6] });
    for (const bad of ["Mon 9", "Daily 25:00", "Every 0 minutes", "When the build breaks", "Daily", "", undefined]) expect(scheduleArgsFromHint(bad)).toBeUndefined();
    // A time alone is every day (the Portal and bots write it so); a bare number still is not a time.
    expect(scheduleArgsFromHint("8:30am")).toEqual({ daily: "08:30" });
    expect(scheduleArgsFromHint("at 9")).toEqual({ daily: "09:00" });
    expect(scheduleArgsFromHint("18:00")).toEqual({ daily: "18:00" });
    expect(scheduleArgsFromHint("Every weekday at 9:00")).toEqual({ daily: "09:00", weekdays: true });
    expect(scheduleArgsFromHint("Mon, Wed at 9am")).toEqual({ daily: "09:00", days: [1, 3] });
    for (const bad of ["9", "at", "at noon"]) expect(scheduleArgsFromHint(bad)).toBeUndefined();
    // Every blueprint's check-in can be turned on in one click.
    for (const b of BLUEPRINTS) if (b.checkIn) expect(scheduleArgsFromHint(b.checkIn.when)).toBeDefined();
  });

  it("scheduleSuggestion: the blueprint's at creation, then the bot's own hint, then its unchanged blueprint", () => {
    const bp = BLUEPRINTS.find((b) => b.id === "research")!;
    expect(scheduleSuggestion({ id: "c1", botRole: bp.role, botInstructions: bp.instructions })).toEqual({ when: "Daily at 17:00", prompt: bp.checkIn!.prompt, args: { daily: "17:00" } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "", botScheduleHint: "Every 30m" })).toEqual({ when: "Every 30m", prompt: DEFAULT_CHECKIN_PROMPT, args: { every: "30m" } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "" }, { convId: "c1", when: "Weekdays 09:00", prompt: "Hi" })).toMatchObject({ args: { daily: "09:00", weekdays: true } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "" })).toBeUndefined();
    expect(scheduleSuggestion({ id: "c1", botScheduleHint: "When it rains" })).toEqual({ when: "When it rains", prompt: DEFAULT_CHECKIN_PROMPT });
  });

  it("a blueprint bot gets Turn on schedule: one click makes the Recipes routine, reloads the list and says so", async () => {
    let routines: unknown[] = [];
    const { c, invoked, toasts } = await setup({
      invoke: (a, input) => {
        if (a === "recipes.routine.list.v1") return { status: "ok", output: { routines } };
        if (a === "recipes.routine.create.v1") {
          routines = [{ id: "rt_new", label: input.label, enabled: true, heartbeat: { conversationId: input.conversationId, prompt: input.prompt }, schedule: { kind: "weekdays", at: "08:30" } }];
          return { status: "ok", output: { routine: routines[0] } };
        }
        return { status: "ok", output: {} };
      },
    });
    const bp = BLUEPRINTS.find((b) => b.id === "morning")!;
    await act(async () => { await c.createBot("Daybreak", bp.role, bp.instructions, { mode: "read", scopes: bp.scopes, suggest: bp.checkIn }); });
    await show(c);
    await settle(10);
    const strip = root.querySelector<HTMLElement>(".bot-duties")!;
    expect(strip.textContent).toContain("Weekdays at 08:30");
    expect(strip.querySelector('[aria-label="Suggested schedule"]')).not.toBeNull();
    const lists = invoked.filter((x) => x.action === "recipes.routine.list.v1").length;
    await act(async () => { btn("Turn on schedule")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    const create = invoked.find((x) => x.action === "recipes.routine.create.v1")!;
    expect(create.input).toEqual({ label: "Daybreak", conversationId: c.state.conv!.id, prompt: "Write this morning's briefing.", mode: "read", tzOffsetMinutes: -new Date().getTimezoneOffset(), daily: "08:30", weekdays: true });
    expect(invoked.filter((x) => x.action === "recipes.routine.list.v1").length).toBeGreaterThan(lists);
    expect(root.querySelector(".bd-row .bd-t")!.textContent).toBe("Daybreak");
    expect(btn("Turn on schedule")).toBeUndefined();
    expect(toasts.join(" ")).toContain("Schedule on: Weekdays at 08:30");
    expect(root.querySelector(".bd-note")!.textContent).toContain("checks in on its own");
  });

  it("the bot's own botScheduleHint is offered too; Customize… hands everything to Recipes; Not now puts it off", async () => {
    const { c, data, invoked, views } = await setup({ invoke: (a) => (a === "recipes.routine.list.v1" ? { status: "ok", output: { routines: [] } } : { status: "ok", output: { routine: {} } }) });
    await act(async () => { await c.createBot("Watcher"); });
    const id = c.state.conv!.id;
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Every 30m" });
    await act(async () => { await c.open(id); });
    await show(c);
    await settle(10);
    expect(root.querySelector(".bot-duties")!.textContent).toContain("Every 30m");
    await act(() => { btn("Customize…")!.click(); });
    expect(views).toContainEqual(expect.objectContaining({ app: "dev.mini.recipes", view: "main", params: expect.objectContaining({ conversationId: id, label: "Watcher", prompt: DEFAULT_CHECKIN_PROMPT, schedule: "Every 30m" }) }));
    await act(async () => { btn("Turn on schedule")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(invoked.find((x) => x.action === "recipes.routine.create.v1")!.input).toMatchObject({ conversationId: id, label: "Watcher", every: "30m", mode: "ask", prompt: DEFAULT_CHECKIN_PROMPT });
    // This Recipes stub never lists the new routine, so the suggestion stays until "Not now" puts it off for the session.
    expect(root.querySelector('[aria-label="Suggested schedule"]')).not.toBeNull();
    await act(() => { btn("Not now")!.click(); });
    expect(root.querySelector('[aria-label="Suggested schedule"]')).toBeNull();
    expect(c.scheduleSuggestion(c.state.conv!)).toBeUndefined();
  });

  it("a schedule in words Mini cannot set up alone offers only Customize…; a refusal is said in plain words", async () => {
    const { c, data } = await setup({ invoke: (a) => (a === "recipes.routine.list.v1" ? { status: "ok", output: { routines: [] } } : { status: "denied", error: { code: "forbidden", message: "Recipes may not do that here." } }) });
    await act(async () => { await c.createBot("Rain"); });
    const id = c.state.conv!.id;
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Whenever the build breaks" });
    await act(async () => { await c.open(id); });
    await show(c);
    await settle(10);
    expect(btn("Turn on schedule")).toBeUndefined();
    expect(btn("Customize…")).toBeTruthy();
    expect(await c.turnOnSchedule(id)).toBe(false);
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Daily at 07:00" });
    await act(async () => { await c.open(id); });
    await act(async () => { btn("Turn on schedule")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(root.querySelector('.bot-duties [role="alert"]')!.textContent).toBe("Recipes may not do that here.");
  });
});

// ===========================================================================================================================

describe("3 · Save as recipe goes to Recipes", () => {
  const steps = [
    { id: "s1", kind: "tool" as const, action: "notes.list.v1", title: "List notes", status: "ok" as const, startedAt: 1, endedAt: 2 },
    { id: "s2", kind: "tool" as const, action: "agent.ask_user.v1", virtual: "ask" as const, title: "Asked you", status: "ok" as const, startedAt: 2, endedAt: 3 },
  ];
  const open = async (c: Controller) => {
    await c.store.saveRun(run("run_1", { steps }));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
  };

  it("saves with recipes.save.v1 (title, prompt, apps, mode) and offers Open in Recipes", async () => {
    const { c, data, invoked, views } = await setup({ actions: [action("notes.list.v1")], invoke: (a, input) => (a === "recipes.save.v1" ? { status: "ok", output: { recipe: input.recipe } } : { status: "ok", output: {} }) });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    const save = invoked.find((x) => x.action === "recipes.save.v1")!;
    expect(save.input.recipe).toEqual({ id: recipeIdFor("run_1", "Tidy my notes"), title: "Tidy my notes", description: "Saved from Agent task", category: "mine", prompt: "Tidy my notes and tag them", apps: ["dev.mini.notes"], mode: "ask", steps: [] });
    expect(root.querySelector(".saved-recipe")!.textContent).toContain("Saved to Recipes");
    await act(() => { btn("Open in Recipes")!.click(); });
    expect(views).toContainEqual({ app: "dev.mini.recipes", view: "main", params: { recipeId: save.input.recipe.id } });
    expect(data.has("recipes")).toBe(false); // the Agent keeps no copy of its own
    expect(recipeIdFor("run_1", "Tidy my notes")).toMatch(/^tidy-my-notes-[a-z0-9]+$/);
    expect(recipeIdFor("run_2", "Tidy my notes")).not.toBe(recipeIdFor("run_1", "Tidy my notes"));
    expect(recipeIdFor("r", "Ünïcode & — !!")).toMatch(/^unicode-[a-z0-9]+$/);
  });

  it("keeps it in the Agent's own list only when Recipes is not installed", async () => {
    const { c, data } = await setup({ invoke: (a) => { if (a === "recipes.save.v1") throw Object.assign(new Error("No such action"), { code: "not_found" }); return { status: "ok", output: {} }; } });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect((data.get("recipes") as { title: string }[])[0]).toMatchObject({ prompt: "Tidy my notes and tag them", fromRun: "run_1" });
    expect(root.textContent).toContain("as a recipe.");
    expect(btn("Open in Recipes")).toBeUndefined();
  });

  it("does not fall back when Recipes refuses, and waits for an OK when Recipes asks", async () => {
    let answer: unknown = { status: "denied", error: { code: "forbidden", message: "Not allowed." } };
    const { c, data } = await setup({ invoke: () => answer });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector('[role="alert"]')!.textContent).toBe("Could not save the recipe: Not allowed.");
    expect(data.has("recipes")).toBe(false);
    answer = { status: "pending", request: "req_1", expiresAt: 1, invocation: "i" };
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector(".saved-recipe")!.textContent).toContain("Waiting for your OK in Requests.");
  });
});

// ===========================================================================================================================

describe("4 · Images in the composer and in the thread", () => {
  const paste = (el: Element, files: File[], text = "") => {
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", { value: { files, items: [], getData: () => text } });
    el.dispatchEvent(ev);
    return ev;
  };
  const drag = (el: Element, name: "dragenter" | "dragover" | "drop" | "dragleave", files: File[]) => {
    const ev = new Event(name, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: { types: ["Files"], files, items: [], dropEffect: "none" } });
    el.dispatchEvent(ev);
    return ev;
  };

  it("a pasted picture becomes a thumbnail chip with ×; two get different names; text pastes still paste", async () => {
    const { c } = await setup();
    await show(c);
    const ta = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    let ev!: Event;
    await act(async () => { ev = paste(ta, [png()]); await new Promise((r) => setTimeout(r, 10)); });
    expect(ev.defaultPrevented).toBe(true);
    const a = c.state.attachments[0]!;
    expect(a).toMatchObject({ kind: "image", label: "Pasted image", mediaType: "image/png", text: "" });
    expect(a.data).toBe(toBase64(new Uint8Array(64).fill(7)));
    expect(root.querySelector(".img-chip img")!.getAttribute("src")).toBe(`data:image/png;base64,${a.data}`);
    await act(async () => { ev = paste(ta, [png(10)], "copied words"); await new Promise((r) => setTimeout(r, 10)); });
    expect(ev.defaultPrevented).toBe(false); // the words still land in the box
    expect(c.state.attachments.map((x) => x.label)).toEqual(["Pasted image", "Pasted image 2"]);
    await act(() => { byLabel<HTMLButtonElement>("Remove Pasted image")!.click(); });
    expect(c.state.attachments.map((x) => x.label)).toEqual(["Pasted image 2"]);
  });

  it("dropping images on the composer shows the drop target and attaches them; other files are refused in words", async () => {
    const { c } = await setup();
    await show(c);
    const box = root.querySelector<HTMLElement>(".composer")!;
    await act(() => { drag(box, "dragenter", [png(16, "shot.png")]); });
    expect(box.classList.contains("drag")).toBe(true);
    expect(root.querySelector(".drop-hint")!.textContent).toContain("Drop images");
    let ev!: Event;
    await act(async () => { ev = drag(box, "drop", [png(16, "shot.png")]); await new Promise((r) => setTimeout(r, 10)); });
    expect(ev.defaultPrevented).toBe(true);
    expect(box.classList.contains("drag")).toBe(false);
    expect(c.state.attachments.map((x) => x.label)).toEqual(["shot.png"]);
    await act(async () => { drag(box, "drop", [new File(["hello"], "notes.txt", { type: "text/plain" })]); await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector(".composer-inner")!.textContent).toContain(IMAGE_ERRORS.type);
  });

  it("an image over 4 MB that cannot be made smaller is refused with a clear error; the limit on images holds", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const { c } = await setup();
    await show(c);
    const ta = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    await act(async () => { paste(ta, [png(4 * 1024 * 1024 + 1, "huge.png")]); await new Promise((r) => setTimeout(r, 20)); });
    expect(c.state.attachments).toEqual([]);
    expect(root.querySelector(".composer-inner")!.textContent).toContain("huge.png: This image is larger than 4 MB");
    await act(async () => { await c.attachImageFiles(Array.from({ length: MAX_IMAGES + 2 }, (_, i) => png(8, `p${i}.png`))); });
    expect(c.state.attachments.length).toBe(MAX_IMAGES);
    expect(c.state.error).toContain(IMAGE_ERRORS.tooMany);
  });

  it("the + menu picks images from disk and takes a Browser screenshot", async () => {
    const shot = toBase64(new Uint8Array(300).fill(9));
    const { c, invoked } = await setup({ actions: [action("browser.screenshot.v1", "none", "browser")], invoke: (a) => (a === "browser.screenshot.v1" ? { status: "ok", output: { ok: true, mime: "image/png", data: shot } } : { status: "ok", output: {} }) });
    await show(c);
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await act(() => { btn("Add")!.click(); });
    await act(() => { btnStarting("Image or screenshot…")!.click(); });
    expect(click).toHaveBeenCalled();
    const input = root.querySelector<HTMLInputElement>("input[data-image-picker]")!;
    expect(input.accept).toBe("image/png,image/jpeg,image/webp,image/gif");
    expect(input.multiple).toBe(true);
    Object.defineProperty(input, "files", { value: [png(12, "diagram.png")], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.attachments.map((x) => x.label)).toEqual(["diagram.png"]);
    await act(() => { btn("Add")!.click(); });
    await act(async () => { btnStarting("Browser screenshot")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(invoked.map((x) => x.action)).toContain("browser.screenshot.v1");
    expect(c.state.attachments[1]).toMatchObject({ kind: "image", label: "Browser screenshot", mediaType: "image/png", data: shot });
  });

  it("images on your messages show as thumbnails, other attachments as chips", async () => {
    const { c } = await setup();
    await seed(c, chat([user("m1", "What is in this chart?", [{ kind: "image", label: "chart.png", mediaType: "image/png", data: B64 }, { kind: "page", label: "Docs" }]), runItem("i1", "r1")], [{ role: "user", content: "What is in this chart?" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1")]);
    await show(c);
    const img = root.querySelector<HTMLImageElement>(".msg-user img.att-img")!;
    expect(img.getAttribute("src")).toBe(`data:image/png;base64,${B64}`);
    expect(img.alt).toBe("chart.png");
    expect(root.querySelector(".msg-user .att .chip")!.textContent).toBe("Docs");
  });

  it("readImage keeps small images as they are, and scales big ones down until they are light", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 800, height: 600, close: vi.fn() }));
    const encoded: unknown[][] = [];
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
      async convertToBlob(o: { type: string; quality?: number }) { encoded.push([this.width, this.height, o.type, o.quality]); return new Blob([new Uint8Array(o.type === "image/png" ? 900_000 : 120_000)], { type: o.type }); }
    }
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);
    const small = await readImage(png(2000));
    expect(small.mediaType).toBe("image/png");
    expect(base64Bytes(small.data)).toBe(2000);
    expect(encoded).toEqual([]); // nothing re-encoded
    vi.stubGlobal("createImageBitmap", async () => ({ width: 3136, height: 1960, close: vi.fn() }));
    const big = await readImage(png(2_000_000));
    expect(encoded[0]).toEqual([1568, 980, "image/png", undefined]);
    expect(encoded[1]).toEqual([1568, 980, "image/jpeg", 0.85]);
    expect(big.mediaType).toBe("image/jpeg");
    expect(base64Bytes(big.data)).toBe(120_000);
    expect(base64Bytes(big.data)).toBeLessThanOrEqual(COMPACT_IMAGE_BYTES);
    // GIFs keep their animation: sent as they are, and refused over 4 MB.
    expect((await readImage(png(100, "a.gif", "image/gif"))).mediaType).toBe("image/gif");
    await expect(readImage(png(4 * 1024 * 1024 + 1, "a.gif", "image/gif"))).rejects.toThrow(IMAGE_ERRORS.gifTooBig);
    await expect(readImage(new File(["x"], "a.svg", { type: "image/svg+xml" }))).rejects.toThrow(IMAGE_ERRORS.type);
  });

  it("reads images out of data URLs and action outputs, and nothing else", () => {
    expect(parseDataUrl(`data:image/png;base64,${B64}`)).toEqual({ mediaType: "image/png", data: B64 });
    expect(parseDataUrl(`data:image/jpg;base64,${B64}`)).toEqual({ mediaType: "image/jpeg", data: B64 });
    expect(parseDataUrl(`data:image/svg+xml;base64,${B64}`)).toBeUndefined();
    expect(parseDataUrl("data:image/png;base64,not base64!")).toBeUndefined();
    expect(imageFromOutput({ mime: "image/png", data: B64 })).toEqual({ mediaType: "image/png", data: B64 });
    expect(imageFromOutput({ screenshot: `data:image/webp;base64,${B64}` })).toEqual({ mediaType: "image/webp", data: B64 });
    expect(imageFromOutput({ mime: "text/plain", data: B64 })).toBeUndefined();
    expect(imageFromOutput("hello")).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("5 · Questions answered inline; requests reviewed over the pane", () => {
  const shellWindow = () => {
    const shell = { postMessage: vi.fn() };
    Object.defineProperty(window, "parent", { value: shell, configurable: true });
    return shell;
  };
  const reply = (shell: object, re: string, ok: boolean, error?: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "question.answer.result", re, ok, ...(error ? { error } : {}) }, source: shell as never }));
  const asking = (ask: NonNullable<Run["steps"][number]["ask"]>, extra: Partial<Run["steps"][number]> = {}) => run("run_ask", {
    status: "waiting",
    steps: [{ id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Which day?", status: "waiting", request: "req_1", requestExpiresAt: Date.now() + 9 * 60_000, ask, startedAt: 1, ...extra }],
    segments: [{ type: "step", stepId: "st1" }],
  });
  const choices = [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }];
  const sent = (shell: { postMessage: ReturnType<typeof vi.fn> }) => shell.postMessage.mock.calls.map((x) => x[0]);

  it("choices are chips: one click answers through the shell, and the card says it was answered", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".ask-choice")];
    expect(chips.map((b) => b.textContent)).toEqual(["Tuesday", "Wednesday"]);
    expect(root.textContent).toContain("Which day works?");
    await act(() => { chips[1]!.click(); });
    const msg = sent(shell)[0];
    expect(msg).toMatchObject({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "wed" });
    expect(msg.text).toBeUndefined();
    expect(shell.postMessage.mock.calls[0][1]).toBe("*");
    expect(chips.every((b) => b.disabled)).toBe(true);
    await act(async () => { reply({ other: true }, msg.id, true); reply(shell, "someone-else", true); await Promise.resolve(); });
    expect(root.textContent).not.toContain("Answered."); // only the shell's answer to this very message counts
    await act(async () => { reply(shell, msg.id, true); await Promise.resolve(); });
    expect(root.textContent).toContain("Answered. The agent carries on");
    expect(root.querySelector(".ask-choice")).toBeNull();
  });

  it("a typed answer goes with Send, a choice can carry it; Cancel sends deny; a refusal shows in the card", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const input = byLabel<HTMLInputElement>("Or write an answer")!;
    await type(input, "Thursday after 3");
    await act(() => { btn("Send")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ type: "question.answer", decision: "answer", text: "Thursday after 3" });
    await act(async () => { reply(shell, sent(shell)[0].id, false, "This request is already allowed."); await Promise.resolve(); });
    expect(root.querySelector(".ask-error")!.textContent).toBe("This request is already allowed.");
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".ask-choice")[0]!.click(); });
    expect(sent(shell)[1]).toMatchObject({ decision: "answer", choiceId: "tue", text: "Thursday after 3" });
    await act(async () => { reply(shell, sent(shell)[1].id, false, "Try again."); await Promise.resolve(); });
    await act(() => { btn("Cancel")!.click(); });
    expect(sent(shell)[2]).toEqual({ mini: 1, type: "question.answer", id: sent(shell)[2].id, requestId: "req_1", decision: "deny" });
  });

  it("a question without choices takes text; a hand-off (sign in) is answered with Done", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    // The loop always says whether text is taken (parseAsk): a question without choices takes it.
    await act(() => render(<RunBody run={asking({ prompt: "What should the title be?", allowText: true })} c={c} />, root));
    expect(byLabel("Your answer")).not.toBeNull();
    await act(() => render(null, root));
    await act(() => render(<RunBody run={asking({ prompt: "Sign in to your bank", allowText: false, waitFor: { kind: "sign-in" } })} c={c} />, root));
    expect(byLabel("Your answer")).toBeNull();
    expect(root.textContent).toContain("Sign in, then press Done.");
    await act(() => { btn("Done")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ type: "question.answer", decision: "answer", done: true });
  });

  it("offers a text box only when the question takes text (the shell refuses typed answers otherwise)", async () => {
    shellWindow();
    const { c } = await setup();
    for (const ask of [{ prompt: "Which day works?", choices }, { prompt: "Which day works?", choices, allowText: false }, { prompt: "Anything else?" }]) {
      await act(() => render(<RunBody run={asking(ask)} c={c} />, root));
      expect(root.querySelector(".ask-text")).toBeNull();
      expect(root.textContent).not.toContain("Never type passwords here.");
      await act(() => render(null, root));
    }
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    expect(byLabel("Or write an answer")).not.toBeNull();
  });

  it("warns, without blocking, when a typed answer looks like a key or password", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Paste the token", allowText: true })} c={c} />, root));
    const input = byLabel<HTMLInputElement>("Your answer")!;
    expect(root.querySelector(".ask-warn")).toBeNull();
    for (const secret of ["sk-proj-abcdefghijklmnop1234", "ghp_abcdefghijklmnopqrstuvwxyz0123", "AKIAIOSFODNN7EXAMPLE", "-----BEGIN OPENSSH PRIVATE KEY-----", "password: hunter2"]) {
      await type(input, secret);
      expect(root.querySelector(".ask-warn")?.textContent).toContain("looks like a key or password");
      expect(root.textContent).not.toContain("Never type passwords here.");
    }
    for (const plain of ["Thursday after 3", "skip the sk- prefix", "AKIA is a prefix"]) {
      await type(input, plain);
      expect(root.querySelector(".ask-warn")).toBeNull();
    }
    await type(input, "sk-proj-abcdefghijklmnop1234");
    await act(() => { btn("Send")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ decision: "answer", text: "sk-proj-abcdefghijklmnop1234" });
    expect(looksLikeSecret("my api key = 1234")).toBe(true);
  });

  it("outside the shell the card offers Requests; with no word from an older shell it points there too", async () => {
    const { c, views } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    expect(root.querySelector(".ask-choice")).toBeNull();
    await act(() => { btn("Answer")!.click(); });
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_1" } });
    await act(() => render(null, root));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    shellWindow();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".ask-choice")[0]!.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS + 10); });
    expect(root.querySelector(".ask-error")!.textContent).toContain("Answer it in Requests");
    expect(views.filter((v) => v.view === "requests").length).toBe(2);
  });

  it("Review on a request card opens the shell's review dialog over the pane (Requests outside the shell)", async () => {
    const { c, views } = await setup();
    const req = run("run_req", { status: "waiting", steps: [{ id: "st", kind: "tool", action: "notes.delete.v1", title: "Delete a note", status: "waiting", request: "req_9", startedAt: 1, input: { id: "n1" } }], segments: [{ type: "step", stepId: "st" }] });
    await act(() => render(<RunBody run={req} c={c} />, root));
    await act(() => { btn("Review")!.click(); });
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_9" } });
    const shell = shellWindow();
    await act(() => { btn("Review")!.click(); });
    expect(sent(shell)).toEqual([{ mini: 1, type: "request.review", requestId: "req_9" }]);
    expect(views.filter((v) => v.view === "requests").length).toBe(1); // no navigation away
  });
});

// ===========================================================================================================================

describe("6 · Continue, Retry and Edit & resend", () => {
  describe("rewindTo", () => {
    const r = (id: string, o: Partial<Run> = {}) => run(id, o);
    it("cuts the items and the model's history back to just before a message", () => {
      const c1 = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("A1"), { role: "user", content: "second" }, assistant("A2")], { lastRunId: "r2", lastStatus: "done" });
      const runs = { r1: r("r1"), r2: r("r2", { status: "error" }) };
      const at2 = rewindTo(c1, "m2", runs);
      expect(at2.ok && at2.rewind.patch).toMatchObject({ items: c1.items.slice(0, 2), history: c1.history.slice(0, 2), lastRunId: "r1", lastStatus: "done" });
      const at1 = rewindTo(c1, "m1", runs);
      expect(at1.ok && at1.rewind.patch).toMatchObject({ items: [], history: [], lastRunId: undefined, lastStatus: undefined });
      expect(rewindTo(c1, "i1", runs)).toMatchObject({ ok: false });
      expect(rewindTo(c1, "nope", runs)).toMatchObject({ ok: false });
    });

    it("counts steering, skips a bot's quiet checks, and keeps tool results a message was merged into", () => {
      const history: ModelMessage[] = [
        { role: "user", content: "first" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "notes_list", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "[]" }, { type: "text", text: "also check the board" }, { type: "text", text: "and be brief" }] },
        assistant("A1"),
        { role: "user", content: "third" },
        assistant("A3"),
      ];
      const items = [user("m1", "first"), runItem("i1", "r1"), user("m2", "Check in"), runItem("i2", "r2"), user("m3", "third"), runItem("i3", "r3")];
      const runs = { r1: r("r1", { segments: [{ type: "steer", text: "also check the board" }, { type: "steer", text: "and be brief" }] }), r2: r("r2", { reason: "quiet_check" }), r3: r("r3") };
      const c1 = chat(items, history);
      const at3 = rewindTo(c1, "m3", runs);
      expect(at3.ok && at3.rewind.patch.history).toEqual(history.slice(0, 4));
      const quiet = rewindTo(c1, "m2", runs);
      expect(quiet.ok && quiet.rewind.patch.history).toEqual(history.slice(0, 4));
      expect(quiet.ok && quiet.rewind.patch.items.map((i) => i.id)).toEqual(["m1", "i1"]);
      const at1 = rewindTo(c1, "m1", runs);
      expect(at1.ok && at1.rewind.patch.history).toEqual([]);
      // A stopped run's tool results stay; the message merged after them goes.
      const merged = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second", [{ kind: "image", label: "shot", mediaType: "image/png" }, { kind: "page", label: "Docs" }]), runItem("i2", "r2")], [
        { role: "user", content: "first" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "x", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }, { type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: `<context kind="page" label="Docs">\nPage <\\/context> body\n</context>\n\nsecond` }] },
      ]);
      const m = rewindTo(merged, "m2", { r1: r("r1", { status: "stopped" }), r2: r("r2") });
      expect(m.ok && m.rewind.patch.history).toEqual([merged.history[0], merged.history[1], { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }] }]);
      expect(m.ok && m.rewind.attachments).toEqual([{ kind: "image", label: "shot", text: "", mediaType: "image/png", data: B64 }, { kind: "page", label: "Docs", text: "Page </context> body" }]);
      expect(m.ok && m.rewind.literal).toBe(false);
    });

    it("refuses when the history no longer ends the way the chat shows (summarized away, or changed)", () => {
      const items = [user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")];
      const runs = { r1: run("r1"), r2: run("r2") };
      expect(rewindTo(chat(items, [{ role: "user", content: "second" }, assistant("A2")]), "m1", runs)).toMatchObject({ ok: false, reason: expect.stringContaining("summarized") });
      expect(rewindTo(chat(items, [{ role: "user", content: "first" }, assistant("A1"), { role: "user", content: "something else" }]), "m1", runs)).toMatchObject({ ok: false });
      // The summary merged in front of the message stays when the message is taken back.
      const summarized = chat(items.slice(2), [{ role: "user", content: [{ type: "text", text: "[Summary]" }, { type: "text", text: "second" }] }, assistant("A2")]);
      const s = rewindTo(summarized, "m2", runs);
      expect(s.ok && s.rewind.patch.history).toEqual([{ role: "user", content: [{ type: "text", text: "[Summary]" }] }]);
    });

    it("(a) a message whose own image storage let go of: the placeholder goes with it, and only images still kept are sent again", () => {
      const PRUNED = { type: "text" as const, text: "[earlier image]" };
      const runs = { r1: run("r1"), r2: run("r2") };
      // The thread's thumbnail and the model's copy are both gone: nothing is left of the image, not even "[earlier image]".
      const gone = chat([user("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1")], [{ role: "user", content: [PRUNED, { type: "text", text: "Look at this" }] }, assistant("Seen.")]);
      const a = rewindTo(gone, "m1", runs);
      expect(a.ok && a.rewind.patch.history).toEqual([]);
      expect(a.ok && a.rewind.attachments).toEqual([]);
      // Two images: the first is gone everywhere, the second is only in the model's copy. Each keeps its own slot.
      const half = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "Compare", [{ kind: "image", label: "old.png" }, { kind: "image", label: "new.png" }]), runItem("i2", "r2")], [
        { role: "user", content: "first" }, assistant("A1."),
        { role: "user", content: [PRUNED, { type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: "Compare" }] }, assistant("A2."),
      ]);
      const b = rewindTo(half, "m2", runs);
      expect(b.ok && b.rewind.patch.history).toEqual(half.history.slice(0, 2));
      expect(b.ok && b.rewind.attachments).toEqual([{ kind: "image", label: "new.png", text: "", mediaType: "image/png", data: B64 }]);
      // A summary merged in front of it stays; its images and their placeholders do not.
      const merged = chat([user("m2", "Compare", [{ kind: "image", label: "old.png" }]), runItem("i2", "r2")], [{ role: "user", content: [{ type: "text", text: "[Summary]" }, PRUNED, { type: "text", text: "Compare" }] }]);
      const m = rewindTo(merged, "m2", runs);
      expect(m.ok && m.rewind.patch.history).toEqual([{ role: "user", content: [{ type: "text", text: "[Summary]" }] }]);
    });

    it("(b) an earlier message before a turn whose image was let go of can still be edited", () => {
      const PRUNED = { type: "text" as const, text: "[earlier image]" };
      const c1 = chat([user("m1", "Plan the trip"), runItem("i1", "r1"), user("m2", "What about this map?", [{ kind: "image", label: "map.png" }]), runItem("i2", "r2")], [
        { role: "user", content: "Plan the trip" }, assistant("Plan."),
        { role: "user", content: [PRUNED, { type: "text", text: "What about this map?" }] }, assistant("A map."),
      ], { lastRunId: "r2", lastStatus: "done" });
      const at1 = rewindTo(c1, "m1", { r1: run("r1"), r2: run("r2") });
      expect(at1).toMatchObject({ ok: true });
      expect(at1.ok && at1.rewind.patch).toMatchObject({ items: [], history: [], lastRunId: undefined });
      // What the person typed is still read as theirs, even when it is the same words.
      const typed = chat([user("m1", "[earlier image]", [{ kind: "image", label: "x.png", mediaType: "image/png", data: B64 }]), runItem("i1", "r1")], [{ role: "user", content: [{ type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: "[earlier image]" }] }]);
      const t = rewindTo(typed, "m1", { r1: run("r1") });
      expect(t.ok && t.rewind.patch.history).toEqual([]);
      expect(t.ok && t.rewind.attachments).toHaveLength(1);
    });

    it("a skill message goes again through its /name; other '/' text stays plain; context comes back from what the model saw", () => {
      expect(contextsOf(`Follow the instructions…\n\n<context kind="skill" label="triage">\nSteps\n</context>\n\n/triage now`, "/triage now")).toEqual({ attachments: [], skill: true });
      const skill = rewindTo(chat([user("m1", "/triage now"), runItem("i1", "r1")], [{ role: "user", content: `<context kind="skill" label="triage">\nSteps\n</context>\n\n/triage now` }]), "m1", { r1: run("r1") });
      expect(skill.ok && skill.rewind.literal).toBe(false);
      const plain = rewindTo(chat([user("m1", "/etc/hosts?"), runItem("i1", "r1")], [{ role: "user", content: "/etc/hosts?" }]), "m1", { r1: run("r1") });
      expect(plain.ok && plain.rewind.literal).toBe(true);
      expect(contextsOf(`<context kind="terminal" label="output">\nerror: x\n</context>\n\nWhy?`, "Why?").attachments).toEqual([{ kind: "terminal", label: "output", text: "error: x" }]);
    });
  });

  it("Retry on a failed last turn takes it out and asks again: the thread stays clean", async () => {
    const { c, data } = await setup();
    const failed = run("r1", { conversationId: "conv_1", status: "error", error: "Model unavailable", prompt: "Summarize my week", title: "Summarize my week", segments: [] });
    await seed(c, chat([user("m1", "Summarize my week"), runItem("i1", "r1")], [{ role: "user", content: "Summarize my week" }], { lastRunId: "r1", lastStatus: "error" }), [failed]);
    await show(c);
    expect(root.textContent).toContain("The run failed: Model unavailable");
    await act(async () => { btn("Retry")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Summarize my week"]);
    expect(saved.items.some((i) => i.kind === "run" && i.runId === "r1")).toBe(false);
    expect(saved.history.filter((m) => m.role === "user")).toEqual([{ role: "user", content: "Summarize my week" }]);
    expect(root.textContent).toContain("On it.");
    expect(root.textContent).not.toContain("Model unavailable");
  });

  it("Retry on an earlier stopped turn asks it again at the end; the last finished reply has a Retry action", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "Plan the trip"), runItem("i1", "r1"), user("m2", "Thanks"), runItem("i2", "r2")], [{ role: "user", content: "Plan the trip" }, assistant("…"), { role: "user", content: "Thanks" }, assistant("You're welcome.")], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { status: "stopped", prompt: "Plan the trip", segments: [] }), run("r2", { prompt: "Thanks", segments: [{ type: "text", text: "You're welcome." }] })]);
    await show(c);
    expect(root.querySelectorAll('button[aria-label="Retry: send this message again"]').length).toBe(1); // on the last reply only
    await act(async () => { root.querySelector<HTMLElement>(".run-stopped button")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Plan the trip", "Thanks", "Plan the trip"]);
  });

  it("Edit & resend replaces the message and everything after it, then sends the new words", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("Reply of r1."), { role: "user", content: "second" }, assistant("Reply of r2.")], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "first" }), run("r2", { prompt: "second" })]);
    await show(c);
    const edits = root.querySelectorAll<HTMLButtonElement>('button[aria-label="Edit and resend this message"]');
    expect(edits.length).toBe(2);
    await act(() => { edits[0]!.click(); });
    const box = byLabel<HTMLTextAreaElement>("Edit your message")!.querySelector?.("textarea") ?? root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!;
    expect(box.value).toBe("first");
    await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".msg-user-edit")).toBeNull();
    await act(() => { root.querySelectorAll<HTMLButtonElement>('button[aria-label="Edit and resend this message"]')[0]!.click(); });
    await type(root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!, "first, but shorter");
    await act(async () => { btn("Save & resend")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["first, but shorter"]);
    expect(saved.items.filter((i) => i.kind === "run").length).toBe(1);
    expect(saved.history[0]).toEqual({ role: "user", content: "first, but shorter" });
    expect(saved.history.length).toBe(2);
    expect(root.textContent).not.toContain("Reply of r2.");
    expect(root.textContent).toContain("On it.");
  });

  it("Edit & resend works on a chat whose images storage let go of, and leaves no placeholder behind", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1"), user("m2", "And now?"), runItem("i2", "r2")], [
      { role: "user", content: [{ type: "text", text: "[earlier image]" }, { type: "text", text: "Look at this" }] }, assistant("Seen."),
      { role: "user", content: "And now?" }, assistant("Still seen."),
    ], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "Look at this" }), run("r2", { prompt: "And now?" })]);
    expect(await c.editAndResend("m1", "Look again")).toBe(true);
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Look again"]);
    expect(saved.history[0]).toEqual({ role: "user", content: "Look again" });
    expect(JSON.stringify(saved.history)).not.toContain("[earlier image]");
  });

  it("Edit is offered only while the chat is idle, and a bad command is refused before anything is taken out", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    await show(c);
    // A lone "/word" is a command or skill that does not exist (as in the composer); "/word more" is plain text.
    expect(await c.editAndResend("m1", "/nonsense")).toBe(false);
    expect(c.state.error).toContain("/nonsense");
    expect(await c.editAndResend("m1", "/compact")).toBe(false);
    expect(c.state.error).toContain("can't be sent as an edit");
    expect((data.get("conv:conv_1") as Conversation).items.length).toBe(2);
    await act(() => { c.set({ sessions: { conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
    expect(root.querySelector('button[aria-label="Edit and resend this message"]')).toBeNull();
    expect(await c.editAndResend("m1", "again")).toBe(false);
    expect(c.state.error).toContain("Wait for the agent");
  });

  it("a run that reached its step limit offers Continue, which carries on in the same chat", async () => {
    const { c, data } = await setup();
    const limited = run("r1", { status: "stopped", reason: "max_steps", maxSteps: 3, prompt: "Clean up the board", segments: [{ type: "text", text: "Stopped after 3 steps. Ask me to continue if you want me to keep going." }] });
    await seed(c, chat([user("m1", "Clean up the board"), runItem("i1", "r1")], [{ role: "user", content: "Clean up the board" }, assistant("…")], { lastRunId: "r1", lastStatus: "stopped" }), [limited]);
    await show(c);
    expect(root.querySelector(".run-limit")!.textContent).toContain("Reached the step limit (3 steps).");
    await act(async () => { btn("Continue")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Clean up the board", "Continue from where you left off."]);
    // An older step-limit run says so, without Continue.
    expect(root.querySelector(".run-limit")!.textContent).toContain("Reached the step limit");
    expect(btn("Continue")).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("7 · Check-in model, app scopes and the bot's working state", () => {
  it("availableBotScopes names known apps kindly, lists the other installed apps, keeps old picks, never offers the Agent's own", () => {
    const acts = [
      action("notes.create.v1"), action("terminal.read.v1", "none", "terminal"), action("editor.open.v1", "none", "editor"), action("vault.get.v1", "none", "vault"),
      { ...action("agent.ask.v1"), appId: "dev.mini.agent", appName: "Agent" }, { ...action("mcp.github.search.v1", "none", "mcp"), appName: "GitHub (MCP)" },
    ];
    const scopes = availableBotScopes(acts, ["legacy.*", "notes.*"]);
    expect(scopes.map((s) => s.id)).toEqual(["notes.*", "teamboard.*", "files.*", "browser.*", "editor.*", "mcp.*", "terminal.*", "vault.*", "legacy.*"]);
    expect(scopes.find((s) => s.id === "editor.*")!.label).toBe("Editor");
    expect(scopes.find((s) => s.id === "mcp.*")!.label).toBe("GitHub (MCP)");
    expect(scopes.find((s) => s.id === "terminal.*")!.label).toBe("Terminal");
    expect(scopes.find((s) => s.id === "legacy.*")!.sub).toBe("Not installed right now");
    expect(availableBotScopes([]).map((s) => s.id)).toEqual(["notes.*", "teamboard.*", "files.*", "browser.*"]);
  });

  it("New bot and Bot settings save a check-in model; installed apps are scopes; the working state shows and clears", async () => {
    const { c, data } = await setup({ actions: [action("terminal.read.v1", "none", "terminal")] });
    await show(c);
    await act(() => { btn("New bot")!.click(); });
    expect(document.querySelector(".mini-sheet")!.textContent).toContain(TRIAGE_HINT);
    await type(byLabel<HTMLInputElement>("Bot name")!, "Scout");
    const pick = (label: string) => {
      const l = [...document.querySelectorAll<HTMLLabelElement>(".mini-sheet label.lbl")].find((x) => x.textContent === label)!;
      return document.getElementById(l.htmlFor) as HTMLSelectElement;
    };
    await act(() => { const s = pick("Check-in model (optional)"); s.value = "test::fake"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { btn("Create bot")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    const id = c.state.conv!.id;
    expect(data.get(`conv:${id}`)).toMatchObject({ bot: true, title: "Scout", botTriageModel: "test::fake" });
    data.set(`bot-state:${id}`, { cursor: "2026-11-10", seen: ["card_1"] });
    await act(() => { byLabel<HTMLButtonElement>("Bot settings")!.click(); });
    const sheet = document.querySelector<HTMLElement>('.mini-sheet[aria-label="Bot settings"]')!;
    await settle(5);
    expect(pick("Check-in model (optional)").value).toBe("test::fake");
    const term = [...sheet.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent!.includes("terminal.*"))!;
    expect(term.closest("label")!.textContent).toContain("Terminal");
    await act(() => { term.click(); });
    await act(() => { const s = pick("Check-in model (optional)"); s.value = "test::deep"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.get(`conv:${id}`)).toMatchObject({ botTriageModel: "test::deep", botAllowedActions: ["terminal.*"] });
    // <bot_state>: what it keeps between check-ins, shown and cleared in one click.
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("Working state (<bot_state>)");
    expect(sheet.querySelector(".bs-state-json")!.textContent).toContain('"cursor": "2026-11-10"');
    await act(async () => { btn("Clear state")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`bot-state:${id}`)).toBe(false);
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("No saved check-in state yet");
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("starts fresh");
    // Clearing the check-in model goes back to the bot's own model.
    await act(() => { const s = pick("Check-in model (optional)"); s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect((data.get(`conv:${id}`) as Conversation).botTriageModel).toBeUndefined();
  });

  it("the working state cannot be cleared while the bot runs", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    const id = c.state.conv!.id;
    data.set(`bot-state:${id}`, { cursor: 1 });
    expect(await c.getBotState(id)).toEqual({ cursor: 1 });
    c.set({ sessions: { [id]: { conversationId: id, running: true, queue: [] } } });
    await expect(c.clearBotState(id)).rejects.toThrow(/finish/);
    expect(data.has(`bot-state:${id}`)).toBe(true);
    data.set(`bot-state:${id}`, {});
    expect(await c.getBotState(id)).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("7b · Bots made elsewhere (Portal, Recipes, other apps) keep what they were given", () => {
  const portalScopes = ["*", "mcp:github.search", "notes.*", "teamboard.task.create.v1", "a.b-c_d:e*"];

  it("the Studio keeps every pattern the Portal and the worker accept, up to 64 of 100 characters", () => {
    expect(botExtras({ scopes: [...portalScopes, "bad action", "", "x".repeat(101), "notes.*"] }).botAllowedActions).toEqual(portalScopes);
    const many = Array.from({ length: 70 }, (_, i) => `app${i}.*`);
    expect(botExtras({ scopes: many }).botAllowedActions).toEqual(many.slice(0, 64));
    expect(botExtras({ scopes: ["p".repeat(100)] }).botAllowedActions).toEqual(["p".repeat(100)]);
    expect(availableBotScopes([], ["*"]).find((s) => s.id === "*")).toMatchObject({ label: "Any action" });
    expect(accessLine({ mode: "read", scopes: ["*", "notes.*"] })).toBe("Read only · Any action, Notes");
  });

  it("saving Bot settings of a Portal bot keeps its * and : scopes and its whole role", async () => {
    const { c, data } = await setup();
    const role = "Release manager. ".repeat(17).trim(); // 288 characters: more than the Portal's old 120
    await seed(c, chat([], [], { id: "conv_portal", title: "Release bot", bot: true, botRole: role, botInstructions: "Check the board.", botMode: "ask", botAllowedActions: portalScopes }));
    await show(c);
    await act(() => { byLabel<HTMLButtonElement>("Bot settings")!.click(); });
    await settle(5);
    expect((document.querySelector<HTMLInputElement>('input[aria-label="Edit bot role"]'))!.value).toBe(role);
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.get("conv:conv_portal")).toMatchObject({ botRole: role, botAllowedActions: portalScopes });
  });

  it("botWorking: a run here that is not queued, paused or waiting, or a run elsewhere the chat says is going", () => {
    const s = (sessions: Record<string, unknown>, runs: Record<string, Partial<Run>> = {}) => ({ sessions, runs } as never);
    expect(botWorking(s({}), { id: "b", lastStatus: "running" })).toBe(true); // a routine or the CLI runs it
    expect(botWorking(s({}), { id: "b", lastStatus: "done" })).toBe(false);
    expect(botWorking(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "running" } }), { id: "b" })).toBe(true);
    expect(botWorking(s({ b: { running: true, waiting: true, queue: [] } }), { id: "b", lastStatus: "running" })).toBe(false);
    expect(botWorking(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "waiting" } }), { id: "b", lastStatus: "running" })).toBe(false);
    expect(botWorking(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "running", paused: true } }), { id: "b" })).toBe(false);
  });

  it("a bot made by another app shows up when it is opened, when a hand-off names it, and when the view comes back", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    const made = (id: string) => c.store.saveConversation(chat([], [], { id, title: id, bot: true, updatedAt: Date.now() }));
    await made("bot_opened");
    expect(c.state.convs.some((x) => x.id === "bot_opened")).toBe(false);
    await act(async () => { await c.open("bot_opened"); });
    expect(c.state.conv?.id).toBe("bot_opened");
    expect(c.state.convs.some((x) => x.id === "bot_opened")).toBe(true);
    // Portal's "Open in Agent" on a view that is already open.
    await made("bot_portal");
    await act(async () => { emit("command", { name: "view.params", args: { params: { conversationId: "bot_portal" } } }); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.conv?.id).toBe("bot_portal");
    expect(c.state.convs.some((x) => x.id === "bot_portal")).toBe(true);
    // Made while the view was in the background: back in sight, the list has it, even with no run to poll for.
    await made("bot_recipes");
    await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.convs.some((x) => x.id === "bot_recipes")).toBe(true);
    await made("bot_later");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.convs.some((x) => x.id === "bot_later")).toBe(true);
  });

  it("settings saved here are not undone by a run's older copy of the chat; the newest quiet-check count is kept", async () => {
    const { c } = await setup();
    const old = chat([], [], { id: "conv_bot", title: "Scout", bot: true, botRole: "Old role", botInstructions: "Old", botModel: "test::deep", botTriageModel: "test::fake", quietChecks: { count: 5, lastAt: 500 } });
    await seed(c, old);
    await c.configureBot("conv_bot", "New role", "New", { model: "", triageModel: "", scopes: ["notes.*"] });
    const event = (conversation: Conversation) => (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "conversation", conversation });
    // A run that started before the edit saves its copy: the edit stays, and so does the newer count.
    event({ ...old, quietChecks: { count: 3, lastAt: 100 } });
    expect(c.state.conv).toMatchObject({ botRole: "New role", botInstructions: "New", botAllowedActions: ["notes.*"], quietChecks: { count: 5, lastAt: 500 } });
    expect(c.state.conv?.botModel).toBeUndefined();
    expect(c.state.conv?.botTriageModel).toBeUndefined();
    expect(c.state.convs.find((x) => x.id === "conv_bot")).toMatchObject({ botRole: "New role", botAllowedActions: ["notes.*"] });
    // A copy that has the edit (the next run's) is shown as it is, with its newer quiet checks.
    event({ ...old, botRole: "New role", botInstructions: "New", botModel: undefined, botTriageModel: undefined, botAllowedActions: ["notes.*"], quietChecks: { count: 6, lastAt: 900 } });
    expect(c.state.conv).toMatchObject({ botRole: "New role", quietChecks: { count: 6, lastAt: 900 } });
    expect(c.state.conv?.bot).toBe(true);
  });

  it("clearing the check-in model or the schedule hint removes them from the saved chat", async () => {
    const { c, data } = await setup();
    await seed(c, chat([], [], { id: "conv_bot", title: "Scout", bot: true, botTriageModel: "test::fake", botScheduleHint: "Every hour" }));
    await c.store.updateConversation("conv_bot", { botTriageModel: "", botScheduleHint: "" });
    const saved = data.get("conv:conv_bot") as Conversation;
    expect("botTriageModel" in saved).toBe(false);
    expect("botScheduleHint" in saved).toBe(false);
  });

  it("a bot message with large images is sent with them; its unsent copy keeps them only while it is small", async () => {
    const { c, data } = await setup();
    await seed(c, chat([], [], { id: "conv_bot", title: "Scout", bot: true }));
    const big = toBase64(new Uint8Array(400_000).fill(9)); // ~533 KB of base64 each
    const image = (label: string) => ({ kind: "image" as const, label, text: "", mediaType: "image/png", data: big });
    const outbox = vi.spyOn(c.store, "updateOutbox");
    await act(async () => { await c.send("Compare these", { attachments: [image("a.png"), image("b.png"), { kind: "page", label: "Docs", text: "Spec" }] }); });
    await idle(c);
    const journal = structuredClone(await outbox.mock.results[0]!.value) as Queued[]; // what the admission stored
    // The journal entry: its images without their data, the rest as sent.
    expect(JSON.stringify(journal).length).toBeLessThan(700_000);
    expect(journal).toMatchObject([{ text: "Compare these", attachments: [{ kind: "image", label: "a.png" }, { kind: "image", label: "b.png" }, { kind: "page", label: "Docs", text: "Spec" }] }]);
    expect(journal[0]!.attachments!.every((a) => a.data === undefined)).toBe(true);
    // The run got both images.
    const conv = data.get("conv:conv_bot") as Conversation;
    expect(conv.items.find((i) => i.kind === "user")).toMatchObject({ attachments: [{ label: "a.png" }, { label: "b.png" }, { label: "Docs" }] });
    // Restoring such a copy says which images have to be attached again.
    c.set({ failedSend: journal[0] });
    await c.restoreFailedSend("");
    expect(c.state.attachments.map((a) => a.label)).toEqual(["Docs"]);
    expect(c.state.info).toContain("2 images were too large");
  });
});

// ===========================================================================================================================

describe("8 · Side panel: switch between bots and chats", () => {
  it("lists bots (pinned first) and recent chats, opens one, and shows the bot it talks to", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Orion"); });
    await act(async () => { await c.createBot("Atlas"); });
    await act(async () => { await c.pin(c.state.convs.find((x) => x.title === "Orion")!.id, true); });
    await c.store.saveConversation(chat([user("m1", "Plan the launch"), runItem("i1", "r1")], [{ role: "user", content: "Plan the launch" }], { id: "conv_plain", title: "Plan the launch", updatedAt: Date.now() }));
    c.set({ convs: await c.store.listConversations() });
    const opened = vi.spyOn(c, "open");
    await act(() => render(<Panel c={c} />, root));
    const trigger = root.querySelector<HTMLButtonElement>(".ag-switch-btn")!;
    expect(trigger.querySelector(".bot-avatar")!.textContent).toBe("A"); // talking to Atlas
    expect(trigger.getAttribute("aria-label")).toContain("bot Atlas");
    await act(() => { trigger.click(); });
    const menu = root.querySelector<HTMLElement>('[role="menu"][aria-label="Chats and bots"]')!;
    expect([...menu.querySelectorAll(".menu-head")].map((h) => h.textContent)).toEqual(["Bots", "Recent chats"]);
    const rows = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(rows.map((r) => r.querySelector(".t")!.textContent)).toEqual(["Orion", "Atlas", "Plan the launch"]);
    expect(rows[0]!.querySelector(".bot-avatar")!.textContent).toBe("O");
    expect(rows[1]!.getAttribute("aria-checked")).toBe("true");
    await act(async () => { rows[2]!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(opened).toHaveBeenCalledWith("conv_plain");
    expect(c.state.conv?.id).toBe("conv_plain");
    expect(root.querySelector(".ag-switch-btn .bot-avatar")).toBeNull();
    expect(root.querySelector(".ag-switch-btn")!.textContent).toContain("Plan the launch");
    await act(() => { root.querySelector<HTMLButtonElement>(".ag-switch-btn")!.click(); });
    expect(root.querySelector('[role="menu"][aria-label="Chats and bots"]')).not.toBeNull();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector('[role="menu"][aria-label="Chats and bots"]')).toBeNull();
    // Every button in the panel is named.
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed).toEqual([]);
  });
});

// ===========================================================================================================================

describe("accessibility of the new pieces", () => {
  it("every button in a chat with images, an inline question and edit actions is named", async () => {
    Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });
    const { c } = await setup();
    const ask = run("r2", { status: "waiting", prompt: "second", steps: [{ id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Q", status: "waiting", request: "req_1", ask: { prompt: "Pick", choices: [{ id: "a", label: "A" }], allowText: true }, startedAt: 1 }], segments: [{ type: "step", stepId: "st1" }] });
    await seed(c, chat([user("m1", "first", [{ kind: "image", label: "chart.png", mediaType: "image/png", data: B64 }]), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("A"), { role: "user", content: "second" }], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "first" }), ask]);
    await act(async () => { await c.attachImageFiles([png(8, "x.png")]); });
    await show(c);
    expect(root.querySelector(".ask-choice")).not.toBeNull();
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
    expect([...root.querySelectorAll("img")].every((i) => i.getAttribute("alt"))).toBe(true);
  });
});

describe("a view drawn before its controller has loaded", () => {
  it("draws what loaded between the first render and the subscription", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    // The order main.tsx uses: render, then load. Here the load settles before the view's effects have run.
    await act(async () => { render(<Chat c={c} />, root); await c.load(); });
    expect(root.querySelector(".composer.hero")).not.toBeNull();
    expect(root.querySelector("main")!.className).toContain("ag-hero");
  });
});

describe("the hero card of a new chat", () => {
  const skill = (name: string, shadowed = false) => ({ id: `profile:${name}`, name, description: `Runs ${name}`, source: "profile", shadowed });

  const chipTexts = () => [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.textContent);

  it("offers the skills a slash would list, then starters for the workspace, all as /name chips", async () => {
    const { c } = await setup({ actions: [action("notes.list.v1"), action("notes.create.v1", "local")] });
    await act(() => c.set({ skills: [skill("standup"), skill("hidden", true), skill("review-pr")] }));
    await show(c);
    expect(root.querySelector("main")!.className).toContain("ag-hero");
    expect(root.querySelector(".ag-dither.hero")).not.toBeNull();
    expect(root.querySelector(".composer-id")!.textContent).toBe("Agent: works through 1 app");
    expect(root.querySelector(".composer-id .hero-orb canvas")).not.toBeNull();
    expect(root.querySelector(".hero-skills-h")!.textContent).toBe("Run a skill or ask anything");
    expect(chipTexts()).toEqual(["/standup", "/review-pr", "/summarize-notes", "/quick-note", "/workspace-brief", "/draft-plan", "/compact"]);
    // Every chip carries the skill mark, and nothing is written under them.
    expect([...root.querySelectorAll(".hero-chip")].every((b) => b.querySelector("svg"))).toBe(true);
    expect(root.querySelector(".hero-skills")!.textContent).not.toContain("Mini asks you");
    await act(() => btn("/review-pr")!.click());
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("/review-pr ");
    await act(() => btn("/compact")!.click());
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("/compact ");
  });

  it("shows starter chips in a workspace with no skills and no apps, and never more than eight", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".hero-skills-h")!.textContent).toBe("Run a skill or ask anything");
    expect(chipTexts()).toEqual(["/workspace-brief", "/draft-plan", "/compact"]);
    await act(() => c.set({ skills: Array.from({ length: 12 }, (_, i) => skill(`skill-${i}`)) }));
    expect(chipTexts()).toHaveLength(8);
    expect(chipTexts().every((t) => t!.startsWith("/skill-"))).toBe(true);
  });

  it("puts a starter that needs finishing in the composer, and does not send it", async () => {
    const { c } = await setup({ actions: [action("notes.create.v1", "local")] });
    await show(c);
    const send = vi.spyOn(c, "send");
    await act(() => btn("/quick-note")!.click());
    const input = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input.value).toBe("Make a note: ");
    expect(document.activeElement).toBe(input);
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector("main")!.className).toContain("ag-hero");
  });

  it("sends a complete starter as it is, and the thread that follows is not a hero", async () => {
    const { c } = await setup();
    await show(c);
    await act(async () => { btn("/workspace-brief")!.click(); });
    await settle(30);
    expect(c.state.conv?.items[0]).toMatchObject({ kind: "user", text: "Give me a brief of this workspace and open apps" });
    expect(root.querySelector("main")!.className).not.toContain("ag-hero");
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(root.querySelector(".ag-dither.thread")).not.toBeNull();
  });

  it("keeps the send button in place but marks it empty until something is typed", async () => {
    const { c } = await setup();
    await show(c);
    const send = byLabel<HTMLButtonElement>("Send")!;
    expect(send.disabled).toBe(true);
    expect(send.className).toContain("empty");
    await type(root.querySelector<HTMLTextAreaElement>("#ag-input")!, "hello");
    expect(send.disabled).toBe(false);
    expect(send.className).not.toContain("empty");
  });

  it("spells the model the same way on the hero card and in a thread", async () => {
    const { c, mini } = await setup();
    mini.model.models = async () => [{ id: "claude-fable-5-2", name: "Fable-5.2", provider: "test", default: true }] as never;
    await act(async () => { await c.load(); });
    await show(c);
    const pick = () => [...root.querySelectorAll<HTMLButtonElement>("button.pick")].find((b) => b.getAttribute("aria-label")?.startsWith("Model:"))!;
    expect(pick().textContent).toContain("Fable 5.2");
    expect(pick().getAttribute("aria-label")).toMatch(/^Model: Fable 5\.2, effort /);
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(pick().textContent).toContain("Fable 5.2");
    expect(pick().textContent).not.toContain("Fable-5.2");
  });

  it("gives Tasks and the run inspector different icons where they sit side by side", async () => {
    const { c } = await setup();
    await show(c);
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    await act(() => byLabel<HTMLButtonElement>("Hide chats")!.click());
    const glyph = (label: string) => root.querySelector(`.ag-head [aria-label="${label}"] svg`)!.innerHTML;
    expect(glyph("Tasks")).not.toBe(glyph("Open run inspector"));
  });

  it("reads a hyphenated model name as words and leaves ids alone", () => {
    expect(displayModelName("Fable-5.2")).toBe("Fable 5.2");
    expect(displayModelName("Claude-Sonnet-4.5")).toBe("Claude Sonnet 4.5");
    expect(displayModelName("gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(displayModelName("claude-fable-5-2")).toBe("claude-fable-5-2");
    expect(displayModelName("Deep")).toBe("Deep");
  });

  it("paints the orb as a dithered disc: clear corners, an opaque centre, a handful of ocean tones", () => {
    const px = new Uint8ClampedArray(ORB_SIZE * ORB_SIZE * 4);
    paintOrb(px, ORB_SIZE);
    const at = (x: number, y: number) => (y * ORB_SIZE + x) * 4;
    expect(px[at(0, 0) + 3]).toBe(0);
    expect(px[at(ORB_SIZE - 1, ORB_SIZE - 1) + 3]).toBe(0);
    expect(px[at(ORB_SIZE >> 1, ORB_SIZE >> 1) + 3]).toBe(255);
    const tones = new Set<string>();
    for (let o = 0; o < px.length; o += 4) if (px[o + 3]) tones.add(`${px[o]},${px[o + 1]},${px[o + 2]}`);
    expect(tones.size).toBeGreaterThan(4);
    expect(tones.size).toBeLessThanOrEqual(11);
    // Blue throughout: no pixel is redder than it is blue.
    for (let o = 0; o < px.length; o += 4) if (px[o + 3]) expect(px[o]).toBeLessThanOrEqual(px[o + 2]);
  });

  it("keeps research and ensemble as pressed buttons with names above the card", async () => {
    const { c } = await setup();
    await show(c);
    const tools = [...root.querySelectorAll<HTMLButtonElement>(".hero-tools button.hero-ib")];
    expect(tools).toHaveLength(3);
    for (const b of tools) expect((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()).not.toBe("");
    const research = tools.find((b) => b.textContent?.includes("Research"))!;
    expect(research.getAttribute("aria-pressed")).toBe("false");
    await act(() => research.click());
    expect(c.state.research).toBe(true);
    expect(research.getAttribute("aria-pressed")).toBe("true");
    const ensemble = byLabel<HTMLButtonElement>("Ensemble (2×2 verify)")!;
    await act(() => ensemble.click());
    expect(c.state.ensemble).toBe(true);
    expect(ensemble.getAttribute("aria-pressed")).toBe("true");
  });

  it("is not shown without a model", async () => {
    const s = stub();
    s.mini.model.models = async () => [];
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    await show(c);
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(root.querySelector(".hero-chip")).toBeNull();
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.disabled).toBe(true);
  });
});


describe("the chat hosted in Mini's shell", () => {
  const hosted = () => Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });

  it("standalone: the chat list is open and the header names the app and the view", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-list")).not.toBeNull();
    expect(root.querySelector(".ag-head .crumb")!.textContent).toBe("Agent");
    expect(root.querySelector(".ag-head .title")!.textContent).toBe("New chat");
  });

  it("starts with the chat list closed and no second title; the list still opens on request", async () => {
    hosted();
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-list")).toBeNull();
    expect(root.querySelector(".ag-head .crumb")).toBeNull();
    expect(root.querySelector(".ag-head .crumb-sep")).toBeNull();
    expect(root.querySelector(".ag-head .title")).toBeNull();
    // A new chat is already open: the header does not offer another.
    expect(root.querySelector('.ag-head [aria-label="New chat"]')).toBeNull();
    await act(() => byLabel<HTMLButtonElement>("Show chats")!.click());
    expect(root.querySelector(".ag-list")).not.toBeNull();
    expect(byLabel("Search chats")).not.toBeNull();
    await act(() => byLabel<HTMLButtonElement>("Hide chats")!.click());
    expect(root.querySelector(".ag-list")).toBeNull();
  });

  it("tells the shell the title of a new chat, of Tasks, and of the chat that is open", async () => {
    hosted();
    const { c, mini } = await setup();
    const titles = vi.spyOn(mini.ui, "setTitle");
    await show(c);
    expect(titles).toHaveBeenLastCalledWith("New chat", "Agent");
    await act(() => byLabel<HTMLButtonElement>("Tasks")!.click());
    expect(titles).toHaveBeenLastCalledWith("Tasks", "Agent");
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(titles).toHaveBeenLastCalledWith("Notes", "Agent");
    expect(root.querySelector(".ag-head .title")).toBeNull();
    expect(root.querySelector('.ag-head [aria-label="New chat"]')).not.toBeNull();
  });
});

describe("the Night Shift backdrop behind a new chat and an open thread", () => {
  /** Paint a variant and read it back: alpha at a point, the palette colours in use, and the mean painted brightness. */
  function painted(variant: "hero" | "thread", cols = 360, rows = 300) {
    const px = new Uint8ClampedArray(cols * rows * 4);
    paintDither(px, cols, rows, variant);
    const alpha = (nx: number, ny: number) => px[(Math.floor(ny * rows) * cols + Math.floor(nx * cols)) * 4 + 3];
    const counts = new Map<string, number>();
    let lum = 0;
    for (let o = 0; o < px.length; o += 4) {
      const k = `${px[o]},${px[o + 1]},${px[o + 2]}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      lum += (0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]) / 255;
    }
    // Tones that cover a real share of the picture, not a stray pixel or two.
    const tones = [...counts.values()].filter((n) => n > cols * rows * 0.005).length;
    return { px, alpha, tones, meanLum: lum / (cols * rows) };
  }

  it("hero: the full, opaque scene in many dithered moss and olive tones", () => {
    const hero = painted("hero");
    for (let o = 3; o < hero.px.length; o += 4) expect(hero.px[o]).toBe(255);
    expect(hero.tones).toBeGreaterThanOrEqual(12);
  });

  it("thread: as rich in tone as the hero, not crushed into the darkest moss", () => {
    const hero = painted("hero"), thread = painted("thread");
    expect(thread.tones).toBeGreaterThanOrEqual(12);
    expect(thread.tones).toBeGreaterThanOrEqual(hero.tones - 3);
    // The old thread scaled brightness by 0.62; the streaks now keep (about) the hero's light.
    expect(thread.meanLum).toBeGreaterThan(hero.meanLum * 0.85);
  });

  it("thread: clear at the canopy, the sunbeam's entry, the undergrowth and the margins, quiet behind the reading lane", () => {
    const { alpha } = painted("thread");
    const open = [alpha(0.5, 0.08), alpha(0.5, 0.2), alpha(0.75, 0.04), alpha(0.04, 0.96), alpha(0.08, 0.5), alpha(0.92, 0.5), alpha(0.15, 0.7), alpha(0.85, 0.7)];
    for (const a of open) expect(a).toBeGreaterThan(160);
    const lane = alpha(0.5, 0.55);
    // A crisp ambient presence, never a hole: between 0.22 and 0.30 opacity.
    expect(lane).toBeGreaterThanOrEqual(Math.round(255 * 0.22));
    expect(lane).toBeLessThanOrEqual(Math.round(255 * 0.3));
    expect(Math.min(...open)).toBeGreaterThan(lane * 2);
  });

  it("thread: the mask has no hard edge and stays within its two opacities", () => {
    let last = threadAlpha(0, 0.6);
    for (let i = 1; i <= 200; i++) {
      const a = threadAlpha(i / 200, 0.6);
      expect(Math.abs(a - last)).toBeLessThan(0.05);
      last = a;
    }
    for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) {
      const a = threadAlpha(x / 10, y / 10);
      expect(a).toBeGreaterThanOrEqual(THREAD_ALPHA_LANE - 1e-9);
      expect(a).toBeLessThanOrEqual(THREAD_ALPHA_OPEN + 1e-9);
    }
  });

  it("marks an open thread for its reading cushions; a new chat stays the hero", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-main.ag-hero")).not.toBeNull();
    expect(root.querySelector(".ag-main.ag-art-thread")).toBeNull();
    expect(root.querySelector(".ag-dither.hero")).not.toBeNull();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(root.querySelector(".ag-main.ag-art-thread")).not.toBeNull();
    expect(root.querySelector(".ag-dither.thread")).not.toBeNull();
    // Tasks has no backdrop, so no cushions either.
    await act(() => byLabel<HTMLButtonElement>("Tasks")!.click());
    expect(root.querySelector(".ag-dither")).toBeNull();
    expect(root.querySelector(".ag-main.ag-art-thread")).toBeNull();
  });
});

describe("other views hosted in Mini's shell repeat none of its chrome", () => {
  const hosted = () => Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });

  it("side panel: standalone names the app; hosted leaves that to the shell and titles the pane", async () => {
    const { c } = await setup();
    await act(() => render(<Panel c={c} />, root));
    expect(root.querySelector(".ag-head .crumb")!.textContent).toBe("Agent");
    await act(() => render(null, root));
    hosted();
    const titles = vi.spyOn(c.mini.ui, "setTitle");
    await act(() => render(<Panel c={c} />, root));
    expect(root.querySelector(".ag-head .crumb")).toBeNull();
    expect(root.querySelector(".ag-head .crumb-sep")).toBeNull();
    expect(root.querySelector(".ag-switch-btn")).not.toBeNull();
    expect(titles).toHaveBeenLastCalledWith("Agent", "Agent");
  });

  it("Tasks: hosted, the heading stays for screen readers but is not drawn a second time", async () => {
    const { c } = await setup();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    expect(root.querySelector("h1")!.className).toBe("t-head");
    await act(() => render(null, root));
    hosted();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    const h = root.querySelector("h1")!;
    expect(h.textContent).toBe("Tasks");
    expect(h.className).toBe("visually-hidden");
  });

  it("run inspector: titles the pane with the run, without the app's name", async () => {
    const { c } = await setup();
    const titles = vi.spyOn(c.mini.ui, "setTitle");
    await c.store.saveRun(run("run_1"));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
    expect(titles).toHaveBeenLastCalledWith("Run", "Tidy my notes");
  });
});
