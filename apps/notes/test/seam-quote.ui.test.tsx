// @vitest-environment happy-dom
// Living seams, quote the selection: on the person's press in the Lasso card the shell sends `seam.quote`; Notes puts the
// quote with its source line where they were writing in the open note (or at its end), answers with a landing token, and
// the seam's Undo takes exactly that back out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as (typeof PLAN)[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; }, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { insertQuote, quoteAt, quoteBlock, quoteSourceWords, SEAM_QUOTE, SEAM_UNDO, seamQuoteRefusal, undoLanding } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("the quote as Notes writes it", () => {
  it("quotes each line and puts the source under it as a link", () => {
    expect(quoteBlock({ text: "roasted within\n\n\n48 hours", title: "Tideline Coffee", url: "https://tideline.fixture.invalid/beans" }))
      .toBe("> roasted within\n>\n> 48 hours\n>\n> [Tideline Coffee · tideline.fixture.invalid](https://tideline.fixture.invalid/beans)");
  });
  it("names the app when there is no title or address, and escapes what would break the link", () => {
    expect(quoteBlock({ text: "x", from: "Editor" })).toBe("> x\n>\n> From Editor");
    expect(quoteBlock({ text: "x" })).toBe("> x");
    expect(quoteSourceWords({ title: "A [b]" })).toBe("A [b]");
    expect(quoteBlock({ text: "x", title: "A [b]", url: "https://h.fixture.invalid/a(b) c" })).toBe("> x\n>\n> [A \\[b\\] · h.fixture.invalid](https://h.fixture.invalid/a%28b%29%20c)");
  });
  it("sits as its own paragraph, and Undo takes exactly what was added back out", () => {
    const draft = "Plan\nfirst line";
    for (const at of [0, 4, 5, draft.length]) {
      const put = insertQuote(draft, at, "> q");
      expect(put.draft).toContain("> q");
      expect(undoLanding(put.draft, { at: put.at, inserted: put.inserted, replaced: "" })).toBe(draft);
    }
    expect(insertQuote("Plan", 4, "> q").draft).toBe("Plan\n\n> q\n\n");
    expect(insertQuote("", 0, "> q").draft).toBe("> q\n\n");
    expect(insertQuote("a\n\nb", 3, "> q").draft).toBe("a\n\n> q\n\nb");
  });
  it("goes where the caret was while the note reads the same, and otherwise at the end", () => {
    expect(quoteAt({ noteId: "n_1", at: 3, text: "abcdef" }, "n_1", "abcdef")).toBe(3);
    expect(quoteAt({ noteId: "n_1", at: 3, text: "abcdef" }, "n_1", "abcdefg")).toBe(7);
    expect(quoteAt({ noteId: "n_2", at: 3, text: "abcdef" }, "n_1", "abcdef")).toBe(6);
    expect(quoteAt(null, "n_1", "abc")).toBe(3);
  });
  it("says why not, in words", () => {
    const ok = { readOnly: false, conflict: false, trash: false, locked: false, openNote: "n_1" };
    expect(seamQuoteRefusal(ok)).toBeNull();
    expect(seamQuoteRefusal({ ...ok, openNote: null })).toBe("Open a note in that pane, then quote into it.");
    expect(seamQuoteRefusal({ ...ok, readOnly: true })).toBe("That note is view only.");
    expect(seamQuoteRefusal({ ...ok, trash: true })).toBe("Notes is showing Trash.");
  });
});

describe("in the app", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); });

  it("puts the quote at the end of the open note, answers with a token, and Undo takes it back out", async () => {
    const ta = must(host.querySelector("textarea"), "textarea");
    expect(ta.value).toBe("Plan\nfirst line");
    let out: unknown;
    await act(async () => { out = await must(handlers.get(SEAM_QUOTE), "quote handler")({ text: "roasted within 48 hours", title: "Tideline Coffee", url: "https://tideline.fixture.invalid/beans?s=1", from: "Browser" }); });
    const landed = out as { ok?: boolean; landing?: unknown };
    expect(landed.ok).toBe(true);
    expect(typeof landed.landing).toBe("string");
    expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\nfirst line\n\n> roasted within 48 hours\n>\n> [Tideline Coffee · tideline.fixture.invalid](https://tideline.fixture.invalid/beans)\n\n");
    await act(async () => { out = await must(handlers.get(SEAM_UNDO), "undo handler")({ landing: landed.landing }); });
    expect(out).toEqual({ ok: true });
    expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\nfirst line");
  });

  it("goes where the caret was when the note's text box last had the keyboard", async () => {
    const ta = must(host.querySelector("textarea"), "textarea");
    await act(async () => { ta.focus(); ta.setSelectionRange(4, 4); ta.blur(); });
    await act(async () => { await must(handlers.get(SEAM_QUOTE), "quote handler")({ text: "q" }); });
    expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\n\n> q\n\nfirst line");
  });

  it("refuses something that is not a quote", async () => {
    let out: unknown;
    await act(async () => { out = await must(handlers.get(SEAM_QUOTE), "quote handler")({ text: "   " }); });
    expect(out).toEqual({ ok: false, reason: "Notes could not read that quote." });
  });
});
