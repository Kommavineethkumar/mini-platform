// @vitest-environment happy-dom
// AGT-23 in a real DOM: the ⋯ menu on a message and an answer (Copy, Fork from here, no Delete), the Fork confirm card,
// and Compare directions from a fork and from a branched chat, with the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { SAVE_SELECTION_MAX } from "../src/ui/notesFromChat";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const toasts: string[] = [];
  const failures: string[] = [];
  const sent: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      const set = listeners.get(ev) ?? new Set();
      listeners.set(ev, set.add(cb));
      return () => set.delete(cb);
    },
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
    // Any model call would land here: the flow must never make one.
    capStream: async function* (...a: unknown[]) { sent.push(a); yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, toastError(t: string) { failures.push(t); }, openView() {} },
    invoke: async (...a: unknown[]) => { sent.push(a); return { status: "ok", output: {} }; },
  };
  return { mini, toasts, failures, sent };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const el of document.querySelectorAll(".rowmenu, .ag-msg-scrim")) el.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const key = async (k: string) => { await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await Promise.resolve(); }); };
const btn = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const byLabel = <T extends Element = HTMLElement>(label: string, within: ParentNode = document) => within.querySelector<T>(`[aria-label="${label}"]`);
/** The element, or a failed test that says what was missing. */
function must<T>(v: T | null | undefined, what = "element"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const menuItems = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"] .l')].map((x) => x.textContent?.trim());

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Q3", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const history: ModelMessage[] = [
  { role: "user", content: "Compare Q3 invoices to budget" }, { role: "assistant", content: [{ type: "text", text: "3 vendors over." }] },
  { role: "user", content: "Write a note" }, { role: "assistant", content: [{ type: "text", text: "Note written." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Q3 invoices vs budget", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Compare Q3 invoices to budget"), runItem("i1", "r1"), user("m2", "Write a note"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done", project: "Finance", ...o,
});
const runs = [run("r1", "3 vendors over budget."), run("r2", "Wrote a note.")];

async function seed(c: Controller, conv: Conversation, rs: Run[] = runs, open = true) {
  for (const r of rs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  if (open) await act(async () => { await c.open(conv.id); });
}

describe("The ⋯ menu on a message and an answer", () => {
  it("offers Copy and Fork from here, and no Delete", async () => {
    const { c } = await setup();
    await seed(c, chat());
    await show(c);
    const msgMenus = root.querySelectorAll('[aria-label="More actions for this message"]');
    const ansMenus = root.querySelectorAll('[aria-label="More actions for this answer"]');
    expect([msgMenus.length, ansMenus.length]).toEqual([2, 2]);
    expect(msgMenus[0]?.getAttribute("aria-haspopup")).toBe("menu");
    await click(msgMenus[0]);
    expect(msgMenus[0]?.getAttribute("aria-expanded")).toBe("true");
    expect(menuItems()).toEqual(["Copy", "Quote in reply", "Save as a prompt", "Pin to the top", "Go back to before this…", "Try another direction", "Fork from here"]);
    expect(document.querySelector('[role="menu"]')?.textContent).not.toMatch(/delete/i);
    await key("Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // A press anywhere else on the page closes it too, and changes nothing.
    await click(msgMenus[1]);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => { root.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(c.state.convs.length).toBe(1);
    await click(ansMenus[1]);
    // The answer's copy icon is always in view under it, so its menu does not offer Copy a second time: it offers Copy as plain text.
    // (The chat's last answer also has Regenerate: test/regenerate.test.tsx.)
    expect(menuItems()).toEqual(["Copy as plain text", "Quote in reply", "Keep this answer", "Pin to the top", "Save to Notes", "Send to…", "Read aloud", "Save as a picture or file…", "Save as a skill…", "Try another direction", "Fork from here"]);
    expect(root.querySelectorAll('[aria-label="Copy reply"]')).toHaveLength(2);
    expect([...document.querySelectorAll('[role="menu"] .s')].at(-1)?.textContent).toBe("New chat with the history up to this answer");
  });

  it("offers slides for an answer in sections, and saves them under the answer's own title", async () => {
    const { c } = await setup();
    const saved: string[] = [], said: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:slides");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    c.mini.ui.toast = ((t: string) => { said.push(t); }) as never;
    await seed(c, chat(), [run("r1", "3 vendors over budget."), run("r2", "# Q3 review\n\n## Over\n\n- Birch\n\n## Under\n\n- Cedar")]);
    await show(c);
    const answers = root.querySelectorAll('[aria-label="More actions for this answer"]');
    await click(answers[0]);
    expect(menuItems()).not.toContain("Save as slides");
    await key("Escape");
    await click(answers[1]);
    // Twelve rows: what an answer can be turned into waits behind "More…".
    expect(menuItems()).toHaveLength(10);
    await click([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "More…"));
    expect(menuItems()).toEqual(["Copy as plain text", "Quote in reply", "Keep this answer", "Pin to the top", "Save to Notes", "Send to…", "Read aloud", "Save as slides", "Save as a picture or file…", "Save as a skill…", "Try another direction", "Fork from here"]);
    await click([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.querySelector(".l")?.textContent === "Save as slides"));
    await vi.waitFor(() => expect(saved).toEqual(["Q3 review.pptx"]));
    await vi.waitFor(() => expect(said).toContain("Saved as Q3 review.pptx"));
    vi.restoreAllMocks();
  });

  it("Save to Notes on an answer opens Notes' sheet with the reply, citing this chat; a message has none", async () => {
    const { c, mini } = await setup();
    const views: unknown[] = [];
    mini.ui.openView = ((v: unknown) => { views.push(v); }) as never;
    await seed(c, chat());
    await show(c);
    await click(root.querySelectorAll('[aria-label="More actions for this answer"]')[0]);
    await click(btn("Save to Notes"));
    expect(views).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "Q3 invoices vs budget", text: "3 vendors over budget.", app: "Agent", prefer: "page" }, kinFrom: "conv_1" } }]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
    expect(btn("Save to Notes")).toBeUndefined();
  });

  it("keeps an oversized answer selection in Agent until a shorter passage is chosen", async () => {
    const { c, mini, failures, sent } = await setup();
    const long = `${"a".repeat(SAVE_SELECTION_MAX)} tail`;
    const views = vi.fn();
    mini.ui.openView = views;
    await seed(c, chat(), [run("r1", long), must(runs[1])]);
    await show(c);
    const item = must(root.querySelector('[data-item="i1"]'));
    const paragraph = must(item.querySelector(".msg-agent p"));
    const text = must(paragraph.firstChild);
    const selected = must(document.getSelection());
    const menu = must(byLabel("More actions for this answer", item));
    const save = () => [...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')]
      .find(button => button.querySelector(".l")?.textContent?.trim() === "Save to Notes");
    const select = (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      selected.removeAllRanges();
      selected.addRange(range);
    };
    try {
      select(0, long.length);
      expect(selected.toString()).toBe(long);
      await click(menu);
      await click(save());
      expect(views).not.toHaveBeenCalled();
      expect(failures).toEqual(["Select a shorter passage to save to Notes."]);
      expect(selected.toString()).toBe(long);

      select(SAVE_SELECTION_MAX + 1, long.length);
      await click(menu);
      await click(save());
      expect(views).toHaveBeenCalledExactlyOnceWith({
        app: "dev.mini.notes", view: "capture", slot: "pane",
        params: { capture: { title: "Q3 invoices vs budget", text: long, selection: "tail", app: "Agent", prefer: "clip" }, kinFrom: "conv_1" },
      });
      expect(sent).toHaveLength(0);
    } finally { selected.removeAllRanges(); }
  });

  it("Copy puts the message on the clipboard and says so; the answer's copy icon does the same for the reply", async () => {
    const { c, toasts } = await setup();
    await seed(c, chat());
    await show(c);
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[1]);
    await click(btn("Copy"));
    await settle();
    expect(write).toHaveBeenLastCalledWith("Write a note");
    expect(toasts).toContain("Message copied");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await click(root.querySelectorAll('[aria-label="Copy reply"]')[0]);
    await settle();
    expect(write).toHaveBeenLastCalledWith("3 vendors over budget.");
  });

  it("lets a pending clipboard copy finish without closing a later Fork review or stealing focus", async () => {
    const { c, toasts, sent } = await setup();
    await seed(c, chat());
    await show(c);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const write = vi.fn(() => pending);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    try {
      const menu = root.querySelectorAll('[aria-label="More actions for this message"]')[0];
      await click(menu);
      await click(btn("Copy"));
      await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith("Compare Q3 invoices to budget"));
      expect(toasts).not.toContain("Message copied");
      await key("Escape");
      await click(menu);
      await click(btn("Fork from hereNew chat with the history up to this message"));
      const review = must(document.querySelector('[role="dialog"][aria-label="Fork from here"]'));
      const cancel = must(btn("Cancel", review));
      cancel.focus();

      await act(async () => { finish(); await pending; });

      expect(toasts).toContain("Message copied");
      expect(review.isConnected).toBe(true);
      expect(document.activeElement).toBe(cancel);
      expect(c.state.convs).toHaveLength(1);
      expect(sent).toEqual([]);
    } finally {
      finish();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it.each(["leave chat", "copy a newer item", "keep current item"] as const)("only falls back to copy a current chat menu item (%s)", async (scenario) => {
    const { c, toasts, failures, sent } = await setup();
    await seed(c, chat());
    await show(c);
    let rejectFirst!: (cause: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
    const write = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
    const fallback = vi.fn(() => true);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    try {
      await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
      await click(btn("Copy"));
      expect(write).toHaveBeenCalledExactlyOnceWith("Compare Q3 invoices to budget");
      if (scenario === "leave chat") await act(() => render(null, root));
      if (scenario === "copy a newer item") {
        await click(root.querySelectorAll('[aria-label="More actions for this message"]')[1]);
        await click(btn("Copy"));
        await vi.waitFor(() => expect(toasts).toEqual(["Message copied"]));
      }
      await act(async () => { rejectFirst(new Error("Fixture clipboard rejected the first write")); await pending.catch(() => {}); });
      await settle();
      expect(fallback).toHaveBeenCalledTimes(scenario === "keep current item" ? 1 : 0);
      expect(toasts).toEqual(scenario === "copy a newer item" ? ["Message copied"] : scenario === "keep current item" ? ["Message copied"] : []);
      expect(failures).toEqual([]);
      expect(sent).toEqual([]);
    } finally {
      rejectFirst(new Error("Fixture finished"));
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
      if (exec) Object.defineProperty(document, "execCommand", exec); else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("a copy that could not reach the clipboard says so as a failure, not with the success check", async () => {
    const { c, toasts, failures } = await setup();
    await seed(c, chat());
    await show(c);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("denied"); } }, configurable: true });
    const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
    try {
      await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
      await click(btn("Copy"));
      await settle();
    } finally {
      if (exec) Object.defineProperty(document, "execCommand", exec); else Reflect.deleteProperty(document, "execCommand");
    }
    expect(failures).toEqual(["Could not copy: the clipboard is not available here."]);
    expect(toasts).toEqual([]);
  });

  it("Fork from here waits while a run is going, and says why", async () => {
    const { c } = await setup();
    await seed(c, chat({ lastStatus: "running" }));
    await show(c);
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
    const fork = must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Fork from here")));
    expect(fork.disabled).toBe(true);
    expect(fork.textContent).toContain("Wait for the run to finish first.");
  });
});

describe("The Fork confirm card", () => {
  it("claims a message Fork confirmation once, even before its button is disabled", async () => {
    const { c, sent } = await setup();
    await seed(c, chat());
    await show(c);
    let finish!: (id: string) => void;
    const held = new Promise<string>(resolve => { finish = resolve; });
    const fork = vi.spyOn(c, "forkChat").mockReturnValue(held);
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
    await click(btn("Fork from hereNew chat with the history up to this message"));
    const confirm = must(btn("Fork"));
    await act(() => { confirm.click(); confirm.click(); });
    await act(async () => { finish("fixture-fork"); await held; });
    expect(fork).toHaveBeenCalledExactlyOnceWith("m1");
    expect(document.querySelector('[role="dialog"][aria-label="Fork from here"]')).toBeNull();
    expect(sent).toEqual([]);
  });

  it("retires the old message Fork before repaint when the person cancels", async () => {
    const { c, sent } = await setup();
    await seed(c, chat());
    await show(c);
    const fork = vi.spyOn(c, "forkChat").mockResolvedValue("fixture-fork");
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
    await click(btn("Fork from hereNew chat with the history up to this message"));
    const confirm = must(btn("Fork"));
    const cancel = must(btn("Cancel"));
    await act(async () => { cancel.click(); confirm.click(); });
    expect(fork).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"][aria-label="Fork from here"]')).toBeNull();
    expect(sent).toEqual([]);
  });

  it("does not close a replacement message Fork review when the former fork finishes", async () => {
    const { c } = await setup();
    await seed(c, chat());
    await show(c);
    let finish!: (id: string) => void;
    const held = new Promise<string>(resolve => { finish = resolve; });
    vi.spyOn(c, "forkChat").mockReturnValue(held);
    const menu = root.querySelectorAll('[aria-label="More actions for this message"]')[0];
    await click(menu);
    await click(btn("Fork from hereNew chat with the history up to this message"));
    await click(btn("Fork"));
    await key("Escape");
    await click(menu);
    await click(btn("Fork from hereNew chat with the history up to this message"));
    const replacement = document.querySelector('[role="dialog"][aria-label="Fork from here"]');
    await act(async () => { finish("fixture-fork"); await held; });
    expect(replacement).not.toBeNull();
    expect(document.querySelector('[role="dialog"][aria-label="Fork from here"]')).toBe(replacement);
    expect(btn("Fork", must(replacement, "replacement dialog"))).toBeDefined();
  });

  it("says what the new chat keeps; Cancel forks nothing", async () => {
    const { c } = await setup();
    await seed(c, chat({ pinnedContext: [{ id: "p1" }] as never }));
    await show(c);
    const forkChat = vi.spyOn(c, "forkChat");
    await click(root.querySelectorAll('[aria-label="More actions for this message"]')[0]);
    await click(btn("Fork from hereNew chat with the history up to this message"));
    const card = must(byLabel("Fork from here", must(document.querySelector('[role="dialog"]')?.parentElement)));
    expect(card.textContent).toContain("A new chat takes the history up to this message and its reply: 1 message, 1 answer.");
    expect(card.textContent).toContain("It keeps the project “Finance” and 1 pinned item.");
    expect(card.textContent).toContain("This chat stays as it is. Nothing is sent and the agent does not run.");
    await click(btn("Cancel"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(forkChat).not.toHaveBeenCalled();
    expect(c.state.convs.length).toBe(1);
  });

  it("Fork copies up to there into a new chat, runs nothing, and leaves this chat as it was", async () => {
    const { c, sent } = await setup();
    await seed(c, chat());
    await show(c);
    await click(root.querySelectorAll('[aria-label="More actions for this answer"]')[0]);
    await click(btn("Fork from hereNew chat with the history up to this answer"));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("up to this answer: 1 message, 1 answer.");
    await click(btn("Fork"));
    await settle(40);
    const fork = must(c.state.conv);
    expect(fork.id).not.toBe("conv_1");
    expect(fork.forkOf).toMatchObject({ conversationId: "conv_1", itemId: "i1" });
    expect(fork.items.map((i) => i.id)).toEqual(["m1", "i1"]);
    expect((await c.store.getConversation("conv_1"))?.items.length).toBe(4);
    expect(sent).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("Compare directions", () => {
  async function forked() {
    const env = await setup();
    const { c } = env;
    await seed(c, chat());
    // The fork took the first turn and went another way.
    const r = await c.forkChat("m1");
    const f = must(await c.store.getConversation(must(r)));
    await c.store.saveRun(run("r9", "5 vendors drift over two quarters.", { conversationId: f.id }));
    f.items.push(user("m9", "Include last quarter"), runItem("i9", "r9"));
    await c.store.saveConversation(f, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open(f.id); });
    await show(c);
    return { ...env, fork: f };
  }

  it("from a fork: both threads side by side from where they split, read-only, and Back returns to the chat", async () => {
    const { sent } = await forked();
    const bar = must(root.querySelector(".ag-branch-bar"));
    await click(btn("Compare directions", bar));
    await settle(30);
    const view = must(byLabel("Compare directions", root));
    expect(view).not.toBeNull();
    expect(root.querySelector("#ag-input")).toBeNull(); // no composer: nothing can be sent from here
    expect(view.querySelector(".ag-compare-split")?.textContent).toBe("Both share the first 2 items, up to an answer. Each side shows what came after.");
    const cols = [...view.querySelectorAll<HTMLElement>(".ag-cmp-col")];
    expect(cols.map((x) => x.querySelector("header b")?.textContent)).toEqual(["Q3 invoices vs budget (fork)", "Q3 invoices vs budget"]);
    expect(cols[0]?.textContent).toContain("Include last quarter");
    expect(cols[0]?.textContent).toContain("5 vendors drift over two quarters.");
    expect(cols[1]?.textContent).toContain("Write a note");
    expect(cols[1]?.textContent).toContain("Wrote a note.");
    expect(cols[1]?.textContent).toContain("The chat this was forked from");
    expect(view.querySelectorAll("button").length).toBe(1); // only the way back
    await click(btn("Back to chat", view));
    expect(byLabel("Compare directions", root)).toBeNull();
    expect(root.querySelector("#ag-input")).not.toBeNull();
    expect(sent).toEqual([]);
  });

  it("Escape also goes back", async () => {
    const { c } = await forked();
    await click(btn("Compare directions", must(root.querySelector(".ag-branch-bar"))));
    await settle(20);
    await key("Escape");
    expect(byLabel("Compare directions", root)).toBeNull();
    expect(c.state.conv?.forkOf).toBeTruthy();
  });

  it("the palette offers it only when there is something to compare, and opens it", async () => {
    const { c } = await setup();
    await seed(c, chat());
    await show(c);
    expect(paletteCommands(c, c.state).some((x) => x.id === "chat.compare")).toBe(false);
    await act(async () => { await c.forkChat("i1"); });
    await settle(20);
    const cmd = must(paletteCommands(c, c.state).find((x) => x.id === "chat.compare"));
    expect(cmd.label).toBe("Compare directions");
    await act(async () => { cmd.run(); });
    await settle(30);
    expect(byLabel("Compare directions", root)).not.toBeNull();
    // From the original, the fork is there to compare with too.
    await act(async () => { await c.open("conv_1"); });
    await settle(20);
    expect(byLabel("Compare directions", root)).toBeNull(); // another chat: the view closed
    expect(c.branchCompareChoices().map((x) => x.detail)).toEqual(["Forked from this chat"]);
  });

  it("in a branched chat: picks the branch it started from, and can switch to another without changing either", async () => {
    const { c } = await setup();
    await seed(c, chat());
    await show(c);
    await act(async () => { await c.branchChatFromItem("i1", { label: "Try A" }); });
    await act(async () => { await c.switchChatBranch("main"); });
    await act(async () => { await c.branchChatFromItem("i2", { label: "Try B" }); });
    await settle(30);
    const before = JSON.stringify((await c.store.getConversation("conv_1"))?.branches?.map((b) => [b.id, b.items.length]));
    await click(btn("Compare directions", must(root.querySelector(".ag-branch-bar"))));
    await settle(30);
    const view = must(byLabel("Compare directions", root));
    const select = must(view.querySelector<HTMLSelectElement>('select[aria-label="Compare with"]'));
    expect([...select.options].map((o) => o.textContent)).toEqual(["Write a note", "Try A"]);
    const heads = () => [...view.querySelectorAll(".ag-cmp-col header b")].map((x) => x.textContent);
    expect(heads()).toEqual(["Try B", "Write a note"]);
    // Try B continued from the end of Main and nothing was added yet: all four are shared.
    expect(view.querySelector(".ag-compare-split")?.textContent).toBe("Both share the first 4 items, up to an answer. Each side shows what came after.");
    expect([...view.querySelectorAll(".ag-cmp-col")].map((x) => x.querySelector("p.muted:last-child")?.textContent)).toEqual(["Nothing after the split yet.", "Nothing after the split yet."]);
    await act(async () => { select.value = must(select.options[1]).value; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(30);
    expect(heads()).toEqual(["Try B", "Try A"]);
    // Try A was started from the first answer: they part after it.
    expect(view.querySelector(".ag-compare-split")?.textContent).toBe("Both share the first 2 items, up to an answer. Each side shows what came after.");
    expect(view.querySelectorAll(".ag-cmp-col")[0]?.textContent).toContain("Write a note");
    expect(c.state.conv?.activeBranchId).not.toBe("main");
    expect(JSON.stringify((await c.store.getConversation("conv_1"))?.branches?.map((b) => [b.id, b.items.length]))).toBe(before);
  });
});
