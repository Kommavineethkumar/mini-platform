// @vitest-environment happy-dom
// Asking as a person does it: press a question or type one, see the figure, press it for its rows, change a cell, put it away.
// The question engine is the real one; only the grid is a small stand-in, and the model is a pretend one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { book, openBook, TestGrid } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost, limitMs: 20_000, notes: null as null | { notes: string[]; whole: boolean } }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => {
  const real = await load<typeof import("../src/parts")>();
  return {
    ...real, Grid: TestGrid,
    openTable: async (b: Uint8Array, n: string, o?: object) => {
      if (n.endsWith(".xlsx")) return openBook(b);
      const file = await real.openTable(b, n, o), { notes } = fx;
      // Partly open, or with a line of totals at its end: only files too large for a test, or real workbooks, are.
      return notes ? { ...file, kind: file.kind, sheets: file.sheets, save: file.save.bind(file), sheet: async (i: number) => { const s = await file.sheet(i); return new Proxy(s, { get: (t, k) => (k === "notes" ? notes.notes : k === "whole" ? notes.whole : typeof t[k as keyof typeof t] === "function" ? (t[k as keyof typeof t] as unknown as () => unknown).bind(t) : t[k as keyof typeof t]) }); } } : file;
    },
  };
});
vi.mock("../src/asker", async (load) => {
  const real = await load<typeof import("../src/asker")>();
  return { ...real, Asker: class extends real.Asker { constructor(d: ConstructorParameters<typeof real.Asker>[0]) { super({ ...d, limitMs: fx.limitMs, now: () => Date.UTC(2026, 5, 1) }); } } };
});
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const CSV = ["Item,Category,Cost,Paid", "pear,Food,$10.00,Yes", "train,Travel,$30.00,No", "soup,Food,$6.50,Yes", "bus,Travel,$2.00,Yes", "lamp,Home,$24.00,No", "tea,Food,,No", "rug,Home,$80.00,Yes", "taxi,Travel,$12.00,Yes", ""].join("\n");
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const button = (words: string) => all("button").find((b) => nameOf(b) === words || b.querySelector(".t")?.textContent?.trim() === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no button "${words}" among: ${all("button").map(nameOf).join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const field = () => document.querySelector('[aria-label="Ask about this table"] input') as HTMLInputElement;
const typeIn = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const ask = async (words: string, ms = 30) => { await typeIn(field(), words); await act(async () => { field().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await wait(ms); };
const key = async (k: string, on: Element = document.activeElement ?? document.body) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { on.dispatchEvent(e); }); await wait(); return e; };
const text = (sel: string) => document.querySelector(sel)?.textContent ?? "";
const sentence = () => text(".tb-say").replace(/ (For each…|Add a condition|Another|Order).*$/, "").trim();
const figure = () => text(".tb-big");
const bars = () => all(".tb-bar").map((b) => `${b.querySelector(".tb-bar-l")?.textContent} ${b.querySelector(".tb-bar-v")?.textContent}`);
const items = () => all("tbody tr").map((r) => r.querySelector("input")?.value ?? r.querySelector("td")?.textContent);
const cell = (k: string) => document.querySelector(`[data-cell="${k}"]`) as HTMLInputElement;
const open = async (path = "trip.csv") => { host.params = { path }; await act(async () => { render(<App />, root); }); await wait(); };
const unmount = () => { act(() => render(null, root)); };
const ALL = ["pear", "train", "soup", "bus", "lamp", "tea", "rug", "taxi"];
const BY_CATEGORY = "Add up Cost for each Category";

beforeEach(() => { host.reset(); forgetPlaces(); fx.limitMs = 20_000; fx.notes = null; host.put("trip.csv", CSV); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { unmount(); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); await wait(1); });

describe("questions that are more than a figure for each of something", () => {
  it("shows the few rows that were asked for, in their order in the table too, and goes to the one that is pressed", async () => {
    await open();
    await press("Cost");
    expect(items()[0]).toBe("bus");
    await ask("3 highest cost");
    expect(all(".tb-told-t").map((t) => t.textContent)).toEqual(["rug", "train", "lamp"]);
    expect([figure(), items()]).toEqual(["", ["rug", "train", "lamp"]]);
    await press("Close the answer");
    // The order they had chosen is back.
    expect(items()[0]).toBe("bus");
  });
  it("leaves only the rows of the groups within a limit", async () => {
    await open();
    await ask("categories with cost over 20 in total");
    expect(figure()).toBe("2 of 3");
    expect(items()).toEqual(["train", "bus", "lamp", "rug", "taxi"]);
    expect(document.querySelector('.answer > [role="status"]')?.textContent).toBe("Categories with results over $20: 2 of 3, from 5 of 8 rows");
  });
  it("leads with the share that was asked about", async () => {
    await open();
    await ask("what percentage of cost is food");
    expect([figure(), text(".tb-from")]).toEqual(["10%", "$16.50 of $164.50"]);
  });
});

describe("one press", () => {
  it("offers a few questions, answers the pressed one, and gives the table back as it was", async () => {
    await open();
    expect(all(".tb-start")[0]?.textContent).toBe(BY_CATEGORY);
    expect(all(".tb-start").length).toBeLessThanOrEqual(3);
    await press(BY_CATEGORY);
    expect([sentence(), figure(), bars()]).toEqual(["Add up Cost for each Category, highest first", "$164.50", ["Home $104.00", "Travel $44.00", "Food $16.50"]]);
    expect(all(".tb-start")).toEqual([]);
    await press("Close the answer");
    expect([figure(), items(), all(".tb-start")[0]?.textContent]).toEqual(["", ALL, BY_CATEGORY]);
  });

  it("gathers and lights the rows behind a bar, says what they make up, and shows all of them again", async () => {
    await open();
    await press(BY_CATEGORY);
    await press("Food: $16.50, 3 rows");
    expect(items()).toEqual(["pear", "soup", "tea"]);
    expect(all("tr[data-lit]")).toHaveLength(3);
    expect(text(".rows-tx")).toBe("Food · 3 rows make up $16.50. 1 of them has no figure in Cost.");
    await press("Show all");
    expect([items(), all("tr[data-lit]").length, figure()]).toEqual([ALL, 0, "$164.50"]);
  });

  it("puts the row with the highest value first, and lights only that one", async () => {
    await open();
    await ask("highest cost");
    await act(async () => { document.querySelector<HTMLElement>(".tb-figure")?.click(); });
    await wait();
    expect([items()[0], all("tr[data-lit]").map((r) => r.querySelector("input")?.value), text(".rows-tx")]).toEqual(["rug", ["rug"], "The highest of 8 rows is $80.00. 1 of them has no figure in Cost."]);
  });
});

describe("one set of conditions", () => {
  const keepOnly = async (column: string, value: string) => {
    await press(`More for ${column}`); await press("Keep only some rows…");
    await act(async () => { all(".tb-tick").find((t) => t.textContent?.startsWith(value))?.querySelector("input")?.click(); });
    await wait();
    await key("Escape", document.querySelector('[role="dialog"]') ?? document.body);
  };
  it("set from a heading narrows the rows on screen, stands over the table, and can be taken away", async () => {
    await open();
    await keepOnly("Paid", "No");
    expect([items(), text(".tb-only")]).toEqual([["train", "lamp", "tea"], "OnlyPaid is no"]);
    expect(text(".tables > [role=status]")).toBe("3 of 8 rows");
    await press("Remove: Paid is no");
    expect([items(), document.querySelector(".rows-line")]).toEqual([ALL, null]);
    await keepOnly("Paid", "No");
    await press("Show every row");
    expect(items()).toEqual(ALL);
  });

  it("is the question's too, whichever way it is changed, and stays when the answer goes", async () => {
    await open();
    await keepOnly("Paid", "No");
    await press(BY_CATEGORY);
    expect([sentence(), figure(), document.querySelector(".tb-only")]).toEqual(["Add up Cost for each Category, only where Paid is no, highest first", "$54.00", null]);
    await press("Remove: Paid is no");
    expect([figure(), items()]).toEqual(["$164.50", ALL]);
    await press("Close the answer");
    expect([items(), text(".tb-only")]).toEqual([["train", "lamp", "tea"], "OnlyPaid is no"]);
  });

  it("forgets the conditions of the last question when a new one is typed, but not those set by hand", async () => {
    await open();
    await ask("total cost for travel");
    expect([sentence(), figure()]).toEqual(["Add up Cost, only where Category is Travel", "$44.00"]);
    await ask("total cost by category");
    expect(sentence()).toBe("Add up Cost for each Category");
    await keepOnly("Paid", "Yes");
    await ask("total cost for food");
    expect(sentence()).toBe("Add up Cost, only where Paid is yes and Category is Food");
  });

  it("says when no row is left, and brings them back", async () => {
    await open();
    await keepOnly("Category", "Home");
    await keepOnly("Item", "lamp");
    await keepOnly("Paid", "No");
    await typeIn(document.querySelector('[aria-label="Find in this table"]') as HTMLInputElement, "zebra");
    await wait();
    expect(root.textContent).toContain("No row that fits these conditions has “zebra”.");
    await act(async () => { all(".center button")[0]?.click(); });
    await wait();
    expect(items()).toEqual(ALL);
  });
});

describe("answers stay right", () => {
  it("counts again when a cell changes, when it is taken back, and when a row is added", async () => {
    await open();
    await press(BY_CATEGORY);
    await press("Food: $16.50, 3 rows");
    await typeIn(cell("0:2"), "$20.00"); await wait();
    expect([figure(), text(".rows-tx")]).toEqual(["$174.50", "Food · 3 rows make up $26.50. 1 of them has no figure in Cost."]);
    // A row that leaves the group stays where the person is typing, but is no longer lit.
    await typeIn(cell("0:1"), "Travel"); await wait();
    expect([items(), all("tr[data-lit]").length]).toEqual([["pear", "soup", "tea"], 2]);
    await act(async () => { await everyPlace()[0]?.desk.undo(); await everyPlace()[0]?.desk.undo(); });
    expect(figure()).toBe("$164.50");
    await press("Add a row");
    await typeIn(cell("8:2"), "$1.00"); await wait();
    expect(figure()).toBe("$165.50");
  });

  it("keeps each sheet's question while the file is open, and the whole of it for another day", async () => {
    host.put("two.xlsx", book({ One: [["Kind", "Cost"], ["a", "1"], ["a", "2"], ["b", "3"]], Two: [["Town"], ["Oslo"], ["Lyon"], ["Oslo"]] }));
    await open("two.xlsx");
    await ask("count by kind");
    await press("a: 2, 2 rows");
    await act(async () => { all('[role="tab"]')[1].click(); }); await wait();
    expect([sentence(), items()]).toEqual(["", ["Oslo", "Lyon", "Oslo"]]);
    await act(async () => { all('[role="tab"]')[0].click(); }); await wait();
    expect([sentence(), items(), field().value]).toEqual(["Count the rows for each Kind", ["a", "a"], "count by kind"]);
    await act(async () => { host.tell("lifecycle", { state: "discarding" }); });
    unmount(); forgetPlaces();
    await open("two.xlsx");
    expect([sentence(), items(), text(".rows-tx")]).toEqual(["Count the rows for each Kind", ["a", "a"], "a · 2 rows"]);
  });

  it("says beside the figure that a file is only partly open, or ends in a line of totals", async () => {
    fx.notes = { whole: false, notes: ["Only the first 200,000 rows are open."] };
    await open();
    await ask("total cost");
    expect(text(".tb-answer-say")).toContain("Only the first 200,000 rows are open. The figures cover only what is open.");
    unmount(); forgetPlaces(); host.kv.clear();
    fx.notes = { whole: true, notes: ["The last row adds up the ones above it, so a total of all rows counts them twice."] };
    await open();
    await ask("total cost");
    expect(text(".tb-answer-say")).toContain("counts them twice");
    await ask("total cost for food");
    expect(text(".tb-answer-say")).not.toContain("counts them twice");
  });
});

describe("plain words", () => {
  const reply = JSON.stringify({ measure: { of: "sum", column: "Cost" }, by: { column: "Category" }, only: [{ column: "Paid", is: "any", values: ["No"] }] });
  const ODD = "refunds by category";

  it("answers what is sure on this device, and asks no model", async () => {
    host.model = async () => reply;
    await open();
    await ask("how much did we spend on travel");
    expect([figure(), host.letters, root.textContent?.includes("your model")]).toEqual(["$44.00", [], false]);
  });

  it("asks the person's model when it is not sure, sends it no rows, and says so; the figures are counted here", async () => {
    host.model = async () => reply;
    await open();
    await ask(ODD);
    expect([sentence(), figure()]).toEqual(["Add up Cost for each Category, only where Paid is no", "$54.00"]);
    expect(text(".tb-answer-say")).toContain("Worked out from your words by your model. It saw the column names and a few of their values, not your rows. The figures are counted from the table.");
    expect(host.letters).toHaveLength(1);
    expect(host.letters[0].user).not.toMatch(/lamp|24\.00/);
    // Once the person changed the sentence, it is theirs.
    await press("Remove: Paid is no");
    expect([root.textContent?.includes("by your model"), field().value]).toEqual([false, ""]);
  });

  it("shows the closest reading and what it did not understand without a model, and when the reply is no question", async () => {
    await open();
    await ask(ODD);
    expect([sentence(), text(".tb-note")]).toEqual(["Count the rows for each Category", "Not sure what “refunds” means here. Press a word to change it."]);
    expect(root.textContent).not.toContain("your model");
    host.model = async () => "Sure! It comes to $1,000,000.";
    await ask(`${ODD} `);
    expect([text(".tb-note"), root.textContent?.includes("1,000,000")]).toEqual(["Not sure what “refunds” means here. Press a word to change it.", false]);
    expect(text(".tb-answer-say")).toContain("Your model was asked too, but this is Mini's own reading.");
  });

  it("says why a column of figures was not added up, beside the rows it counted instead", async () => {
    host.put("mess.csv", ["Item,Category,Cost", "pear,Food,$10.00", "train,Travel,$30.00", 'soup,Food,"€6,50"', "bus,Travel,$2.00", "lamp,Home,n/a", ""].join("\n"));
    await open("mess.csv");
    await ask("total cost for each category");
    expect([sentence(), text(".tb-note")]).toEqual(["Count the rows for each Category", "Cost is not added up: “€6,50” in row 3 is no number like the others. Change it, then ask again."]);
    // A model can only ask what the table allows, so its question gets the same line.
    host.model = async () => '{"measure":{"of":"rows"},"by":{"column":1}}';
    await ask("total cost for each category ");
    expect(text(".tb-note")).toContain("Cost is not added up");
  });

  it("says that a line of totals is counted as well, by its own word, and only where it is", async () => {
    host.put("sums.csv", ["Item,Category,Cost", "pear,Food,10", "train,Travel,30", "soup,Food,6", "bus,Travel,2", "Total,,48", ""].join("\n"));
    await open("sums.csv");
    await ask("total cost");
    expect([figure(), root.textContent?.includes("The last row is a total, and it is counted here as well.")]).toEqual(["96", true]);
    await ask("total cost where category is food");
    expect([figure(), root.textContent?.includes("The last row is a total")]).toEqual(["16", false]);
  });

  it("does not ask the model when the person switched that off", async () => {
    host.model = async () => reply; host.settings = { askModel: false };
    await open();
    await ask(ODD);
    expect([host.letters, sentence()]).toEqual([[], "Count the rows for each Category"]);
  });

  it("can be stopped, and gives up after its time, with the closest reading either way", async () => {
    let ended = 0;
    host.model = (_l, signal) => new Promise((_, no) => { signal?.addEventListener("abort", () => { ended++; no(new Error("aborted")); }); });
    await open();
    await ask(ODD, 1100);
    expect(text(".tb-note")).toBe("Your model is working out what you mean…Stop");
    await press("Stop");
    expect([ended, sentence(), text(".tb-note")]).toEqual([1, "Count the rows for each Category", "Not sure what “refunds” means here. Press a word to change it."]);
    unmount(); forgetPlaces(); host.kv.clear(); fx.limitMs = 60;
    await open();
    await ask(ODD, 150);
    expect([ended, text(".tb-note")]).toEqual([2, "Your model took too long. Not sure what “refunds” means here. Press a word to change it."]);
  });

  it("lets go of a slow reply once something else was asked", async () => {
    let answer = (_: string) => {};
    host.model = () => new Promise((ok) => { answer = ok; });
    await open();
    await ask(ODD);
    await typeIn(field(), "total cost for");
    expect(field().value).toBe("total cost for");
    await ask("total cost for travel");
    await act(async () => { answer(reply); }); await wait();
    expect([figure(), sentence()]).toEqual(["$44.00", "Add up Cost, only where Category is Travel"]);
  });
});

describe("the keyboard", () => {
  it("goes to the field with a slash, puts the answer away with Escape, and leaves a slash typed in a field alone", async () => {
    await open();
    expect((await key("/", document.body)).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
    expect((await key("/")).defaultPrevented).toBe(false);
    await ask("total cost by category");
    await press("Food: $16.50, 3 rows");
    field().blur();
    await key("Escape", document.body);
    expect([items(), figure()]).toEqual([ALL, "$164.50"]);
    await key("Escape", document.body);
    expect([figure(), document.activeElement === field()]).toEqual(["", true]);
    await ask("total cost");
    await key("Escape", field());
    expect([figure(), field().value]).toEqual(["", ""]);
  });

  it("is reached by Mini's own action too, which answers nothing", async () => {
    await open();
    await act(async () => { expect(await host.call("tables.ask.v1")).toEqual({ shown: true }); });
    expect(document.activeElement).toBe(field());
  });
});

describe("keeping an answer", () => {
  it("saves it beside the table under a name of its own, never over another file", async () => {
    host.put("money/trip.csv", CSV);
    await open("money/trip.csv");
    await press(BY_CATEGORY);
    for (let i = 0; i < 2; i++) { await press("More for this answer"); await press("Save as a CSV file"); await wait(); }
    const name = "money/trip, Cost added up for each Category";
    expect(host.names()).toEqual([`${name} 2.csv`, `${name}.csv`, "money/trip.csv", "trip.csv"]);
    expect(host.text(`${name}.csv`)?.replace(/^\ufeff/, "")).toBe("Category,Cost added up\r\nHome,$104.00\r\nTravel,$44.00\r\nFood,$16.50\r\n");
    expect(host.toasts.at(-1)).toEqual({ text: "Saved as trip, Cost added up for each Category 2.csv", action: "Open it" });
  });

  it("puts it in a note as words and a small table that name the file and the day, and asks no file of the note", async () => {
    await open();
    await press(BY_CATEGORY);
    await press("More for this answer"); await press("Save to Notes");
    expect(host.sent).toHaveLength(1);
    const { intent, data } = host.sent[0] ?? { intent: "", data: {} };
    expect([intent, data.title]).toEqual(["create.note", "trip: Cost added up for each Category"]);
    expect(String(data.text).replace(/\d{1,2} \w+ \d{4}/, "24 Dec 2026")).toBe("Cost added up for each Category: **$164.50** in all, from all 8 rows. 1 row has no Cost, so it is not counted in this. Worked out on 24 Dec 2026 from trip.csv.\n\n| Category | Cost added up |\n| --- | ---: |\n| Home | $104.00 |\n| Travel | $44.00 |\n| Food | $16.50 |\n| All together | $164.50 |");
    // Mini says itself how it went.
    expect(host.toasts).toEqual([]);
    expect(host.names()).toEqual(["trip.csv"]);
  });
});
