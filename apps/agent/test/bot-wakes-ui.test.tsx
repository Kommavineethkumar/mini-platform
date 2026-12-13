// @vitest-environment happy-dom
// Labs: Wake me later, in Bot Studio: the wake-ups a bot set itself are listed with their notes and can be cancelled; with the
// lab off the card is absent and nothing is read; a deleted bot leaves no wake-ups behind in storage.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botWakesKey, WAKE_PREFIX } from "../src/core/bot-wakes";
import { AgentStore, convKeys, K, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { action } from "./fake";

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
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

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

async function setup(settings: Record<string, unknown>, waits: { id: string; at: number; note: string }[] = []) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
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
    await act(async () => { render(<Studio c={c} />, root); });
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
    await act(async () => { render(<Studio c={c} />, root); });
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
    await act(async () => { render(<Studio c={c} />, root); });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await settle();
    expect(card()).toBeNull();
    expect(document.body.textContent).not.toContain("Check the build");
  });

  it("says so when none are waiting", async () => {
    const { c, id } = await setup({ labsWakeLater: true });
    await act(async () => { render(<Studio c={c} />, root); });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await settle();
    expect(card()?.textContent).toContain("No wake-ups waiting.");
  });
});

describe("the lab switch turning while the Agent is open (Labs: Wake me later)", () => {
  it("registers the bots' schedules with the host again, so wake-ups join or leave it at once", async () => {
    const s = stub({ labsWakeLater: true });
    const heard: ((v: Record<string, unknown>) => void)[] = [];
    const mini = { ...s.mini, on: (ev: string, fn: (v: Record<string, unknown>) => void) => { if (ev === "settings") heard.push(fn); return () => {}; } };
    const c = new Controller(mini as never, init);
    controllers.push(c);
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
