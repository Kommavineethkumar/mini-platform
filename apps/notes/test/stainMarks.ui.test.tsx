// @vitest-environment happy-dom
// Stain in Notes, in the view (round seventy-eight): with the shell's word that a value in the note came from a web page,
// the Preview marks each whole copy with where it came from, and the Write view shows one small line. The note's text is
// never changed and nothing is written. Without the word (the lab off), nothing is marked.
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
const marks = () => [...host.querySelectorAll(".preview mark.md-stain")] as HTMLElement[];
const SITE = "harbourferries.example";
const WORDS = "From harbourferries.example: the Agent wrote this here from a web page.";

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
    for (const m of marks().slice(0, 3)) {
      expect(m.getAttribute("title")).toBe(WORDS);
      expect(m.getAttribute("aria-description")).toBe(WORDS);
    }
    expect(marks()[3]?.getAttribute("title")).toBe("From fares.example: the Agent wrote this here from a web page.");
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
