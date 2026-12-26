// Collections, from the press to the stored rows: the page, a picture and selected words; choosing or naming a collection; Undo; the
// Collections page; and what is refused. A private tab's or an agent's page is never read or stored, and nothing hands collections out but the
// person's own press on "Compare in a table".
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const evalIn = vi.hoisted(() => vi.fn());
const capturePageRect = vi.hoisted(() => vi.fn());
const smallPicture = vi.hoisted(() => vi.fn());
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));
vi.mock("./pages", async (orig) => ({ ...(await orig<typeof import("./pages")>()), evalIn, capturePageRect }));
vi.mock("./smallPicture", () => ({ smallPicture }));

import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { boot, dispatch, tabs } from "./state";
import { owners, pages } from "./pages";
import { AGENT_REFUSED, collecting, collectPage, collectPicture, collectWords, PRIVATE_REFUSED } from "./collectCard";
import { addToCollection, collections, collectionsStatus, lastCollection, loadCollections, openedCollection } from "./collections";
import { COLLECTIONS_MAX, newCollection, PICTURES_TOTAL_MAX, PICTURE_SIZE_MAX, type Collection } from "./core/collections";
import { KV } from "./core/types";
import { openMenuGroup } from "./test-support/moreMenu";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
const originalUi = mini.ui;
let root: HTMLElement, toast: ReturnType<typeof vi.fn>, toastError: ReturnType<typeof vi.fn>, spy: { mockRestore(): void };
const commands = new Set<(c: { name: string; args?: unknown }) => void>();
const press = async (label: string) => { expect(toast.mock.calls.map((c) => c[1])).toContain(label); await act(async () => { for (const hear of [...commands]) hear({ name: "toast.action", args: { action: label } }); await wait(120); }); };
const words = () => toast.mock.calls.map((c) => String(c[0]));

const rows = async (prefix: string) => mini.kv.list(prefix);
const stored = async (): Promise<Collection[]> => Promise.all((await rows(KV.collection)).map(async (k) => need(await mini.kv.get<Collection>(k), k)));
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=option]")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), `“${label}”`);
const tap = (label: string) => act(async () => { const b = button(label); b.focus(); b.click(); await wait(90); });
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"].collect-dialog');
const field = () => need(sheet()?.querySelector<HTMLInputElement>(".cp input"), "the collection field");
const type = (v: string, el: HTMLInputElement | HTMLTextAreaElement = field()) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); await wait(10); });
const key = (k: string, el: Element = field(), more: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); await wait(90); });
// `act` draws when it ends, so what a drawing starts (an effect, a clean-up) needs a second one to be waited for.
const settle = () => act(async () => { await wait(60); });
const onto = async (fn: () => Promise<void>) => { await act(async () => { await fn(); await wait(60); }); await settle(); };
const seed = async (name: string, titles: string[] = [], id = `c_${name.toLowerCase()}1`) => {
  const c = { ...newCollection(id, name, Date.now() - 1000), cards: titles.map((t, i) => ({ id: `k_${name.toLowerCase()}${i}`, kind: "page" as const, url: `https://${name.toLowerCase()}.example/${i}`, title: t, addedAt: Date.now() - 1000 - i })) };
  await mini.kv.set(`${KV.collection}${id}`, c);
  await act(async () => { await loadCollections(); });
  return c;
};
const showPage = async () => { await act(async () => { await dispatch({ type: "open", id: "coll", url: "mini://collections", title: "Collections", now: Date.now() } as never); await wait(150); }); };
const board = () => need(root.querySelector<HTMLElement>('[data-testid="collections"]'), "the Collections page");
const cards = () => [...board().querySelectorAll(".co-card .co-name")].map((el) => el.textContent);

// The sheet and the page are loaded when they are first opened; the tests are not about how long that takes.
beforeAll(async () => { await import("./ui/CollectDialog"); await import("./ui/Collections"); });
beforeEach(async () => {
  evalIn.mockReset().mockResolvedValue(null); capturePageRect.mockReset().mockResolvedValue(null); smallPicture.mockReset().mockResolvedValue({ data: JPEG, w: 560, h: 420 });
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  for (const k of [...await rows(KV.collection), ...await rows(KV.collectionPicture), KV.collectionPrefs]) await mini.kv.delete(k);
  owners.value = {}; openedCollection.value = {}; collecting.value = null; lastCollection.value = undefined;
  toast = vi.fn(); toastError = vi.fn();
  const on = mini.on.bind(mini) as (ev: string, fn: (c: never) => void) => () => void;
  spy = vi.spyOn(mini, "on").mockImplementation(((ev: string, fn: (c: never) => void) => {
    if (ev !== "command") return on(ev, fn);
    commands.add(fn as never);
    return () => { commands.delete(fn as never); };
  }) as never);
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" ? toast : f === "toastError" ? toastError : Reflect.get(t, f)) }) });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await dispatch({ type: "open", id: "a", url: "https://oak.example/table", title: "Oak table", now: Date.now() } as never);
  await act(async () => { await loadCollections(); await wait(); });
  // Main opens the tab in its own way first; what it said about the page is then replaced for good.
  await act(async () => { await wait(120); });
  pages.value = { a: { wvId: "wv1", loading: false } } as never;
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; pages.value = {}; });

describe("adding the page in front", () => {
  it("asks for a name the first time, keeps the page with its picture, price and note, and takes it all back with Undo", async () => {
    evalIn.mockResolvedValue(JSON.stringify({ ok: true, url: "https://oak.example/table", picture: { data: JPEG }, price: { amount: 249, currency: "EUR" } }));
    await onto(() => collectPage("a"));
    expect(sheet()?.textContent).toContain("Oak table");
    expect(sheet()?.textContent).toContain("oak.example · €249");
    expect(document.activeElement).toBe(field());
    await type("Kitchen");
    await type("For the hall", need(sheet()?.querySelectorAll<HTMLInputElement>("input")[1]));
    await tap("Create and add");
    expect(sheet()).toBeNull();
    const [c] = await stored();
    expect(c).toMatchObject({ v: 1, name: "Kitchen", cards: [{ kind: "page", url: "https://oak.example/table", title: "Oak table", price: { amount: 249, currency: "EUR" }, note: "For the hall", pic: { w: 560, h: 420, size: JPEG.length } }] });
    expect(await mini.kv.get(`${KV.collectionPicture}${c?.cards[0]?.pic?.id}`)).toBe(JPEG);
    expect(words()).toEqual(["Added to “Kitchen”."]);
    await press("Undo adding");
    // The collection was made for this card, so it goes with it, and so does the picture.
    expect(await stored()).toEqual([]);
    expect(await rows(KV.collectionPicture)).toEqual([]);
  });

  it("offers the collection used last, so Enter is enough, and finds another one as it is typed", async () => {
    await seed("Trip"); await seed("Kitchen", ["Sink"]);
    await onto(() => collectPage("a"));
    expect(button("Kitchen, 1 card").getAttribute("aria-selected")).toBe("true");
    await type("tri");
    await key("Enter");
    expect((await stored()).find((c) => c.name === "Trip")?.cards.map((x) => x.title)).toEqual(["Oak table"]);
    expect(await mini.kv.get(KV.collectionPrefs)).toEqual({ v: 1, last: "c_trip1" });
    await dispatch({ type: "open", id: "b", url: "https://pan.example/", title: "Pan", now: Date.now() } as never);
    await onto(() => collectPage("b"));
    expect(button("Trip, 1 card").getAttribute("aria-selected")).toBe("true");
    await key("Enter");
    expect((await stored()).find((c) => c.name === "Trip")?.cards.map((x) => x.title)).toEqual(["Pan", "Oak table"]);
  });

  it("does not put the same page on a collection twice", async () => {
    await seed("Trip");
    await onto(() => collectPage("a")); await key("Enter");
    await onto(() => collectPage("a"));
    expect(sheet()?.textContent).toContain("This page is already in “Trip”.");
    expect((button("Add") as HTMLButtonElement).disabled).toBe(true);
    await key("Enter");
    expect((await stored())[0]?.cards).toHaveLength(1);
    // Another collection may have it too.
    await type("Gifts"); await key("Enter");
    expect((await stored()).map((c) => c.name).sort()).toEqual(["Gifts", "Trip"]);
  });

  it("cuts a picture of another host out of what the page shows, and keeps the card without one when the page cannot be read", async () => {
    evalIn.mockResolvedValue(JSON.stringify({ ok: true, url: "https://oak.example/table", picture: { rect: { x: 10, y: 20, w: 300, h: 200 } } }));
    capturePageRect.mockResolvedValue({ mediaType: "image/png", data: "iVBORw0K" });
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 100, top: 50, width: 800, height: 600, right: 900, bottom: 650, x: 100, y: 50, toJSON: () => ({}) });
    await onto(() => collectPage("a"));
    rect.mockRestore();
    expect(capturePageRect).toHaveBeenCalledExactlyOnceWith("a", { x: 110, y: 70, w: 300, h: 200 }, 960);
    expect(smallPicture).toHaveBeenCalledWith("data:image/png;base64,iVBORw0K");
    await tap("Cancel");
    expect(await stored()).toEqual([]);
    evalIn.mockRejectedValue(new Error("no")); capturePageRect.mockResolvedValue(null);
    await onto(() => collectPage("a")); await type("Bare"); await key("Enter");
    expect((await stored())[0]?.cards[0]).not.toHaveProperty("pic");
  });

  it("goes when another tab comes to the front", async () => {
    await onto(() => collectPage("a"));
    expect(sheet()).not.toBeNull();
    await act(async () => { await dispatch({ type: "open", id: "b", url: "https://pan.example/", title: "Pan", now: Date.now() } as never); await wait(); });
    await settle();
    expect(sheet()).toBeNull();
    expect(await stored()).toEqual([]);
  });

  it("uses nothing of a page that went to another address while it was looked at", async () => {
    evalIn.mockResolvedValue(JSON.stringify({ ok: true, url: "https://oak.example/other", picture: { data: JPEG }, price: { amount: 9, currency: "EUR" } }));
    await onto(() => collectPage("a")); await type("Trip"); await key("Enter");
    const [c] = await stored();
    expect(c?.cards[0]).toMatchObject({ url: "https://oak.example/table" });
    expect(c?.cards[0]).not.toHaveProperty("price");
    expect(c?.cards[0]).not.toHaveProperty("pic");
  });
});

describe("a picture and selected words", () => {
  it("offers the words selected on the page in place of the page, without its picture and price", async () => {
    evalIn.mockResolvedValue(JSON.stringify({ ok: true, url: "https://oak.example/table", words: "Oiled by hand", picture: { data: JPEG }, price: { amount: 249, currency: "EUR" } }));
    await onto(() => collectPage("a"));
    expect(document.activeElement).toBe(field());
    await tap("Selected words"); await type("Kitchen"); await tap("Create and add");
    const card = need((await stored())[0]?.cards[0]);
    expect(card).toMatchObject({ kind: "words", words: "Oiled by hand", url: "https://oak.example/table" });
    expect(card).not.toHaveProperty("price"); expect(card).not.toHaveProperty("pic");
    expect(await rows(KV.collectionPicture)).toEqual([]);
  });

  it("keeps the words as plain text with the page they are from", async () => {
    await onto(() => collectWords("a", "Solid <b>oak</b>\n\n\n\nby hand"));
    await type("Kitchen"); await key("Enter");
    expect((await stored())[0]?.cards[0]).toMatchObject({ kind: "words", words: "Solid <b>oak</b>\n\nby hand", url: "https://oak.example/table", title: "Oak table" });
    expect(evalIn).not.toHaveBeenCalled();
    await showPage(); await tap("Kitchen, 1 card");
    expect(board().querySelector(".co-words")?.textContent).toContain("Solid <b>oak</b>");
    expect(board().querySelector(".co-words b")).toBeNull();
  });

  it("keeps the picture that was pressed, and no card when it cannot be read", async () => {
    evalIn.mockResolvedValue(JSON.stringify({ ok: true, data: JPEG }));
    await onto(() => collectPicture("a", "https://oak.example/leg.jpg", { x: 5, y: 5 }));
    await type("Kitchen"); await key("Enter");
    expect((await stored())[0]?.cards[0]).toMatchObject({ kind: "picture", pic: { w: 560, h: 420 } });
    evalIn.mockResolvedValue(JSON.stringify({ ok: false, reason: "missing" }));
    await onto(() => collectPicture("a", "https://oak.example/leg.jpg", { x: 5, y: 5 }));
    expect(sheet()).toBeNull();
    expect(toastError).toHaveBeenCalledWith("The picture is no longer on the page.");
  });
});

describe("what is refused", () => {
  it("reads and stores nothing of a private tab or an agent's tab, and offers neither the row", async () => {
    await dispatch({ type: "open", id: "p", url: "https://secret.example/", title: "Secret", private: true, now: Date.now() } as never, { type: "open", id: "g", url: "https://agent.example/", title: "Agent", agent: true, now: Date.now() } as never);
    pages.value = { p: { wvId: "wv2" }, g: { wvId: "wv3" } } as never;
    for (const [id, line] of [["p", PRIVATE_REFUSED], ["g", AGENT_REFUSED]] as const) {
      await onto(() => collectPage(id)); await onto(() => collectWords(id, "words")); await onto(() => collectPicture(id, "https://x.example/a.png", { x: 1, y: 1 }));
      expect(words()).toEqual([line, line, line]);
      toast.mockClear();
    }
    expect(evalIn).not.toHaveBeenCalled(); expect(capturePageRect).not.toHaveBeenCalled();
    expect(collecting.value).toBeNull();
    expect(await rows(KV.collection)).toEqual([]);
  });

  it("says plainly when there are as many collections as Mini keeps", async () => {
    for (let n = 0; n < COLLECTIONS_MAX; n++) await mini.kv.set(`${KV.collection}c_full${n}`, newCollection(`c_full${n}`, `Full ${n}`, 5));
    await act(async () => { await loadCollections(); });
    await onto(() => collectPage("a")); await type("One more"); await key("Enter");
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain(`You have ${COLLECTIONS_MAX} collections`);
    expect(await rows(KV.collection)).toHaveLength(COLLECTIONS_MAX);
  });

  it("keeps the card without its picture once the pictures are full, and says so", async () => {
    const c = newCollection("c_big1", "Big", 5), n = Math.ceil(PICTURES_TOTAL_MAX / PICTURE_SIZE_MAX);
    for (let b = 0; b * 300 < n; b++) await mini.kv.set(`${KV.collection}c_big${b}`, { ...c, id: `c_big${b}`, name: `Big ${b}`, cards: Array.from({ length: Math.min(300, n - b * 300) }, (_, i) => ({ id: `k_b${b}i${i}x`, kind: "picture", url: "https://a.example/", title: "", addedAt: 5, pic: { id: `p_b${b}i${i}x`, w: 1, h: 1, size: PICTURE_SIZE_MAX } })) });
    await act(async () => { await loadCollections(); });
    const done = await addToCollection({ kind: "picture", url: "https://a.example/", title: "New" }, { name: "Small" }, { data: JPEG, w: 5, h: 5 });
    expect(done.noPicture).toBe(true);
    expect(done.card).not.toHaveProperty("pic");
  });

  it("leaves a collection a newer Mini wrote as it is, and says it is there", async () => {
    const newer = { v: 2, id: "c_newer1", name: "Newer", things: [] };
    await mini.kv.set(`${KV.collection}c_newer1`, newer);
    await seed("Trip");
    await showPage();
    expect(board().textContent).toContain("One collection was saved by a newer Mini");
    expect(await mini.kv.get(`${KV.collection}c_newer1`)).toEqual(newer);
  });

  it("is told to no agent, widget or other app", () => {
    const manifest = readFileSync("manifest.json", "utf8");
    expect(manifest).not.toMatch(/browser\.collection/i);
    expect(readFileSync("src/worker.ts", "utf8")).not.toMatch(/collections?\/|core\/collections|KV\.collection/);
    for (const f of ["agentActions.ts", "agentStorage.ts", "widgets.ts", "bookmarksRead.ts"]) expect(readFileSync(`src/${f}`, "utf8")).not.toMatch(/collections"|KV\.collection/);
  });
});

describe("the Collections page", () => {
  it("says what it is for when it is empty, and makes and opens a collection", async () => {
    await showPage();
    expect(board().textContent).toContain("Keep things that belong together");
    expect(board().querySelector("input, select")).toBeNull();
    await tap("New collection");
    await type("Presents", need(document.querySelector<HTMLInputElement>('[role="dialog"] input')));
    await tap("Create");
    expect(board().querySelector("h1")?.textContent).toBe("Presents");
    expect(board().textContent).toContain("No cards yet");
    await tap("All collections");
    expect(button("Presents, No cards yet")).toBeTruthy();
  });

  it("removes a card and brings it back to its place with its picture", async () => {
    await seed("Trip", ["One", "Two", "Three"]);
    const id = "c_trip1", c = need((await stored())[0]);
    c.cards[1] = { ...need(c.cards[1]), pic: { id: "p_two1", w: 5, h: 5, size: JPEG.length } };
    await mini.kv.set(`${KV.collection}${id}`, c); await mini.kv.set(`${KV.collectionPicture}p_two1`, JPEG);
    await act(async () => { await loadCollections(); });
    await showPage(); await tap("Trip, 3 cards");
    await tap("More for Two"); await tap("Remove");
    expect(cards()).toEqual(["One", "Three"]);
    expect(await rows(KV.collectionPicture)).toEqual([]);
    expect(board().querySelector(".co-line")?.textContent).toContain("Removed “Two”.");
    await tap("Undo");
    expect(cards()).toEqual(["One", "Two", "Three"]);
    expect(await mini.kv.get(`${KV.collectionPicture}p_two1`)).toBe(JPEG);
  });

  it("moves a card with the keyboard in the person's own order only, and keeps the keyboard on it", async () => {
    await seed("Trip", ["One", "Two", "Three"]);
    await showPage(); await tap("Trip, 3 cards");
    const card = (t: string) => need([...board().querySelectorAll<HTMLElement>(".co-card .co-open")].find((b) => b.textContent?.includes(t)), t);
    card("One").focus();
    await key("ArrowRight", card("One"), { altKey: true });
    expect(cards()).toEqual(["Two", "One", "Three"]);
    expect(document.activeElement).toBe(card("One"));
    expect(board().querySelector('.co-moved[role="status"]')?.textContent).toBe("“One” is now 2 of 3.");
    const order = need(board().querySelector("select"));
    await act(async () => { order.value = "newest"; order.dispatchEvent(new Event("change", { bubbles: true })); await wait(90); });
    expect(cards()).toEqual(["One", "Two", "Three"]);
    await key("ArrowRight", card("One"), { altKey: true });
    expect((await stored())[0]).toMatchObject({ order: "newest", cards: [{ title: "Two" }, { title: "One" }, { title: "Three" }] });
    expect(board().querySelector('[draggable="true"]')).toBeNull();
  });

  it("writes a note in place: Enter keeps it, Escape does not", async () => {
    await seed("Trip", ["One"]);
    await showPage(); await tap("Trip, 1 card");
    const note = () => need(board().querySelector("textarea"));
    await tap("Add a note to One"); await type("Near the station", note()); await key("Enter", note());
    expect((await stored())[0]?.cards[0]?.note).toBe("Near the station");
    await tap("Your note: Near the station. Change it"); await type("No", note()); await key("Escape", note());
    expect(board().querySelector(".co-note")?.textContent).toBe("Near the station");
    expect((await stored())[0]?.cards[0]?.note).toBe("Near the station");
  });

  it("moves a card to another collection and back", async () => {
    await seed("Kitchen"); await seed("Trip", ["One", "Two"]);
    await showPage(); await tap("Trip, 2 cards");
    await tap("More for One"); await tap("Move to collection…");
    expect(button("Kitchen, No cards yet").getAttribute("aria-selected")).toBe("true");
    await tap("Move");
    expect(cards()).toEqual(["Two"]);
    expect((await stored()).find((c) => c.name === "Kitchen")?.cards.map((x) => x.title)).toEqual(["One"]);
    await tap("Undo");
    expect(cards()).toEqual(["One", "Two"]);
    expect((await stored()).find((c) => c.name === "Kitchen")?.cards).toEqual([]);
  });

  it("opens the pages in a group and opens one card as a tab", async () => {
    await seed("Trip", ["One", "Two"]);
    await showPage(); await tap("Trip, 2 cards");
    await tap("Open all in a group");
    const g = need(tabs.peek().groups.find((x) => x.name === "Trip"));
    expect(tabs.peek().tabs.filter((t) => t.group === g.id).map((t) => t.url)).toEqual(["https://trip.example/0", "https://trip.example/1"]);
    await act(async () => { need(board().querySelector<HTMLElement>(".co-card .co-open")).click(); await wait(120); });
    expect(tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId)?.url).toBe("https://trip.example/0");
  });

  it("deletes a collection with an Undo, and clears its rows once the Undo has gone", async () => {
    await seed("Trip", ["One"]); await seed("Kitchen");
    await showPage();
    await tap("More for Trip"); await tap("Delete collection");
    expect(collections.value.map((c) => c.name)).toEqual(["Kitchen"]);
    await tap("Undo");
    expect(collections.value.map((c) => c.name).sort()).toEqual(["Kitchen", "Trip"]);
    await tap("More for Trip"); await tap("Delete collection");
    expect(await rows(KV.collection)).toHaveLength(2);
    await act(async () => { await dispatch({ type: "activate", id: "a", now: Date.now() } as never); await wait(60); });
    await settle();
    expect(await rows(KV.collection)).toEqual([`${KV.collection}c_kitchen1`]);
  });

  it("searches when there are many, inside a collection and across them", async () => {
    await seed("Trip", Array.from({ length: 9 }, (_, n) => `Stop ${n}`));
    for (let n = 0; n < 8; n++) await seed(`Other${n}`);
    await showPage();
    await type("stop 3", need(board().querySelector<HTMLInputElement>('[aria-label="Search collections"]')));
    expect([...board().querySelectorAll(".co-tile .co-name")].map((e) => e.textContent)).toEqual(["Trip"]);
    await tap("Trip, 1 matching card");
    await type("stop 4", need(board().querySelector<HTMLInputElement>('[aria-label="Search this collection"]')));
    expect(cards()).toEqual(["Stop 4"]);
  });

  it("is reached from More, as is the row that adds the page", async () => {
    await act(async () => { need(root.querySelector<HTMLElement>('.br-bar button[aria-label="More"]')).click(); await wait(); });
    const menu = () => [...document.querySelectorAll<HTMLElement>('[aria-label="More"] [role="menuitem"]')].map((e) => e.querySelector(".t")?.textContent);
    expect(menu()).not.toContain("Collections");
    await tap("More…");
    await openMenuGroup("Save from this page");
    expect(menu()).toContain("Add to collection…");
    await openMenuGroup("Your lists");
    await tap("Collections");
    expect(tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId)?.url).toBe("mini://collections");
    expect(collectionsStatus.value).toBe("ready");
  });
});

describe("a table of its pages (labs, in Notes)", () => {
  const openView = vi.fn();
  const withNotes = async (answer: unknown) => {
    openView.mockClear();
    const shown = mini.ui;
    Object.defineProperty(mini, "ui", { value: new Proxy(shown, { get: (t, f) => (f === "openView" ? openView : Reflect.get(t, f)) }) });
    const call = vi.spyOn(mini, "call").mockResolvedValue(answer as never);
    await seed("Trip", ["Hotel", "Train"]); await seed("Solo", ["One"]); await showPage();
    return call;
  };
  it("is offered for two pages or more where Notes makes them, and hands over their addresses and titles", async () => {
    const call = await withNotes({ keys: [], tables: [] });
    await tap("Trip, 2 cards"); await settle(); await tap("More for Trip"); await tap("Compare in a table");
    expect(call).toHaveBeenCalledWith("notes.beside.find.v1", {});
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "beside", slot: "pane", params: { table: { at: expect.any(Number), start: { pick: false, sources: [{ kind: "page", url: "https://trip.example/0", title: "Hotel" }, { kind: "page", url: "https://trip.example/1", title: "Train" }] } } } });
    call.mockRestore();
  });
  it("is not there while the switch is off, nor for one page", async () => {
    const call = await withNotes({ keys: [] });
    await tap("Trip, 2 cards"); await settle(); await tap("More for Trip");
    expect(document.body.textContent).toContain("Copy as text with links");
    expect(document.body.textContent).not.toContain("Compare in a table");
    call.mockClear().mockResolvedValue({ keys: [], tables: [] } as never);
    await tap("All collections"); await tap("Solo, 1 card"); await settle(); await tap("More for Solo");
    expect(document.body.textContent).not.toContain("Compare in a table");
    expect(call).not.toHaveBeenCalledWith("notes.beside.find.v1", expect.anything());
    call.mockRestore();
  });
});
