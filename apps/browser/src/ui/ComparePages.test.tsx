// Compare pages (Labs), what a person sees and does: ticking tabs, the table with its headers, the keyboard, their own rows, and the
// states with nothing to show. The pages are the fixtures; the engine is a stand-in.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture, type FixtureName, type FixturePage } from "../test-support/comparePages";

const fx = vi.hoisted(() => ({ evalIn: vi.fn(), copy: vi.fn() }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), evalIn: fx.evalIn, waitLoaded: async () => true, ensurePage: vi.fn(), sleepTab: vi.fn(), setTabMuted: vi.fn() }));

import { ComparePages } from "./ComparePages";
import { comparePick } from "../compareOpen";
import { comparisons, edit, loadComparisons, makeComparison, readAgain, resetCompareForTests } from "../comparePages";
import { addOwnRow, comparisonIn, compareUrl, MAX_PAGES, setOwnCell, sheetOf } from "../core/compare";
import { KV, type Tab } from "../core/types";
import * as live from "../live";
import { mini, ready as init } from "../mini";
import { pages, visible } from "../pages";
import { activeTab, dispatch, settings, tabs } from "../state";

const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const open = new Map<string, FixturePage>();
let root: HTMLElement, load = 0;
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/item`, title: `Tab ${id}`, pinned: false, private: false, agent: false, lastActive: 1, ...extra }) as Tab;
const setTabs = (...list: Tab[]) => dispatch({ type: "replace", state: { tabs: list, groups: [], activeId: list[0]?.id ?? null, rev: tabs.peek().rev + 1 } });
const show = (id: string, name: FixtureName) => { const p = fixture(name, `https://${id}.example/item`); for (const el of p.doc.querySelectorAll("*")) (el as HTMLElement).scrollIntoView = () => {}; open.set(id, p); pages.value = { ...pages.peek(), [id]: { wvId: `w-${id}`, loadStart: ++load, loadCompletion: load } as never }; };
const View = () => { const t = activeTab.value; return t?.url.startsWith("mini://compare") ? h(ComparePages, { tab: t }) : h("p", null, `page ${t?.id}`); };
const draw = async () => { await act(async () => { render(h(View, {}), root); }); await settle(); };
const q = <E extends HTMLElement>(s: string) => must(document.querySelector<E>(s), s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const button = (name: string | RegExp) => must(all('button,[role="menuitem"]').find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n.trim() === name : name.test(n); }), String(name));
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };
const key = async (el: HTMLElement, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const rowOf = (label: string) => must(all("tbody tr").find((r) => r.querySelector("th[scope=row] .cmp-row > span")?.firstChild?.textContent === label), label);
const labels = () => all("tbody th[scope=row] .cmp-row > span:first-child").map((x) => x.firstChild?.textContent);
const table = async (...ids: string[]) => {
  const id = must(await makeComparison(ids));
  await Promise.all(must(comparisons.value.items[0]).pages.map((p) => readAgain(id, p.id)));
  await setTabs(tab("cmp", { url: compareUrl(id) }), ...ids.map((x) => tab(x)));
  await draw();
  return id;
};

beforeEach(async () => {
  await init(); vi.clearAllMocks(); resetCompareForTests(); localStorage.clear(); await mini.kv.delete(KV.comparePages); comparePick.value = null;
  open.clear(); pages.value = {}; visible.value = true; settings.value = { ...settings.value, labsComparePages: true };
  fx.evalIn.mockImplementation(async (id: string, s: string) => must(open.get(id)).run(s));
  await setTabs(tab("a"), tab("b"), tab("k"));
  show("a", "shop-aero"); show("b", "shop-nimbus"); show("k", "shop-kestrel");
  await loadComparisons();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => render(null, root)); root.remove(); document.body.innerHTML = ""; settings.value = { ...settings.value, labsComparePages: false }; vi.restoreAllMocks(); });

describe("ticking the tabs", () => {
  it("says when the table is full, as the other pages turn off", async () => {
    await table("a", "b");
    const more = Array.from({ length: MAX_PAGES - 1 }, (_, i) => tab(`x${i}`));
    await setTabs(must(activeTab.value), tab("a"), tab("b"), ...more);
    await draw();
    await press(button("Add a page"));
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')], said = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
    expect(said()).toBe("");
    for (let i = 0; i < MAX_PAGES - 2; i++) await press(must(boxes()[i]));
    expect(boxes().filter((b) => b.disabled)).toHaveLength(1);
    expect(said()).toBe(`The table is full with these ${MAX_PAGES - 2} pages.`);
  });
  it("offers the tabs that look alike first, already ticked, and makes the table in this tab", async () => {
    show("n", "nothing");
    await setTabs(tab("cmp", { url: "mini://compare" }), tab("n", { lastActive: 9 }), tab("a"), tab("b"), tab("k"), tab("p", { private: true, title: "Secret" }), tab("g", { agent: true, title: "Agent page" }));
    comparePick.value = { from: "b", ids: [] };
    await draw();
    expect(all("fieldset legend").map((x) => x.textContent)).toEqual(["Product", "Other tabs"]);
    expect(all("input[type=checkbox]").map((x) => (x as HTMLInputElement).checked)).toEqual([true, true, true, false]);
    expect(root.textContent).not.toContain("Secret"); expect(root.textContent).not.toContain("Agent page");
    await press(button("Compare 3 pages")); await settle(80);
    expect(comparisonIn(must(activeTab.value).url)).toBe(must(comparisons.value.items[0]).id);
    expect(q("h1").textContent).toBe("Compare 3 products");
    expect(tabs.value.tabs.find((t) => t.id === "cmp")?.title).toBe("Compare 3 products");
  });
  it("says what to do with fewer than two pages open, and won't start with one ticked", async () => {
    await setTabs(tab("cmp", { url: "mini://compare" }), tab("a"));
    await draw();
    expect(root.textContent).toContain("Open two pages first");
    await act(async () => { await setTabs(tab("cmp", { url: "mini://compare" }), tab("a"), tab("n")); }); await settle();
    expect(button("Compare pages").hasAttribute("disabled")).toBe(true);
  });
  it("finds an earlier comparison again, and deletes it", async () => {
    await makeComparison(["a", "b"]); await makeComparison(["a", "k"]);
    await setTabs(tab("cmp", { url: "mini://compare" }), tab("a"), tab("b"));
    await draw();
    expect(all(".cmp-kept li")).toHaveLength(2);
    // With the keyboard: the next one's button has it after each, then the page's title.
    const drop = async () => { const b = button(/^Delete the comparison of/); b.focus(); await press(b); };
    await drop();
    expect(comparisons.value.items).toHaveLength(1);
    expect(document.activeElement).toBe(button(/^Delete the comparison of/));
    await drop();
    expect(comparisons.value.items).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Compare pages");
  });
});

describe("the table", () => {
  it("is a real table: a header for each page and each row, what differs first, the rest folded", async () => {
    await table("a", "b", "k");
    expect(all("thead th[scope=col]").slice(1).map((x) => x.querySelector("b")?.textContent)).toEqual(["Aero 14", "Nimbus Book 14", "Kestrel Pro 13"]);
    expect(labels()[0]).toBe("Price");
    expect(rowOf("Price").textContent).toContain("€1,199.00");
    expect(rowOf("Price").querySelectorAll("td")[1]?.textContent).toBe("1.049,00 €lowest");
    expect(rowOf("Price").querySelectorAll("td")[2]?.textContent).toMatch(/highest.*The page shows €1,279\.00\. Its data for search engines says/);
    expect(rowOf("Rating").querySelectorAll("td")[2]?.textContent).toBe("Not stated");
    expect(rowOf("Rating").querySelectorAll("td")[2]?.querySelector("button")).toBeNull();
    const same = button(/^Same on all \(2\)$/);
    expect(labels()).not.toContain("Warranty"); expect(same.getAttribute("aria-expanded")).toBe("false");
    await press(same);
    expect(labels()).toContain("Warranty");
  });
  it("goes to the page when a value is pressed", async () => {
    await table("a", "b", "k");
    await press(must(rowOf("Weight").querySelectorAll("td")[1]?.querySelector("button")));
    expect(tabs.value.activeId).toBe("b"); expect(root.textContent).toBe("page b");
  });
  it("is one Tab stop, with the arrows between the values, past what a page doesn't state", async () => {
    await table("a", "b", "k");
    const stops = () => all("tbody [data-stop]").filter((x) => x.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    must(stops()[0]).focus();
    await key(must(document.activeElement as HTMLElement), "End");
    expect(document.activeElement).toBe(rowOf("Price").querySelectorAll("td")[2]?.querySelector("button"));
    for (let i = labels().indexOf("Rating"); i > 0; i--) await key(must(document.activeElement as HTMLElement), "ArrowDown");
    // Kestrel states no rating: the nearest value in that row.
    expect(document.activeElement).toBe(rowOf("Rating").querySelectorAll("td")[1]?.querySelector("button"));
    await key(must(document.activeElement as HTMLElement), "Home");
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe("Row options for Rating");
    expect(stops()).toHaveLength(1);
  });
  it("moves a row with the keyboard, and from its menu, and removes one that can come back", async () => {
    await table("a", "b", "k");
    const more = (l: string) => must(rowOf(l).querySelector<HTMLElement>(".cmp-more button"));
    const [first, second] = labels();
    await key(more(must(second)), "ArrowUp", { altKey: true }); await settle(60);
    expect(labels().slice(0, 2)).toEqual([second, first]);
    await press(more("Weight")); await press(button("Move to the top"));
    expect(labels()[0]).toBe("Weight");
    more("Weight").focus(); await press(more("Weight")); await press(button("Remove row"));
    expect(labels()).not.toContain("Weight");
    expect(document.activeElement).toBe(more(must(labels()[0]))); // the row that stands in its place
    await press(button("More")); await press(button("Show 1 removed row"));
    expect(labels()).toContain("Weight");
  });
  it("takes a row of the person's own, with a note for each page, marked as theirs", async () => {
    const id = await table("a", "b");
    await press(button("Add a row"));
    const name = q<HTMLInputElement>('[role="dialog"] input');
    await act(async () => { name.value = "Noise"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(button("Add row")); await settle(60);
    expect(rowOf("Noise").textContent).toContain("Your row");
    const note = q<HTMLInputElement>(".cmp-edit input");
    expect(document.activeElement).toBe(note); expect(note.getAttribute("aria-label")).toBe("Noise, Aero 14");
    await act(async () => { note.value = "quiet"; note.dispatchEvent(new Event("input", { bubbles: true })); });
    await key(note, "Enter"); await settle(60);
    expect(rowOf("Noise").querySelectorAll("td")[0]?.textContent).toBe("quiet");
    expect(sheetOf(must(comparisons.value.items.find((c) => c.id === id))).main[0]?.own?.name).toBe("Noise");
  });
  it("lets a value picked on the page be changed for a note", async () => {
    const id = await table("a", "b"), page = must(must(comparisons.value.items[0]).pages[0]);
    await act(async () => { await edit(id, (c) => setOwnCell(addOwnRow(c, "r1", "Ports"), "r1", page.id, { find: { path: "#ports" }, text: "3 ports" })); }); await settle();
    expect(rowOf("Ports").querySelectorAll("td")[0]?.querySelector("button")?.textContent).toBe("3 ports");
    await press(button("Change Ports for Aero 14"));
    const note = q<HTMLInputElement>(".cmp-edit input");
    await act(async () => { note.value = "enough"; note.dispatchEvent(new Event("input", { bubbles: true })); });
    await key(note, "Enter"); await settle(60);
    expect(rowOf("Ports").querySelectorAll("td")[0]?.textContent).toBe("enough");
  });
  it("copies a table and hands Notes one", async () => {
    await table("a", "b");
    const write = vi.fn(async () => {});
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(write);
    await press(button("More")); await press(button("Copy as Markdown"));
    expect(String((write.mock.calls as unknown as string[][])[0]?.[0])).toContain("| Page | [a.example](https://a.example/item) |");
    await press(button("More")); await press(button("Copy for a spreadsheet"));
    expect(String((write.mock.calls as unknown as string[][])[1]?.[0])).toContain("\nPrice\t€1,199.00\t1.049,00 €\n");
  });
  it("opens a table in Tables with the addresses bare, and says what to do when Tables is not here", async () => {
    show("q", "shop-nimbus");
    await setTabs(tab("a"), tab("q", { url: "https://q.example/item?token=1" }));
    await table("a", "q");
    const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, handler: "x", status: "opened" });
    await press(button("More")); await press(button("Open in Tables"));
    const { intent, data } = must(send.mock.calls[0]?.[0]) as { intent: string; data: { columns: string[]; rows: string[][] } };
    expect(intent).toBe("open.table");
    expect(data.columns).toEqual(["", "Aero 14", "Nimbus Book 14"]);
    expect(data.rows[0]).toEqual(["Page", "https://a.example/item", "https://q.example/item"]);
    expect(data.rows).toContainEqual(["Price", "€1,199.00", "1.049,00 €"]);
    expect(data).not.toHaveProperty("source");
    send.mockResolvedValue({ ok: false, handler: null, status: "none" });
    const toast = vi.spyOn(live, "quietToast").mockReturnValue(0);
    await press(button("More")); await press(button("Open in Tables"));
    expect(toast).toHaveBeenCalledWith("Add Tables from the Library to open this table in Mini.");
  });
  it("keeps a page that states nothing as a column, and says what to do next", async () => {
    show("n", "nothing"); show("m", "nothing");
    await setTabs(tab("n"), tab("m"));
    await table("n", "m");
    expect(all("thead b").map((x) => x.textContent)).toEqual(["A walk along the river", "A walk along the river"]);
    expect(q("thead").textContent).toContain("This page states nothing Mini can compare.");
    expect(q(".cmp-hint").textContent).toBe("None of these pages states anything Mini can line up. Add a row to compare them in your own words.");
  });
  it("draws what a page says as text, whatever it says", async () => {
    show("x", "broken-data");
    await setTabs(tab("a"), tab("x"));
    await table("a", "x");
    expect(rowOf("Weight").textContent).toContain("<b>light</b>");
    expect(rowOf("Weight").querySelector("td b")).toBeNull();
  });
  it("removes a page from the table, and says when a comparison is gone", async () => {
    const id = await table("a", "b", "k");
    button("Options for Aero 14").focus(); await press(button("Options for Aero 14")); await press(button("Remove from the table"));
    expect(all("thead b").map((x) => x.textContent)).toEqual(["Nimbus Book 14", "Kestrel Pro 13"]);
    expect(document.activeElement).toBe(button("Options for Nimbus Book 14"));
    button("More").focus(); await press(button("More")); await press(button("Delete this comparison"));
    expect(root.textContent).toContain("This comparison is gone");
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(comparisons.value.items.some((c) => c.id === id)).toBe(false);
  });
});

it("with the switch off a kept tab says so, and reads nothing", async () => {
  settings.value = { ...settings.value, labsComparePages: false };
  await setTabs(tab("cmp", { url: "mini://compare/cmp_1" }), tab("a"), tab("b"));
  await draw();
  expect(root.textContent).toContain("Comparing pages is off");
  expect(fx.evalIn).not.toHaveBeenCalled();
});
