// @vitest-environment happy-dom
// "Where does this come from?" and "Check against its sources" on screen: the answer's menu, the shell's card, the panel.
import { SELECTION_WHERE } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { preloadLazyModules } from "../src/ui/lazy";
import { MessageMenu } from "../src/ui/MessageMenu";
import { offerWhereFrom } from "../src/ui/whereFromAsk";

const PDF = { path: "papers/tides.pdf", title: "Tides", pages: [{ page: 2, text: "The spring tide in March was the highest of the year, at 6.4 metres. Storm surge added a further 0.9 metres on 12 March." }] };
const REPLY = "The **spring tide** in March reached 6.4 metres, the highest of the year. Storm surge added 1.4 metres on 12 March. The mayor agreed to pay for half of it.";
const step = (o: Partial<Step> = {}): Step => ({ id: "s", kind: "tool", action: "reader.text.v1", title: "Read", status: "ok", risk: "read", startedAt: 1, endedAt: 2, output: PDF, ...o }) as Step;
const run = (steps: Step[]): Run => ({ id: "r", conversationId: "c", title: "", prompt: "", status: "done", startedAt: 1, mode: "ask", research: false, maxSteps: 5, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui" }) as Run;

let root: HTMLElement;
const openView = vi.fn();
const c = { state: { conv: { id: "c", items: [], history: [] }, runs: {} }, set: vi.fn(), store: { kv: { get: async () => undefined }, getRun: async () => undefined }, mini: { ui: { openView, toast: vi.fn(), toastError: vi.fn() } } } as never;
beforeEach(async () => { root = document.createElement("div"); document.body.append(root); openView.mockReset(); await preloadLazyModules(); });
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const the = (sel: string) => { const el = document.querySelector<HTMLElement>(sel); if (!el) throw new Error(`Missing ${sel}`); return el; };
const item = (name: string) => all('[role="menuitem"]').find((b) => b.textContent?.startsWith(name));
const button = (name: string) => { const b = all("button").find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`No button ${name}`); return b; };
const press = async (el: HTMLElement | undefined) => { if (!el) throw new Error("missing"); await act(async () => { el.click(); }); await settle(); };
const show = (steps: Step[]) => act(() => render(<div data-item="i"><div class="msg-agent"><p>The <b>spring tide</b> in March reached 6.4 metres, the highest of the year. Storm surge added 1.4 metres on 12 March. The mayor agreed to pay for half of it.</p></div><MessageMenu c={c} itemId="i" text={REPLY} what="answer" run={run(steps)} notes={{ id: "c", title: "Quays" }} /></div>, root));
const select = (from: string) => {
  const node = [...the(".msg-agent p").childNodes].find((n) => n.nodeValue?.includes(from));
  if (!node) throw new Error(`No text ${from}`);
  const at = (node.nodeValue ?? "").indexOf(from), r = document.createRange();
  r.setStart(node, at); r.setEnd(node, at + from.length);
  const s = document.getSelection(); s?.removeAllRanges(); s?.addRange(r);
};
const menu = () => press(the(".ag-msg-more button"));

describe("the menu", () => {
  it("offers both when it applies, and neither for an answer that read nothing", async () => {
    await show([]);
    await menu();
    expect(item("Check against")).toBeUndefined();
    await press(the(".ag-msg-more button"));
    await show([step()]);
    await menu();
    expect(item("Check against its sources")).toBeDefined();
    expect(item("Where does this come from?")).toBeUndefined();
    await press(the(".ag-msg-more button"));
    select("Storm surge added 1.4 metres");
    await menu();
    expect(item("Where does this come from?")).toBeDefined();
  });
});

describe("selected words", () => {
  const ask = async (words: string, steps = [step()]) => { await show(steps); select(words); await menu(); await press(item("Where does this come from?")); };
  it("shows the passage with the shared words marked, and opens it there", async () => {
    await ask(" reached 6.4 metres, the highest of the year.");
    expect(the(".wf-name").textContent).toBe("Tides, p. 2");
    expect(the(".wf-how").textContent).toBe("Close match");
    expect(all(".wf-words mark").map((m) => m.textContent)).toEqual(["highest of the year", "6.4 metres"]);
    await press(button("Open in Reader · p. 2"));
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "papers/tides.pdf", page: 2, quote: "The spring tide in March was the highest of the year, at 6.4 metres." } });
    await press(button("Save to Notes"));
    expect(openView.mock.calls[1]?.[0]).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { kinFrom: "c", capture: { quoted: true, prefer: "clip" } } });
    expect(openView.mock.calls[1]?.[0].params.capture.selection).toContain("\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader");
  });
  it("names the figure a passage does not have", async () => {
    await ask("Storm surge added 1.4 metres on 12 March.");
    expect(the(".wf-how").textContent).toBe("Some words match");
    expect(the(".wf-hit .wf-line").textContent).toBe("Not in this passage: 1.4");
  });
  it("says so when it is not there, lists what it read, and says when only a part was kept", async () => {
    await ask("The mayor agreed to pay for half of it.");
    expect(the(".wf-say").textContent).toBe("Mini did not find this in what it read.");
    expect(all(".wf-places li").map((x) => x.textContent)).toEqual(["Tides"]);
    expect(the(".ag-where").textContent).not.toContain("only look in the part");
    await press(button("Close"));
    expect(all(".ag-where")).toHaveLength(0);
    await ask("The mayor agreed to pay for half of it.", [step({ output: { _truncated: true, preview: JSON.stringify(PDF).slice(0, 130) } })]);
    expect(the(".ag-where").textContent).toContain("Mini could only look in the part of the text that was saved.");
    expect(the(".wf-places li").textContent).toBe("Tidespart of it saved");
  });
  it("the button for more places goes with its press, and the keyboard goes on to the first it brought", async () => {
    await ask("The mayor agreed to pay for half of it.", Array.from({ length: 9 }, (_, i) => step({ id: `s${i}`, input: { path: `papers/${i}.pdf` }, output: { ...PDF, path: `papers/${i}.pdf`, title: `Paper ${i}` } })));
    const had = all(".wf-places li").length, more = button(`Show ${9 - had} more`);
    more?.focus(); await press(more);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(all(".wf-places li")).toHaveLength(9);
    expect(document.activeElement).toBe(all(".wf-places li")[had]?.querySelector("button"));
  });
  it("opens and saves nothing from a private tab", async () => {
    await ask("Storm surge added 1.4 metres on 12 March.", [step({ output: { ...PDF, private: true } })]);
    expect(all(".wf-hit")).toHaveLength(1);
    expect(all(".wf-acts")).toHaveLength(0);
    expect(the(".ag-where").textContent).toContain("A private tab was used for this answer");
  });
  it("closes with Escape and gives the menu button the focus", async () => {
    await ask("Storm surge added 1.4 metres on 12 March.");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
    expect(all(".ag-where")).toHaveLength(0);
    expect(document.activeElement).toBe(the(".ag-msg-more button"));
  });
});

describe("the whole answer", () => {
  it("lists what was not found, a figure first, and goes to it; found ones show their passages", async () => {
    await show([step()]);
    await menu();
    await press(item("Check against its sources"));
    expect(the(".wf-say").textContent).toBe("1 of 3 sentences was found in what it read.");
    const [not, found] = all(".wf-sentences");
    expect([...(not?.querySelectorAll("li > button") ?? [])].map((b) => b.textContent)).toEqual(["Storm surge added 1.4 metres on 12 March.", "The mayor agreed to pay for half of it."]);
    expect(not?.textContent).toContain("1.4 is not in the closest passage");
    expect(the(".ag-where").textContent).toContain("does not say what is right or wrong");
    // A press elsewhere leaves it open: the person reads the answer beside it.
    await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await press(button("The mayor agreed to pay for half of it."));
    expect(all(".ag-flash").map((x) => x.tagName)).toEqual(["P"]);
    const first = found?.querySelector<HTMLElement>("button") ?? undefined;
    expect(first?.getAttribute("aria-expanded")).toBe("false");
    await press(first);
    expect(first?.getAttribute("aria-expanded")).toBe("true");
    expect(found?.querySelector(".wf-name")?.textContent).toBe("Tides, p. 2");
  });
});

describe("the shell's card", () => {
  it("is told only for words of an answer that read something, and its press opens the panel", async () => {
    let from: ((s: { editable: boolean }) => unknown) | undefined;
    const handlers = new Map<string, (i: unknown) => unknown>();
    const stop = offerWhereFrom({ ui: { selectionFrom: (f: typeof from) => { from = f; return () => { from = undefined; }; } }, handle: (n: string, f: (i: unknown) => unknown) => { handlers.set(n, f); return () => handlers.delete(n); } } as never);
    await show([]);
    select("Storm surge added 1.4 metres on 12 March.");
    expect(from?.({ editable: false })).toBeNull();
    expect(handlers.get(SELECTION_WHERE)?.({})).toEqual({ ok: false });
    await show([step()]);
    select("Storm surge added 1.4 metres on 12 March.");
    expect(from?.({ editable: false })).toEqual({ whereFrom: true });
    expect(from?.({ editable: true })).toBeNull();
    await act(async () => { expect(handlers.get(SELECTION_WHERE)?.({})).toEqual({ ok: true }); });
    await settle();
    expect(the(".wf-claim").textContent).toBe("Storm surge added 1.4 metres on 12 March.");
    document.getSelection()?.removeAllRanges();
    expect(handlers.get(SELECTION_WHERE)?.({})).toEqual({ ok: false });
    stop();
    expect(handlers.size).toBe(0);
  });
});
