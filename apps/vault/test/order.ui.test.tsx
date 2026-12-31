// @vitest-environment happy-dom
// Favourites, tags and several items at once.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";
import { filterItems, type Item } from "../src/core";
import { allTags, between, favouritesFirst, suggestTags, tagTone, typedTag, undoOf } from "../src/orderCore";

type Row = { id: string; name: string; favourite?: boolean; tags?: string[]; [k: string]: unknown };
const mock = vi.hoisted(() => ({ items: [] as Row[], calls: [] as unknown[][], fail: "" }));
vi.mock("@mini/sdk", () => {
  const op = (name: string, run: (...a: never[]) => unknown) => async (...a: unknown[]) => { mock.calls.push([name, ...a]); if (mock.fail === name) throw new Error("no"); return run(...a as never[]); };
  return { mini: {
    ready: () => Promise.resolve(), on: () => () => {}, ui: { setTitle: () => {}, openView: () => {} }, cap: async () => ({}), kv: { get: async () => null, set: async () => {} },
    vault: {
      listStatus: async () => ({ locked: false, items: mock.items }), health: async () => ({ locked: false, logins: [], reused: [] }), status: async () => ({ locked: false }), create: async () => ({}),
      delete: op("delete", (id: string) => { mock.items = mock.items.filter(i => i.id !== id); }),
      deleteMany: op("deleteMany", (ids: string[]) => {
        // As Mini does: all of them or none.
        if (ids.some(id => !mock.items.some(i => i.id === id))) throw Object.assign(new Error("no such vault item"), { code: "not_found" });
        mock.items = mock.items.filter(i => !ids.includes(i.id)); }),
      organise: op("organise", (ids: string[], c: { favourite?: boolean; addTags?: string[]; removeTags?: string[] }) => {
        if (ids.some(id => !mock.items.some(i => i.id === id))) throw Object.assign(new Error("no such vault item"), { code: "not_found" });
        mock.items = mock.items.map(i => !ids.includes(i.id) ? i : { ...i, favourite: c.favourite ?? i.favourite, tags: [...new Set([...(i.tags ?? []).filter(t => !c.removeTags?.includes(t)), ...(c.addTags ?? [])])] });
        return { items: mock.items.filter(i => ids.includes(i.id)) };
      }),
      renameTag: op("renameTag", (from: string, to: string | null) => { mock.items = mock.items.map(i => ({ ...i, tags: [...new Set((i.tags ?? []).flatMap(t => t !== from ? [t] : to ? [to] : []))] })); return { changed: 1 }; }),
    },
  } };
});
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = async () => { for (let n = 0; n < 3; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const row = (name: string) => must([...host.querySelectorAll<HTMLElement>(".item-list .item")].find(r => r.querySelector("strong")?.textContent === name), name);
const click = async (name: string, how: MouseEventInit = {}) => { await act(async () => { row(name).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...how })); }); await flush(); };
const key = async (name: string, k: string, how: KeyboardEventInit = {}) => { await act(async () => { row(name).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...how })); }); await flush(); };
const made = (name: string) => mock.calls.filter(c => c[0] === name).map(c => c.slice(1));
const names = () => [...host.querySelectorAll(".item-list .item strong")].map(s => s.textContent);
const picked = () => [...host.querySelectorAll(".picked strong")].map(s => s.textContent);
const type = async (label: string, text: string) => { const box = must(host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`), label); await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); return box; };
const enter = async (box: HTMLElement) => { await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(); };
const start = async () => { await act(async () => render(<App />, host)); await flush(); };

beforeEach(() => {
  localStorage.clear(); mock.calls = []; mock.fail = "";
  mock.items = ["Ant", "Bee", "Cat", "Dog"].map((name, n) => ({ id: `i${n}`, kind: "login", name, site: `https://${name.toLowerCase()}.example`, username: "ava", hasTotp: false }));
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("reads and orders tags without a list of its own", () => {
  const items = [{ id: "a", name: "A", kind: "note", hasTotp: false, tags: ["Work", "Home"] }, { id: "b", name: "B", kind: "note", hasTotp: false, favourite: true, tags: ["work"] }, { id: "c", name: "C", kind: "note", hasTotp: false }] as Item[];
  expect(allTags(items)).toEqual([{ name: "Home", count: 1 }, { name: "Work", count: 2 }]);
  expect(favouritesFirst(items).map(i => i.id)).toEqual(["b", "a", "c"]);
  expect([typedTag("  #my,  bank "), typedTag(" , ")]).toEqual(["my bank", ""]);
  expect(tagTone("Work")).toBe(tagTone("work"));
  expect(new Set(["Work", "Home", "Bank", "Family", "Travel", "Games", "School", "Money"].map(tagTone)).size).toBeGreaterThan(3);
  expect(suggestTags([], [])).toContain("Work");
  expect(suggestTags(allTags(items), ["work"], "ho")).toEqual(["Home"]);
  expect([between(["a", "b", "c", "d"], "c", "a"), between(["a", "b"], "gone", "b"), between(["a"], "a", "gone")]).toEqual([["a", "b", "c"], ["b"], []]);
  expect(undoOf(items, { addTags: ["Work"] })).toEqual([[["c"], { removeTags: ["Work"] }]]);
  expect(undoOf(items, { favourite: true })).toEqual([[["a", "c"], { favourite: false }]]);
  expect([filterItems(items, "work", "all").length, filterItems(items, "#ho", "all").map(i => i.id), filterItems(items, "#b", "all").length]).toEqual([2, ["a"], 0]);
});

it("one press makes a favourite, which goes on top under its own name", async () => {
  await start();
  expect(host.querySelector(".item-group")).toBeNull();
  await press("Favourite Cat");
  expect(made("organise")).toEqual([[["i2"], { favourite: true }]]);
  expect(names()).toEqual(["Cat", "Ant", "Bee", "Dog"]);
  expect([...host.querySelectorAll(".item-group")].map(g => g.textContent)).toEqual(["Favourites", "Everything else"]);
  await click("Cat"); await press("Favourite");
  expect(names()).toEqual(["Ant", "Bee", "Cat", "Dog"]);
  mock.fail = "organise"; await press("Favourite Ant");
  expect(host.textContent).toContain("Could not change it");
});

it("tags an item, narrows the list to the tag, and renames or removes it everywhere", async () => {
  await start();
  expect(find("Tags")).toBeUndefined();
  await click("Bee"); await press("Add tag"); await press("Add tag Work");
  await enter(await type("New tag for this item", " side  job "));
  expect(made("organise").map(c => c[1])).toEqual([{ addTags: ["Work"] }, { addTags: ["side job"] }]);
  await press("Remove tag side job");
  await press("Close item details");
  await press("Tags"); await press("Work, 1");
  expect(names()).toEqual(["Bee"]);
  await press("Tag: Work. Choose another"); await press("Edit tags…");
  await press("Rename Work");
  await type("New name for Work", "Office"); await act(async () => { must(host.querySelector("form.tag-rename"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush();
  expect(made("renameTag")).toEqual([["Work", "Office"]]);
  await press("Remove the tag Office");
  expect(made("renameTag").length).toBe(1);
  await press("Remove tag");
  expect(made("renameTag")[1]).toEqual(["Office", null]);
  await press("Undo");
  expect(mock.items[1]?.tags).toEqual(["Office"]);
});

it("selects with the mouse and the keyboard, ranges too, and only what is in sight counts", async () => {
  await start();
  await click("Ant", { ctrlKey: true }); await click("Cat", { shiftKey: true });
  expect(picked()).toEqual(["Ant", "Bee", "Cat"]);
  expect(host.querySelector(".detail")).toBeNull();
  await click("Bee");
  expect(picked()).toEqual(["Ant", "Cat"]);
  await key("Cat", "Escape");
  expect([picked(), host.querySelector(".pick-bar")]).toEqual([[], null]);
  await key("Bee", "ArrowDown", { shiftKey: true });
  expect(picked()).toEqual(["Bee", "Cat"]);
  await key("Cat", "ArrowDown", { shiftKey: true }); await key("Dog", "ArrowUp", { shiftKey: true });
  expect(picked()).toEqual(["Bee", "Cat"]);
  await key("Bee", "a", { ctrlKey: true });
  expect(picked().length).toBe(4);
  const search = must(host.querySelector<HTMLInputElement>("input[type=search]"));
  await act(async () => { search.value = "dog"; search.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
  expect(host.querySelector(".pick-bar")?.textContent).toContain("1 selected");
  await key("Dog", "Escape"); await press("More"); await press("Select items"); await click("Dog");
  expect(picked()).toEqual(["Dog"]);
});

it("tags, favourites and deletes several with one question and Undo", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  mock.items[0] = { ...must(mock.items[0]), tags: ["Bank"], favourite: true };
  await start();
  await click("Ant", { ctrlKey: true }); await click("Bee", { ctrlKey: true });
  await press("Tag");
  expect(must(find("Bank")).getAttribute("aria-pressed")).toBe("mixed");
  await press("Bank");
  expect(host.textContent).toContain("“Bank” added to 2 items");
  await press("Undo");
  expect(mock.items.map(i => i.tags ?? [])).toEqual([["Bank"], [], [], []]);
  await press("Favourite");
  await press("Undo");
  expect(mock.items.map(i => !!i.favourite)).toEqual([true, false, false, false]);
  await press("Delete");
  expect(host.querySelector(".pick-bar")?.textContent).toContain("Delete 2 items?");
  await press("Delete 2 items");
  expect([names(), made("deleteMany")]).toEqual([["Cat", "Dog"], []]);
  await press("Undo");
  expect([names().length, picked()]).toEqual([4, ["Ant", "Bee"]]);
  await press("Delete"); await press("Delete 2 items");
  await act(async () => { vi.advanceTimersByTime(10_001); }); await flush();
  expect([made("deleteMany"), names()]).toEqual([[[["i0", "i1"]]], ["Cat", "Dog"]]);
});

it("deletes the rest of a selection when one of them was deleted somewhere else first", async () => {
  await start();
  await click("Ant", { ctrlKey: true }); await click("Bee", { ctrlKey: true }); await click("Cat", { ctrlKey: true });
  await press("Delete"); await press("Delete 3 items");
  mock.items = mock.items.filter(i => i.id !== "i1");
  await press("Delete now");
  expect(mock.items.map(i => i.name)).toEqual(["Dog"]);
  expect([names(), host.querySelector(".mini-banner")]).toEqual([["Dog"], null]);
});

it("changes and undoes the rest of a selection when one of them was deleted somewhere else, and says so of the only one", async () => {
  await start();
  await click("Ant", { ctrlKey: true }); await click("Bee", { ctrlKey: true }); await click("Cat", { ctrlKey: true });
  mock.items = mock.items.filter(i => i.id !== "i1");
  await press("Favourite");
  expect(mock.items.map(i => [i.name, !!i.favourite])).toEqual([["Ant", true], ["Cat", true], ["Dog", false]]);
  expect(names()).toEqual(["Ant", "Cat", "Dog"]);
  mock.items = mock.items.filter(i => i.id !== "i0");
  await press("Undo");
  expect(mock.items.map(i => [i.name, !!i.favourite])).toEqual([["Cat", false], ["Dog", false]]);
  expect([names(), host.querySelector(".mini-banner")]).toEqual([["Cat", "Dog"], null]);
  await key("Cat", "Escape");
  await click("Cat"); mock.items = mock.items.filter(i => i.id !== "i2");
  await press("Favourite");
  expect(host.querySelector(".mini-banner")?.textContent).toContain("deleted somewhere else");
  expect([names(), host.querySelector(".detail")]).toEqual([["Dog"], null]);
});
