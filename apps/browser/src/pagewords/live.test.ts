import { signal } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tabs = signal({ tabs: [{ id: "t1", url: "http://localhost:5173/" }, { id: "p", url: "http://localhost:5173/", private: true }, { id: "w", url: "https://example.com/" }] as { id: string; url: string; private?: boolean }[] });
vi.mock("../state", () => ({ get tabs() { return tabs; }, settings: { value: { labsEditWords: true } } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: {} }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
const { changeWords } = await import("./live");

const change = { n: 1, was: "Start here", now: "Go", x: 9, y: 8 };
let asked: Record<string, unknown>[] = [], acts: number[] = [], gone = false;
const toast = vi.fn();
const said = () => asked.filter((a) => a.do === "say");
const invoke = vi.fn(), showCode = vi.fn();
/** A page in which one change is made, and Done is pressed. */
const deps = () => {
  let turn = 0;
  return {
    evalIn: async (_: string, script: string) => { const a = JSON.parse(/\)\((\{"do"[^()]*\}), (?:null|\()/.exec(script)?.[1] ?? "{}") as Record<string, unknown>; asked.push(a); if (gone && a.do === "say") return null; if (a.do === "undo" || a.do === "say") return { on: true, editing: false, changes: [], acts: [] }; turn++; return { on: turn < 4, editing: false, changes: turn === 2 ? [change] : [], acts: turn === 3 ? acts : [] }; },
    invoke, showCode, sleep: () => new Promise<void>((r) => setTimeout(r, 1)), accent: () => "blue", toast,
    part: async () => ({ v: 1 as const, url: "", tag: "h1", file: { path: "/src/Hero.jsx", line: 9 } }),
  };
};
beforeEach(() => { asked = []; acts = []; gone = false; toast.mockReset(); invoke.mockReset(); showCode.mockReset(); });

describe("a change on the page, in the code", () => {
  it("names the words, and the line the build named, and Undo changes them back in that place alone", async () => {
    invoke.mockResolvedValue({ state: "changed", path: "src/words.json", line: 2 }); acts = [1];
    await changeWords("t1", { x: 1, y: 2 }, deps()); await new Promise((r) => setTimeout(r, 5));
    expect(asked[0]).toEqual({ do: "start", color: "blue", x: 1, y: 2 });
    expect(invoke.mock.calls).toEqual([
      ["editor.words.change.v1", { was: "Start here", now: "Go", file: "/src/Hero.jsx", line: 9 }],
      ["editor.words.change.v1", { was: "Go", now: "Start here", file: "src/words.json", line: 2, exact: true }],
    ]);
    expect(said()).toEqual([{ do: "say", n: 1, text: "Changed in words.json", act: "Undo" }, { do: "say", n: 1, text: "Put back as it was" }]);
    expect(asked.filter((a) => a.do === "undo")).toEqual([{ do: "undo", n: 1 }]); expect(toast).not.toHaveBeenCalled();
  });

  it("puts the old words back when it is not sure where they are, and leads to the code", async () => {
    invoke.mockResolvedValue({ state: "several", count: 3, places: [] }); acts = [1]; await changeWords("t1", undefined, deps());
    expect(asked.filter((a) => a.do === "undo")).toHaveLength(1); expect(said()[0]).toMatchObject({ text: "Not changed: your code has these words in 3 places", act: "Show the code" });
    expect(showCode).toHaveBeenCalledWith("t1", { x: 9, y: 8 });
    acts = []; invoke.mockResolvedValue({ state: "none" }); await changeWords("t1", undefined, deps()); expect(said()[1]?.text).toContain("doesn't have these words");
    invoke.mockRejectedValue({ code: "request_denied" }); await changeWords("t1", undefined, deps()); expect(said()[2]).toEqual({ do: "say", n: 1, text: "Not changed. You said no to it." });
  });

  it("says it in the Browser when the page went on meanwhile", async () => {
    gone = true; invoke.mockResolvedValue({ state: "changed", path: "a.html", line: 2 }); await changeWords("t1", undefined, deps());
    expect(toast).toHaveBeenCalledWith("Changed in a.html", expect.objectContaining({ label: "Undo" }));
  });

  it("reads no private page and none from anywhere else", async () => {
    for (const id of ["p", "w", "gone"]) await changeWords(id, undefined, deps());
    expect(asked).toEqual([]);
  });
});
