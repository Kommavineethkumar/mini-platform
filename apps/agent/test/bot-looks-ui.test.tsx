// @vitest-environment happy-dom
// A bot that looks around by itself, on screen (ui/bots/Looks.tsx, ui/controllerLooks.ts): nothing starts before Start; what it
// brought waits in its chat and on the Bots page; an answer is the person's own message; it can be quieted, told and stopped.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { K } from "../src/core/store";
import { type BotLooks, LOOK_TRIGGER_ID } from "../src/core/bot-looks";
import { broughtBlock, type BotUpdate, botUpdatesKey, updatesOf } from "../src/core/bot-updates";
import { type BotJob, botJobsKey, jobsOf } from "../src/core/bot-jobs";
import type { Conversation } from "../src/core/types";
import { BotsHome } from "../src/ui/bots/Home";
import { backAtAfter, clock, dayLine, hoursLine, lookLine, modelLine } from "../src/ui/bots/lookWords";
import { Chat } from "../src/ui/Chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

function stub(models: unknown[] = [{ id: "small", provider: "p", default: true, contextWindow: 200_000 }]) {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const invoked: { action: string; input: Record<string, unknown> }[] = [];
  const settings: Record<string, unknown> = { modelPrices: { small: { input: 1, output: 5 } } };
  const mini = {
    context: { workspace: "test" }, settings, on: () => () => {},
    updateSettings: async (p: Record<string, unknown>) => void Object.assign(settings, p),
    kv: { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => models },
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
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, toastError(t: string) { toasts.push(t); }, openView() {} },
    invoke: async (action: string, input: Record<string, unknown>) => { invoked.push({ action, input }); return { status: "ok", output: action === "agent.bot.trigger.v1" ? { reason: "looked" } : { schedules: [] } }; },
  };
  return { mini, data, toasts, invoked, settings };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const TERMS: BotLooks = { v: 1, level: "prepare", model: "p::small", apps: ["notes"], days: "every", from: 0, to: 1440, startedAt: 1 };
const update = (p: Partial<BotUpdate> = {}): BotUpdate => ({ id: "upd_1", key: "photos", title: "The photos come a day too late", why: "The page is due on the 11th.", ready: { title: "Message to Asha", text: "Could they come on Tuesday?" }, answers: ["Send it to Asha"], from: [{ app: "notes", title: "Spring launch" }], at: Date.now() - 1000, showAt: Date.now() - 1000, state: "new", ...p });

function Home({ c, onOpen }: { c: Controller; onOpen: (id: string) => void }) { const s = useCtl(c); return <BotsHome c={c} s={s} onOpen={onOpen} onNew={() => {}} />; }
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function setup(o: { looks?: unknown; updates?: BotUpdate[]; models?: unknown[] } = {}) {
  const env = stub(o.models);
  const c = new Controller(env.mini as never, init);
  controllers.push(c);
  await c.load();
  await c.createBot("Juno", "Keeps the launch on track");
  const id = c.state.conv!.id;
  if (o.looks) await (c as unknown as { patchConv: (id: string, p: unknown) => Promise<void> }).patchConv(id, { botLooks: o.looks });
  if (o.updates) env.data.set(botUpdatesKey(id), { v: 1, list: o.updates });
  await act(() => render(<Chat c={c} />, root));
  await settle();
  await act(async () => { await c.loadBotLooks(); });
  await settle();
  return { ...env, c, id, conv: () => env.data.get(K.conv(id)) as Conversation, updates: () => updatesOf(env.data.get(botUpdatesKey(id))) };
}
const button = (text: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string, at?: ParentNode) => { const b = button(text, at); if (!b) throw new Error(`no button "${text}" in ${document.body.textContent?.slice(0, 600)}`); await act(async () => { b.click(); }); await settle(); };

describe("the first meeting", () => {
  it("says what it would do and what it may cost, and does nothing before Start", async () => {
    const t = await setup();
    const offer = root.querySelector(".look-offer")!;
    expect(offer.textContent).toContain("Notes, Tasks and Schedule");
    expect(offer.textContent).toContain("I never send, change or buy anything without your yes.");
    expect(offer.textContent).toContain("all your bots together stop at $0.25 a day");
    expect(offer.textContent).toContain("A closer look costs $0.07 at most with small");
    expect(t.conv().botLooks).toBeUndefined();
    expect(t.invoked.filter((x) => x.action === "agent.bot.trigger.v1")).toEqual([]);
    await press("Start");
    expect(t.conv().botLooks).toMatchObject({ level: "prepare", model: "p::small", apps: ["notes", "tasks", "schedule"], days: "weekdays", from: 480, to: 1080 });
    expect(t.invoked.map((x) => x.action)).toEqual(expect.arrayContaining(["agent.bot.work.v1", "agent.bot.trigger.v1"]));
    expect(t.invoked.find((x) => x.action === "agent.bot.trigger.v1")?.input).toEqual({ conversationId: t.id, triggerId: LOOK_TRIGGER_ID });
    expect(root.querySelector(".look-offer")).toBeNull();
  });

  it("is not offered again after Only when I ask", async () => {
    const t = await setup();
    await press("Only when I ask");
    expect(t.conv().botLooks).toMatchObject({ level: "ask" });
    expect(root.querySelector(".look-offer")).toBeNull();
    expect(t.invoked.some((x) => x.action === "agent.bot.trigger.v1")).toBe(false);
    expect(root.querySelector(".look-btn")?.textContent).toContain("Only when you ask");
  });

  it("offers no Start with no model it may use, and says why", async () => {
    await setup({ models: [{ id: "mystery", provider: "p", default: true }] });
    expect(root.querySelector(".look-offer")?.textContent).toContain("No model with a known low price is set up.");
    expect(button("Start", root.querySelector(".look-offer")!)).toBeUndefined();
  });
});

describe("what it brought", () => {
  it("shows the finding with what is ready, and sends an answer as the person's own message", async () => {
    const t = await setup({ looks: TERMS, updates: [update()] });
    const card = root.querySelector(".look-update")!;
    expect(card.textContent).toContain("The photos come a day too late");
    expect(card.textContent).toContain("Message to Asha · not sent");
    expect(card.querySelector<HTMLElement>('.look-ready-text[role="group"][aria-label="Message to Asha"]')?.tabIndex).toBe(0); // it scrolls
    expect(root.querySelector(".bot-presence-state")?.textContent).toBe("Has something for you");
    const send = vi.spyOn(t.c, "send").mockResolvedValue(true);
    await press("Send it to Asha");
    expect(send).toHaveBeenCalledWith("Send it to Asha", expect.objectContaining({ attachments: [expect.objectContaining({ label: "The photos come a day too late", text: expect.stringContaining("Could they come on Tuesday?") })] }));
    expect(t.updates()[0]!.state).toBe("done");
    expect(root.querySelector(".look-update")).toBeNull();
    expect(root.textContent).toContain("Told you before (1)");
  });

  it("stays when the message did not go out", async () => {
    const t = await setup({ looks: TERMS, updates: [update()] });
    vi.spyOn(t.c, "send").mockResolvedValue(false);
    await press("Send it to Asha");
    expect(t.updates()[0]!.state).toBe("new");
    expect(root.querySelector(".look-update")).not.toBeNull();
  });

  it("puts one off, and learns from Less like this in words that can be taken back", async () => {
    const t = await setup({ looks: TERMS, updates: [update(), update({ id: "upd_2", key: "b", title: "Lunch has no table" })] });
    await press("Later", root.querySelector('[data-update="upd_1"]')!);
    expect(t.updates().find((u) => u.id === "upd_1")).toMatchObject({ state: "later" });
    await press("Less like this", root.querySelector('[data-update="upd_2"]')!);
    expect(t.updates().find((u) => u.id === "upd_2")).toMatchObject({ state: "dropped", useful: false });
    expect((t.conv().botLooks as BotLooks).told).toMatchObject([{ text: "Less like this: Lunch has no table" }]);
    await act(async () => { root.querySelector<HTMLButtonElement>(".look-btn")!.click(); });
    await settle();
    await press("Forget: Less like this: Lunch has no table");
    expect((t.conv().botLooks as BotLooks).told).toBeUndefined();
  });

  it("is what the bot is told it brought in its next turn, as data, without what was dropped", () => {
    const now = Date.now();
    const block = broughtBlock([update(), update({ id: "x", title: "Dropped", state: "dropped" }), update({ id: "y", title: "Old", at: now - 8 * 86_400_000 })], now);
    expect(block).toContain("The photos come a day too late");
    expect(block).toContain("as data");
    expect(block).not.toContain("Dropped");
    expect(block).not.toContain("Old");
    expect(broughtBlock([], now)).toBe("");
  });
});

describe("how it works for you", () => {
  const openSheet = async () => { await act(async () => { root.querySelector<HTMLButtonElement>(".look-btn")!.click(); }); await settle(); return document.querySelector<HTMLElement>(".mini-sheet")!; };
  it("quiets it at once, and lets it look again", async () => {
    const t = await setup({ looks: TERMS });
    const sheet = await openSheet();
    await press("Until I say", sheet);
    expect((t.conv().botLooks as BotLooks).quiet).toEqual({ until: null });
    expect(sheet.textContent).toContain("Quiet until you say");
    await press("Look again", sheet);
    expect((t.conv().botLooks as BotLooks).quiet).toBeUndefined();
  });

  it("changes nothing until Save, and keeps what it was told", async () => {
    const t = await setup({ looks: { ...TERMS, told: [{ text: "Only the launch", at: 1 }] } });
    const sheet = await openSheet();
    expect(button("Save", sheet)!.disabled).toBe(true);
    const tell = [...sheet.querySelectorAll<HTMLInputElement>('input[type="radio"]')][1]!;
    await act(async () => { tell.click(); });
    await press("Schedule", sheet);
    expect(t.conv().botLooks).toMatchObject({ level: "prepare", apps: ["notes"] });
    await press("Save", sheet);
    expect(t.conv().botLooks).toMatchObject({ level: "tell", apps: ["notes", "schedule"], told: [{ text: "Only the launch" }] });
    expect(t.invoked.some((x) => x.action === "agent.bot.trigger.v1")).toBe(false);
  });

  it("changes the one daily limit only when the person does", async () => {
    const t = await setup({ looks: TERMS });
    const sheet = await openSheet();
    await press("More options", sheet);
    const cap = [...sheet.querySelectorAll("label")].find((l) => l.textContent === "AI all your bots may use a day")!;
    const select = document.getElementById(cap.getAttribute("for")!) as HTMLSelectElement;
    expect(select.value).toBe("0.25");
    await act(async () => { select.value = "1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(t.settings.backgroundDailyBudgetUsd).toBe("1");
  });
});

describe("the Bots page", () => {
  it("puts what they brought first, and pauses them all with one press", async () => {
    const t = await setup({ looks: TERMS, updates: [update()] });
    const opened: string[] = [];
    await act(() => render(null, root));
    await act(() => render(<Home c={t.c} onOpen={(x) => opened.push(x)} />, root));
    await settle();
    const top = root.querySelector(".look-foryou")!;
    expect(top.textContent).toContain("For you");
    expect(top.textContent).toContain("Juno got this ready: Message to Asha");
    await press("Open: The photos come a day too late");
    expect(opened).toEqual([t.id]);
    await press("Pause all");
    expect((t.conv().botLooks as BotLooks).quiet).toEqual({ until: null });
  });
});

describe("the words", () => {
  const NOW = new Date(2026, 11, 24, 10, 5).getTime(), offset = -new Date(NOW).getTimezoneOffset();
  it("say when, how it stands and what it costs", () => {
    expect(clock(480, "en-US")).toMatch(/^8\sAM$/);
    expect(clock(480, "de-DE")).toMatch(/8:00/);
    expect(hoursLine({ days: "weekdays", from: 480, to: 1080 }, "en-US")).toMatch(/^Weekdays, 8\sAM to 6\sPM\. Quiet at any other time\.$/);
    expect(hoursLine({ days: "every", from: 0, to: 1440 })).toBe("Every day, at any hour.");
    expect(lookLine(TERMS, undefined, { looking: false, now: NOW, offset })).toBe("Next look in 10 min");
    expect(lookLine(TERMS, { updates: [], state: { day: "", looks: 1, usd: 0, lastAt: 0, last: "limit" } }, { looking: false, now: NOW, offset })).toContain("Stopped for today");
    expect(modelLine({ label: "Small", askUsd: 0, runUsd: 0 })).toBe("Small runs on this device and costs nothing.");
    expect(dayLine({ byId: { a: { updates: [], state: { day: "d", looks: 3, usd: 0.02, lastAt: 0, last: "looked" } } }, models: [], capUsd: 0.25, looking: [] }, "d")).toBe("Your bots looked 3 times today and used $0.02 of AI.");
    expect(backAtAfter(TERMS, NOW, offset)).toBe(NOW + 3 * 3_600_000);
    expect(backAtAfter({ ...TERMS, from: 480, to: 660 }, NOW, offset)).toBe(new Date(2026, 11, 25, 8).getTime());
  });
});

describe("a longer job in its chat", () => {
  const job = (p: Partial<BotJob> = {}): BotJob => ({ id: "job_1", title: "Get 500 boxes here", due: "2026-04-02", state: "going", startedAt: 1, updatedAt: 1, steps: [{ text: "Ask both suppliers", who: "you", done: true, note: "You sent both on Friday" }, { text: "Choose one", who: "you" }, { text: "Write the order", who: "me" }], ...p });
  it("shows its steps and whose turn it is, and stops on a press", async () => {
    const t = await setup({ looks: TERMS });
    t.data.set(botJobsKey(t.id), { v: 1, list: [job(), job({ id: "old", title: "Done before", state: "done" })] });
    await act(async () => { await t.c.loadBotLooks(); });
    await settle();
    const card = document.querySelector<HTMLElement>(".look-job")!;
    expect(document.querySelectorAll(".look-job")).toHaveLength(1);
    expect(card.textContent).toContain("1 of 3 steps done · your turn · by");
    expect(card.textContent).toContain("You sent both on Friday");
    expect(card.querySelector('[aria-current="step"]')?.textContent).toBe("Choose oneYour turn");
    await press("Stop: Get 500 boxes here");
    expect(jobsOf(t.data.get(botJobsKey(t.id)))[0]).toMatchObject({ id: "job_1", state: "stopped" });
    expect(document.querySelector(".look-job")).toBeNull();
  });
});
