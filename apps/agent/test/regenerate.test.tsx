// @vitest-environment happy-dom
// Regenerate on the last answer: the same message is asked again with what it carried and the model that answered it,
// and the earlier answer stays in the chat as another version of the turn (a branch, which keeps every turn the way a
// fork does). The branch itself (core/branch.ts), the controller, and the answer's ⋯ menu in a real DOM.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_BRANCH_ID, branchForRegenerate } from "../src/core/branch";
import { loadEngine } from "../src/core/session";
import { AgentStore } from "../src/core/store";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { turnBranches } from "../src/ui/run/branches";

type ModelCall = { provider?: string; model?: string; messages: ModelMessage[] };

function stub(o: { models?: { id: string; provider: string; default?: boolean }[]; replies?: string[] } = {}) {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const calls: ModelCall[] = [];
  const replies = [...(o.replies ?? ["Second try."])];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on() { return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => o.models ?? [{ id: "fake", provider: "test", default: true }, { id: "careful", provider: "test" }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* (_cap: string, _op: string, req: ModelCall) {
      calls.push(structuredClone({ provider: req.provider, model: req.model, messages: req.messages }));
      yield { type: "text", text: replies.shift() ?? "Another try." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, toastError(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, toasts, calls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
// The run engine is loaded on first use (a lazy chunk): load it here, so the first test's own time is the test's.
beforeAll(async () => { await loadEngine(); }, 120_000);
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const el of document.querySelectorAll(".rowmenu")) el.remove();
  for (const c of controllers.splice(0)) c.dispose();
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
const idle = async (c: Controller) => { await act(async () => { for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 5)); await c.session.idle(); } }); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const menuItems = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"] .l')].map((x) => x.textContent?.trim());

const user = (id: string, text: string, attachments?: Extract<ConvItem, { kind: "user" }>["attachments"]): ConvItem => ({ kind: "user", id, text, at: 1, ...(attachments ? { attachments } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Q3", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** What the model was given for "Write a note": the attached file's text, then the message. */
const NOTE_WITH_FILE = "<context kind=\"file\" label=\"budget.csv\">\nvendor,amount\nAcme,120\n</context>\n\nWrite a note";
const history: ModelMessage[] = [
  { role: "user", content: "Compare Q3 invoices to budget" }, { role: "assistant", content: [{ type: "text", text: "3 vendors over." }] },
  { role: "user", content: NOTE_WITH_FILE }, { role: "assistant", content: [{ type: "text", text: "First try." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Q3 invoices vs budget", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Compare Q3 invoices to budget"), runItem("i1", "r1"), user("m2", "Write a note", [{ kind: "file", label: "budget.csv" }]), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done", ...o,
});
const runs = () => [run("r1", "3 vendors over budget."), run("r2", "First try.", { prompt: "Write a note", provider: "test", model: "careful" })];

async function seed(c: Controller, conv: Conversation, rs: Run[] = runs()) {
  for (const r of rs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open(conv.id); });
}
/** The value, or a failed test that says what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const branchOf = (conv: Conversation | undefined, id: string | ((b: { id: string }) => boolean)) =>
  must(conv?.branches?.find((b) => (typeof id === "string" ? b.id === id : id(b))), "branch");
const texts = (items: readonly ConvItem[]) => items.map((it) => (it.kind === "user" ? it.text : it.kind === "run" ? it.runId : it.text));

// ------------------------------------------------------------------------------------------------------------ the branch

describe("The branch a regenerated answer goes on", () => {
  let n = 0;
  const newId = (p: string) => `${p}_${++n}`;

  it("ends before the message and keeps the thread it leaves, with the earlier answer, as a version of the turn", () => {
    const conv = chat();
    const r = branchForRegenerate(conv, "m2", { now: 10, newId });
    expect(r).toMatchObject({ ok: true, branch: { label: "Answer 2", parentBranchId: MAIN_BRANCH_ID, forkedAtItemId: "m2" } });
    expect(texts(conv.items)).toEqual(["Compare Q3 invoices to budget", "r1"]);
    expect(conv.history).toEqual(history.slice(0, 2));
    const main = branchOf(conv, MAIN_BRANCH_ID);
    expect(texts(main.items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", "r2"]);
    expect(main.history).toEqual(history);
    expect(conv.activeBranchId).toBe(r.ok ? r.branch.id : "");
  });

  it("makes a third answer a sibling of the second, so the turn lists all three and none is lost", () => {
    const conv = chat();
    const second = branchForRegenerate(conv, "m2", { now: 10, newId });
    if (!second.ok) throw new Error(second.reason);
    // The second answer arrived: the message again (a new item) and its run.
    conv.items.push(user("m2b", "Write a note"), runItem("i2b", "r2b"));
    conv.history.push({ role: "user", content: "Write a note" }, { role: "assistant", content: "Second try." });
    const third = branchForRegenerate(conv, "m2b", { now: 20, newId });
    expect(third).toMatchObject({ ok: true, branch: { label: "Answer 3", parentBranchId: MAIN_BRANCH_ID, forkedAtItemId: "m2" } });
    conv.items.push(user("m2c", "Write a note"), runItem("i2c", "r2c"));
    const v = turnBranches(conv, "m2c");
    expect(v?.members.map((m) => m.label)).toEqual(["Main", "Answer 2", "Answer 3"]);
    expect(v?.index).toBe(2);
    expect(texts(branchOf(conv, second.branch.id).items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", "r2b"]);
  });

  it("is refused, changing nothing, while a run is going, for an answer or an unknown item, and inside summarised turns", () => {
    for (const [conv, id, reason] of [
      [chat({ lastStatus: "running" }), "m2", "busy"],
      [chat(), "i2", "not_a_message"],
      [chat(), "nope", "not_found"],
      [chat({ history: history.slice(2) }), "m1", "compacted"],
    ] as const) {
      const before = JSON.stringify(conv);
      expect(branchForRegenerate(conv, id)).toEqual({ ok: false, reason });
      expect(JSON.stringify(conv)).toBe(before);
    }
  });
});

// -------------------------------------------------------------------------------------------------------- the controller

describe("Regenerate on the last answer", () => {
  it("reruns the same user message with the same attachments and model, and keeps the earlier answer reachable the way Fork does", async () => {
    const { c, calls, data } = await setup();
    await seed(c, chat());
    expect(c.state.model).not.toContain("careful");
    expect(await c.regenerateAnswer("r2")).toBe(true);
    await idle(c);
    // The model that gave the first answer was asked again, with the message and the file it carried, after the first turn only.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ provider: "test", model: "careful" });
    const asked = JSON.stringify(must(calls[0], "model call").messages);
    expect(asked).toContain("vendor,amount");
    expect(asked).toContain("Write a note");
    expect(asked).toContain("3 vendors over.");
    expect(asked).not.toContain("First try.");
    // The chat now ends with the same message and a new answer…
    const saved = data.get("conv:conv_1") as Conversation;
    expect(texts(saved.items).slice(0, 3)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note"]);
    const again = saved.items[2] as Extract<ConvItem, { kind: "user" }>;
    expect(again.id).not.toBe("m2");
    expect(again.attachments?.map((a) => a.label)).toEqual(["budget.csv"]);
    const fresh = saved.items[3] as Extract<ConvItem, { kind: "run" }>;
    expect(fresh.runId).not.toBe("r2");
    expect((await c.store.getRun(fresh.runId))?.segments).toEqual([{ type: "text", text: "Second try." }]);
    expect(saved.items).toHaveLength(4);
    // …and the earlier one is kept whole: its turn, its run record, and what the model said.
    expect(saved.branches).toHaveLength(2);
    const main = branchOf(saved, MAIN_BRANCH_ID);
    expect(texts(main.items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", "r2"]);
    expect(JSON.stringify(main.history)).toContain("First try.");
    expect((await c.store.getRun("r2"))?.segments).toEqual([{ type: "text", text: "First try." }]);
    expect(turnBranches(saved, again.id)).toMatchObject({ members: [{ id: MAIN_BRANCH_ID, label: "Main" }, { id: saved.activeBranchId, label: "Answer 2" }], index: 1 });
    expect(c.state.info).toBe("The earlier answer is kept. Use the arrows beside your message to go back to it.");
    // Going back shows the first answer again, and the new one is kept in turn.
    expect(await c.switchChatBranch(MAIN_BRANCH_ID)).toBe(true);
    expect(texts(must(c.state.conv, "open chat").items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", "r2"]);
    expect(texts(branchOf(data.get("conv:conv_1") as Conversation, (b) => b.id !== MAIN_BRANCH_ID).items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", fresh.runId]);
  });

  it("uses the model chosen now, and says so, when the one that answered is no longer offered", async () => {
    const { c, calls } = await setup({ models: [{ id: "fake", provider: "test", default: true }] });
    await seed(c, chat());
    expect(await c.regenerateAnswer("r2")).toBe(true);
    await idle(c);
    expect(calls[0]).toMatchObject({ provider: "test", model: "fake" });
    expect(c.state.info).toBe("The earlier answer is kept. Use the arrows beside your message to go back to it. The model that wrote it is no longer available, so this one comes from the model chosen now.");
  });

  it("is refused in plain words, and nothing changes, for an earlier answer, a bot's chat, and while the chat is working", async () => {
    const { c, calls, data } = await setup();
    await seed(c, chat());
    const before = JSON.stringify(data.get("conv:conv_1"));
    expect(await c.regenerateAnswer("r1")).toBe(false);
    expect(c.state.error).toBe("Only the latest answer can be regenerated. Use “Fork from here” to try an earlier one again.");
    expect(await c.regenerateAnswer("missing")).toBe(false);
    expect(JSON.stringify(data.get("conv:conv_1"))).toBe(before);

    const bot = await setup();
    await seed(bot.c, chat({ bot: true }));
    expect(await bot.c.regenerateAnswer("r2")).toBe(false);
    expect(bot.c.state.error).toBe("A bot's answers cannot be regenerated. Send the message again instead.");

    const busy = await setup();
    await seed(busy.c, chat({ lastStatus: "running" }));
    expect(await busy.c.regenerateAnswer("r2")).toBe(false);
    expect(busy.c.state.error).toBe("This chat is still working somewhere else. Wait for it to finish.");
    expect([...calls, ...bot.calls, ...busy.calls]).toEqual([]);
    expect((busy.data.get("conv:conv_1") as Conversation).branches).toBeUndefined();
  });

  it("leaves the chat exactly as it was, with no half-made branch, when the chat changed before the new turn was saved", async () => {
    const { c, calls, data } = await setup();
    await seed(c, chat());
    const actual = AgentStore.prototype.saveConversation;
    const newer = [...history, { role: "assistant" as const, content: "Another view added this." }];
    let first = true;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, value, opts) {
      if (first && value.id === "conv_1" && value.branches?.length) {
        first = false;
        await actual.call(c.store, { ...chat(), history: newer });
      }
      return actual.call(this, value, opts);
    });
    expect(await c.regenerateAnswer("r2")).toBe(false);
    await idle(c);
    const stored = data.get("conv:conv_1") as Conversation;
    expect(stored.branches).toBeUndefined();
    expect(texts(stored.items)).toEqual(["Compare Q3 invoices to budget", "r1", "Write a note", "r2"]);
    expect(stored.history).toEqual(newer);
    expect(calls).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------------------------ the UI

const AGAIN = '[aria-label="Ask again for a new answer. This one is kept"]';

describe("Asking again under an answer", () => {
  it("is one button on the last answer only, asks again, and the message then steps between the two answers", async () => {
    const { c } = await setup();
    await seed(c, chat());
    await show(c);
    const menus = () => root.querySelectorAll('[aria-label="More actions for this answer"]');
    await click(menus()[0]);
    expect(menuItems()).toEqual(["Copy as plain text", "Quote in reply", "Try with another model…", "Keep this answer", "Pin to the top", "Save to Notes", "Send to…", "Read aloud", "More…", "Try another direction", "Fork from here"]);
    // Past ten rows the rarer ones wait behind "More…" and open in place.
    await click([...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent?.startsWith("More…")) ?? null);
    expect(menuItems()).toEqual(expect.arrayContaining(["Try with another model…", "Save as a picture or file…", "Save as a skill…", "Fork from here"]));
    await click(menus()[0]);
    await click(menus()[1]);
    expect(menuItems()).toEqual(["Copy as plain text", "Quote in reply", "Try with another model…", "Keep this answer", "Pin to the top", "Save to Notes", "Send to…", "Read aloud", "More…", "Try another direction", "Fork from here"]);
    await click(menus()[1]);
    expect(root.querySelectorAll(AGAIN)).toHaveLength(1);
    expect([...root.querySelectorAll("button")].filter((b) => b.getAttribute("aria-label")?.startsWith("Retry"))).toEqual([]);
    await click(root.querySelector(AGAIN));
    await idle(c);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // What the chat shows: the line a screen reader was told last ("The agent answered: Second try.") stays in its hidden region.
    const shown = () => { const copy = root.cloneNode(true) as HTMLElement; copy.querySelectorAll('[role="status"], [aria-live]').forEach((n) => { n.remove(); }); return copy.textContent; };
    expect(shown()).toContain("Second try.");
    expect(shown()).not.toContain("First try.");
    const versions = root.querySelector('[role="group"][aria-label="Version 2 of 2 of this message"]');
    expect(versions?.querySelector(".num")?.textContent).toBe("2/2");
    await click(versions?.querySelector('[aria-label="Previous version"]'));
    await idle(c);
    expect(shown()).toContain("First try.");
    expect(shown()).not.toContain("Second try.");
    expect(root.querySelector('[role="group"][aria-label="Version 1 of 2 of this message"]')).not.toBeNull();
  });

  it("is not offered in a bot's chat or with no model set up, and Search has it as “Regenerate the last answer”", async () => {
    const bot = await setup();
    await seed(bot.c, chat({ bot: true }));
    await show(bot.c);
    expect(root.querySelector(AGAIN)).toBeNull();
    expect(paletteCommands(bot.c, bot.c.state).some((x) => x.id === "chat.regenerate")).toBe(false);

    const { c, calls } = await setup();
    await seed(c, chat());
    const cmd = paletteCommands(c, c.state).find((x) => x.id === "chat.regenerate");
    expect(cmd?.label).toBe("Regenerate the last answer");
    await act(async () => { must(cmd, "command").run(); });
    await idle(c);
    expect(calls).toHaveLength(1);
    expect(c.state.conv?.branches).toHaveLength(2);
  });
});
