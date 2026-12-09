// @vitest-environment happy-dom
// Living seams: Notes reports a paste or drop into the note being written, by kind only, never the words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { makeSeam } from "@mini/sdk/seam";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as any[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as any[]), revisions: vi.fn(async () => [] as any[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { placeSeams, watchSeams } from "../src/seams";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("Notes and Living seams", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    sent = []; t = 0;
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { stop(); render(null, host); });

  const fire = async (target: Element, type: "paste" | "drop", types: string[], data: Record<string, string>, files: { type: string }[] = []) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { types, files, items: [], getData: (k: string) => data[k] ?? "" } });
    target.dispatchEvent(e);
    await new Promise((r) => setTimeout(r, 0));
    t += 1000;
  };

  it("reports a link pasted into the note, and never the address", async () => {
    const editor = host.querySelector("textarea")!;
    expect(editor).toBeTruthy();
    await fire(editor, "paste", ["text/plain"], { "text/plain": "https://example.com/plan" });
    expect(sent).toEqual([{ kind: "link" }]);
    expect(JSON.stringify(sent)).not.toContain("example.com");
  });

  it("reports text dropped on the note as a drop", async () => {
    await fire(host.querySelector("textarea")!, "drop", ["text/plain"], { "text/plain": "a quoted line" });
    expect(sent).toEqual([{ kind: "text", via: "drop" }]);
  });

  it("leaves out a file dropped on the note, which Notes does not take", async () => {
    await fire(host.querySelector("textarea")!, "drop", ["Files"], {}, [{ type: "application/pdf" }]);
    expect(sent).toEqual([]);
  });

  it("does nothing on an SDK without seams", () => {
    expect(() => watchSeams(undefined)()).not.toThrow();
  });
});

describe("where a copy in Notes comes from (round fifteen)", () => {
  it("names the open note by its id only, and nothing when none is open", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    let open: string | null = "n_1";
    const stop = placeSeams(() => open, seam);
    expect(seam.placeNow()).toEqual({ noteId: "n_1" });
    open = null;
    expect(seam.placeNow()).toBeUndefined();
    open = "n_1"; stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(() => "n_1", undefined)()).not.toThrow();
  });
});
