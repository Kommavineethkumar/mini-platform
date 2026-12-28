// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const pad = (n: number) => String(n).padStart(2, "0");
const day = (back: number) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  handlers: new Map<string, (v: unknown) => void>(),
  hours: [] as Record<string, unknown>[],
  calls: [] as string[],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    view: { params: {} },
    get settings() { return state.settings; },
    on: (name: string, fn: (v: unknown) => void) => { state.handlers.set(name, fn); return () => state.handlers.delete(name); },
    ui: { setTitle: () => {} },
    call: async (name: string) => { state.calls.push(name); return name.includes("hour.list") ? { hours: state.hours } : { backlog: [], tasks: [] }; },
  },
}));
import { App } from "../src/App";
import { WORDS_VIEW_KEY } from "../src/wordsView";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const host = document.createElement("div"); document.body.append(host);
const row = (i: number, back: number, over: Record<string, unknown> = {}) => ({ id: `h${i}`, date: day(back), status: "completed", category: "Learning", workMode: "human", startTime: "09:00", score: 3, output: "", interruptions: 0, ...over });
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
async function openPatterns() { await act(async () => { must([...host.querySelectorAll<HTMLButtonElement>("nav button")].find((b) => b.textContent === "7-day patterns")).click(); }); }
async function press(el: Element) { await act(async () => { (el as HTMLElement).click(); }); }
async function width(w: number) {
  await act(async () => { (window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width: w, height: 800 }); window.dispatchEvent(new Event("resize")); });
}
const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('.cw-view [role="radio"]')];
const tab = (label: string) => must(tabs().find((b) => b.textContent === label), label);
const sentence = (id: string) => must(host.querySelector(`[data-sentence="${id}"]`));
const litRows = () => [...host.querySelectorAll<HTMLElement>(".cw-lit")].map((e) => e.dataset.ref);

beforeEach(async () => {
  state.settings = { labsCapitalWords: true }; state.handlers.clear(); state.calls = [];
  localStorage.clear();
  await width(1024);
  // Six closed Learning hours this week (two interrupted), four the week before.
  state.hours = [...Array.from({ length: 6 }, (_, i) => row(i, 1, { interruptions: i < 2 ? 1 : 0 })), ...Array.from({ length: 4 }, (_, i) => row(10 + i, 8))];
});
afterEach(() => { render(null, host); });

describe("Capital in plain sentences: the Sentences / Numbers switch", () => {
  it("is not there with the lab off", async () => {
    state.settings = {};
    await mount(); await openPatterns();
    expect(host.querySelector(".cw-view")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
  });

  it("shows both by default, then the sentences alone, then the numbers alone", async () => {
    await mount(); await openPatterns();
    const group = must(host.querySelector('.cw-view [role="radiogroup"]'));
    expect(group.getAttribute("aria-label")).toBe("Show");
    expect(tabs().map((b) => b.textContent)).toEqual(["Both", "Sentences", "Numbers"]);
    expect(tab("Both").getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector(".cw")).not.toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();

    await press(tab("Sentences"));
    expect(tab("Sentences").getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector(".cw")).not.toBeNull();
    expect(host.querySelector(".kpis")).toBeNull();
    expect(host.querySelector(".leverage")).toBeNull();
    // With no rows on screen, a sentence has nothing to light.
    expect(host.querySelector(".cw-rows")).toBeNull();

    await press(tab("Numbers"));
    expect(host.querySelector(".cw")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
    expect(host.querySelector(".cw-fold")).toBeNull();
  });

  it("moves with the arrow keys", async () => {
    await mount(); await openPatterns();
    const group = must(host.querySelector('.cw-view [role="radiogroup"]'));
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(tab("Sentences").getAttribute("aria-checked")).toBe("true");
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(tab("Numbers").getAttribute("aria-checked")).toBe("true");
  });

  it("is remembered on this device", async () => {
    await mount(); await openPatterns();
    await press(tab("Numbers"));
    expect(localStorage.getItem(WORDS_VIEW_KEY)).toBe("numbers");
    render(null, host);
    await mount(); await openPatterns();
    expect(tab("Numbers").getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector(".cw")).toBeNull();
    // Choosing reads nothing new: the hours already loaded are all it uses.
    expect(state.calls.every((c) => /hour\.list|backlog\.list|task\.list|usualday\.list|review\.list|project\.list/.test(c))).toBe(true);
  });
});

describe("Capital in plain sentences: a narrow pane", () => {
  it("puts the sentences first and folds the numbers under Show the numbers", async () => {
    await width(400);
    await mount(); await openPatterns();
    const fold = must(host.querySelector<HTMLDetailsElement>("details.cw-fold"));
    expect(fold).not.toBeNull();
    expect(fold.open).toBe(false);
    expect(must(fold.querySelector("summary")).textContent).toBe("Show the numbers");
    expect(fold.querySelector(".kpis")).not.toBeNull();
    expect(must(host.querySelector(".cw")).compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { fold.open = true; fold.dispatchEvent(new Event("toggle")); });
    expect(must(fold.querySelector("summary")).textContent).toBe("Hide the numbers");
  });

  it("keeps the switch working", async () => {
    await width(400);
    await mount(); await openPatterns();
    await press(tab("Numbers"));
    expect(host.querySelector(".cw-fold")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
    await press(tab("Sentences"));
    expect(host.querySelector(".cw-fold")).toBeNull();
    expect(host.querySelector(".kpis")).toBeNull();
    await press(tab("Both"));
    expect(host.querySelector(".cw-fold")).not.toBeNull();
  });

  it("follows the pane as it is widened and narrowed", async () => {
    await mount(); await openPatterns();
    expect(host.querySelector(".cw-fold")).toBeNull();
    await width(400);
    expect(host.querySelector(".cw-fold")).not.toBeNull();
    await width(900);
    expect(host.querySelector(".cw-fold")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
  });

  it("unfolds the numbers when a sentence lights its rows", async () => {
    await width(400);
    await mount(); await openPatterns();
    await press(must(sentence("int").querySelector(".cw-rows")));
    expect(must(host.querySelector<HTMLDetailsElement>("details.cw-fold")).open).toBe(true);
    expect(litRows()).toEqual(["interruptions"]);
  });

  it("folds nothing with the lab off", async () => {
    state.settings = {};
    await width(400);
    await mount(); await openPatterns();
    expect(host.querySelector(".cw-fold")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
  });
});

describe("Capital in plain sentences: each sentence links to its rows", () => {
  it("clears the sentence's row highlights when the lab is turned off, but remembers Both", async () => {
    await mount(); await openPatterns();
    await press(tab("Both"));
    await press(must(sentence("lead").querySelector(".cw-rows")));
    expect(litRows().sort()).toEqual(["cat:Learning", "closed"]);
    const setWords = must(state.handlers.get("settings"));

    await act(async () => { setWords({ labsCapitalWords: false }); });
    expect(host.querySelector(".cw")).toBeNull();
    expect(host.querySelector(".kpis")).not.toBeNull();
    expect(litRows()).toEqual([]);
    expect(localStorage.getItem(WORDS_VIEW_KEY)).toBe("both");

    await act(async () => { setWords({ labsCapitalWords: true }); });
    expect(tab("Both").getAttribute("aria-checked")).toBe("true");
    const showRows = must(sentence("lead").querySelector(".cw-rows"));
    expect(showRows.getAttribute("aria-pressed")).toBe("false");
    expect(litRows()).toEqual([]);
    expect(must(host.querySelector('.cw [role="status"]')).textContent).toBe("");
    await press(showRows);
    expect(litRows().sort()).toEqual(["cat:Learning", "closed"]);
    expect(state.calls.filter(c => !/review|project/.test(c))).toEqual(["capital.hour.list.v1", "capital.backlog.list.v1", "capital.task.list.v1", "capital.usualday.list.v1"]);
  });

  it("lights every row a sentence was built from, and says which", async () => {
    await mount(); await openPatterns();
    const lead = sentence("lead");
    expect(must(lead.querySelector(".cw-text")).textContent).toBe("More than half went to learning: 6 of 6 hours.");
    const btn = must(lead.querySelector<HTMLButtonElement>(".cw-rows"));
    expect(btn.textContent).toBe("Show rows");
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    await press(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(lead.classList.contains("cw-sel")).toBe(true);
    expect(litRows().sort()).toEqual(["cat:Learning", "closed"]);
    expect(must(host.querySelector('.cw [role="status"]')).textContent).toBe("Lit in the numbers: Learning, Closed hours.");
    // Every lit row shows the number the sentence states.
    expect(must(host.querySelector('[data-ref="closed"] .mini-stat-v')).textContent).toBe("6");
    expect(must(host.querySelector('[data-ref="cat:Learning"] .cat-n')).textContent).toBe("6");
    // Pressed again, the rows go dark.
    await press(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(litRows()).toEqual([]);
    expect(must(host.querySelector('.cw [role="status"]')).textContent).toBe("");
  });

  it("moves to another sentence, and Escape clears it", async () => {
    await mount(); await openPatterns();
    await press(must(sentence("lead").querySelector(".cw-rows")));
    await press(must(sentence("int").querySelector(".cw-rows")));
    expect(must(sentence("lead").querySelector(".cw-rows")).getAttribute("aria-pressed")).toBe("false");
    expect(litRows()).toEqual(["interruptions"]);
    const btn = must(sentence("int").querySelector<HTMLButtonElement>(".cw-rows"));
    btn.focus();
    await act(async () => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(litRows()).toEqual([]);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  });

  it("is selected by a click on its words too, while a number still lights its own row", async () => {
    await mount(); await openPatterns();
    await press(must(sentence("closed").querySelector(".cw-text")));
    expect(sentence("closed").classList.contains("cw-sel")).toBe(true);
    expect(litRows()).toEqual(["closed"]);
    const four = [...sentence("int").querySelectorAll<HTMLButtonElement>(".cw-text button.cw-n")][0];
    await press(four);
    expect(sentence("closed").classList.contains("cw-sel")).toBe(false);
    expect(litRows()).toEqual(["interruptions"]);
  });

  it("links the empty week's sentence to the closed hours it counted", async () => {
    state.hours = [];
    await mount();
    await press(must([...document.querySelectorAll<HTMLElement>(".sections button")].find(b => b.textContent === "More")));
    await openPatterns();
    await press(must(sentence("empty").querySelector(".cw-rows")));
    expect(litRows()).toEqual(["closed"]);
  });
});
