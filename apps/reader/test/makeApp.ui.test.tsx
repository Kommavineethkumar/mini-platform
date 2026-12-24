// @vitest-environment happy-dom
// "Make an app from this…" in the whole App's More menu: where the row is, and what a press hands Builder. The page view is a
// stand-in that draws text layers as pdf.js does: a span a piece, a <br> at each line's end.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppSwitch } from "@mini/kit";
import { buildModel } from "../src/reading/model";
import type { ReaderSession } from "../src/session";

const PAGES = [
  [["The first ", "line of a long pas-"], ["sage in a <PDF> that goes on"], ["over the page and"]],
  [["then stops."], ["Another matter."]],
];
const h = vi.hoisted(() => ({ sessions: [] as ReaderSession[], sent: [] as { intent: string; data: Record<string, unknown> }[], breaks: false }));
vi.mock("@mini/sdk", async (load) => ({ ...await load<typeof import("@mini/sdk")>(), mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: undefined, settings: {},
  on: () => () => {}, handle: () => () => {}, ui: { setTitle() {}, toast() {} },
  intents: { initial: () => null, send: async (x: { intent: string; data: Record<string, unknown> }) => { h.sent.push(x); if (h.breaks) throw new Error("Gone"); return { ok: true }; } }, typed: () => ({ call: () => new Promise(() => {}) }),
} }));
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Reading extends m.ReaderSession {
    constructor() { super(); this.state = { ...this.state, status: "ready", name: "a.pdf", title: "A", path: "a.pdf", pages: 2, page: 1, generation: 1 }; this.doc = {} as never; h.sessions.push(this); }
  }
  return { ...m, ReaderSession: Reading };
});
vi.mock("../src/api", async (load) => {
  const m = await load<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: () => new Promise(() => {}), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: () => <div class="pages">{PAGES.map((lines, i) => (
    <div key={i} class="page" data-page={i + 1}><div class="textLayer">{lines.map((l) => <>{l.map((t) => <span key={t}>{t}</span>)}<br role="presentation" /></>)}</div></div>
  ))}</div>,
}));
const { App } = await import("../src/App");

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const model = buildModel(PAGES.map((lines, i) => ({ pageNumber: i + 1, width: 612, height: 792, items: lines.map((l, n) => ({ str: l.join(""), transform: [12, 0, 0, 12, 72, 600 - n * 14 - (i === 1 && n ? 40 : 0)], width: 400 })) })));
const host = document.createElement("div");
document.body.append(host);
const words = (t: string) => must([...host.querySelectorAll(".textLayer span")].find((s) => s.textContent === t)?.firstChild);
const select = (from: [string, number], to: [string, number]) => { const s = must(document.getSelection()); s.removeAllRanges(); const r = document.createRange(); r.setStart(words(from[0]), from[1]); r.setEnd(words(to[0]), to[1]); s.addRange(r); };
const LABEL = "Make an app from this…";
const rows = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const names = () => rows().map((b) => b.textContent);
const press = (el: HTMLElement | null | undefined) => act(async () => { must(el).click(); });
const more = () => press(host.querySelector<HTMLElement>('button[aria-label="More"]'));
const row = (name: string) => rows().find((b) => b.textContent === name);

beforeEach(async () => {
  h.sent.length = 0; h.breaks = false; makeAppSwitch.set(true); document.getSelection()?.removeAllRanges();
  await act(async () => { render(<App />, host); });
  await act(async () => { const s = must(h.sessions[0]); s.state = { ...s.state, model, status: "ready", page: 1 }; s.goto(1); });
});
afterEach(async () => { await act(async () => { render(null, host); }); makeAppSwitch.set(false); });

it("with words selected the row is in front, after Save selection to Notes, and hands over the passage", async () => {
  select(["The first ", 0], ["sage in a <PDF> that goes on", 4]);
  await more();
  expect(names().indexOf(LABEL)).toBeGreaterThan(names().indexOf("Save selection to Notes"));
  await press(row("More…"));
  expect(names().filter((n) => n === LABEL)).toHaveLength(1);
  await press(row(LABEL));
  expect(h.sent).toHaveLength(1);
  expect(h.sent[0]).toMatchObject({ intent: "make.app", data: { kind: "passage", title: "A", text: "The first line of a long passage" } });
  // The words are looked for as they are kept: on one line.
  expect(h.sent[0]?.data.back).toEqual({ view: "main", params: { path: "a.pdf", page: 1, quote: "The first line of a long passage" } });
  expect(rows()).toHaveLength(0);
});
it("with nothing selected it is behind More…, and hands over the PDF's text", async () => {
  await more();
  expect(names()).not.toContain(LABEL);
  await press(row("More…"));
  await press(row(LABEL));
  expect(h.sent[0]).toMatchObject({ intent: "make.app", data: { kind: "file", title: "A", back: { view: "main", params: { path: "a.pdf", page: 1 } } } });
  expect(h.sent[0]?.data.text).toContain("Another matter.");
});
it("is not there while Mini does not offer it, nor for a PDF without text", async () => {
  await act(async () => { makeAppSwitch.set(false); });
  select(["The first ", 0], ["sage in a <PDF> that goes on", 4]);
  await more(); await press(row("More…"));
  expect(names()).not.toContain(LABEL);
  await act(async () => { makeAppSwitch.set(true); document.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); const s = must(h.sessions[0]); s.state = { ...s.state, model: { ...model, text: "" } }; s.goto(1); });
  expect(names()).not.toContain(LABEL);
});
it("says so when the send breaks", async () => {
  h.breaks = true;
  await more(); await press(row("More…")); await press(row(LABEL));
  expect(host.textContent).toContain("Could not make an app from this PDF. Try again.");
});

const CARDS = "Make flashcards";
it("Make flashcards is behind More…, and hands the Agent the PDF's words page by page", async () => {
  await more();
  expect(names()).not.toContain(CARDS);
  await press(row("More…")); await press(row(CARDS));
  expect(h.sent[0]).toMatchObject({ intent: "ask.agent", data: { prompt: expect.stringContaining("the PDF “A”"), attachments: [{ kind: "text", title: "A", from: { kind: "document", path: "a.pdf" } }] } });
  const { text } = must((h.sent[0]?.data.attachments as { text: string }[] | undefined)?.[0]);
  expect(text).toMatch(/^\(Page 1\)\n/); expect(text).toContain("(Page 2)\n");
  expect(rows()).toHaveLength(0);
});
it("Make flashcards takes only the selected words, with their page", async () => {
  select(["The first ", 0], ["sage in a <PDF> that goes on", 4]);
  await more(); await press(row("More…")); await press(row(`${CARDS} from the selection`));
  expect(h.sent[0]).toMatchObject({ data: { prompt: expect.stringContaining("these words of the PDF “A”"), attachments: [{ text: "The first line of a long passage", from: { kind: "document", path: "a.pdf", page: 1 } }] } });
});
it("Make flashcards is not there for a PDF without text, or one that no card could open again", async () => {
  await act(async () => { const s = must(h.sessions[0]); s.state = { ...s.state, path: "" }; s.goto(1); });
  await more(); await press(row("More…"));
  expect(names()).not.toContain(CARDS);
});
