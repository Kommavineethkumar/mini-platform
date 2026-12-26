// @vitest-environment happy-dom
// Test and fix: what is read out of a copy, what is said about it, what is put right without a model, and one press from the
// problem to the fix (core/testRun.ts, core/testFix.ts, ui/useTestFix.ts, ui/TestFix.tsx).
import { h, render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askFor, mayFixAlone, nameFor, quickFixes, withName, withRule } from "../src/core/testFix";
import { brought, errorFindings, findingsOf, fitScale, headline, type PassSeen, readAppError, readReport, type Seen, stillThere, together, toFix } from "../src/core/testRun";
import type { TestHost } from "../src/ui/useTestFix";

const PAGE = '<!doctype html><html><head><style>.plan{width:700px}</style></head><body><table class="plan"></table><button class="del">×</button></body></html>';
const seen = (o: Partial<Seen>): Seen => ({ kind: "side", screen: "Trips", theme: "light", what: "table", words: "", sel: ".plan", reach: 1, path: "body > table", tag: '<table class="plan">', px: 300, ...o });
const pass = (size: PassSeen["size"], list: Seen[], errors: PassSeen["errors"] = []): PassSeen => ({ size, px: 390, errors, report: { screens: ["Trips"], seen: list, parts: 9, forms: 0 } });

const only = <T,>(list: readonly T[]): T => { const [one] = list; if (one === undefined) throw new Error("nothing found"); return one; };

describe("what a test found", () => {
  it("takes from a copy only what it knows, and drops a selector that could leave its rule", () => {
    const got = readReport({ type: "test-report", screens: ["Trips", 4], parts: 3, forms: 0, seen: [
      seen({}), { ...seen({}), sel: ".a{} body" }, { ...seen({}), kind: "evil" }, "x", { ...seen({}), ok: ["--text", "red;}"] }] });
    expect(got?.seen).toHaveLength(3);
    expect(got?.seen.map((s) => s.sel)).toEqual([".plan", "", ".plan"]);
    expect(got?.seen[2]?.ok).toEqual(["--text"]);
    expect(readReport({ type: "other", seen: [] })).toBeNull();
    expect(readAppError({ type: "app-error", message: "x", line: "9" })).toEqual({ message: "x", line: null });
  });

  it("says one problem once, whatever the sizes and themes it was seen in", () => {
    const found = findingsOf([pass("phone", [seen({}), seen({ theme: "dark" })]), pass("tablet", [seen({ px: 20 })])]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "side", severity: "hard", sizes: ["phone", "tablet"] });
    expect(found[0]?.title).toBe("The table runs off the side");
    expect(headline(found)).toBe("1 thing to fix");
    expect(headline([])).toBe("Everything looks right");
  });

  it("calls words that go in dark broken, and an error an error", () => {
    const gone = only(findingsOf([pass("phone", [seen({ kind: "faint", what: "text", words: "Total", theme: "dark", ratio: 1.1, sel: ".total" })])]));
    expect(gone).toMatchObject({ kind: "vanish", severity: "broken", themes: ["dark"] });
    const error = only(errorFindings([{ message: "TypeError: x is undefined", line: 4, trigger: "Save" }], true));
    expect(error).toMatchObject({ severity: "broken", live: true });
    expect(error?.title).toContain("“Save”");
    expect(error?.title).not.toContain("TypeError");
    expect(toFix(together([gone], [error], [gone]))).toBe(2);
  });

  it("knows a problem again after a change, and what a change broke", () => {
    const side = only(findingsOf([pass("phone", [seen({})])]));
    const other = only(findingsOf([pass("phone", [seen({ kind: "tap", what: "button", words: "Go", sel: ".go", px: 18 })])]));
    expect(stillThere(side, [side])).toBe(true);
    expect(stillThere(side, [other])).toBe(false);
    expect(brought([side], [side, other])).toEqual([other]);
  });

  it("draws every copy in the room there is, with room for the names of the small ones", () => {
    const sizes = [{ px: 390, tall: 800 }, { px: 1280, tall: 800 }], o = { gap: 20, edge: 0, under: 40 };
    expect(fitScale({ w: 4000, h: 2000 }, sizes, o)).toBe(1);
    const s = fitScale({ w: 400, h: 900 }, sizes, { ...o, least: 104 });
    expect(104 + 20 + 1280 * s).toBeLessThanOrEqual(400.01);
  });
});

describe("putting it right without a model", () => {
  it("adds a rule after the page's own, for the sizes that need it, and leaves the rest as it was", () => {
    const f = only(findingsOf([pass("phone", [seen({})])]));
    const [fix] = quickFixes(PAGE, f);
    expect(fix?.html).toMatch(/@media \(max-width: \d+px\) \{ \.plan \{[^}]*overflow-x: auto/);
    expect(fix?.html.replace(/<style id="fit-and-finish">[\s\S]*?<\/style>\n/, "")).toBe(PAGE);
    expect(withRule(withRule(PAGE, "a{}") ?? "", "b{}")?.match(/fit-and-finish/g)).toHaveLength(1);
  });

  it("names a button by what the page gives away, and only that button", () => {
    const x = seen({ kind: "name", what: "button", tag: '<button class="del">', sel: ".del", glyph: "×" });
    expect(nameFor(x)).toBe("Delete");
    expect(withName(PAGE, x, "Delete")).toContain('<button aria-label="Delete" class="del">×');
    expect(withName(PAGE, x, 'a" onclick="b')).toBeNull();
    expect(withName(PAGE, x, "Don't")).toBeNull();
    expect(nameFor(seen({ kind: "name", what: "button", tag: '<button class="zz">' }))).toBeNull();
  });

  it("leaves an error to Builder, with what was seen and the rest to stay as it is", () => {
    const error = only(errorFindings([{ message: "TypeError: x", line: 4, trigger: "Save" }], false));
    expect(mayFixAlone(PAGE, error)).toBe(false);
    expect(askFor(error)).toMatch(/^A test of the app found this: [\s\S]*leave everything else as it is[\s\S]*TypeError: x/);
    expect(askFor(error, true)).toContain("did not help");
  });
});

// The copies need a real browser, so what they answer is said here: the table and an error are there until the page has them right.
vi.mock("../src/ui/testCopies", async (original) => {
  const real = await original<typeof import("../src/ui/testCopies")>();
  const kept = new Map<string, unknown>();
  return {
    ...real,
    lastTest: (html: string) => kept.get(html),
    keepTest: (html: string, _o: unknown, r: unknown) => { kept.set(html, r); },
    testApp: async (html: string, o: { smoke?: unknown }) => {
      const result = {
        findings: together(findingsOf([pass("phone", html.includes("overflow-x: auto") ? [] : [seen({})])]), o.smoke && !html.includes("saved") ? errorFindings([{ message: "TypeError: x", line: 4, trigger: "Save" }], false) : []),
        screens: ["Trips"], parts: 9, forms: 0, missed: 0, ...(o.smoke ? { tried: true } : {}),
      };
      kept.set(html, result);
      return result;
    },
  };
});

describe("the test view", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("fixes what it can at once, says when a change did not help, and takes a fix back", async () => {
    const { useTestFix } = await import("../src/ui/useTestFix");
    const { TestView } = await import("../src/ui/TestFix");
    const asks: string[] = [];
    let answer = (html: string) => `${html}<!-- tried -->`;
    function Stage() {
      const [pages, setPages] = useState([PAGE]);
      const html = pages[pages.length - 1] ?? "";
      const put = async (next: string) => { setPages((p) => [...p, next]); return next; };
      const host: TestHost = {
        smoke: async () => ({ problems: [] }) as never, onKeep: (next) => put(next), onAsk: (ask) => { asks.push(ask); return put(answer(html)); },
        onUndo: () => setPages((p) => p.slice(0, -1)), onStop: () => undefined, model: true, busy: false,
      };
      const tester = useTestFix({ html, kv: undefined, open: true, host, frame: useRef(null) });
      return h(TestView, { tester, html, theme: "light", name: "Trips", onClose: () => undefined });
    }
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    const press = async (name: RegExp) => { await act(async () => { [...root.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))?.click(); }); await settle(); await settle(); };
    const text = () => root.querySelector(".bd-tf-panel")?.textContent ?? "";
    act(() => { render(h(Stage, {}), root); });
    await settle();
    expect(text()).toContain("2 things to fix");
    for (const f of root.querySelectorAll("iframe")) expect(f.getAttribute("sandbox")).not.toContain("allow-same-origin");

    await press(/^Fix: The table/);
    expect(asks).toHaveLength(0);
    expect(text()).toContain("1 thing to fix");
    expect(text()).toContain("Gave the table its own scrolling");
    await press(/^Undo$/);
    expect(text()).toContain("2 things to fix");

    await press(/^Fix: The app runs into an error/);
    expect(asks).toHaveLength(1);
    expect(text()).toContain("Still there.");
    answer = (html) => `${html}<!-- saved -->`;
    await press(/^Try again/);
    expect(asks[1]).toContain("did not help");
    expect(text()).toContain("the test no longer finds it");
  });
});
