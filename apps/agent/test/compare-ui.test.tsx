// @vitest-environment happy-dom
// Labs: Compare sources, on screen: the chip and the Add row while two sources are attached, the sheet for the questions, and
// the card in the chat and in the side panel.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { comparisonTable, type Comparison } from "../src/core/compare";
import type { ContextAttachment, Run } from "../src/core/types";
import { RunBlock } from "../src/ui/panel/Thread";
import { Composer, RunBody } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); vi.restoreAllMocks(); });

const att = (label: string, o: Partial<ContextAttachment> = {}): ContextAttachment => ({ kind: "page", label, text: `${label} costs $12.`, from: { kind: "page", url: `https://${label}.example/` }, ...o });
const two = [att("tide"), att("harbour")];
const base = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: two, mode: "ask", thinking: "off", runs: {}, sessions: {}, convs: [], ...o });
function stub(lab = true, send = async () => true as boolean | undefined) {
  const opened: { app: string; params: Record<string, unknown> }[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
    set: vi.fn(), send: vi.fn(send), detach: vi.fn(), state: base(),
    mini: { settings: { labsCompare: lab }, ui: { toast: vi.fn(), openView: (v: never) => opened.push(v) } },
  };
  return { c, opened };
}
function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const inSheet = (sel: string) => document.querySelector<HTMLElement>(`[role="dialog"] ${sel}`);
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(t));
const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`no button ${t}`); await act(async () => { b.click(); }); };
const show = async (c: unknown, s: unknown) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };

describe("offering it", () => {
  it("shows one quiet button beside the attachments, and only when it applies", async () => {
    const { c } = stub();
    await show(c, base());
    expect(button("Compare these")).toBeTruthy();
    for (const s of [{ attachments: [att("tide")] }, { conv: { id: "a", bot: true } }, { interactionMode: "plan" }, { attachments: [...two, { kind: "bot", label: "Scout", refId: "b", text: "x" }] }]) {
      await show(c, base(s));
      expect(button("Compare these"), JSON.stringify(s)).toBeUndefined();
    }
    await show(stub(false).c, base());
    expect(button("Compare these")).toBeUndefined();
  });
  it("is in the Add menu too", async () => {
    await show(stub().c, base());
    await press("Add");
    await press("Compare sources…");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Compare 2 sources");
  });
  it("sends one message the person can see, with the message's own attachments", async () => {
    const { c } = stub();
    await show(c, base());
    await press("Compare these");
    const box = must(inSheet("textarea")) as HTMLTextAreaElement;
    const type = (v: string) => act(() => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await type(Array(9).fill("Why?").join("\n"));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Keep it to 8 questions. There are 9.");
    await type("- What does it cost?\n\nWho is it for?");
    await act(async () => { must(inSheet(".btn.primary")).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(c.send).toHaveBeenCalledExactlyOnceWith("Compare these 2 sources.\n\n1. What does it cost?\n2. Who is it for?", { literal: true, how: "queue" });
    expect(document.querySelector('[role="dialog"]:not([data-exit])')).toBeNull();
  });
  it("keeps the questions when the message did not go out", async () => {
    const { c } = stub(true, async () => false);
    await show(c, base());
    await press("Compare these");
    await act(async () => { must(inSheet(".btn.primary")).click(); });
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });
});

const table: Comparison = {
  sources: [{ title: "Tide Pro", source: { url: "https://tide.example/pricing", title: "Tide Pro", how: "read", attached: true } }, { title: "Harbour", source: { ref: { kind: "document", path: "papers/harbour.pdf" }, title: "Harbour", how: "read", attached: true }, cut: true }, { title: "typed.txt" }],
  rows: [{ question: "Cost?", cells: [{ state: "found", answer: "$12", quote: "It costs $12 a month" }, { state: "found", answer: "Free", quote: "free for small teams", page: 2 }, { state: "missing", answer: "Cheap", quote: "very cheap indeed" }] }, { question: "Offline?", cells: [{ state: "missing", answer: "Yes" }, { state: "silent", answer: "" }, { state: "found", answer: "No", quote: "needs a connection" }] }],
};
const run = (o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "Compare", prompt: "Compare these 3 sources.", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 9, steps: [], segments: [{ type: "text", text: `In short.\n\n${comparisonTable(table)}` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: table.sources.flatMap((s) => (s.source ? [s.source] : [])), origin: "ui", comparison: table, ...o });
const cells = () => [...root.querySelectorAll(".cmp-table td")];

describe("the card", () => {
  const draw = async (r = run()) => { const s = stub(); await act(async () => { render(<RunBody run={r} c={s.c as never} />, root); }); return s; };
  it("stands in the table's place and says for each cell what was found", async () => {
    await draw();
    expect(root.querySelectorAll("table")).toHaveLength(1);
    expect(root.querySelector(".msg-agent")?.textContent).toContain("In short.");
    expect(cells().map((x) => /Found in the source|Not found in the source|does not say/.exec(x.textContent ?? "")?.[0])).toEqual(["Found in the source", "Found in the source", "Not found in the source", "Not found in the source", "does not say", "Found in the source"]);
    // Words that are not there are never drawn as a quote to open.
    expect(cells()[2]?.querySelector(".cmp-quote")).toBeNull();
    expect(root.textContent).toContain("3 of 5 quotes were found in their sources.");
    expect(root.querySelector(".sources-label")).toBeNull();
    expect(root.querySelectorAll("thead th")[2]?.textContent).toContain("PDF · only the start was read");
  });
  it("opens a source at the passage, and offers nothing to press where there is no place to go", async () => {
    const { opened } = await draw();
    await act(async () => { cells()[0]?.querySelector<HTMLButtonElement>("button")?.click(); cells()[1]?.querySelector<HTMLButtonElement>("button")?.click(); });
    expect(opened.map((v) => [v.app, v.params])).toEqual([
      ["dev.mini.browser", { url: "https://tide.example/pricing", quote: "It costs $12 a month" }],
      ["dev.mini.reader", { path: "papers/harbour.pdf", page: 2, quote: "free for small teams" }],
    ]);
    expect(cells()[5]?.querySelector("button")).toBeNull();
  });
  it("hands Notes the table, the quotes and the sources, and no address from a run that used a private tab", async () => {
    const { opened } = await draw();
    await press("Save to Notes");
    const kept = () => must(opened[opened.length - 1]).params.capture;
    expect(JSON.stringify(kept())).toMatch(/\| Question \|.*## Quotes.*via Reader.*## Sources\\n\\n1\. /);
    const secret = run({ steps: [{ id: "s", kind: "tool", title: "Read", action: "browser.read.v1", status: "ok", startedAt: 1, output: { private: true } }] as never });
    const again = await draw(secret);
    await press("Save to Notes");
    expect(JSON.stringify(must(again.opened[0]).params)).not.toMatch(/tide\.example|harbour\.pdf|## Sources/);
  });
  it("shows in the side panel too", async () => {
    const { c } = stub();
    await act(async () => { render(<RunBlock c={c as never} s={{ ...base(), convs: [], runs: {} } as never} run={run()} conv={{ id: "a", title: "x", items: [] } as never} />, root); });
    expect(root.querySelector(".cmp-card")).toBeTruthy();
  });
  it("never shows the half-written block of a run that is still going", async () => {
    await draw(run({ status: "running", comparison: undefined, comparing: { questions: [], sources: [] }, segments: [{ type: "text", text: "In short.\n\n```mini-compare\n{\"rows\":[{\"question\":\"secret" }] }));
    expect(root.textContent).not.toContain("secret");
    expect(root.textContent).toContain("Filling in the table");
  });
});
