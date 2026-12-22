// @vitest-environment happy-dom
// Stain in Notes, in the view (round seventy-eight): with the shell's word that a value in the note came from a web page,
// the Preview marks each whole copy with where it came from, and the Write view shows one small line. The note's text is
// never changed and nothing is written. Without the word (the lab off), nothing is marked. Round eighty: a mark outside a link
// is pressed like a button and asks Mini's window to show what Stain kept for its value; a press changes nothing in the note.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const TEXT = "Ferry\nPay pay@harbourferries.example by Friday, see https://harbourferries.example/pay.\n- [ ] Ask `PAY@harbourferries.example` about €22\n\nNot xpay@harbourferries.example.";
const NOTE = { id: "n_1", text: TEXT, title: "Ferry", pinned: true, createdAt: 1, updatedAt: 3_000 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {}, list: async () => [], upsert: async () => 1 },
    kv: { get: async () => undefined, set: vi.fn(async () => {}), delete: async () => {} },
    intents: { send: vi.fn() },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { stainLab } from "../src/stainMarks";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (mode: "preview" | "write") => { sdk.params = { noteId: "n_1", mode }; await act(async () => { render(<App />, host); }); await tick(); };
const marks = () => [...host.querySelectorAll(".preview .md-stain")] as HTMLElement[];
const SITE = "harbourferries.example";
const WORDS = "From harbourferries.example: the Agent wrote this here from a web page.";
const PRESS_WORDS = `${WORDS} Press to see what Stain kept.`;

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.list.mockResolvedValue([NOTE]);
});
afterEach(() => { render(null, host); stainLab.set([]); });

describe("values from web pages in an open note, with Stain on", () => {
  it("marks each whole copy in the Preview with where it came from, and leaves the text as it is", async () => {
    stainLab.set([{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }, { value: "€22", origin: "fares.example" }]);
    await mount("preview");
    const preview = host.querySelector(".preview") as HTMLElement;
    const textBefore = preview.textContent;
    expect(marks().map((m) => m.textContent)).toEqual(["pay@harbourferries.example", "https://harbourferries.example/pay", "PAY@harbourferries.example", "€22"]);
    // Outside a link a mark says a press shows what Stain kept; inside the link it keeps its words and the link's press.
    for (const i of [0, 2]) {
      expect(marks()[i]?.getAttribute("title")).toBe(PRESS_WORDS);
      expect(marks()[i]?.getAttribute("aria-description")).toBe(PRESS_WORDS);
    }
    expect(marks()[1]?.getAttribute("title")).toBe(WORDS);
    expect(marks()[1]?.getAttribute("aria-description")).toBe(WORDS);
    expect(marks()[3]?.getAttribute("title")).toBe("From fares.example: the Agent wrote this here from a web page. Press to see what Stain kept.");
    // The link stays a link, its mark inside it; a longer address that only holds the value is not marked.
    expect(marks()[1]?.closest("a")?.getAttribute("href")).toBe("https://harbourferries.example/pay");
    expect(preview.textContent).toContain("Not xpay@harbourferries.example.");
    // Marks only show: the rendered text reads as before, and nothing was written.
    stainLab.set([]);
    await tick(2);
    expect(marks()).toEqual([]);
    expect(preview.textContent).toBe(textBefore);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it.each(["mark", "link", "toolbar"])("keeps keyboard focus in reach when marks clear from the %s case", async (where) => {
    const posted = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      stainLab.set([{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }]);
      await mount("preview");
      const preview = host.querySelector<HTMLElement>(".preview");
      const mark = preview?.querySelector<HTMLButtonElement>("button.md-stain");
      const link = preview?.querySelector<HTMLAnchorElement>("a[href]");
      const outside = host.querySelector<HTMLButtonElement>('button[aria-label="History"]');
      if (!preview || !mark || !link || !outside) throw new Error("Missing preview focus fixtures");
      const beforeText = preview.textContent, href = link.getAttribute("href");
      const owner = where === "mark" ? mark : where === "link" ? link : outside;
      owner.focus();
      expect(document.activeElement).toBe(owner);
      await act(() => stainLab.set([]));
      await tick(2);
      expect(mark.isConnected).toBe(false);
      expect(host.querySelector(".preview")).toBe(preview);
      expect(preview.querySelector("a[href]")?.getAttribute("href")).toBe(href);
      expect(preview.textContent).toBe(beforeText);
      expect(marks()).toEqual([]);
      expect(document.activeElement).toBe(where === "mark" ? preview : owner);
      expect(posted.mock.calls.some(([m]) => m?.type === "stain.show")).toBe(false);
      expect(apiMocks.update).not.toHaveBeenCalled();
      expect(apiMocks.create).not.toHaveBeenCalled();
    } finally { foreground.mockRestore(); posted.mockRestore(); }
  });

  it("shows one small line above the text in the Write view, and none in the Preview", async () => {
    stainLab.set([{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }, { value: "gone@else.example", origin: SITE }]);
    await mount("write");
    const line = host.querySelectorAll(".stain-here");
    expect(line).toHaveLength(1);
    expect(line[0]?.textContent).toBe("2 values here came from web pages: harbourferries.example");
    expect((host.querySelector("textarea.body") as HTMLTextAreaElement).value).toBe(TEXT);
    render(null, host);
    await mount("preview");
    expect(host.querySelector(".stain-here")).toBeNull();
  });
});

describe("a press on a mark (round eighty)", () => {
  it("asks Mini's window to show what Stain kept for that value, and changes nothing", async () => {
    const posted = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    stainLab.set([{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }]);
    await mount("preview");
    const preview = host.querySelector(".preview") as HTMLElement;
    const textBefore = preview.textContent;
    const [first, inLink, caseBlind] = marks();
    // A real button, so the keyboard reaches it and Enter or Space presses it; inside the link it stays a mark of the link.
    expect(first?.tagName).toBe("BUTTON");
    expect(first?.getAttribute("type")).toBe("button");
    expect(caseBlind?.tagName).toBe("BUTTON");
    expect(inLink?.tagName).toBe("MARK");
    const asks = () => posted.mock.calls.map(([m]) => m as Record<string, unknown>).filter((m) => m.type === "stain.show");
    await act(async () => { first?.click(); });
    // The case-blind copy, in a task line, asks for the value as the shell told it, not as the note spells it, and its press
    // does not tick the task (nothing is written below).
    await act(async () => { caseBlind?.click(); });
    const ask = { mini: 1, type: "stain.show", value: "pay@harbourferries.example", origin: SITE };
    expect(asks()).toEqual([ask, ask]);
    expect(preview.textContent).toBe(textBefore);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.create).not.toHaveBeenCalled();
    posted.mockRestore();
  });
});

describe("with Stain off, or no value from a page in the note", () => {
  it("marks nothing and shows no line", async () => {
    await mount("preview");
    expect(marks()).toEqual([]);
    render(null, host);
    stainLab.set([{ value: "someone@other.example", origin: "other.example" }]);
    await mount("write");
    expect(host.querySelector(".stain-here")).toBeNull();
  });
});
