// @vitest-environment happy-dom
// Copying in the whole App: what lands on the clipboard from a selection on a page, and when the copy is left alone. The page
// view is a stand-in that draws text layers as pdf.js does: a span a piece, a <br> at each line's end.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildModel } from "../src/reading/model";
import type { ReaderSession } from "../src/session";

const PAGES = [
  [["The first ", "line of a long pas-"], ["sage in a <PDF> that goes on"], ["over the page and"]],
  [["then stops."], ["Another matter."]],
];
const h = vi.hoisted(() => ({ sessions: [] as ReaderSession[], settings: {} as Record<string, unknown>, sent: [] as { data: { text: string } }[] }));
vi.mock("@mini/sdk", () => ({ mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: undefined, get settings() { return h.settings; },
  on: () => () => {}, handle: () => () => {}, ui: { setTitle() {}, toast() {} },
  intents: { initial: () => null, send: async (x: { data: { text: string } }) => { h.sent.push(x); return { ok: true }; } }, typed: () => ({ call: () => new Promise(() => {}) }),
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
function copy(target: EventTarget = must(host.querySelector(".textLayer"))) {
  const data: Record<string, string> = {};
  const e = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData: (k: string, v: string) => { data[k] = v; } } });
  target.dispatchEvent(e);
  return { data, ours: e.defaultPrevented };
}

beforeEach(async () => {
  h.settings = {}; h.sent.length = 0;
  await act(async () => { render(<App />, host); });
  await act(async () => { const s = must(h.sessions[0]); s.state = { ...s.state, model, status: "ready", page: 1 }; s.goto(1); });
});
afterEach(async () => { await act(async () => { render(null, host); }); });

it("lines copy as a paragraph, across the page too, as plain and as formatted text", () => {
  select(["The first ", 4], ["Another matter.", 15]);
  const { data, ours } = copy();
  expect(ours).toBe(true);
  expect(data["text/plain"]).toBe("first line of a long passage in a <PDF> that goes on over the page and then stops.\n\nAnother matter.");
  expect(data["text/html"]).toBe("<p>first line of a long passage in a &lt;PDF&gt; that goes on over the page and then stops.</p><p>Another matter.</p>");
});

it("leaves the copy alone within one line, in a field, before the text is read, and with the setting off", async () => {
  select(["The first ", 0], ["line of a long pas-", 4]);
  expect(copy().ours).toBe(false);
  select(["The first ", 0], ["over the page and", 4]);
  const field = must(host.querySelector("input:not([type=file])"));
  expect(copy(field).ours).toBe(false);
  h.settings = { copyParagraphs: false };
  expect(copy().ours).toBe(false);
  h.settings = {};
  expect(copy().ours).toBe(true);
  await act(async () => { const s = must(h.sessions[0]); s.state = { ...s.state, model: null, preview: null }; s.goto(1); });
  expect(copy().ours).toBe(false);
});

it("Save selection to Notes sends the same paragraphs", async () => {
  select(["The first ", 0], ["sage in a <PDF> that goes on", 4]);
  await act(async () => { must(host.querySelector<HTMLElement>('button[aria-label="More"]')).click(); });
  const row = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Save selection to Notes");
  await act(async () => { must(row).click(); });
  expect(h.sent[0]?.data.text).toBe("The first line of a long passage");
});
