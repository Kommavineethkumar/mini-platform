import { signal } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tabs = signal({ tabs: [{ id: "t1", url: "http://localhost:5173/" }, { id: "p", url: "http://localhost:5173/", private: true }, { id: "w", url: "https://example.com/" }] as { id: string; url: string; private?: boolean }[] });
vi.mock("../state", () => ({ get tabs() { return tabs; }, settings: { value: { labsPageWords: true } } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: {} }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
const { changeWords } = await import("./live");

const change = { n: 1, was: "Start here", now: "Go", x: 9, y: 8 };
let asked: Record<string, unknown>[] = [], toasts: { text: string; action?: { label: string; run(): void } }[] = [];
const invoke = vi.fn(), showCode = vi.fn();
/** A page in which one change is made, and Done is pressed. */
const deps = () => {
  let turn = 0;
  return {
    evalIn: async (_: string, script: string) => { const a = JSON.parse(/\)\((\{[^()]*\})\)$/.exec(script)?.[1] ?? "{}") as Record<string, unknown>; asked.push(a); if (a.do === "undo") return { on: false, editing: false, changes: [] }; turn++; return { on: turn < 3, editing: false, changes: turn === 2 ? [change] : [] }; },
    invoke, showCode, sleep: async () => {}, accent: () => "blue", toast: (text: string, action?: { label: string; run(): void }) => { toasts.push({ text, ...(action ? { action } : {}) }); },
    part: async () => ({ v: 1 as const, url: "", tag: "h1", file: { path: "/src/Hero.jsx", line: 9 } }),
  };
};
beforeEach(() => { asked = []; toasts = []; invoke.mockReset(); showCode.mockReset(); });

describe("a change on the page, in the code", () => {
  it("names the words, and the line the build named, and Undo changes them back in that place alone", async () => {
    invoke.mockResolvedValue({ state: "changed", path: "src/words.json", line: 2 });
    await changeWords("t1", { x: 1, y: 2 }, deps());
    expect(asked[0]).toEqual({ do: "start", color: "blue", x: 1, y: 2 });
    expect(invoke).toHaveBeenCalledWith("editor.words.change.v1", { was: "Start here", now: "Go", file: "/src/Hero.jsx", line: 9 });
    expect(toasts).toMatchObject([{ text: "Changed in words.json", action: { label: "Undo" } }]); expect(asked.some((a) => a.do === "undo")).toBe(false);
    toasts[0]?.action?.run(); await new Promise((r) => setTimeout(r));
    expect(invoke).toHaveBeenLastCalledWith("editor.words.change.v1", { was: "Go", now: "Start here", file: "src/words.json", line: 2, exact: true });
    expect(asked.at(-1)).toEqual({ do: "undo", n: 1 });
  });

  it("puts the old words back when it is not sure where they are, and leads to the code", async () => {
    invoke.mockResolvedValue({ state: "several", count: 3, places: [] }); await changeWords("t1", undefined, deps());
    expect(asked.at(-1)).toEqual({ do: "undo", n: 1 }); expect(toasts[0]?.text).toContain("3 places");
    toasts[0]?.action?.run(); expect(showCode).toHaveBeenCalledWith("t1", { x: 9, y: 8 });
    invoke.mockResolvedValue({ state: "none" }); await changeWords("t1", undefined, deps()); expect(toasts[1]?.text).toContain("doesn't have these words");
    invoke.mockRejectedValue({ code: "request_denied" }); await changeWords("t1", undefined, deps()); expect(toasts[2]).toEqual({ text: "Nothing was changed. You said no to it." });
  });

  it("reads no private page and none from anywhere else", async () => {
    for (const id of ["p", "w", "gone"]) await changeWords(id, undefined, deps());
    expect(asked).toEqual([]);
  });
});
