// @vitest-environment happy-dom
// "Ask a table in a note" (labs) in the Notes view: off, on and flipped while open; sorting, asking, pressing a figure, keeping
// the answer and taking it back; and the notes that are not the person's alone to change.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { Markdown } from "../src/markdown";
import { useTableCard } from "../src/tablecard/useTableCard";
import { readPage } from "../src/find/marks";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const TABLE = "| Item | [Who](https://x.example/w) | Cost |\n| --- | --- | --- |\n| Bread | Theo | 140 |\n| Maps | Maya | 60 |\n| Lanterns | Theo | 215.50 |\n| Soup | Maya | 85 |";
const NOTE = `# Costs\n\n${TABLE}\n\n| A | B |\n| --- | --- |\n| one | 1 |\n\n> | Q | N |\n> | --- | --- |\n> | x | 1 |\n> | y | 2 |\n\nAfter`;
const wait = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = async () => { for (let i = 0; i < 6; i++) await wait(5); };
const all = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const press = async (name: string, from = "button") => { const b = all(from).find((x) => nameOf(x) === name); if (!b) throw new Error(`no "${name}" among ${all(from).map(nameOf).join(" | ")}`); await act(async () => { b.click(); }); await settle(); };
const start = async (on: boolean, mode = "Preview", text = NOTE) => {
  mocks.settings = on ? { labsTableAsk: true } : {};
  mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Costs", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await settle();
  await act(async () => { all('[role="radio"],[role="tab"],button').find((b) => b.textContent === mode)?.click(); }); await settle();
};
const flip = async (on: boolean) => { mocks.settings = { labsTableAsk: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await settle(); };
const firsts = () => all(".tc tbody tr").map((r) => r.querySelector("td")?.textContent);
const field = () => host.querySelector<HTMLInputElement>(".tc-panel input") as HTMLInputElement;
const ask = async (words: string) => {
  await act(async () => { field().value = words; field().dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { field().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
};
const key = async (k: string, on: Element) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const saved = () => (mocks.api.update.mock.calls.at(-1)?.[1] as { text: string } | undefined)?.text;

// Fetched ahead, so that no test waits for a first compile of the question engine.
beforeAll(async () => { await import("../src/tablecard/TableCard"); }, 60_000);
beforeEach(() => { vi.clearAllMocks(); mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Costs", pinned: false, createdAt: 1, updatedAt: 9, ...p })); });
afterEach(async () => { await act(async () => { render(null, host); }); });

describe("the switch", () => {
  it("off, a table is drawn as before; flipped on and off while the note is open, the card comes and goes and the note stays", async () => {
    await start(false);
    const before = host.querySelector(".preview")?.innerHTML;
    expect(all(".tc")).toHaveLength(0);
    await flip(true);
    // One card: not for a table of one row, and not inside a quote.
    expect(all(".tc")).toHaveLength(1);
    expect(all(".md-table")).toHaveLength(3);
    await flip(false);
    expect(host.querySelector(".preview")?.innerHTML).toBe(before);
    expect(mocks.api.update).not.toHaveBeenCalled();
  });
});

describe("looking", () => {
  it("a heading sorts up, down, and back to the order of the note; the total stays under it and the note is not written", async () => {
    await start(true);
    expect(host.querySelector(".tc tfoot")?.textContent).toBe("Total500.50");
    await press("Cost");
    expect(firsts()).toEqual(["Maps", "Soup", "Bread", "Lanterns"]);
    expect(host.querySelector(".tc th[aria-sort]")?.getAttribute("aria-sort")).toBe("ascending");
    await press("Cost");
    expect(firsts()).toEqual(["Lanterns", "Bread", "Soup", "Maps"]);
    await press("Cost");
    expect(firsts()).toEqual(["Bread", "Maps", "Lanterns", "Soup"]);
    expect(host.querySelector(".tc th[aria-sort]")).toBeNull();
    expect(mocks.api.update).not.toHaveBeenCalled();
  });
  it("a heading that is a link stays a link, with its own button to sort", async () => {
    await start(true);
    expect(host.querySelector(".tc thead a")?.closest("button")).toBeNull();
    await press("Sort by Who");
    expect(firsts()).toEqual(["Maps", "Soup", "Bread", "Lanterns"]);
  });
  it("the field is ready for the keys that follow the press at once, before anything is painted", async () => {
    await start(true);
    all("button").find((b) => nameOf(b) === "Ask about this table")?.click();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(document.activeElement).toBe(field());
    await settle();
  });
  it("what the card adds is not found as words of the note", async () => {
    await start(true); await press("Ask about this table");
    const page = host.querySelector<HTMLElement>(".preview");
    const { text } = readPage(page as HTMLElement);
    expect(text).toContain("Lanterns");
    expect(text).not.toMatch(/Total|Add up/);
  });
});

describe("asking", () => {
  it("answers in plain words, marks the rows behind a pressed figure, and Escape goes back a step at a time", async () => {
    await start(true); await press("Ask about this table");
    expect(document.activeElement).toBe(field());
    await ask("cost for each who");
    expect(host.querySelector(".tb-big")?.textContent).toContain("500.50");
    await act(async () => { all(".tb-bar").find((b) => b.textContent?.startsWith("Maya"))?.click(); }); await settle();
    expect(all(".tc tr.lit").map((r) => r.querySelector("td")?.textContent)).toEqual(["Maps", "Soup"]);
    await key("Escape", field());
    expect([all(".tb-answer").length, all(".tc tr.lit").length, field().value]).toEqual([0, 0, ""]);
    await key("Escape", field());
    await wait(30);
    expect(field()).toBeNull();
    expect(nameOf(document.activeElement as Element)).toBe("Ask about this table");
  });
  it("the few highest are rows of the table: they are marked there, and a press goes to one of them", async () => {
    await start(true); await press("Ask about this table"); await ask("the 2 highest cost");
    const lit = () => all(".tc tr.lit").map((r) => r.querySelector("td")?.textContent), told = () => all(".tb-told");
    expect(host.querySelector(".tb-big")).toBeNull();
    expect(lit()).toEqual(["Bread", "Lanterns"]);
    await act(async () => { told()[0]?.click(); }); await settle();
    expect(lit()).toEqual(["Lanterns"]);
    await act(async () => { told()[0]?.click(); }); await settle();
    expect(lit()).toEqual(["Bread", "Lanterns"]);
    await press("Keep this answer in the note"); await wait(750);
    expect(saved()).toMatch(/\n\nThe 2 rows with the highest Cost, starting with \*\*Lanterns\*\*, 215\.50\. Worked out on .*\n\n\| Item \| Who \| Cost \|\n\| --- \| --- \| ---: \|\n\| Lanterns \| Theo \| 215\.50 \|\n\| Bread \| Theo \| 140 \|\n\n/);
    // Rows of an answer are not added up a second time.
    expect(all(".tc")).toHaveLength(2);
    expect(all(".tc tfoot")).toHaveLength(1);
  });
  it("a share leads the answer, and its press marks that part's rows", async () => {
    await start(true); await press("Ask about this table"); await ask("what percentage of the cost is maya");
    expect([".tb-title", ".tb-big", ".tb-from"].map((c) => host.querySelector(c)?.textContent)).toEqual(["Maya, as a share of Cost", expect.stringContaining("29%"), "145.00 of 500.50"]);
    await act(async () => { host.querySelector<HTMLElement>(".tb-figure")?.click(); }); await settle();
    expect(all(".tc tr.lit").map((r) => r.querySelector("td")?.textContent)).toEqual(["Maps", "Soup"]);
  });
  it("says which words it could not place", async () => {
    await start(true); await press("Ask about this table"); await ask("zebra");
    expect(host.querySelector(".tb-note")?.textContent).toContain("Not sure what “zebra” means here.");
  });
  it("a table of two rows is not asked about", async () => {
    await start(true, "Preview", "# Two\n\n| A | N |\n| --- | --- |\n| x | 1 |\n| y | 2 |");
    expect(host.querySelector(".tc tfoot")?.textContent).toBe("Total3");
    expect(all(".tc-ask")).toHaveLength(0);
  });
});

describe("keeping the answer", () => {
  const KEPT = /\| Soup \| Maya \| 85 \|\n\nCost added up for each Who: \*\*500\.50\*\* in all, from all 4 rows\. Worked out on \d+ \w+ \d{4}\.\n\n\| Who \| Cost added up \|\n\| --- \| ---: \|\n\| Theo \| 355\.50 \|\n\| Maya \| 145\.00 \|\n\| All together \| 500\.50 \|\n\n\| A \| B \|/;
  for (const mode of ["Preview", "Split"]) it(`in ${mode}: one step into the note under its table, and Undo takes it out again`, async () => {
    await start(true, mode); await press("Ask about this table"); await ask("cost for each who");
    await press("Keep this answer in the note");
    await wait(750);
    expect(saved()).toMatch(KEPT);
    // The answer is in the note now: it is a table to read, not one more to ask about.
    expect(all(".tc-panel")).toHaveLength(0);
    expect(all(".tc")).toHaveLength(2);
    expect(all(".tc-ask")).toHaveLength(0);
    expect(nameOf(document.activeElement as Element)).toBe("Undo");
    await press("Undo"); await wait(750);
    expect(saved()).toBe(NOTE);
  });
});

/** The preview alone, over a note somebody else may change too. */
function Bare({ fixed, text = NOTE }: { fixed: boolean; text?: string }) {
  const table = useTableCard({ on: true, visit: 0, text, draft: text, taRef: { current: null }, composition: { current: null }, fixed, onInput: () => {} });
  return <Markdown note text={text} table={table} />;
}
it("an answer undone in the text itself leaves no Undo here, and the table can be asked again", async () => {
  await start(true, "Split"); await press("Ask about this table"); await ask("total cost"); await press("Keep this answer in the note");
  const ta = host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
  expect(ta.value).not.toBe(NOTE);
  expect(all("button").map(nameOf)).toContain("Undo");
  await wait(200);
  expect(all("button").map(nameOf)).toContain("Undo");
  await act(async () => { ta.value = NOTE; ta.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(300);
  expect(all(".tc button").map(nameOf)).not.toContain("Undo");
  expect(all("button").map(nameOf)).toContain("Ask about this table");
});

it("a shared or view-only note can be sorted and asked about, and offers nothing that would write into it", async () => {
  await act(async () => { render(<Bare fixed />, host); }); await settle();
  await press("Ask about this table"); await ask("cost for each who");
  expect(host.querySelector(".tb-big")?.textContent).toContain("500.50");
  expect(all("button").map(nameOf)).not.toContain("Keep this answer in the note");
});
it("typing elsewhere in the note keeps what was asked; other headings end it", async () => {
  await act(async () => { render(<Bare fixed={false} />, host); }); await settle();
  await press("Ask about this table"); await ask("cost for each who");
  await act(async () => { render(<Bare fixed={false} text={NOTE.replace("After", "Afterwards").replace("85 |", "95 |")} />, host); }); await settle();
  expect(host.querySelector(".tb-big")?.textContent).toContain("510.50");
  await act(async () => { render(<Bare fixed={false} text={NOTE.replace("| Cost |", "| Price |")} />, host); }); await settle();
  expect(host.querySelector(".tb-big")).toBeNull();
});
