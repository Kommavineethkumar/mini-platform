// @vitest-environment happy-dom
// Export a chat as Markdown from the chat's own menu (its row in the chat list) and from the command palette, in a real
// DOM: the file a person gets, for the open chat and for one that is not open, and what they are told.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";

const DEC_16 = new Date(2026, 11, 16, 12, 0).getTime();

function stub() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const failures: string[] = [];
  const sent: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on() { return () => {}; },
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
    // An export only reads: any model call or host action would land here.
    capStream: async function* (...a: unknown[]) { sent.push(a); yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, toastError(t: string) { failures.push(t); }, openView() {} },
    invoke: async (...a: unknown[]) => { sent.push(a); return { status: "ok", output: {} }; },
  };
  return { mini, data, toasts, failures, sent };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
/** The files handed to the person: the name on the link that was pressed and the text behind it. */
let saved: { name: string; text: Promise<string> }[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  saved = [];
  const blobs = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { const u = `blob:test/${blobs.size}`; blobs.set(u, b as Blob); return u; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.getAttribute("href") ?? "");
    if (blob && this.download) saved.push({ name: this.download, text: blob.text() });
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const el of document.querySelectorAll(".rowmenu")) el.remove();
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
const rowNames = () => [...document.querySelectorAll('.rowmenu [role="menuitem"] .l')].map((x) => x.textContent?.trim());
const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.rowmenu [role="menuitem"]')].find((b) => b.querySelector(".l")?.textContent?.trim() === name);

const user = (id: string, text: string, attachments?: Extract<ConvItem, { kind: "user" }>["attachments"]): ConvItem => ({ kind: "user", id, text, at: DEC_16, ...(attachments ? { attachments } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: DEC_16 });
const run = (id: string, conversationId: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const trip = (): Conversation => ({
  id: "conv_trip", title: "Trip plan", createdAt: DEC_16, updatedAt: DEC_16,
  items: [user("m1", "Plan the trip", [{ kind: "file", label: "itinerary.pdf" }]), runItem("i1", "r1")],
  history: [{ role: "user", content: "Plan the trip" }, { role: "assistant", content: "Nothing is booked yet." }], lastRunId: "r1", lastStatus: "done",
});
const tripRun = () => run("r1", "conv_trip", "Nothing is booked yet.", { steps: [{ id: "s1", kind: "tool", title: "Search flights", action: "browser.search.v1", summary: "3 results", status: "ok", startedAt: 1, endedAt: 2 }] });
const other = (): Conversation => ({
  id: "conv_other", title: "Budget", createdAt: DEC_16 + 1, updatedAt: DEC_16 + 1,
  items: [user("o1", "What is left?"), runItem("oi1", "ro1")],
  history: [{ role: "user", content: "What is left?" }, { role: "assistant", content: "About half." }], lastRunId: "ro1", lastStatus: "done",
});

async function seed(c: Controller, conv: Conversation, rs: Run[], open: boolean) {
  for (const r of rs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  if (open) await act(async () => { await c.open(conv.id); });
}

/** The value, or a failed test that says what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

const TRIP_FILE = [
  "# Trip plan", "_16 December 2026_", "## You\n\nPlan the trip\n\n_Attached: itinerary.pdf_",
  "## Agent", "<details><summary>1 actions</summary>", "- [x] Search flights `browser.search` — 3 results", "</details>", "Nothing is booked yet.",
].map((part) => `${part}\n`).join("\n");

describe("Export as Markdown, from the chat's menu", () => {
  it("is a row of the chat's menu, and saves that chat as a .md file even when another chat is open", async () => {
    const { c, toasts, failures, sent, data } = await setup();
    await seed(c, trip(), [tripRun()], false);
    await seed(c, other(), [run("ro1", "conv_other", "About half.")], true);
    await show(c);
    const before = JSON.stringify([data.get("conv:conv_trip"), data.get("conv:conv_other")]);
    await click(root.querySelector('button[aria-label="Actions for chat Trip plan"]'));
    expect(rowNames()).toEqual(["Pin to top", "Rename", "Notes from this chat", "Copy link", "Send to…", "Add to a task…", "Move to project…", "More…", "Archive", "Delete…"]);
    // The rest is one press away, and that press takes the keyboard to it.
    await click(row("More…"));
    expect(rowNames()).toContain("Don't remember in this chat");
    expect(document.activeElement).toBe(row("Export as Markdown"));
    await click(row("Export as Markdown"));
    await settle();
    expect(document.querySelector('[role="menu"][aria-label="Actions for Trip plan"]')).toBeNull();
    expect(saved.map((f) => f.name)).toEqual(["trip-plan.md"]);
    expect(await must(saved[0], "saved file").text).toBe(TRIP_FILE);
    expect(toasts).toEqual(["Saved “Trip plan” as trip-plan.md"]);
    expect(failures).toEqual([]);
    // It only read: the open chat is still the open one, nothing was sent, and neither chat changed.
    expect(c.state.conv?.id).toBe("conv_other");
    expect(sent).toEqual([]);
    expect(JSON.stringify([data.get("conv:conv_trip"), data.get("conv:conv_other")])).toBe(before);
  });

  it("says so in plain words when there is nothing to save or the file cannot be handed over", async () => {
    const { c, toasts, failures } = await setup();
    await seed(c, { ...trip(), items: [], history: [] }, [], false);
    await seed(c, other(), [run("ro1", "conv_other", "About half.")], true);
    await show(c);
    await click(root.querySelector('button[aria-label="Actions for chat Trip plan"]'));
    await click(row("More…"));
    await click(row("Export as Markdown"));
    await settle();
    expect(failures).toEqual(["“Trip plan” has no messages to export yet."]);
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("no blobs here"); });
    await click(root.querySelector('button[aria-label="Actions for chat Budget"]'));
    await click(row("More…"));
    await click(row("Export as Markdown"));
    await settle();
    expect(failures[1]).toBe("Could not save “Budget” as a file here. Use “Copy this chat as Markdown” in Search instead.");
    expect(saved).toEqual([]);
    expect(toasts).toEqual([]);
  });
});

describe("Copy link, from the chat's menu", () => {
  it("puts the chat's own address on the clipboard, with no words of the chat in it", async () => {
    const { c, toasts, sent } = await setup();
    await seed(c, trip(), [tripRun()], false);
    await show(c);
    const writeText = vi.fn(async (_t: string) => {});
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await click(root.querySelector('button[aria-label="Actions for chat Trip plan"]'));
      await click(row("Copy link"));
      await settle();
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0]?.[0]).toMatch(/^ai:\/\/chat\/conv_trip(?:\?ws=[A-Za-z0-9_.:/-]+)?$/);
    expect(toasts).toEqual(["Link copied. It opens this chat for you in Mini."]);
    expect(sent).toEqual([]);
  });
});

describe("Export as Markdown, from Search (the command palette)", () => {
  it("saves the open chat with its date, its tool calls and every answer, loaded or not", async () => {
    const { c } = await setup();
    await seed(c, trip(), [tripRun()], true);
    // The view has let go of the run (a long thread shows its latest part): the file still has the answer.
    c.set({ runs: {} });
    const cmd = paletteCommands(c, c.state).find((x) => x.id === "chat.export.file");
    expect(cmd?.label).toBe("Save this chat as a Markdown file");
    await act(async () => { must(cmd, "command").run(); });
    await settle();
    expect(saved.map((f) => f.name)).toEqual(["trip-plan.md"]);
    expect(await must(saved[0], "saved file").text).toBe(TRIP_FILE);
    expect(c.state.info).toBe("Saved this chat as trip-plan.md.");
  });
});
