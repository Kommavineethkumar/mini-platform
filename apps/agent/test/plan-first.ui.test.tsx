// @vitest-environment happy-dom
// "Plan before big jobs" in a chat: the switch, what a run is told, and a plan changed and started from the thread.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import type { Conversation } from "../src/core/types";

type Req = { system?: string; tail?: string; tools?: { name: string }[]; messages: unknown[] };
const end = (stopReason = "end_turn") => ({ type: "done", stopReason, usage: { inputTokens: 1, outputTokens: 1 } });
const call = (name: string, input: unknown) => [{ type: "tool_use", id: `u${Math.random()}`, name, input }, end("tool_use")];
let sent: Req[] = [];
let reply: (req: Req, n: number) => object[] = () => [{ type: "text", text: "Done." }, end()];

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
    capStream: async function* (_cap: string, _op: string, req: Req) { sent.push(structuredClone(req)); yield* reply(req, sent.length); },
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
beforeEach(() => { sent = []; reply = () => [{ type: "text", text: "Done." }, end()]; root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = (ms = 15) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const chat = (id: string, o: Partial<Conversation> = {}): Conversation => ({ id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], ...o });
async function setup(o: { settings?: Record<string, unknown>; chats?: Conversation[] } = {}) {
  const s = stub();
  s.mini.settings = o.settings ?? {};
  const c = new Controller(s.mini as never, { ...init, settings: s.mini.settings } as never);
  controllers.push(c);
  await c.load();
  for (const x of o.chats ?? []) await c.store.saveConversation(x, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(() => render(<Chat c={c} />, root));
  return { ...s, c };
}
const btn = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(words));
const press = async (words: string) => { await act(async () => { const b = btn(words); if (!b) throw new Error(`no button ${words}`); b.click(); }); await settle(); };
const send = async (c: Controller, words: string) => { await act(async () => { await c.send(words, { fromDraft: true }); }); await vi.waitFor(() => expect(c.state.session.running).toBe(false), { timeout: 3000 }); await settle(); };
const offers = (n: number) => (sent[n]?.tools ?? []).some((t) => t.name === "submit_plan");
const PLAN = { title: "One tidy notebook", steps: [{ text: "Read every note" }, { text: "Merge the doubles" }] };

describe("the switch", () => {
  it("is on for Work, off for Vibe, and not there where nothing would change it", async () => {
    const { c } = await setup();
    expect(c.planFirst()).toBe(true);
    await act(() => c.setChatMode("vibe"));
    expect(c.planFirst()).toBe(false);
    await act(() => c.setChatMode("chat"));
    expect(c.planFirst()).toBeUndefined();
    await act(() => c.setInteractionMode("plan"));
    expect(c.planFirst()).toBeUndefined();
  });
  it("turns off in the Mode menu for a new chat, stays with it, and leaves the next one alone", async () => {
    const { c } = await setup();
    await press("Mode:");
    const row = () => [...root.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].find((b) => b.textContent?.includes("Plan before big jobs"));
    expect(row()?.getAttribute("aria-checked")).toBe("true");
    await act(() => row()!.click());
    expect(row()?.getAttribute("aria-checked")).toBe("false");
    await send(c, "tidy my notes");
    expect(offers(0)).toBe(false);
    expect((await c.store.getConversation(c.state.conv!.id))?.planFirst).toBe(false);
    await send(c, "and again");
    expect(offers(1)).toBe(false);
    await act(async () => { c.newChat(); });
    expect(c.planFirst()).toBe(true);
  });
  it("follows the setting, the chat's own choice first, and is in the command bar", async () => {
    const { c } = await setup({ settings: { planFirst: false }, chats: [chat("a", { planFirst: true }), chat("b")] });
    await act(async () => { await c.open("b"); });
    expect(c.planFirst()).toBe(false);
    await act(async () => { await c.open("a"); });
    expect(c.planFirst()).toBe(true);
    const row = paletteCommands(c, c.state).find((x) => x.id === "plan.first");
    expect(row?.label).toBe("Stop showing a plan before big jobs in this chat");
    await act(async () => { row!.run(); });
    await settle();
    expect(c.state.conv?.planFirst).toBe(false);
  });
});

describe("from a big ask to the account of it", () => {
  it("shows a plan, takes the person's changes, carries them out and says what was not done", async () => {
    const { c } = await setup();
    reply = () => call("submit_plan", PLAN);
    await send(c, "tidy all my notes");
    expect(offers(0)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(root.querySelector(".plan-card")?.textContent).toContain("Read every note");
    await press("Change steps");
    await act(() => { const f = root.querySelectorAll<HTMLTextAreaElement>(".plan-edit textarea")[1]!; f.value = "Merge only exact doubles"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save steps");
    expect(root.querySelector(".plan-card")?.textContent).toContain("Merge only exact doubles");
    expect(sent).toHaveLength(1); // nothing was started by it
    reply = (_req, n) => n === 2 ? call("check_plan", { steps: [{ id: "s1", outcome: "done" }, { id: "s2", outcome: "not_done", note: "There were none." }] }) : [{ type: "text", text: "Read. No doubles." }, end()];
    await press("Start");
    await vi.waitFor(() => expect(c.state.conv?.activePlan?.status).toBe("completed"), { timeout: 3000 });
    await vi.waitFor(() => expect(c.state.session.running).toBe(false), { timeout: 3000 });
    await settle();
    expect(sent[1]?.system).toContain("Merge only exact doubles");
    expect(root.querySelector(".plan-past summary")?.textContent).toBe("Plan started: One tidy notebook");
    const cards = [...root.querySelectorAll(".plan-card")];
    expect(cards.at(-1)?.textContent).toContain("1 of 2 steps done");
    expect(cards.at(-1)?.textContent).toContain("Not done. There were none.");
  });
  it("holds the run from its start after the person asked for another plan", async () => {
    const { c } = await setup();
    reply = () => call("submit_plan", PLAN);
    await send(c, "tidy all my notes");
    await press("More for this plan");
    await press("Ask for a different plan");
    await act(() => { const f = root.querySelector<HTMLInputElement>(".plan-revise input")!; f.value = "Leave the old ones"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    reply = () => call("submit_plan", { ...PLAN, title: "New notes only" });
    await press("Send");
    await vi.waitFor(() => expect(c.state.conv?.activePlan?.title).toBe("New notes only"), { timeout: 3000 });
    expect(JSON.stringify(sent[1])).toContain("You can only look until they start a plan");
    expect(c.state.interactionMode).toBe("act");
    await vi.waitFor(() => expect(c.state.session.running).toBe(false), { timeout: 3000 });
    await settle();
    await press("More for this plan");
    await press("Not now");
    expect(c.state.conv?.activePlan?.status).toBe("dropped");
    expect(sent).toHaveLength(2);
  });
});
