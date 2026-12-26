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
import { PlainSentences } from "../src/PlainSentences";
import type { Sentence } from "../src/sentences";

const host = document.createElement("div"); document.body.append(host);
const row = (i: number, back: number, over: Record<string, unknown> = {}) => ({ id: `h${i}`, date: day(back), status: "completed", category: "Learning", workMode: "human", startTime: "09:00", score: 3, output: "", interruptions: 0, ...over });
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
async function openPatterns() { await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("nav button")].find((b) => b.textContent === "7-day patterns")!.click(); }); }

beforeEach(() => {
  state.settings = {}; state.handlers.clear(); state.calls = [];
  // Six closed hours this week (two interrupted), four the week before.
  state.hours = [...Array.from({ length: 6 }, (_, i) => row(i, 1, { interruptions: i < 2 ? 1 : 0 })), ...Array.from({ length: 4 }, (_, i) => row(10 + i, 8))];
});
afterEach(() => { render(null, host); });

describe("Capital in plain sentences in the app", () => {
  it("is off by default: the Patterns page shows the numbers alone", async () => {
    await mount(); await openPatterns();
    expect(host.querySelector(".patterns")).not.toBeNull();
    expect(host.querySelector(".cw")).toBeNull();
  });

  it("with the lab on, writes sentences above the numbers, and a number lights the row it came from", async () => {
    state.settings = { labsCapitalWords: true };
    await mount(); await openPatterns();
    const section = host.querySelector(".cw")!;
    expect(section).not.toBeNull();
    // Above the numbers.
    expect(section.compareDocumentPosition(host.querySelector(".kpis")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const first = section.querySelector(".cw-s .cw-text")!;
    expect(first.textContent).toBe("You closed 6 hours this week, 2 more than the 4 the week before.");
    expect(section.textContent).toContain("You logged 2 interruptions this week; the week before had none.");
    const six = [...first.querySelectorAll<HTMLButtonElement>("button.cw-n")].find((b) => b.textContent === "6")!;
    await act(async () => { six.click(); });
    expect(host.querySelector('[data-ref="closed"]')!.classList.contains("cw-lit")).toBe(true);
    const why = section.querySelector<HTMLDetailsElement>(".cw-s details")!;
    expect(why.open).toBe(true);
    expect(why.querySelector("summary")!.textContent).toBe("Why this sentence?");
    const cells = [...why.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(cells[0]).toEqual(["Closed hours", "6", "4"]);
    // Reading the sentences calls nothing new: the hours already loaded are all it uses.
    expect(state.calls.every((c) => /hour\.list|backlog\.list|task\.list|usualday\.list|review\.list|project\.list/.test(c))).toBe(true);
  });

  it("follows the setting live", async () => {
    state.settings = { labsCapitalWords: true };
    await mount(); await openPatterns();
    expect(host.querySelector(".cw")).not.toBeNull();
    await act(async () => { state.handlers.get("settings")!({ labsCapitalWords: false }); });
    expect(host.querySelector(".cw")).toBeNull();
    await act(async () => { state.handlers.get("settings")!({ labsCapitalWords: true }); });
    expect(host.querySelector(".cw")).not.toBeNull();
  });
});

describe("PlainSentences", () => {
  const s: Sentence = { id: "x", parts: ["Learning rose from ", { n: "1", fig: "m" }, " hour to ", { n: "5", fig: "m" }, "."], figures: [{ id: "m", label: "Learning", now: 5, before: 1, ref: "cat:Learning" }], why: "The category that changed most." };
  it("gives screen readers the sentence as text and the figures as a real table", async () => {
    const onShow = vi.fn();
    await act(async () => { render(<PlainSentences sentences={[s]} onShow={onShow} />, host); });
    expect(host.querySelector(".cw-text")!.textContent).toBe("Learning rose from 1 hour to 5.");
    expect([...host.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Figure", "This week", "Week before"]);
    expect(host.querySelector("tbody th")!.getAttribute("scope")).toBe("row");
    await act(async () => { host.querySelectorAll<HTMLButtonElement>(".cw-text button")[1].click(); });
    expect(onShow).toHaveBeenCalledWith("cat:Learning");
  });
  it("renders nothing without sentences", async () => {
    await act(async () => { render(<PlainSentences sentences={[]} onShow={() => {}} />, host); });
    expect(host.innerHTML).toBe("");
  });
});
