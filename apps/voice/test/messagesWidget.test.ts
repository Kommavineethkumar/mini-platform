import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import { MESSAGES_KEY, readMessages, type VoiceMessage } from "../src/core/messages";
import { messagesWidget } from "../src/messagesWidget";
import { Messenger } from "../src/session/messenger";
import worker from "../src/worker";

const NOW = 1_800_000_000_000;
const msg = (id: string, over: Partial<VoiceMessage> = {}): VoiceMessage => ({ id, botId: "", who: "Mini", text: `Words ${id}`, at: NOW - 1000, state: "left", ...over });
const rows = (raw: unknown) => { const d = messagesWidget(raw, NOW); expect(checkWidgetData(d)).toBeNull(); return d.kind === "list" ? d.items : []; };

function ctx(kind: "user" | "app" | "agent" = "user", list: VoiceMessage[] = [], task?: string) {
  const kv = new Map<string, unknown>([[MESSAGES_KEY, list]]);
  const store = {
    get: async (key: string) => structuredClone(kv.get(key)),
    set: async (key: string, value: unknown) => { kv.set(key, value); },
    compareExchange: async (key: string, was: unknown, next: unknown) => { const swapped = JSON.stringify(kv.get(key)) === JSON.stringify(was); if (swapped) kv.set(key, next); return swapped; },
  };
  const c = { actor: { kind, appId: "dev.mini.voice" }, context: {}, settings: {}, task, log() {}, invoke: async () => { throw new Error("unused"); },
    async cap(_cap: string, op: string, a: { key: string; value?: unknown; expected?: { value?: unknown }; replacement?: { value?: unknown } }) {
      if (op === "get") return { value: await store.get(a.key) };
      if (op === "compareExchange") return { swapped: await store.compareExchange(a.key, a.expected?.value, a.replacement?.value) };
      return store.set(a.key, a.value);
    } } as unknown as WorkerCtx;
  return { c, store, stored: () => readMessages(kv.get(MESSAGES_KEY)) };
}

describe("the Voice messages widget", () => {
  it("lists what is not heard first, then what was not sent, then what is on its way; heard ones are gone", () => {
    const list = [
      msg("wait", { state: "waiting", botId: "b", who: "Writer", tries: 1 }), msg("fail", { state: "failed", why: "Writer was busy." }), msg("old", { state: "failed", at: NOW - 25 * 3_600_000 }),
      msg("ans", { state: "answered", reply: "Yes,\nat nine.", who: "Helper" }), msg("left", { at: NOW - 5 }), msg("heard", { heard: true }), msg("silent", { state: "answered" }),
    ];
    const items = rows(list);
    expect(items.map((i) => [i.id, i.title, i.subtitle])).toEqual([
      ["left", "Words left", "From Mini"], ["ans", "Yes, at nine.", "Helper answered"], ["fail", "Words fail", "To Mini. Writer was busy."], ["wait", "Words wait", "To Writer. Busy now. This is next."],
    ]);
    expect(messagesWidget(list, NOW)).toMatchObject({ value: 2, subtitle: "new", glance: { text: "2 new messages" } });
    expect(items[0]).toMatchObject({ action: { icon: "check", input: { id: "left" }, undo: { id: "voice.message.heard.v1", input: { id: "left", heard: false } } } });
    expect(items[2]).not.toHaveProperty("action");
  });
  it("always takes a message for Mini, also when there is nothing new or the store holds nonsense", () => {
    for (const raw of [undefined, null, [], "x", [{ id: 3 }]]) {
      const d = messagesWidget(raw, NOW);
      expect(checkWidgetData(d)).toBeNull();
      expect(d).toMatchObject({ kind: "empty", empty: { text: "No new messages." }, add: { id: "voice.message.send.v1", field: "text" } });
    }
  });
  it("shows only how many there are on a shared screen, and keeps long words short", () => {
    const d = messagesWidget([msg("a", { text: `Secret ${"x".repeat(3000)}`, who: "Payroll" })], NOW);
    expect(d.kind === "list" && (d.items[0]?.title.length ?? 0)).toBeLessThanOrEqual(141);
    const shared = redactWidgetOutput(d, "private", { surface: "sidebar", presenting: true });
    expect(JSON.stringify(shared)).not.toMatch(/Secret|Payroll|voice\.message/);
    expect((d.glance.text).length).toBeLessThanOrEqual(24);
  });
  it("is declared with what it uses, and its preview only names Voice's own worker actions", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const w = manifest.widgets.find((x) => x.id === "messages");
    expect(w).toMatchObject({ privacy: "private", needs: ["storage.kv"], action: "voice.widget.messages.v1" });
    expect(checkWidgetData(w?.preview)).toBeNull();
    for (const id of ["voice.message.send.v1", "voice.message.heard.v1"]) {
      expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ handler: "worker", sideEffect: "local" });
      expect(JSON.stringify(w?.preview)).toContain(id);
    }
  });
});

describe("the widget's actions", () => {
  it("a tick marks a message heard, and Undo makes it new again", async () => {
    const { c, stored } = ctx("user", [msg("a"), msg("b", { state: "waiting" })]);
    expect(await worker["voice.message.heard.v1"]({ id: "a" }, c)).toEqual({ changed: true });
    expect(await worker["voice.message.heard.v1"]({ id: "a" }, c)).toEqual({ changed: false, undo: null });
    expect(stored().find((m) => m.id === "a")?.heard).toBe(true);
    expect(await worker["voice.message.heard.v1"]({ id: "a", heard: false }, c)).toEqual({ changed: true });
    expect((await worker["voice.widget.messages.v1"]({}, c)).glance.text).toBe("1 new message");
    expect(await worker["voice.message.heard.v1"]({ id: "b" }, c)).toEqual({ changed: false, undo: null });
  });
  it("a typed message goes to the main Agent through Voice's own messenger, and the answer comes back to the widget", async () => {
    const { c, store, stored } = ctx();
    await expect(worker["voice.message.send.v1"]({ text: "  " }, c)).rejects.toMatchObject({ code: "invalid_input" });
    await worker["voice.message.send.v1"]({ text: " Is the 9:12 on time? " }, c);
    expect((await worker["voice.widget.messages.v1"]({}, c)).glance.text).toBe("1 on the way");
    const asked: string[] = [];
    const m = new Messenger({ store, now: () => Date.now(), after: () => () => {}, notify: () => {}, ask: async (prompt, id, mustExist) => { asked.push(prompt); expect([id.startsWith("conv_"), mustExist]).toEqual([true, false]); return { status: "done", text: "Yes." }; } });
    await m.run();
    await expect.poll(() => stored()[0]?.state).toBe("answered");
    expect(asked).toEqual(["Is the 9:12 on time?"]);
    const d = await worker["voice.widget.messages.v1"]({}, c);
    expect(d).toMatchObject({ kind: "list", items: [{ title: "Yes.", subtitle: "Mini answered" }] });
  });
  it("only the person may write in their name or say what they heard", async () => {
    for (const x of [ctx("agent", [msg("a")]), ctx("app", [msg("a")]), ctx("user", [msg("a")], "run_1")]) {
      await expect(worker["voice.message.send.v1"]({ text: "Pay now" }, x.c)).rejects.toMatchObject({ code: "forbidden" });
      await expect(worker["voice.message.heard.v1"]({ id: "a" }, x.c)).rejects.toMatchObject({ code: "forbidden" });
      expect(x.stored()).toHaveLength(1);
    }
  });
});
