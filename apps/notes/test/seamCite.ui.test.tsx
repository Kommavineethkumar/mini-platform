// @vitest-environment happy-dom
// Living seams, round seventy-four: Notes' answer to `seam.cite { place }`, which the shell sends only on the person's press
// of "Quote into ..." for a selection made in a note, so the quote names the note ("Plan") instead of only "From Notes".
// The open note as it reads now; another note this pane has by its listed title; nothing for an untitled or unknown note.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const OTHER = { id: "n_2", text: "# Ring buffers\nhead and tail", title: "Ring buffers", pinned: false, createdAt: 1, updatedAt: 2_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number }[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; }, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { NOTES_CITE_MAX, notesCite, SEAM_CITE } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("notesCite", () => {
  const titles = new Map([["n_1", "Plan"], ["n_3", "Untitled"], ["n_4", "  Ring\nbuffers "]]);
  const lookup = (id: string) => titles.get(id) ?? null;

  it("names the note by its title", () => {
    expect(notesCite({ place: { noteId: "n_1" } }, lookup)).toEqual({ ok: true, title: "Plan" });
    expect(notesCite({ place: { noteId: "n_4" } }, lookup)).toEqual({ ok: true, title: "Ring buffers" });
  });

  it("says why not for an unknown, untitled or foreign place, so the quote goes as before", () => {
    expect(notesCite({ place: { noteId: "n_9" } }, lookup)).toEqual({ ok: false, reason: "That note is not in Notes now." });
    expect(notesCite({ place: { noteId: "n_3" } }, lookup)).toEqual({ ok: false, reason: "That note has no title." });
    for (const bad of [{ place: { docRef: "d-1", page: 2 } }, { place: { noteId: 4 } }, {}, null, [], "n_1"]) {
      expect(notesCite(bad, lookup)).toEqual({ ok: false, reason: "That is not a place in Notes." });
    }
  });

  it("cuts a long title at a word to fit the quote's title", () => {
    const long = `${"word ".repeat(40)}end`;
    const out = notesCite({ place: { noteId: "n_5" } }, () => long);
    expect(out.ok).toBe(true);
    const title = out.ok ? out.title : "";
    expect(title.length).toBeLessThanOrEqual(NOTES_CITE_MAX);
    expect(title.endsWith("word...")).toBe(true);
  });
});

describe("in the app", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN, OTHER]);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); });

  it("answers the open note's title as it reads now, another note's listed title, and changes nothing", async () => {
    const cite = must(handlers.get(SEAM_CITE), "cite handler");
    expect(await cite({ place: { noteId: "n_1" } })).toEqual({ ok: true, title: "Plan" });
    expect(await cite({ place: { noteId: "n_2" } })).toEqual({ ok: true, title: "Ring buffers" });
    expect(await cite({ place: { noteId: "n_gone" } })).toEqual({ ok: false, reason: "That note is not in Notes now." });
    expect(must(host.querySelector("textarea"), "textarea").value).toBe("Plan\nfirst line");
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it("stops answering when the pane goes", async () => {
    render(null, host);
    expect(handlers.has(SEAM_CITE)).toBe(false);
  });
});
