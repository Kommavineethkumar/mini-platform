// @vitest-environment happy-dom
// Highlights in a real DOM: selecting words, the bar, the marks of a chat that is opened again, the page of all of them, and pins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mark } from "../src/core/marks";
import type { Conversation } from "../src/core/types";
import { MarkActions } from "../src/ui/controllerMarks";
import { AnswerMarks, barPlace } from "../src/ui/marks/AnswerMarks";
import { HighlightsPage } from "../src/ui/marks/HighlightsPage";
import { PinStrip } from "../src/ui/marks/PinStrip";

const conv = { id: "c1", title: "Lisbon", items: [{ kind: "user", id: "u1", text: "Where?" }, { kind: "run", id: "a1", runId: "r1" }] } as unknown as Conversation;
const mk = (id: string, o: Partial<Mark> = {}): Mark => ({ id, item: "a1", color: "yellow", text: "before eight", before: "", after: "", place: 0, at: 5, ...o });
let root: HTMLElement, thread: HTMLElement, said: string[];

function stub(kept: Record<string, unknown> = {}, broken = false) {
  const kv = new Map<string, unknown>(Object.entries(kept)), sent: Record<string, unknown>[] = [], bad = { on: broken };
  const state: Record<string, unknown> = { conv, convs: [{ id: "c1", title: "Lisbon" }, { id: "c2", title: "Garden" }], undoNote: undefined };
  const c = {
    state, draw: () => {}, set(p: object) { Object.assign(state, p); c.draw(); }, newChat: vi.fn(), usePrompt: vi.fn(),
    offerUndo: (text: string, undo: () => Promise<void>) => { state.undoNote = { text, undo }; }, openKeptAnswer: vi.fn(async (k: { chat: string }) => { state.conv = { ...conv, id: k.chat }; }),
    mini: { ui: { toast: (t: string) => said.push(t), toastError: (t: string) => said.push(t) }, context: {}, intents: { send: async (r: Record<string, unknown>) => { sent.push(r); return { ok: true }; } },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { if (bad.on) throw new Error("Storage is full."); kv.set(k, v); }, delete: async (k: string) => void kv.delete(k), list: async (p: string) => { if (bad.on) throw new Error("no"); return [...kv.keys()].filter((k) => k.startsWith(p)); } } },
  } as never as { state: Record<string, unknown>; draw: () => void; set: (p: object) => void; marks: MarkActions; newChat: ReturnType<typeof vi.fn>; usePrompt: ReturnType<typeof vi.fn>; openKeptAnswer: ReturnType<typeof vi.fn> };
  c.marks = new MarkActions(c as never);
  return { c, kv, sent, bad, state };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const named = (words: string) => { const el = all("button, [role=menuitem], [role=menuitemradio]").find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim().startsWith(words)); if (!el) throw new Error(`no ${words}: ${all("button, [role=menuitem]").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); return el; };
const press = async (words: string, ms = 30) => { await act(async () => { named(words).click(); }); await settle(ms); };
/** Select the words from the first text that holds them. */
const select = async (words: string) => {
  const walk = document.createTreeWalker(thread, 4), r = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const at = n.nodeValue?.indexOf(words) ?? -1; if (at >= 0) { r.setStart(n, at); r.setEnd(n, at + words.length); break; } }
  await act(async () => { const sel = document.getSelection(); sel?.removeAllRanges(); sel?.addRange(r); document.dispatchEvent(new Event("selectionchange")); });
  await settle(40);
};
const inThread = async (x: ReturnType<typeof stub>) => { x.c.draw = () => render(<AnswerMarks c={x.c as never} s={x.state as never} conv={conv} target={() => thread} onAll={() => {}} />, root); await act(async () => { await x.c.marks.load(); x.c.draw(); }); await settle(); };
const onPage = async (x: ReturnType<typeof stub>, back = vi.fn()) => { x.c.draw = () => render(<HighlightsPage c={x.c as never} s={x.state as never} onOpenChat={back} />, root); await act(async () => { x.c.draw(); }); await settle(40); return back; };

beforeEach(() => {
  said = [];
  thread = document.createElement("div"); thread.className = "ag-scroll";
  thread.innerHTML = '<div class="ag-thread"><div data-item="u1"><p class="msg-user">Where?</p></div><div data-item="a1"><div class="msg-agent"><p><b>Taberna</b> takes no bookings, so go before eight.</p><p>Or go late.</p></div></div></div>';
  root = document.createElement("div");
  document.body.append(thread, root);
  Range.prototype.getClientRects = () => [new DOMRect(40, 200, 90, 18)] as never;
  Range.prototype.getBoundingClientRect = () => new DOMRect(40, 200, 90, 18);
});
afterEach(async () => { await act(() => render(null, root)); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe("highlights in the chat", () => {
  it("offers the bar beside words of an answer only, and keeps whole words in the colour picked", async () => {
    const x = stub(); await inThread(x);
    await select("Where?");
    expect(all(".mk-bar")).toHaveLength(0);
    await select("fore eigh");
    await press("Highlight in pink");
    expect(x.kv.get("ui:marks:c1")).toMatchObject({ v: 1, marks: [{ item: "a1", color: "pink", text: "before eight" }] });
    expect(all(".mk-stop").map((b) => b.getAttribute("aria-label"))).toEqual(["before eight"]);
    expect(said.join()).toContain("Find it again under Highlights");
    expect(document.getSelection()?.toString()).toBe("");
  });
  it("works by keyboard: the chord highlights, Escape puts the bar away", async () => {
    const x = stub(); await inThread(x);
    await select("go late");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(all(".mk-bar")).toHaveLength(0);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "u", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); });
    await settle();
    expect(x.kv.get("ui:marks:c1")).toMatchObject({ marks: [{ text: "go late" }] });
  });
  it("shows the marks of a chat that is opened again, and removes one with Undo", async () => {
    const x = stub({ "ui:marks:c1": { v: 1, marks: [mk("m1", { note: "tell Priya", tags: ["trip"] }), mk("m2", { text: "words that are gone from it" }), { odd: 1 }], pins: [] } }); await inThread(x);
    expect(all(".mk-stop").map((b) => b.getAttribute("aria-label"))).toEqual(["before eight, with a note"]);
    await press("before eight");
    expect(document.body.textContent).toContain("tell Priya");
    await press("Remove highlight");
    expect(x.kv.get("ui:marks:c1")).toMatchObject({ marks: [{ id: "m2" }, { odd: 1 }] });
    await act(async () => { await (x.state.undoNote as { undo: () => Promise<void> }).undo(); });
    expect((x.kv.get("ui:marks:c1") as { marks: { id?: string }[] }).marks.map((m) => m.id)).toEqual(["m2", "m1", undefined]);
  });
  it("quotes just the part that was selected in the message box", async () => {
    const x = stub(); await inThread(x);
    await select("before eight");
    await press("Ask about this part");
    expect((x.state.prefill as { text: string }).text).toContain("> before eight");
    expect(x.kv.size).toBe(0);
  });
  it("says it when a highlight could not be kept, and keeps nothing on screen", async () => {
    const x = stub(); await inThread(x); x.bad.on = true;
    await select("before eight");
    await press("Highlight in blue");
    expect(said).toEqual(["Storage is full."]);
    expect(all(".mk-stop")).toHaveLength(0);
  });
  it("puts the bar on the side Mini's own card leaves free", () => {
    const view = new DOMRect(0, 50, 800, 700), line = (y: number) => new DOMRect(300, y, 100, 18);
    expect(barPlace(line(200), line(200), view, 800).y).toBeLessThan(200);
    expect(barPlace(line(600), line(600), view, 800).y).toBeGreaterThan(600);
  });
});

describe("the Highlights page", () => {
  const kept = { "ui:marks:c1": { marks: [mk("m1", { tags: ["trip"] }), mk("m2", { text: "a window seat", color: "blue", at: 9 })], pins: [] }, "ui:marks:c2": { marks: [mk("g1", { text: "water a little", note: "every other day", at: 2 })], pins: [] }, "ui:marks:old": { marks: [mk("z")], pins: [] } };
  it("gathers them from every chat, narrows them, and opens the chat at the words", async () => {
    const x = stub(kept), back = await onPage(x);
    expect(document.body.textContent).toContain("3 highlights in 2 chats");
    await press("Blue");
    expect(all(".mk-words").map((w) => w.textContent)).toEqual(["a window seat"]);
    await press("Clear");
    await press("trip");
    expect(all(".mk-words").map((w) => w.textContent)).toEqual(["before eight"]);
    await act(async () => { all(".mk-hit")[0]?.click(); }); await settle();
    expect(back).toHaveBeenCalled();
    expect(x.c.openKeptAnswer).toHaveBeenCalledWith({ chat: "c1", item: "a1" });
    expect((x.state.marks as { jump: unknown }).jump).toMatchObject({ chat: "c1", id: "m1" });
  });
  it("hands what is on show to Notes, one to Flashcards, and several to the Agent to write cards from", async () => {
    const x = stub(kept); await onPage(x);
    await press("Send or copy all"); await press("Save to Notes");
    expect(x.sent[0]).toMatchObject({ intent: "share.text", to: "dev.mini.notes", data: { title: "Highlights from Agent" } });
    expect((x.sent[0]?.data as { text: string } | undefined)?.text).toContain("## Garden\n\n> water a little\n\nMy note: every other day");
    await press("Send or copy all"); await press("Make flashcards");
    expect(x.c.newChat).toHaveBeenCalled();
    expect(x.c.usePrompt.mock.calls[0]?.[0]).toContain("> a window seat");
    await press("trip"); await press("Send or copy these"); await press("Make a flashcard");
    expect(x.sent[1]).toMatchObject({ to: "dev.mini.flashcards", data: { text: "before eight" } });
  });
  it("says when there are none, and when they could not be read, with a way to try again", async () => {
    const x = stub(); await onPage(x);
    expect(document.body.textContent).toContain("No highlights yet");
    await act(() => render(null, root));
    const y = stub(kept, true); await onPage(y);
    expect(document.body.textContent).toContain("could not be read");
    y.bad.on = false;
    await press("Try again", 40);
    expect(all(".mk-row")).toHaveLength(3);
  });
});

describe("pinned messages", () => {
  it("shows them in one line, goes to each in turn, and unpins with Undo", async () => {
    const x = stub(); x.c.draw = () => render(<PinStrip c={x.c as never} s={x.state as never} chat="c1" />, root);
    await act(async () => { await x.c.marks.pin("c1", { item: "a1", who: "agent", text: "The plan" }); await x.c.marks.pin("c1", { item: "u1", who: "you", text: "Where?" }); });
    await settle();
    expect(document.body.textContent).toContain("1 of 2");
    await press("Agent");
    expect(x.state.keptOpen).toEqual({ chat: "c1", item: "a1" });
    await press("2 pinned messages"); await press("Unpin the one shown");
    expect(x.kv.get("ui:marks:c1")).toMatchObject({ pins: [{ item: "a1" }] });
    await act(async () => { await (x.state.undoNote as { undo: () => Promise<void> }).undo(); });
    expect((x.kv.get("ui:marks:c1") as { pins: { item: string }[] }).pins.map((p) => p.item)).toEqual(["a1", "u1"]);
    await act(async () => { await x.c.marks.forget("c1"); });
    expect(x.kv.has("ui:marks:c1")).toBe(false);
  });
});
