// @vitest-environment happy-dom
// "Send to…" on an answer and on a whole chat (ui/sendTo.ts): exactly what leaves, what never does, and what the person sees
// when they cancel or it fails.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, Run, Source } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { seamItemOf } from "../src/ui/chatPlace";
import { Controller } from "../src/ui/controller";
import { withSources } from "../src/ui/notesFromChat";
import { offerSelectionWords } from "../src/ui/selectionWords";
import { answerRequest } from "../src/ui/sendTo";
import { selectedMarkdown } from "@mini/sdk/sendTo";

const ANSWER = "# Before the offsite\n\nThree things are left:\n\n- [ ] Book the **room**\n- [x] Ask the caterer\n  - no nuts\n- [ ] Send the [agenda](https://example.com/a)\n\n1. First\n2. Second";

describe("selectedMarkdown", () => {
  it("gives a picked checklist back with its boxes", () => {
    expect(selectedMarkdown(ANSWER, "Book the room\nAsk the caterer\nno nuts")).toBe("- [ ] Book the **room**\n- [x] Ask the caterer\n  - no nuts");
    expect(selectedMarkdown(ANSWER, "First\n\nSecond")).toBe("1. First\n2. Second");
  });
  it("keeps the mark of a line picked in part, and a few words of one line as they are", () => {
    expect(selectedMarkdown(ANSWER, "the room\nAsk the")).toBe("- [ ] the room\n- [x] Ask the");
    expect(selectedMarkdown(ANSWER, "the room")).toBe("the room");
    expect(selectedMarkdown(ANSWER, "Ask the caterer")).toBe("- [x] Ask the caterer");
  });
  it("leaves words it cannot find in the answer alone", () => {
    expect(selectedMarkdown(ANSWER, "Name\tDue\nAnna\tMonday")).toBe("Name\tDue\nAnna\tMonday");
  });
});

describe("answerRequest", () => {
  it("carries what the answer read, as Copy with sources writes it, for a part of it too", () => {
    const sources: Source[] = [{ url: "https://venues.example/list", title: "Venues", how: "read" } as Source];
    const list = withSources("x", sources).slice(1);
    expect(list).toContain("https://venues.example/list");
    expect(answerRequest(chat, "i1", ANSWER, "", "", sources)?.data.text).toBe(`${ANSWER.trim()}${list}`);
    expect(answerRequest(chat, "i1", ANSWER, "Three things are left:", "", sources)?.data.text).toBe(`Three things are left:${list}`);
  });
  const chat = { id: "conv_1", title: "Offsite" };
  it("is the answer's Markdown under its heading, with a way back this app reads", () => {
    const r = answerRequest(chat, "i1", ANSWER, "", "What is left?");
    expect(r).toEqual({ intent: "share.text", choose: true, data: { text: ANSWER, title: "Before the offsite", back: { view: "main", params: { conversationId: "conv_1", seamItem: "i1", seam: true } } } });
    expect(seamItemOf(r?.data.back?.params)).toEqual({ convId: "conv_1", item: "i1" });
  });
  it("is named for the question when the answer has no heading, else for the chat, and closes an open code block", () => {
    expect(answerRequest(chat, "i1", "Yes.", "", "Is it\nbooked?")?.data.title).toBe("Is it booked?");
    expect(answerRequest(chat, "i1", "```\nls", "")?.data).toMatchObject({ title: "Offsite", text: "```\nls\n```" });
  });
});

type Sent = { ok: boolean; handler: string | null; status?: string };
function stub(result: () => Promise<Sent>) {
  const data = new Map<string, unknown>();
  const failures: string[] = [], calls: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on() { return () => {}; },
    intents: { send: vi.fn((_: unknown) => result()) },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") { if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); return { swapped: true }; }
      return { actions: [] };
    },
    capStream: async function* (...a: unknown[]) { calls.push(a); yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, toastError(t: string) { failures.push(t); }, openView: vi.fn((_: unknown) => {}) },
    invoke: async (...a: unknown[]) => { calls.push(a); return { status: "ok", output: {} }; },
  };
  return { mini, failures, calls };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const DAY = new Date(2026, 11, 16, 12, 0).getTime();
const conv = (): Conversation => ({
  id: "conv_1", title: "Offsite", createdAt: DAY, updatedAt: DAY, lastRunId: "r1", lastStatus: "done", history: [],
  items: [{ kind: "user", id: "m1", text: "What is left?", at: DAY, attachments: [{ kind: "file", label: "PRIVATE-list.pdf", text: "PRIVATE-FILE" }] }, { kind: "run", id: "i1", runId: "r1", at: DAY }, { kind: "note", id: "n1", text: "PRIVATE-NOTE", at: DAY }] as ConvItem[],
});
const run = (): Run => ({
  id: "r1", conversationId: "conv_1", title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [{ id: "s1", kind: "tool", title: "PRIVATE-STEP", action: "files.read.v1", input: { path: "PRIVATE-PATH" }, output: "PRIVATE-OUTPUT", summary: "PRIVATE-SUMMARY", status: "ok", startedAt: 1, endedAt: 2 }],
  segments: [{ type: "thinking", text: "PRIVATE-THOUGHT" }, { type: "step", stepId: "s1" }, { type: "text", text: ANSWER }] as Run["segments"],
  tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});

let root: HTMLElement;
let c: Controller | undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  document.getSelection()?.removeAllRanges();
  await act(() => render(null, root));
  root.remove(); c?.dispose(); c = undefined;
  for (const el of document.querySelectorAll(".rowmenu")) el.remove();
});
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 5)); }); };
const row = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((b) => b.querySelector(".l")?.textContent === "Send to…");
async function open(result: () => Promise<Sent> = async () => ({ ok: true, handler: "x" })) {
  const s = stub(result);
  c = new Controller(s.mini as never, init);
  await c.load();
  await c.store.saveRun(run());
  await c.store.saveConversation(conv(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c?.open("conv_1"); });
  await act(() => render(<Chat c={c as Controller} />, root));
  return s;
}
const more = () => root.querySelector<HTMLElement>('[aria-label="More actions for this answer"]');

/** The row is the panel's last one: "Another app…". */
const another = async () => { await press(document.querySelector("[data-send-to]")); await press(document.querySelector('[data-send="other"]')); };

describe("Send to… in the Agent", () => {
  it("is in an answer's menu, with any other app last in its panel, and not on the person's own message", async () => {
    const { mini, calls } = await open();
    await press(more());
    const names = [...document.querySelectorAll('[role="menu"] [role="menuitem"] .l')].map((l) => l.textContent);
    expect(names[names.indexOf("Send to…") - 1]).toBe("Keep this answer");
    await another();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(mini.intents.send).toHaveBeenCalledExactlyOnceWith(answerRequest({ id: "conv_1", title: "Offsite" }, "i1", ANSWER, "", "What is left?"));
    expect(JSON.stringify(mini.intents.send.mock.calls)).not.toContain("PRIVATE");
    expect(calls).toEqual([]);
    await press(root.querySelector('[aria-label="More actions for this message"]'));
    expect(row()).toBeUndefined();
  });

  it("reads an answer aloud in Voice, beside the chat, without its steps or sources", async () => {
    const { mini } = await open();
    const aloud = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((b) => b.querySelector(".l")?.textContent === "Read aloud");
    await press(more());
    await press(aloud());
    expect(mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.voice", view: "main", slot: "pane", arrive: "glow", params: { intent: "share.text", from: "dev.mini.agent",
      data: { text: ANSWER, title: "Before the offsite", back: { view: "main", params: { conversationId: "conv_1", seamItem: "i1", seam: true } }, play: expect.any(Number) } } });
    await press(root.querySelector('[aria-label="More actions for this message"]'));
    expect(aloud()).toBeUndefined();
  });

  it("sends only the part selected in the answer, and never selected steps", async () => {
    const { mini } = await open();
    const sel = document.getSelection() as Selection;
    const pick = (el: Element) => { sel.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(el); sel.addRange(r); };
    pick(root.querySelector(".msg-agent p") as Element);
    await press(more());
    await another();
    expect(mini.intents.send.mock.calls[0]?.[0]).toMatchObject({ data: { text: "Three things are left:", title: "Before the offsite" } });
    // The whole turn, its steps too, is selected: that is not the answer's own words, so the answer goes.
    pick(root.querySelector('[data-item="i1"]') as Element);
    await press(more());
    await another();
    expect(mini.intents.send.mock.calls[1]?.[0]).toMatchObject({ data: { text: ANSWER } });
  });

  it("gives the shell's card the part selected as the answer keeps it, with the way back, and nothing for words that are not an answer's", async () => {
    await open();
    let words: (() => unknown) | undefined;
    const stop = offerSelectionWords({ handle: (name: string, fn: () => unknown) => { if (name === "selection.words") words = fn; return () => { words = undefined; }; } } as never);
    const sel = document.getSelection() as Selection;
    const pick = (el: Element | null) => { sel.removeAllRanges(); if (!el) return; const r = document.createRange(); r.selectNodeContents(el); sel.addRange(r); };
    expect(await words?.()).toBeNull();
    // The words read aloud before a box are not selectable on screen, which this DOM does not know.
    const li = root.querySelector(".msg-agent li") as Element;
    li.querySelector(".visually-hidden")?.remove();
    pick(li);
    expect(await words?.()).toEqual({ text: "- [ ] Book the **room**", title: "Before the offsite", back: { view: "main", params: { conversationId: "conv_1", seamItem: "i1", seam: true } } });
    pick(root.querySelector('[data-item="m1"]'));
    expect(await words?.()).toBeNull();
    stop();
    expect(words).toBeUndefined();
  });

  it("says nothing when the person cancels and puts the focus back; says so when it fails", async () => {
    let status = "cancelled";
    const { failures } = await open(async () => ({ ok: false, handler: null, status }));
    await press(more());
    await another();
    expect(failures).toEqual([]);
    expect(document.activeElement).toBe(more());
    status = "error";
    await press(more());
    await another();
    expect(failures).toEqual(["Could not send this. Try again."]);
  });

  it("sends a whole chat from its menu: the questions and answers, and nothing the agent did or was given", async () => {
    const { mini } = await open();
    await press(root.querySelector('button[aria-label="Actions for chat Offsite"]'));
    await press(row());
    await vi.waitFor(() => expect(mini.intents.send).toHaveBeenCalledOnce());
    expect(mini.intents.send).toHaveBeenCalledWith({ intent: "share.text", choose: true, data: {
      title: "Offsite", back: { view: "main", params: { conversationId: "conv_1" } },
      text: `# Offsite\n\n_16 December 2026_\n\n## You\n\nWhat is left?\n\n## Agent\n\n${ANSWER}`,
    } });
    expect(JSON.stringify(mini.intents.send.mock.calls)).not.toContain("PRIVATE");
  });
});
