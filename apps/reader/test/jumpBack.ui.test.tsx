// @vitest-environment happy-dom
// "Back to page 12" in the whole App, on a session that is reading a 300-page PDF. Only the page view is a stand-in: it says
// where it is and records where it is sent.
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildModel } from "../src/reading/model";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle } from "../src/view/PageScroller";
import type { LinkTarget } from "../src/view/links";
import type { PdfDocument } from "../src/pdf";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  where: { page: 150, y: 0.25 } as { page: number; y: number; x?: number },
  jumps: [] as unknown[][],
  onLink: undefined as ((t: LinkTarget) => void) | undefined,
  handlers: {} as Record<string, (input: unknown) => unknown>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  theme: "light", view: { params: {}, slot: "full-page" }, context: undefined,
  on: () => () => {}, handle: (id: string, fn: (i: unknown) => unknown) => { h.handlers[id] = fn; return () => {}; },
  ui: { setTitle() {}, toast() {} }, intents: { initial: () => null, send: async () => ({ ok: true }) }, typed: () => ({ call: () => new Promise(() => {}) }),
} }));
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Reading extends m.ReaderSession {
    constructor() { super(); this.state = { ...this.state, status: "ready", name: "long.pdf", title: "Long", pages: 300, page: 150, generation: 1 }; this.doc = {} as never; h.sessions.push(this); }
  }
  return { ...m, ReaderSession: Reading };
});
vi.mock("../src/api", async (load) => {
  const m = await load<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: () => new Promise(() => {}), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ onLink, handle }: { onLink(t: LinkTarget): void; handle(x: PageScrollerHandle | null): void }) => {
    h.onLink = onLink;
    useLayoutEffect(() => { handle({ scrollToPage: (n, pos) => { h.jumps.push(pos ? [n, pos] : [n]); }, where: () => h.where }); return () => handle(null); }, []);
    return <div class="pages" />;
  },
}));
const { App } = await import("../src/App");

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const start = session;
const key = (k: string, o: KeyboardEventInit = {}) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const chip = () => host.querySelector<HTMLElement>(".jump-back");
const back = () => [...(chip()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Back to page"));
const press = (b: HTMLElement | null | undefined) => act(async () => { must(b).click(); });
const read = (page: number) => act(async () => { session().observe(page); });

beforeEach(async () => {
  await act(async () => { render(<App />, host); });
  // Each test is a PDF of its own: nothing kept from the one before may show.
  await act(async () => { const s = start(); s.doc = {} as never; s.state = { ...s.state, status: "ready", model: null, page: 150, generation: s.state.generation + 1 }; s.goto(150); });
  h.where = { page: 150, y: 0.25 }; h.jumps.length = 0;
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.restoreAllMocks(); });

it("a followed link offers the way back to the very spot, and the button goes with its press", async () => {
  expect(chip()).toBeNull();
  session().doc = { numPages: 300, getDestination: async () => null, getPage: () => Promise.reject(new Error("unread")) } as unknown as PdfDocument;
  await act(async () => { h.onLink?.({ kind: "dest", dest: [279, { name: "Fit" }] }); await new Promise((r) => setTimeout(r, 30)); });
  expect(session().state.page).toBe(280);
  expect(must(back()).textContent).toBe("Back to page 150");
  must(back()).focus();
  h.jumps.length = 0;
  await press(back());
  expect(h.jumps).toEqual([[150, { y: 0.25 }]]);
  expect(session().state.page).toBe(150);
  expect(chip()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector("main"));
});

it("typing a page number and End are jumps; Alt+Left goes back through them one at a time", async () => {
  vi.spyOn(performance, "now").mockReturnValue(0);
  const field = must(host.querySelector<HTMLInputElement>(".pageno input"));
  await act(async () => { field.focus(); field.value = "40"; field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(session().state.page).toBe(40);
  expect(back()?.textContent).toBe("Back to page 150");
  h.where = { page: 40, y: 0.1 };
  vi.spyOn(performance, "now").mockReturnValue(60_000);
  await key("End");
  expect(back()?.textContent).toBe("Back to page 40");
  await key("ArrowLeft", { altKey: true });
  expect(session().state.page).toBe(40);
  expect(back()?.textContent).toBe("Back to page 150");
  await key("ArrowLeft", { altKey: true });
  expect(session().state.page).toBe(150);
  expect(chip()).toBeNull();
  await key("ArrowLeft", { altKey: true });
  expect(session().state.page).toBe(150);
});

it("turning pages is not a jump", async () => {
  for (const k of ["n", "ArrowRight", "p"]) await key(k);
  await press(host.querySelector<HTMLElement>('button[aria-label="Next page"]'));
  expect(chip()).toBeNull();
});

it("steps aside once the person reads on, or says they are staying; the key still goes back", async () => {
  await key("Home");
  expect(back()?.textContent).toBe("Back to page 150");
  await read(4);
  expect(chip()).toBeNull();
  await read(2);
  await press(chip()?.querySelector<HTMLElement>('button[aria-label="Stay here"]'));
  expect(chip()).toBeNull();
  await key("ArrowLeft", { altKey: true });
  expect(session().state.page).toBe(150);
});

it("another PDF starts with nowhere to go back to", async () => {
  await key("Home");
  expect(chip()).not.toBeNull();
  await act(async () => { const s = session(); s.state = { ...s.state, generation: s.state.generation + 1, page: 2 }; s.goto(1); });
  expect(chip()).toBeNull();
  h.jumps.length = 0;
  await key("ArrowLeft", { altKey: true });
  expect(h.jumps).toEqual([]);
  expect(session().state.page).toBe(1);
});

it("in the reading view it lands on the paragraph, and the agent's go to a page can be taken back too", async () => {
  const model = buildModel(Array.from({ length: 300 }, (_, i) => ({ pageNumber: i + 1, label: i < 10 ? `x${i + 1}` : String(i - 9), width: 612, height: 792,
    items: ["First", "Second"].map((w, n) => ({ str: `${w} paragraph, on sheet ${"abcdefghij"[i % 10]}${i}, in words of its own.`, width: 300, transform: [12, 0, 0, 12, 72, 560 - n * 200] })) })));
  await act(async () => { const s = session(); s.state = { ...s.state, model }; s.goto(5); });
  await key("r");
  const blocks = [...host.querySelectorAll<HTMLElement>('.rpage[data-page="5"] [data-block-id]')];
  const second = must(blocks[1]);
  // The second paragraph is at the reading line; what comes after it on the page is below.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return { top: this === second || blocks.indexOf(this) === 0 ? 0 : this.dataset.blockId ? 900 : 0, left: 0, width: 0, height: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON() {} } as DOMRect; });
  await act(async () => { await h.handlers["reader.goto.v1"]?.({ page: 200 }); });
  expect(session().state.page).toBe(200);
  expect(back()?.textContent).toBe("Back to page x5");
  const found = vi.spyOn(must(host.querySelector("main")), "querySelector");
  await press(back());
  expect(session().state.page).toBe(5);
  expect(found.mock.calls.flat()).toContain(`[data-block-id="${CSS.escape(must(second.dataset.blockId))}"]`);
});
