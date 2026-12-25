import { signal } from "@preact/signals";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tabs = signal({ tabs: [{ id: "t1", url: "http://localhost:5173/" }, { id: "p", url: "http://localhost:5173/", private: true }] as { id: string; url: string; private?: boolean }[] });
vi.mock("../state", () => ({ get tabs() { return tabs; }, settings: { value: { labsPageLook: true } } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: {} }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
const { changeLook } = await import("./live");

const corner = { selector: ".card", media: ["(max-width: 9px)"], file: "/w/src/site.css?direct", set: [{ prop: "border-radius", value: "10px" }] }, ink = { selector: "a", media: [], file: "", set: [{ prop: "color", value: "var(--ink)" }] };
let asked: Record<string, unknown>[] = [], acts: number[] = [], classes: unknown;
const invoke = vi.fn(), said = () => asked.filter((a) => a.do === "say").map((a) => a.text);
const run = async (parts: unknown[], id = "t1") => {
  let turn = 0;
  await changeLook(id, undefined, {
    evalIn: async (_, script) => { const a = JSON.parse(/\)\((\{"do"[^()]*\}), (?:null|\()/.exec(script)?.[1] ?? "{}") as Record<string, unknown>; asked.push(a); if (a.do === "undo" || a.do === "say") return { on: true }; turn++; return { on: turn < 4, changes: turn === 2 ? [{ n: 1, x: 1, y: 2, parts, classes }] : [], acts: turn === 3 ? acts : [] }; },
    part: async () => ({ v: 1, url: "", tag: "a", file: { path: "/w/src/Buy.jsx", line: 4 } }), invoke, showCode: vi.fn(), sleep: () => new Promise((r) => setTimeout(r, 1)), accent: () => "blue", toast: vi.fn(),
  });
  await new Promise((r) => setTimeout(r, 5));
};
beforeEach(() => { asked = []; acts = []; invoke.mockReset(); });

describe("a new look, in the style sheet", () => {
  it("writes each rule, and Undo puts what stood there back, the last first", async () => {
    invoke.mockImplementation(async (_: string, a: { selector: string; exact?: boolean }) => ({ state: "changed", path: a.selector === "a" ? "src/links.css" : "src/site.css", was: a.exact ? [] : [{ prop: a.selector === "a" ? "color" : "border-radius", value: a.selector === "a" ? null : "8px" }] }));
    acts = [1]; await run([corner, ink]);
    expect(invoke.mock.calls.map((c) => c[1])).toEqual([
      { selector: ".card", media: ["(max-width: 9px)"], file: "/w/src/site.css", set: corner.set }, { selector: "a", media: [], set: ink.set },
      { selector: "a", media: [], file: "src/links.css", exact: true, set: [{ prop: "color", value: null }] }, { selector: ".card", media: ["(max-width: 9px)"], file: "src/site.css", exact: true, set: [{ prop: "border-radius", value: "8px" }] },
    ]);
    expect(said()).toEqual(["Changed in links.css", "Put back as it was"]);
  });

  it("keeps none of it when one part of it could not be written", async () => {
    invoke.mockResolvedValueOnce({ state: "changed", path: "src/site.css", was: [{ prop: "border-radius", value: "8px" }] }).mockResolvedValueOnce({ state: "none" }).mockResolvedValue({ state: "changed" });
    await run([corner, ink]);
    expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({ selector: ".card", exact: true, set: [{ prop: "border-radius", value: "8px" }] });
    expect(asked.some((a) => a.do === "undo")).toBe(true); expect(said()).toEqual(["Not changed: this look isn't in a style sheet here"]);
  });

  it("puts other classes into the code where the look comes from those", async () => {
    invoke.mockResolvedValue({ state: "changed", path: "src/Buy.jsx", line: 5 }); acts = [1];
    classes = { all: "px-4 text-lg", swap: [{ from: "text-lg", to: "text-xl" }] }; await run([]); classes = undefined;
    expect(invoke.mock.calls).toEqual([
      ["editor.classes.change.v1", { all: "px-4 text-lg", swap: [{ from: "text-lg", to: "text-xl" }], file: "/w/src/Buy.jsx", line: 4 }],
      ["editor.classes.change.v1", { all: "px-4 text-xl", swap: [{ from: "text-xl", to: "text-lg" }], file: "src/Buy.jsx", line: 5, exact: true }],
    ]);
  });

  it("takes nothing from a page that makes no sense, and never reads a private one", async () => {
    await run([{ selector: "", set: corner.set }, { selector: ".x", set: [{ prop: "color" }] }, null]); expect(invoke).not.toHaveBeenCalled();
    asked = []; await run([corner], "p"); expect(asked).toEqual([]);
  });
});
