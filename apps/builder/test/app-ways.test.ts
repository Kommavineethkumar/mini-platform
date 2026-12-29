// @vitest-environment happy-dom
// One list, a board and a calendar of the same records (core/app/ways.ts), run as it is put in the page: its source text, over a
// table kept in memory. Which ways a table gets, what is remembered, what a move writes, and who may.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKS } from "../src/core/app/blocks";
import { blocksFor } from "../src/core/app/kit";
import { translate } from "../src/core/app/words";
import { VIEW_LIMITS, viewKeeper } from "../src/core/app/views";

type Row = Record<string, unknown> & { id: string };
const HOSTILE = "<img src=x>";
const TABLES = {
  leads: { one: "lead", title: "company", fields: { company: "text!", kind: "choice: Shop | Cafe", stage: "choice: New | Talking | Won", born: "date", followUp: "date", call: "datetime", owner: "text" } },
  trips: { one: "trip", title: "name", fields: { name: "text!", startsOn: "date", endsOn: "date" } },
  calls: { one: "call", title: "name", fields: { name: "text!", at: "datetime" } },
  notes: { one: "note", title: "text", fields: { text: "text!", kind: "choice: Home | Work", createdOn: "date" } },
};
let data: Record<string, Row[]>;
let may: (what: string, table: string, id?: string) => boolean;
const table = (name: string) => ({
  all: () => data[name] ?? [],
  get: (id: string) => data[name]?.find((r) => r.id === id) ?? null,
  update: (id: string, patch: object) => { data[name] = (data[name] ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)); return table(name).get(id); },
  onChange: () => {},
});
type Draw = (name: string, options?: Record<string, unknown>) => void;
let draw: Draw;
const load = (): Draw => {
  const recordViews = new Function("mini", `${blocksFor("recordViews(); editor();")}\nreturn recordViews;`)({ table, can: (...a: [string, string, string?]) => may(...a) }) as (el: Element, name: string, o: object) => void;
  return (name, options = {}) => recordViews($("#ways"), name, { list: $("#items"), ...options });
};
const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const texts = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].map((n) => n.textContent);
const press = (words: string) => ([...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === words) ?? expect.fail(`no button ${words}`)).click();
const key = (el: Element, init: KeyboardEventInit) => el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const shown = () => (["#items", ".mk-lanes", ".mk-month"] as const).filter((css) => { const n = $(css); return n && !n.closest("[hidden]") && !n.closest("[data-mini-off]"); });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-10T10:00:00"), toFake: ["Date"] });
  localStorage.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><div id="ways"></div><ul id="items"></ul>`;
  data = {
    leads: [{ id: "a", company: "Birch", stage: "New", followUp: "2026-12-08", born: "1990-12-01", owner: "Asha" }, { id: "b", company: HOSTILE, stage: "Talking", followUp: null }],
    trips: [{ id: "t", name: "Oslo", startsOn: "2026-12-30", endsOn: "2027-01-03" }],
    calls: [{ id: "c", name: "Ben", at: "2026-12-11T09:30" }],
    notes: [{ id: "n", text: "Milk", kind: "Home", createdOn: "2026-12-01" }],
  };
  may = () => true;
  draw = load();
});
afterEach(() => {
  vi.useRealTimers();
  expect(document.querySelector("img")).toBeNull();
});

describe("which ways there are", () => {
  it("puts a long list's \"Show more\" away with the list", () => {
    data.leads = Array.from({ length: 130 }, (_, i) => ({ id: `l${i}`, company: `Lead ${i}`, stage: "New", followUp: "2026-12-08" }));
    const longList = new Function("mini", `${blocksFor("longList();")}\nreturn longList;`)({ table }) as (el: Element, rows: Row[], row: (r: Row) => Element) => void;
    longList($("#items"), data.leads, () => document.createElement("li"));
    draw("leads");
    const more = $("#items + button");
    expect([more.textContent, more.hasAttribute("data-mini-off")]).toEqual(["Show 30 more of 30", false]);
    press("Board");
    expect(more.hasAttribute("data-mini-off")).toBe(true);
    press("List");
    expect(more.hasAttribute("data-mini-off")).toBe(false);
  });

  it("speaks the app's language", () => {
    const de = translate(BLOCKS.recordViews ?? "", "de");
    for (const w of ["Kalender", "Anzeigen als", "Ohne Datum:"]) expect(de).toContain(JSON.stringify(w));
    expect(de).not.toMatch(/"(?:List|Calendar|Show as|Go to )"/);
  });

  it("goes by the table: its stage for the board, the day that matters for the calendar, never when somebody was born", () => {
    draw("leads");
    expect(texts("[role=radio]")).toEqual(["List", "Board", "Calendar"]);
    expect(shown()).toEqual(["#items"]);
    press("Board");
    expect(shown()).toEqual([".mk-lanes"]);
    expect(texts(".lane h2")).toEqual(["New", "Talking", "Won"]);
    press("Calendar");
    expect(shown()).toEqual([".mk-month"]);
    expect($('[data-at="2026-12-08"] .mk-item').textContent).toBe("Birch");
  });

  it("shows no switch where the list is the only way, or there is nothing to show yet", () => {
    draw("notes");
    expect($("#ways").hidden).toBe(true);
    expect(shown()).toEqual(["#items"]);
    // Asked for, a choice that is no stage makes a board all the same.
    draw("notes", { by: "kind", first: "board" });
    expect(shown()).toEqual([".mk-lanes"]);
    data.notes = [];
    draw("notes", { by: "kind", first: "board" });
    expect($("#ways").hidden).toBe(true);
    expect(shown()).toEqual(["#items"]);
  });

  it("leaves one out when told to, opens in the one asked for, and works with no list at all", () => {
    draw("leads", { date: null, first: "board" });
    expect(texts("[role=radio]")).toEqual(["List", "Board"]);
    expect(shown()).toEqual([".mk-lanes"]);
    draw("leads", { list: null, by: "", first: "calendar" });
    expect($("[role=radiogroup]").hidden).toBe(true);
    expect($(".mk-month")).not.toBeNull();
  });

  it("says so when a field is named that is not one", () => {
    expect(() => draw("leads", { by: "owner" })).toThrow('The table "leads" has no choice called "owner".');
    expect(() => draw("leads", { date: "due" })).toThrow('The table "leads" has no date called "due".');
  });

  it("is remembered, also when the app is opened again", () => {
    draw("leads");
    press("Calendar");
    expect(localStorage.getItem("app:way:leads")).toBe('"month"');
    document.body.innerHTML = document.body.innerHTML.replace(/<div id="ways"[\s\S]*<\/ul>/, '<div id="ways"></div><ul id="items"></ul>');
    draw = load();
    draw("leads", { first: "board" });
    expect(shown()).toEqual([".mk-month"]);
    localStorage.setItem("app:way:leads", '"nothing we know"');
    draw = load();
    draw("leads");
    expect(shown()).toEqual(["#items"]);
  });
});

describe("what is done in them", () => {
  it("writes the stage or the day a record is moved to, by keyboard, and takes it back", async () => {
    draw("leads", { first: "board" });
    key($("[data-k='o:a']"), { key: "]" });
    expect(data.leads[0]?.stage).toBe("Talking");
    await vi.waitFor(() => press("Undo"));
    expect(data.leads[0]?.stage).toBe("New");
    press("Calendar");
    key($("[data-move]"), { key: "ArrowDown", altKey: true });
    expect(data.leads[0]?.followUp).toBe("2026-12-15");
  });

  it("moves both ends of what lasts several days, and shows it in every month it reaches", () => {
    draw("trips");
    press("Calendar");
    expect($('[data-at="2027-01-02"] .mk-item')).not.toBeNull();
    key($("[data-move]"), { key: "]" });
    expect(data.trips[0]).toMatchObject({ startsOn: "2026-12-31", endsOn: "2027-01-04" });
    $("[aria-label='Next month']").click();
    expect(texts(".mk-undated button")).toEqual([]);
  });

  it("lets nobody move or add what they may not", () => {
    may = (what, _t, id) => what !== "add" && id !== "a";
    draw("leads", { first: "calendar" });
    expect($('[data-at="2026-12-08"] .mk-item').hasAttribute("data-move")).toBe(false);
    expect(document.querySelector("[data-day]")).toBeNull();
    press("Board");
    expect($("[data-id=a]").hasAttribute("data-move")).toBe(false);
    expect($("[data-id=b]").hasAttribute("data-move")).toBe(true);
  });

  it("names what has no day, which opens from there, and the way to what is in another month", () => {
    draw("leads", { first: "calendar" });
    expect(texts(".mk-undated button")).toEqual([HOSTILE]);
    data.leads = [{ id: "a", company: "Birch", stage: "New", followUp: "2027-03-08" }, ...Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, company: `No day ${i}` }))];
    draw("leads", { first: "calendar" });
    expect(texts(".mk-undated button")).toEqual(["Go to March 2027", "No day 0", "No day 1", "No day 2", "No day 3", "No day 4", "2 more"]);
    press("2 more");
    expect(texts(".mk-undated button").slice(-2)).toEqual(["No day 6", "Show fewer"]);
    press("Go to March 2027");
    expect($('[data-at="2027-03-08"] .mk-item').textContent).toBe("Birch");
    expect(texts(".mk-undated button")[0]).toBe("No day 0");
  });

  it("hands on the app's own words and what it does with a move", () => {
    const onMove = vi.fn();
    draw("leads", { first: "board", sub: (r: Row) => String(r.owner ?? ""), onMove });
    expect(texts("[data-id=a] .sub")).toEqual(["Asha"]);
    key($("[data-k='o:a']"), { key: "]" });
    expect(onMove).toHaveBeenCalledWith("a", { stage: "Talking" });
    draw("calls", { first: "calendar", onDay: (d: string) => onMove(d) });
    $("[data-k='d:2026-12-14']").click();
    expect(onMove).toHaveBeenLastCalledWith("2026-12-14");
  });
});

it("a move the app refuses leaves the record, the month and the keyboard where they were", async () => {
  const onMove = vi.fn(() => false);
  draw("leads", { first: "calendar", onMove });
  const at = $<HTMLElement>("[data-move]");
  at.focus();
  key(at, { key: "ArrowUp", altKey: true });
  key($("[data-move]"), { key: "ArrowUp", altKey: true });
  expect(onMove).toHaveBeenCalledTimes(2);
  expect(document.activeElement?.getAttribute("data-k")).toBe("i:2026-12-08:a");
  expect(texts(".mk-bar h2")).toEqual(["December 2026"]);
  await new Promise((r) => setTimeout(r, 40));
  expect($("[data-mini-toast]")).toBeNull();
});

it("is a block like the others: offered by name, with all it needs", () => {
  expect(Object.keys(BLOCKS)).toContain("recordViews");
  for (const part of ["function board(", "function month(", "function miniWay(", "function editor("]) expect(blocksFor("recordViews(div, 'leads')")).toContain(part);
});

describe("with a saved view", () => {
  /** An app with a finder, a list and the switch, and the views it keeps. */
  const app = () => {
    document.querySelector("#find")?.remove();
    document.body.insertAdjacentHTML("afterbegin", '<div id="find"></div>');
    document.querySelector<HTMLElement>("#ways")?.replaceWith(Object.assign(document.createElement("div"), { id: "ways" }));
    const views = viewKeeper({ addEventListener: () => {} }, localStorage, VIEW_LIMITS, () => null, () => null);
    const code = "const found = finder(find, 'leads', { onChange: () => go() }); const go = () => recordViews(ways, 'leads', { records: found.apply(mini.table('leads').all()), list: items }); go();";
    new Function("mini", "find", "ways", "items", `${blocksFor(code)}\n${code}`)({ table, views, can: () => true }, $("#find"), $("#ways"), $("#items"));
    return views("leads");
  };
  const pick = (words: string) => { const e = $<HTMLSelectElement>(".mk-views"); e.value = [...e.options].find((n) => n.textContent?.replace("View: ", "") === words)?.value ?? expect.fail(`no view ${words}`); e.dispatchEvent(new Event("change")); };
  const now = () => $("[role=radio][aria-checked=true]").textContent;

  it("keeps list, board or calendar with the rest, and gives the person's own way back when the view is left", async () => {
    const views = app();
    await views.save({ name: "Stages", state: { sort: "", as: "board" } });
    await views.save({ name: "From before", state: { sort: "followUp" } });
    press("Calendar");
    // The switch by itself is nothing to save.
    expect(texts(".mk-view-keys button")).toEqual([]);
    pick("Stages");
    expect([now(), texts(".mk-view-keys button")]).toEqual(["Board", ["Edit view"]]);
    press("List");
    expect(texts(".mk-view-keys button")).toEqual(["Save changes", "Save as new view"]);
    press("Save changes");
    await vi.waitFor(() => expect(texts(".mk-view-keys button")).toEqual(["Edit view"]));
    expect(views.list().find((v) => v.name === "Stages")?.state.as).toBe("first");
    pick("From before");
    expect(now()).toBe("Calendar");
    pick("Stages");
    expect(now()).toBe("List");
    app();
    expect(now()).toBe("List");
    pick("Everything");
    expect(now()).toBe("Calendar");
  });

  it("reads no other way from a view than the three there are", async () => {
    const views = app();
    await views.save({ name: "Odd", state: { sort: "", as: HOSTILE } });
    expect(views.list()[0]?.state).toEqual({ sort: "" });
  });
});
