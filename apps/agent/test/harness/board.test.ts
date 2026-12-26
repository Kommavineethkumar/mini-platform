// A Board task picks one of the person's setups (core/harness/board.ts): only their own, only how to work, and never anything looser.
import { describe, expect, it, vi } from "vitest";
import { OWN_SETUPS } from "../../src/core/harness/builtin";
import { fitTaskChat, isOnlyWork, onlyWork, readTaskWords, setupForTask } from "../../src/core/harness/board";
import { openWork } from "../../src/core/harness/work";
import { parseLaunch } from "../../src/core/launch";
import { SETUPS_KEY, workingSetupOf, type Setup } from "../../src/core/setups";
import { AgentStore, K } from "../../src/core/store";
import { workChat, workChatId } from "../../src/core/work";
import type { Conversation } from "../../src/core/types";
import { SetupActions } from "../../src/ui/controllerSetups";
import type { UiState } from "../../src/ui/uiState";
import { FakePlatform } from "../fake";

const PERF = OWN_SETUPS[0]!;
const kvOf = () => new FakePlatform({ actions: [], script: [] }).store;
const LOOSE: Setup = { ...PERF, id: "mine", name: "Speed", mode: "full", model: "p::big", maxSteps: 200, apps: ["files.*"], work: { spec: { ...PERF.work!.spec } } };

describe("which setup a task gets", () => {
  it("is none until the person used one of Mini's, and then the one that fits", async () => {
    const kv = kvOf(), task = { title: "The start page is slow" };
    expect(await setupForTask(kv, task)).toBeUndefined();
    await kv.set(K.harnessKept(PERF.id), { used: 1 });
    expect(await setupForTask(kv, task)).toEqual({ setup: onlyWork(PERF), why: "the title says “slow”" });
    expect(await setupForTask(kv, { title: "Buy new chairs" })).toBeUndefined();
  });

  it("brings how to work and nothing that is the person's to allow", async () => {
    const kv = kvOf();
    await kv.set(SETUPS_KEY, [LOOSE]);
    const p = (await setupForTask(kv, { title: "Anything", labels: ["Speed"] }))!;
    expect(p.why).toBe("the label is Speed");
    expect(Object.keys(p.setup).sort()).toEqual(["id", "name", "work"]);
    expect(isOnlyWork(p.setup)).toBe(true);
    expect(isOnlyWork(LOOSE)).toBe(false);
  });
});

describe("a bot's task", () => {
  it("runs by the owner's setup in the chat of that task, follows the task when it changes, and keeps the bot's own limits", async () => {
    const kv = kvOf(), store = new AgentStore(kv);
    await kv.set(SETUPS_KEY, [LOOSE]);
    const bot = { id: "b1", title: "Fixer", createdAt: 1, updatedAt: 1, items: [], history: [], bot: true, botMode: "ask" } as unknown as Conversation;
    await store.saveConversation(workChat(bot, "t1", 1));
    const id = workChatId("b1", "t1");
    await fitTaskChat(store, id, readTaskWords({ title: "Make the list fast", labels: ["ui"] }), 5);
    const chat = (await store.getConversation(id))!;
    expect(chat.setup).toMatchObject({ id: "mine", name: "Speed" });
    expect(chat.setup!.mode).toBeUndefined();
    expect(chat.botMode).toBe("ask");
    expect(workingSetupOf(chat, {})?.id).toBe("mine");
    expect(await openWork(kv, id)).toMatchObject({ setup: "mine", picked: "the title says “fast”" });
    await fitTaskChat(store, id, readTaskWords({ title: "Order lunch" }), 6);
    expect((await store.getConversation(id))!.setup).toBeUndefined();
  });
});

describe("Run with Agent", () => {
  it("takes the task's words from the Board alone, and bounds them", () => {
    const task = { title: "x".repeat(900), labels: [1, "slow", "y".repeat(200)], notes: "n" };
    expect(parseLaunch({ prompt: "Do it", source: "teamboard", task }).task).toEqual({ title: "x".repeat(300), labels: ["slow", "y".repeat(60)], notes: "n" });
    expect(parseLaunch({ prompt: "Do it", source: "notes", task }).task).toBeUndefined();
    expect(parseLaunch({ prompt: "Do it", source: "teamboard", task: "slow" }).task).toBeUndefined();
  });

  it("changes nothing of how much the chat asks, also when it is opened again", async () => {
    let state = { model: "p::small", effort: "medium", thinking: "on", interactionMode: "act", mode: "ask", research: false, modelsLoaded: true, models: [{ id: "small", provider: "p" }, { id: "big", provider: "p" }], setups: [LOOSE], setupsSheet: { open: false }, session: { running: false, queue: [] } } as unknown as UiState;
    const set = (p: Partial<UiState>) => { state = { ...state, ...p }; };
    const a = new SetupActions({ kv: { get: vi.fn(async () => null), set: vi.fn() } as never, getState: () => state, set, isDisposed: () => false, setModel: (model) => set({ model }), defaults: () => ({ mode: "ask", interactionMode: "act" }), newId: () => "x", editConv: async () => undefined });
    expect(await a.choose("mine", true)).toBe(true);
    expect(state).toMatchObject({ mode: "ask", model: "p::small", setup: { name: "Speed" } });
    set({ setup: undefined });
    a.follow({ id: "c9", setup: onlyWork(LOOSE) });
    expect(state).toMatchObject({ mode: "ask", model: "p::small", setup: { name: "Speed" } });
  });
});
