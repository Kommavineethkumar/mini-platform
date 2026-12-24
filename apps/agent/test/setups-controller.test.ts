// `SetupActions` (src/ui/controllerSetups.ts): saving, picking and leaving a setup, and what follows the person between chats.
import { describe, expect, it } from "vitest";
import { SETUPS_KEY, type Setup } from "../src/core/setups";
import type { Conversation } from "../src/core/types";
import { SetupActions } from "../src/ui/controllerSetups";
import type { UiState } from "../src/ui/uiState";

const DEEP: Setup = { id: "deep", name: "Deep work", model: "p::big", effort: "max", interactionMode: "plan", mode: "full", research: true, apps: ["notes.*"] };

const DEFAULTS = { mode: "ask", interactionMode: "act" } as const;

function setup(saved: Setup[] = [DEEP]) {
  const kv = new Map<string, unknown>([[SETUPS_KEY, saved]]);
  const chats = new Map<string, Conversation>();
  let state = {
    model: "p::small", effort: "medium", thinking: "on", interactionMode: "act", mode: "ask", research: false, modelsLoaded: true,
    models: [{ id: "small", provider: "p" }, { id: "big", provider: "p" }], setups: [], setupsSheet: { open: false }, session: { running: false, queue: [] },
  } as unknown as UiState;
  let n = 0;
  const set = (p: Partial<UiState>) => { state = { ...state, ...p }; };
  const a = new SetupActions({
    kv: { get: async <T,>(k: string) => kv.get(k) as T, set: async (k, v) => { kv.set(k, v); } },
    getState: () => state, set, isDisposed: () => false, setModel: (model) => set({ model }), defaults: () => DEFAULTS, newId: () => `su_${++n}`,
    editConv: async (fn) => { const saved = chats.get(state.conv?.id ?? ""); if (!saved) throw new Error("No chat"); const c = structuredClone(saved); if (fn(c) !== false) { chats.set(c.id, c); set({ conv: c }); } },
  });
  const chat = (id: string, more: Partial<Conversation> = {}) => { const c = { id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], ...more } as Conversation; chats.set(id, c); return c; };
  /** What `Controller.open` and `enterNewChat` do: show the chat with the two settings it keeps, then settle its setup. */
  const show = (c?: Conversation) => {
    const fromChat = !!state.conv;
    set({ conv: c, ...(c || fromChat ? { mode: c?.permission ?? DEFAULTS.mode, interactionMode: c?.interactionMode ?? DEFAULTS.interactionMode } : {}) });
    a.follow(c, !!c || fromChat);
  };
  return { a, kv, chats, chat, show, set, get s() { return state; } };
}

const choices = (s: UiState) => [s.model, s.effort, s.thinking, s.mode, s.research];
const PLAIN = ["p::small", "medium", "on", "ask", false];

describe("using a setup", () => {
  it("fills in the message box and stays with the chat", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    expect(await t.a.choose("deep")).toBe(true);
    expect(choices(t.s)).toEqual(["p::big", "max", "hard", "full", true]);
    expect(t.s.interactionMode).toBe("plan");
    expect(t.chats.get("one")?.setup).toEqual(DEEP);
  });

  it("does not follow the person into the next chat, or a new one", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    t.show(t.chat("two"));
    expect(t.s.setup).toBeUndefined();
    expect(choices(t.s)).toEqual(PLAIN);
    t.show(t.chats.get("one"));
    expect(t.s.setup?.id).toBe("deep");
    t.show(undefined);
    expect(choices(t.s)).toEqual(PLAIN);
  });

  it("keeps how much it asks on the chat, and gives it back when it is taken off", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    expect(t.chats.get("one")?.permission).toBe("full");
    t.show(t.chat("two"));
    t.show(t.chats.get("one"));
    expect(t.s.mode).toBe("full");
    await t.a.choose(undefined);
    expect([t.s.mode, t.s.interactionMode, t.chats.get("one")?.permission]).toEqual(["ask", "act", undefined]);
  });

  it("never changes how much an opened chat asks: what was picked there stands, looser or stricter than the setup", async () => {
    const t = setup([{ ...DEEP, mode: "read" }]);
    await t.a.load();
    t.show(t.chat("one", { setup: { ...DEEP, mode: "read" }, permission: "full" }));
    expect(t.s.mode).toBe("full");
    expect(t.s.model).toBe("p::big");
    // Leaving it for a chat that only looks leaves that chat as strict as it was.
    t.show(t.chat("look", { permission: "read" }));
    expect([t.s.setup, t.s.mode]).toEqual([undefined, "read"]);
  });

  it("makes its chats ask more when the setup was changed to, and never less", async () => {
    const t = setup([{ ...DEEP, mode: "read" }]);
    await t.a.load();
    t.show(t.chat("one", { setup: DEEP, permission: "full" }));
    expect(t.s.mode).toBe("read");
    const u = setup([DEEP]);
    await u.a.load();
    u.show(u.chat("one", { setup: { ...DEEP, mode: "ask" } }));
    expect(u.s.mode).toBe("ask");
  });

  it("leaves a choice the person made since alone when it is taken off", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    t.set({ model: "p::small", effort: "low", thinking: "off" });
    await t.a.choose(undefined);
    expect(choices(t.s)).toEqual(["p::small", "low", "off", "ask", false]);
    expect(t.chats.get("one")?.setup).toBeUndefined();
  });

  it("brings back Act, Plan or Review for a new chat and when it is taken off, not in a chat that has its own", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one", { interactionMode: "act" }));
    await t.a.choose("deep");
    expect(t.chats.get("one")?.interactionMode).toBe("plan");
    await t.a.choose(undefined);
    expect([t.s.interactionMode, t.chats.get("one")?.interactionMode]).toEqual(["act", "act"]);
    await t.a.choose("deep");
    t.set({ interactionMode: "plan" });
    t.show(t.chat("two", { interactionMode: "plan" }));
    expect(t.s.interactionMode).toBe("plan");
    t.show(t.chats.get("one"));
    t.show(undefined);
    expect(t.s.setup).toBeUndefined();
  });

  it("says what the person's own choices are while it is on, for a run in another chat", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    expect(t.a.around()).toEqual({ model: "p::small", effort: "medium", thinking: "on", interactionMode: "act", mode: "ask", research: false });
    t.set({ mode: "read" });
    expect(t.a.around().mode).toBe("read");
  });

  it("keeps the setup picked for a new chat when that chat is made", async () => {
    const t = setup();
    await t.a.load();
    t.show(undefined);
    await t.a.choose("deep");
    // Its first run saved it on the chat, with how it works and asks (loop.ts); the chat then opens.
    t.show(t.chat("made", { setup: DEEP, interactionMode: "plan", permission: "full" }));
    expect(choices(t.s)).toEqual(["p::big", "max", "hard", "full", true]);
  });

  it("waits for a running task, and is never used on a bot", async () => {
    const t = setup();
    await t.a.load();
    t.show(t.chat("one"));
    t.set({ session: { running: true, queue: [] } as never });
    expect(await t.a.choose("deep")).toBe(false);
    expect(t.s.info).toContain("Wait for the task to finish");
    t.set({ session: { running: false, queue: [] } as never });
    t.show(t.chat("bot", { bot: true, setup: DEEP }));
    expect(t.s.setup).toBeUndefined();
    expect(await t.a.choose("deep")).toBe(false);
  });

  it("says when its model is gone and keeps the chat's own", async () => {
    const t = setup([{ ...DEEP, model: "p::gone" }]);
    await t.a.load();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    expect(t.s.model).toBe("p::small");
    expect(t.s.info).toContain("not available now");
    expect(t.s.setup?.id).toBe("deep");
  });

  it("uses the saved list's newer version of the setup a chat has", async () => {
    const t = setup([{ ...DEEP, effort: "low" }]);
    await t.a.load();
    t.show(t.chat("one", { setup: DEEP }));
    expect(t.s.effort).toBe("low");
  });
});

describe("saving and deleting", () => {
  it("makes one from the message box and uses it", async () => {
    const t = setup([]);
    await t.a.open();
    t.a.startNew();
    expect(t.kv.get(SETUPS_KEY)).toEqual([]);
    await t.a.save({ name: " Quick ", maxSteps: 5, apps: ["mail.*"] });
    expect(t.kv.get(SETUPS_KEY)).toEqual([{ id: "su_1", name: "Quick", model: "p::small", effort: "medium", interactionMode: "act", mode: "ask", research: false, maxSteps: 5, apps: ["mail.*"] }]);
    expect(t.s.setup?.name).toBe("Quick");
    expect(t.s.setupsSheet).toMatchObject({ open: true, notice: "Quick saved.", saving: false });
  });

  it("refuses no name and a name already used, and keeps the editor", async () => {
    const t = setup();
    await t.a.open();
    t.a.startNew();
    await t.a.save({ name: "  ", apps: [] });
    expect(t.s.setupsSheet.error).toBe("Give the setup a name.");
    await t.a.save({ name: "deep WORK", apps: [] });
    expect(t.s.setupsSheet).toMatchObject({ error: "You already have a setup called deep WORK. Choose another name.", isNew: true });
    expect(t.kv.get(SETUPS_KEY)).toEqual([DEEP]);
  });

  it("keeps one saved in another window meanwhile, and drops a limit whose box was emptied", async () => {
    const t = setup();
    await t.a.open();
    t.a.edit("deep");
    t.kv.set(SETUPS_KEY, [DEEP, { id: "other", name: "Other" }]);
    await t.a.save({ name: "Deep work", apps: [] });
    const { apps: _apps, ...open } = DEEP;
    expect(t.kv.get(SETUPS_KEY)).toEqual([open, { id: "other", name: "Other" }]);
  });

  it("deletes from the list and leaves a chat that uses it with its limits", async () => {
    const t = setup();
    await t.a.open();
    t.show(t.chat("one"));
    await t.a.choose("deep");
    await t.a.remove("deep");
    expect(t.kv.get(SETUPS_KEY)).toEqual([]);
    expect(t.chats.get("one")?.setup).toEqual(DEEP);
    expect(t.s.setup).toEqual(DEEP);
  });

  it("moves to another model and keeps the rest", async () => {
    const t = setup();
    await t.a.load();
    await t.a.setModel("deep", "p::small");
    expect(t.kv.get(SETUPS_KEY)).toEqual([{ ...DEEP, model: "p::small" }]);
    await expect(t.a.setModel("gone", "p::small")).rejects.toThrow("no longer exists");
  });

  it("says why when it could not be saved", async () => {
    const t = setup();
    await t.a.open();
    t.a.startNew();
    t.kv.get = () => { throw new Error("The disk is full."); };
    await t.a.save({ name: "New", apps: [] });
    expect(t.s.setupsSheet).toMatchObject({ saving: false, error: "Could not save this setup: The disk is full." });
  });
});
