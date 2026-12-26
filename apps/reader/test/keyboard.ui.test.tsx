// @vitest-environment happy-dom
// The Reader by keyboard: the Appearance popover's choices, the contents and results lists, and the keyboard's place after
// a sidebar, a Study card or the start screen has gone.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Appearance, Bar, Sidebar, type SidebarProps } from "../src/Chrome";
import { DEFAULT_PREFS, type Prefs } from "../src/core";
import { addExcerpt, studyMap, type Study } from "../src/study/model";
import { StudyPanel } from "../src/study/StudyPanel";
import type { StudyApi } from "../src/study/useStudy";
import { RecallBar } from "../src/study/RecallBar";
import type { RecallApi } from "../src/study/useRecall";

const fx = vi.hoisted(() => ({ stat: vi.fn() }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { account: "a", workspace: "w" }, theme: "light", view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
    ui: { setTitle: () => {} }, intents: { initial: () => null }, fs: { stat: fx.stat },
    typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [{ title: "Cells", path: "cells.pdf", page: 1, pages: 2, progress: 0.5, updatedAt: 1 }] } : {}) }),
  },
}));
const { App } = await import("../src/App");

let root: HTMLElement;
const windowKeys = vi.fn((e: KeyboardEvent) => e.key);
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); windowKeys.mockClear(); window.addEventListener("keydown", windowKeys); });
afterEach(async () => { window.removeEventListener("keydown", windowKeys); await act(() => render(null, root)); root.remove(); });

const at = () => document.activeElement as HTMLElement;
const press = (key: string, more: KeyboardEventInit = {}) => act(() => { at().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
const pick = (selector: string) => {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`Missing ${selector}`);
  return el;
};

describe("Appearance", () => {
  function Popover() {
    const [prefs, setPrefs] = useState<Prefs>({ ...DEFAULT_PREFS, mode: "auto", scroll: "vertical" });
    const [open, setOpen] = useState(true);
    return <>
      <Bar hidden={false} page={1} pages={3} view="page" prefs={prefs} sidebar={false} findOpen={false} appearanceOpen={open} moreOpen={false} canReflow onPage={() => {}} stepTo={() => 1}
        onSidebar={() => {}} onFind={() => {}} onAppearance={() => {}} onMore={() => {}} onView={() => {}} onSizeStep={() => {}} pageInput={{ current: null }} />
      {open && <Appearance prefs={prefs} view="page" spreadsAllowed onChange={(p) => setPrefs((v) => ({ ...v, ...(typeof p === "function" ? p(v) : p) }))} onRotate={() => {}} onClose={() => setOpen(false)} />}
    </>;
  }
  const group = (name: string) => [...pick(`[role="radiogroup"][aria-label="${name}"]`).querySelectorAll<HTMLElement>('[role="radio"]')];

  it("moves through a row of choices with the arrows, one Tab stop a row, without turning the page behind it", async () => {
    await act(() => render(<Popover />, root));
    expect(at().textContent).toContain("Auto");
    expect(group("Reading mode").map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    await press("ArrowRight");
    expect(at().textContent).toContain("Light");
    expect(at().getAttribute("aria-checked")).toBe("true");
    expect(at().tabIndex).toBe(0);
    await press("ArrowLeft");
    await press("ArrowLeft"); // round to the last
    expect(at().textContent).toContain("Sepia");
    expect(windowKeys).not.toHaveBeenCalled();
    act(() => group("Scroll")[0]?.focus());
    await press("End");
    expect(at().textContent).toBe("One page");
  });

  it("gives the keyboard back to its bar button on Escape", async () => {
    await act(() => render(<Popover />, root));
    await press("Escape");
    expect(root.querySelector(".appearance")).toBeNull();
    expect(at().getAttribute("aria-label")).toBe("Appearance");
  });
});

describe("the contents and results lists", () => {
  const outline = ["One", "Two", "Three"].map((title, i) => ({ title, page: i * 10 + 1, level: 1, source: "pdf" as const }));
  const props: SidebarProps<{ label: string; snippet: string }> = {
    tab: "outline", onTab: () => {}, outline, chapter: outline[1] ?? null, hits: [{ label: "1", snippet: "first" }, { label: "2", snippet: "second" }], totalHits: 2,
    query: "x", textReady: true, progress: "", onPage: () => {}, onHit: () => {}, onClose: () => {},
  };
  it("are one Tab stop each, from the chapter being read, and the arrows, Home and End walk them", async () => {
    await act(() => render(<Sidebar {...props} />, root));
    const rows = () => [...root.querySelectorAll<HTMLElement>(".side-body li > button")];
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    act(() => rows()[1]?.focus());
    await press("ArrowDown");
    expect(at()).toBe(rows()[2]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
    await press("Home");
    expect(at()).toBe(rows()[0]);
    expect(windowKeys).not.toHaveBeenCalled(); // Home did not also turn to the first page
    await act(() => render(<Sidebar {...props} tab="results" />, root));
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1]);
    act(() => rows()[0]?.focus());
    await press("ArrowDown");
    expect(at()).toBe(rows()[1]);
  });
});

describe("Study", () => {
  const card = (page: number, quote: string) => ({ page, quote, rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 as const, chapter: "" });
  function Panel() {
    const [study, setStudy] = useState<Study>(() => ["xa", "xb", "xc"].reduce((s, id, i) => addExcerpt(s, card(i + 1, id), id.padEnd(11, "a"), i + 1), { excerpts: [] } as Study));
    const [focus, setFocus] = useState<string | null>(null);
    const api = { on: true, lab: true, storedAt: null, goTo: () => {}, keeps: true, loaded: true, study, map: studyMap(study, []), open: true, setOpen: () => {}, focus, setFocus, fresh: null, excerpt: () => {},
      change: (fn: (s: Study) => Study) => setStudy(fn), go: () => {}, mapInCanvas: () => {}, arrive: () => {}, scroller: null } satisfies StudyApi;
    const all = { offered: false, scopes: [], scope: "this" as const, setScope: () => {}, query: "", setQuery: () => {}, found: [], missing: new Set<string>(), at: { path: "cells.pdf", id: null }, picked: new Set<string>(), pick: () => {}, chosen: [], go: async () => {}, countOf: () => 0, find: () => {} };
    return <StudyPanel api={api} title="Cells" path="cells.pdf" all={all} share={{ toNotes: () => {}, ask: () => {}, toBoard: () => {}, copy: () => {}, save: () => {}, saveTable: () => {}, copyOne: () => {}, send: () => {} }} onClose={() => {}} onGoChapter={() => {}} />;
  }
  const quote = () => at().closest(".study-card")?.querySelector("blockquote")?.textContent;
  it("keeps the keyboard on the card that is hung under another, and goes to the next one after a removal", async () => {
    await act(() => render(<Panel />, root));
    const cards = () => [...root.querySelectorAll<HTMLElement>(".study-card")];
    await act(() => cards()[1]?.focus());
    await press("ArrowRight", { altKey: true });
    expect(quote()).toBe("xb");
    expect(root.querySelector('[data-depth="1"] blockquote')?.textContent).toBe("xb");
    await press("ArrowLeft", { altKey: true });
    expect(quote()).toBe("xb");
    await press("Delete");
    expect(cards()).toHaveLength(2);
    expect(quote()).toBe("xc");
    await act(() => { const undo = pick(".study-undo-btn"); undo.focus(); undo.click(); });
    expect(quote()).toBe("xb");
  });
});

it("a review stops at a long passage, which scrolls in its box, and not at a short one", async () => {
  const stop = async (quote: string) => {
    const api = { round: { total: 1, done: 0, shown: true }, current: { id: "x", quote }, words: null, cue: "", end: () => {}, show: () => {}, grade: () => {} } as unknown as RecallApi;
    await act(() => render(<RecallBar api={api} />, root));
    return pick(".recall-quote").getAttribute("tabindex");
  };
  expect(await stop("Cells divide.")).toBeNull();
  expect(await stop("Cells divide. ".repeat(40))).toBe("0");
});

it("choosing a PDF on the start screen goes to the document, so the arrows and Page Down scroll it", async () => {
  fx.stat.mockReturnValue(new Promise(() => {}));
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".recent button")).toBeTruthy());
  await act(() => { const row = pick(".recent button"); row.focus(); row.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Opening"));
  expect(at()).toBe(pick("main.stage"));
});
