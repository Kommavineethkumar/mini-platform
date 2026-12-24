// @vitest-environment happy-dom
// A chat keeps the mode picked in it: how much it asks used to be one setting for the whole view, so Vibe in one chat
// would have been Vibe in every chat opened after it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import type { Conversation } from "../src/core/types";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const mini = {
    context: { workspace: "test" }, settings: {} as Record<string, unknown>,
    on(ev: string, cb: (v: unknown) => void) { const set = listeners.get(ev) ?? new Set(); listeners.set(ev, set.add(cb)); return () => { set.delete(cb); }; },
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
    capStream: async function* () { yield { type: "text", text: "Done." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const settings = (v: Record<string, unknown>) => { mini.settings = v; for (const f of listeners.get("settings") ?? []) f(v); };
  const emit = (ev: string, v: unknown) => { for (const f of listeners.get(ev) ?? []) f(v); };
  return { mini, data, settings, emit };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" } };

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const chat = (id: string, o: Partial<Conversation> = {}): Conversation => ({ id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], ...o });
async function setup(...chats: Conversation[]) {
  const s = stub();
  const c = new Controller(s.mini as never, init as never);
  controllers.push(c);
  await c.load();
  for (const x of chats) await c.store.saveConversation(x, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  const open = (id: string) => act(async () => { await c.open(id); });
  return { c, open, ...s };
}

describe("a chat's mode stays with the chat", () => {
  it("comes back when the chat is opened again, and does not follow the person to another chat", async () => {
    const { c, open } = await setup(chat("a"), chat("b"));
    await open("a");
    c.setChatMode("vibe");
    await settle();
    expect([c.state.interactionMode, c.state.mode]).toEqual(["act", "full"]);
    await open("b");
    expect(c.state.mode).toBe("ask");
    await open("a");
    expect(c.state.mode).toBe("full");
    expect((await c.store.getConversation("a"))?.permission).toBe("full");
  });

  it("starts a new chat in the person's defaults, and leaves an unused new chat's pick alone", async () => {
    const { c, open } = await setup(chat("a", { permission: "full", interactionMode: "plan" }));
    await open("a");
    expect([c.state.interactionMode, c.state.mode]).toEqual(["plan", "full"]);
    await act(async () => { c.newChat(); });
    expect([c.state.interactionMode, c.state.mode]).toEqual(["act", "ask"]);
    c.setChatMode("chat");
    await act(async () => { c.newChat(); });
    expect(c.state.mode).toBe("read");
  });

  it("keeps the pick a new chat was sent with, and forgets it when it is the default again", async () => {
    const { c } = await setup();
    c.setChatMode("chat");
    expect(await c.send("What is on today?")).toBe(true);
    await c.session.idle();
    await settle();
    const id = c.state.conv?.id ?? "";
    expect(await c.store.getConversation(id)).toMatchObject({ permission: "read" });
    c.setChatMode("work");
    await settle();
    expect((await c.store.getConversation(id))?.permission).toBeUndefined();
  });

  it("is not undone by saving some other setting", async () => {
    const { c, open, settings } = await setup(chat("a"));
    await open("a");
    c.setChatMode("chat");
    await settle();
    settings({ lookWidth: "wide" });
    expect(c.state.mode).toBe("read");
    await act(async () => { c.newChat(); });
    settings({ defaultMode: "full" });
    expect(c.state.mode).toBe("full");
  });
});

describe("picking a mode", () => {
  const button = () => root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]')!;
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Mode"] .mrow')];
  const labels = () => rows().map((r) => r.querySelector(".l")?.textContent?.trim());

  it("shows three modes and one row for the rest, which opens in place and takes the keyboard", async () => {
    const { c } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await act(() => button().click());
    expect(labels()).toEqual(["Chat", "Work", "Vibe", "Plan before big jobs", "More ways to work…", "Setups…"]);
    expect(rows()[1]!.getAttribute("aria-checked")).toBe("true");
    await act(() => rows()[4]!.click());
    expect(labels()).toEqual(["Chat", "Work", "Vibe", "Do it", "Plan", "Review", "Ask first", "Make changes in Mini", "Look only", "Setups…"]);
    expect(document.activeElement).toBe(rows()[3]);
    await act(() => rows()[4]!.click());
    expect(button().getAttribute("aria-label")).toBe("Mode: Plan, Ask first");
    // What is set is none of the three: the rest is open from the start, so the checked row is in sight.
    await act(() => button().click());
    expect(rows()).toHaveLength(10);
    await act(() => rows()[0]!.click());
    expect([c.state.interactionMode, c.state.mode]).toEqual(["act", "read"]);
    expect(button().getAttribute("aria-label")).toBe("Mode: Chat, Look only");
  });

  it("is in the command bar too", async () => {
    const { c } = await setup();
    const mode = (id: string) => paletteCommands(c, c.state).find((x) => x.id === `chatmode.${id}`)!;
    expect(mode("work").sub).toBe("Current");
    mode("vibe").run();
    expect(c.state.mode).toBe("full");
    expect(mode("vibe").sub).toBe("Current");
  });
});

describe("the open chat follows what another part of Mini adds to it", () => {
  it("shows a call's words when the worker saves them, and looks again for no other chat", async () => {
    const { c, open, emit } = await setup(chat("a"), chat("b"));
    await open("a");
    const looks = vi.spyOn(c, "wake");
    emit("storage.changed", { key: "conv:b" });
    expect(looks).not.toHaveBeenCalled();
    await c.store.saveConversation(chat("a", { updatedAt: 9, items: [{ kind: "user", id: "u1", text: "What is on today?", at: 9 }] as never }), { raw: true });
    emit("storage.changed", { key: "conv:a" });
    expect(looks).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(c.state.conv?.items.map((i) => (i as { text?: string }).text)).toEqual(["What is on today?"]);
  });
});
