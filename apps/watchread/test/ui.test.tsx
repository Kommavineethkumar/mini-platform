// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], linkable: [] as unknown[], showLinked: 0, open: undefined as ((key: string) => void) | undefined, setTitle: vi.fn(), send: vi.fn(async (_: unknown) => ({ ok: true })), view: { params: {} as Record<string, unknown> } }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.watchread" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, intents: { send: (i: unknown) => shell.send(i) }, typed: () => ({ call }), call,
    onViewParams: (fn: Listener) => { fn(shell.view.params); const set = shell.listeners.get("params") ?? new Set(); shell.listeners.set("params", set.add(fn)); return () => set.delete(fn); },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, showLinked: () => { shell.showLinked++; }, onOpen: (fn: (key: string) => void) => { shell.open = fn; return () => { shell.open = undefined; }; } },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";
import { bringIn } from "../src/api";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const send = async (name: string, v: unknown) => { await act(async () => { for (const fn of shell.listeners.get(name) ?? []) fn(v); }); await settle(80); };
const run = <T = unknown>(action: string, input: unknown) => { host.clock.advance(5); return host.run<T>(worker, action, input); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const top = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? null;
const buttons = (at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string, at: ParentNode = document): HTMLElement {
  const all = buttons(at), hit = all.find((b) => nameOf(b) === name) ?? all.find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string, at?: ParentNode) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(); };
const choose = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name)?.click(); }); await settle(); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea,select")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) {
  const el = field(label);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  return el;
}
const key = async (el: Element | null, k: string) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const BOX = "What do you want to watch or read";
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const section = (heading: string) => [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === heading);
const rows = (heading: string) => [...(section(heading)?.querySelectorAll("li") ?? [])].map((li) => (li.querySelector(".mini-lr-title, .wr-now-name")?.textContent ?? ""));
/** What stands beside a title: under it in a row, and as a cover's own words once it is under way. */
const line = (name: string) => {
  const li = [...root.querySelectorAll("li")].find((x) => x.querySelector(".mini-lr-title, .wr-now-name")?.textContent === name), cover = li?.querySelector(".wr-now-open");
  return cover ? cover.getAttribute("aria-label")?.slice(name.length + 2) : li?.querySelector(".mini-lr-sub")?.textContent?.replace(/\u00a0/g, " ").replaceAll(" · , ", " · ");
};
async function mount(params = {}) { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const seed = (lines: string) => run("watchread.add.v1", { text: lines });
const idOf = async (name: string) => (await run<{ titles: { id: string; name: string }[] }>("watchread.list.v1", { limit: 5000 })).titles.find((t) => t.name === name)?.id ?? "";

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 20) });
  restore = host.clock.install();
  shell.call = (action, input) => run(action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.linkable.length = 0; shell.showLinked = 0; shell.setTitle.mockClear(); wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("first run", () => {
  it("has the box open; a line and Enter are enough, and it can be taken back", async () => {
    await mount(); await settle(20);
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1); expect(document.activeElement).toBe(field(BOX));
    await press("Add title"); expect(text()).toContain("Write down a title first");
    await key(await type(BOX, "Dune book from Ravi"), "Enter");
    expect(rows("To watch or read")).toEqual(["Dune"]); expect(line("Dune")).toBe("Book · from Ravi"); expect(text()).toContain("Added: Dune");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Watch and read", "1 to watch or read");
    // One title has nothing to choose from, nothing to search and no second list.
    expect(root.querySelector(".wr-filters, .mini-seg")).toBeNull(); expect(text()).not.toContain("Pick one for me");
    await press("Undo"); expect(text()).toContain("What should you watch or read next?");
  });
  it("shows what was understood of an example, and every part can be changed before it is added", async () => {
    await mount();
    await press("The Bear series on Disney+");
    expect([field("Title").value, field("Where to find it").value, document.querySelector('[role="radio"][aria-checked="true"]')?.textContent]).toEqual(["The Bear", "Disney+", "Series"]);
    await type("Title", "The Beer"); await choose("Film"); await type("Who told you", "Tom"); await type("Year", "2022"); await press("Add title");
    expect(line("The Beer")).toBe("Film · 2022 · Disney+ · from Tom");
  });
});

describe("adding", () => {
  it("takes a title from a link that holds it, asks for one from a link that does not, and names the maker in the list", async () => {
    await seed("Heat film"); await mount(); await press("Add title");
    await key(await type(BOX, "https://www.goodreads.com/book/show/50202953-piranesi"), "Enter");
    expect(line("Piranesi")).toBe("Book");
    await press("Add title");
    const imdb = "https://www.imdb.com/title/tt1375666/", box = await type(BOX, imdb);
    expect(top()?.textContent).toContain("This link does not say what it goes to."); expect(field("Title").value).toBe(""); expect(field("Notes").value).toBe(imdb);
    await key(box, "Enter"); expect(top()?.textContent).toContain("Give the title"); expect(document.activeElement).toBe(field("Title"));
    await type("Title", "Inception"); await key(field("Title"), "Enter");
    expect(top()).toBeNull(); expect(rows("To watch or read")).toEqual(["Inception", "Piranesi", "Heat"]);
    await seed("Emma by Jane Austen"); await act(async () => { render(null, root); }); await mount();
    expect(line("Emma")).toBe("Book · by Jane Austen");
  });
  it("takes a pasted list at once: each kind can be changed, and what is here already stays out", async () => {
    await seed("Heat film"); await mount(); await press("Add title");
    const box = await type(BOX, "Heat\nTampopo, 1985\nStoner book from Ana\ntampopo");
    expect([...document.querySelectorAll(".wr-line")].map((l) => [l.querySelector("b")?.textContent, l.querySelector(".muted")?.textContent])).toEqual([["Heat", "Already here: To watch or read"], ["Tampopo", "1985"], ["Stoner", "from Ana"], ["Tampopo", "Twice in what you pasted"]]);
    await key(box, "Enter"); expect(top()).not.toBeNull();
    await type("Kind of Tampopo", "series"); await press("Add 2 titles");
    expect(rows("To watch or read")).toEqual(["Tampopo", "Stoner", "Heat"]); expect(line("Tampopo")).toBe("Series · 1985");
    await press("Undo"); expect(rows("To watch or read")).toEqual(["Heat"]); expect(text()).toContain("2 titles taken back.");
  });
  it("adds a pasted list with Ctrl and Enter", async () => {
    await seed("Heat film"); await mount(); await press("Add title");
    const box = await type(BOX, "Tampopo, 1985\nStoner book");
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); }); await settle();
    expect(top()).toBeNull(); expect(rows("To watch or read")).toEqual(["Tampopo", "Stoner", "Heat"]);
  });
  it("says where a title already is, and lets another one of that name in", async () => {
    await seed("Dune, film, 2021"); await mount(); await press("Add title");
    await key(await type(BOX, "dune film"), "Enter");
    expect(top()?.textContent).toContain("Dune is already here: To watch or read."); expect(button("Add title", top() ?? document).hasAttribute("disabled")).toBe(true);
    await type("Year", "1984"); await key(field("Year"), "Enter");
    expect(top()).toBeNull(); expect(rows("To watch or read")).toEqual(["Dune", "Dune"]);
  });
  it("keeps what was typed when it could not be added, and asks before it is lost", async () => {
    await seed("Heat film"); await mount(); await press("Add title"); await type(BOX, "Emma book");
    const { call } = shell; shell.call = (a, i) => (a === "watchread.add.v1" ? Promise.reject(new Error("The disk is full.")) : call(a, i));
    await press("Add title", top() ?? document);
    expect(top()?.textContent).toContain("The disk is full."); expect(field(BOX).value).toBe("Emma book");
    await key(field(BOX), "Escape"); expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
  });
});

describe("from one list to the next", () => {
  it("starts, moves on by one press, finishes, and each is taken back", async () => {
    await seed("The Bear series on Disney+\nHeat film"); await mount();
    await press("Start The Bear"); expect(rows("Under way")).toEqual(["The Bear"]); expect(line("The Bear")).toBe("Season 1, episode 1 · Disney+");
    await press("Next episode of The Bear"); expect(line("The Bear")).toBe("Season 1, episode 2 · Disney+"); expect(text()).toContain("Season 1, episode 2: The Bear");
    await press("Undo"); expect(line("The Bear")).toBe("Season 1, episode 1 · Disney+");
    await press("Start Heat"); await press("Heat is finished"); expect(rows("Under way")).toEqual(["The Bear"]);
    // How it was is asked once, and only for whoever wants to say.
    await press("How was it?"); await press("Loved it"); expect(button("Loved it").getAttribute("aria-pressed")).toBe("true"); await press("Close");
    await press("Finished"); expect(root.querySelector(".wr-sum")?.textContent).toBe("1 film in 2026"); expect(line("Heat")).toBe("Film · today · Loved it");
  });
  it("keeps the page that is typed, by Enter and when the page is closed", async () => {
    await seed("Dune book"); await run("watchread.move.v1", { name: "dune", to: "underway" }); await mount();
    await press("Dune"); expect(field("Chapter").value).toBe("1");
    await choose("Page"); await type("Last page", "412"); await key(await type("Page", "143"), "Enter");
    expect(line("Dune")).toBe("Page 143 of 412, 269 pages left"); expect(top()?.textContent).toContain("Page 143 of 412");
    await act(async () => { button("Increase", top() ?? document).click(); }); await press("Close"); expect(line("Dune")).toBe("Page 144 of 412, 268 pages left");
    await press("Set the page of Dune"); await type("Notes", "Slow start"); await press("Close"); expect(host.kv.get(`u:${await idOf("Dune")}`)).toMatchObject({ notes: "Slow start", page: 144 });
  });
  it("stops halfway and starts again without a word about it", async () => {
    await seed("Ulysses book"); await run("watchread.move.v1", { name: "ulysses", to: "underway" }); await mount();
    await press("Ulysses"); await press("More for Ulysses"); await press("Stop halfway");
    expect(top()?.textContent).toContain("Stopped halfway today, at chapter 1"); await press("Go on with it"); expect(top()?.textContent).toContain("Chapter 1");
  });
});

describe("choosing", () => {
  const LIST = "Heat, film, evening, Netflix, from Ana\nTampopo, film, MUBI\nDune book from Ana\nThe Bear series\nInside, film, short\nEmma book\nStoner book\nCirce book";
  it("narrows by kind, length, place and person, and one press shows everything again", async () => {
    await seed(LIST); await mount();
    expect(buttons(root.querySelector(".mini-chips") ?? root).map((b) => b.textContent)).toEqual(["Films3", "Series1", "Books4"]);
    await press("Films"); expect(rows("To watch or read")).toEqual(["Heat", "Tampopo", "Inside"]);
    await type("Who told you", "Ana"); expect(rows("To watch or read")).toEqual(["Heat"]); await press("Films"); expect(rows("To watch or read")).toEqual(["Heat", "Dune"]);
    await type("How long it takes", "short"); expect(text()).toContain("Nothing here fits"); await press("Show everything"); expect(rows("To watch or read")).toHaveLength(8);
  });
  it("offers to add what a search did not find, already typed, and shows the whole list with it", async () => {
    await seed(LIST); await mount();
    await press("Books"); await type("Search your titles", "Past Lives film"); expect(text()).toContain("Nothing here fits");
    await press("Add “Past Lives film”"); expect(field(BOX).value).toBe("Past Lives film"); expect(field("Title").value).toBe("Past Lives");
    await press("Add title", top() ?? undefined);
    expect(field("Search your titles").value).toBe(""); expect(rows("To watch or read")).toHaveLength(9); expect(line("Past Lives")).toBe("Film");
    // One that is here, behind the kind that was chosen, is not offered as new.
    await press("Books"); await type("Search your titles", "Heat"); expect(text()).toContain("Nothing here fits"); expect(buttons().some((b) => nameOf(b).startsWith("Add “"))).toBe(false); await press("Show everything");
    // Chosen by kind and length alone there is nothing to add.
    await type("How long it takes", "short"); await press("Books"); expect(text()).toContain("Nothing here fits"); expect(buttons().some((b) => nameOf(b).startsWith("Add “"))).toBe(false);
  });
  it("picks one of those that are shown, then others, none twice until all were seen", async () => {
    await seed(LIST); await mount(); await press("Films"); await press("Pick one for me"); expect(document.activeElement?.textContent).toBe("Another");
    const picked = () => root.querySelector(".wr-picked .wr-state")?.textContent ?? "", seen = [picked()];
    for (let i = 0; i < 2; i++) { await press("Another"); seen.push(picked()); }
    expect([...seen].sort()).toEqual(["Heat", "Inside", "Tampopo"]);
    await press("Another"); expect(picked()).not.toBe(seen[2]);
    const last = picked(); await press("Start", root.querySelector(".wr-picked") ?? root); expect(rows("Under way")).toEqual([last]); expect(root.querySelector(".wr-picked")).toBeNull();
  });
  it("finds one among hundreds, and says when it is in the other list", async () => {
    for (let i = 0; i < 500; i++) host.kv.set(`w:t${i}`, { v: 1, id: `t${i}`, name: `Film ${i}`, kind: "film", added: "2025-01-01" });
    await seed("Amélie film"); await run("watchread.move.v1", { name: "amelie", to: "finished", on: "2024-05-05" }); await mount();
    expect(rows("To watch or read").length).toBeLessThan(500);
    await type("Search your titles", "film 499"); expect(rows("To watch or read")).toEqual(["Film 499"]);
    await type("Search your titles", "amelie"); expect(text()).toContain("1 title fits under “Finished”."); await press("Show it"); expect(rows("2024")).toEqual(["Amélie"]);
  });
});

describe("changing and deleting", () => {
  it("edits, and gives the change back", async () => {
    await seed("Dune book from Ravi"); await mount(); await press("Dune"); await press("More for Dune"); await press("Edit");
    expect(field("Who told you").value).toBe("Ravi"); await type("Title", ""); await press("Save changes"); expect(top()?.textContent).toContain("Give the title"); expect(document.activeElement).toBe(field("Title"));
    // Again, and it is brought back again.
    await press("Save changes"); expect(document.activeElement).toBe(field("Title"));
    await type("Title", "Dune Messiah"); await key(await type("Year", "1969"), "Enter"); expect(line("Dune Messiah")).toBe("Book · 1969 · from Ravi");
    await press("Undo"); expect(line("Dune")).toBe("Book · from Ravi");
  });
  it("saves only what was changed in the form, and leaves what the Agent or another window changed meanwhile", async () => {
    await seed("Dune book from Ravi"); const id = await idOf("Dune"); await mount(); await press("Dune"); await press("More for Dune"); await press("Edit");
    await type("Who made it", "Frank Herbert");
    await run("watchread.update.v1", { id, lists: ["Book club"], where: "Library", year: 1965 }); await send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "w:x" });
    await press("Save changes");
    expect((await run<{ titles: unknown[] }>("watchread.list.v1", {})).titles[0]).toMatchObject({ name: "Dune", by: "Frank Herbert", from: "Ravi", lists: ["Book club"], where: "Library", year: 1965 });
  });
  it("still says when it would be finished before it was started", async () => {
    await seed("Dune book"); await run("watchread.move.v1", { name: "dune", to: "underway", on: "2026-12-10" }); await run("watchread.move.v1", { name: "dune", to: "finished", on: "2026-12-20" });
    await mount(); await press("Finished"); await press("Dune"); await press("More for Dune"); await press("Edit"); await type("Finished on", "2026-12-01"); await press("Save changes");
    expect(top()?.textContent).toContain("It cannot be finished before the day you started");
  });
  it("deletes, the keyboard goes to the next row, and it can come back later too", async () => {
    await seed("Heat film\nDune book\nEmma book"); await mount();
    await press("Dune"); await press("More for Dune"); await press("Delete"); await settle(30);
    expect(rows("To watch or read")).toEqual(["Heat", "Emma"]); expect(document.activeElement?.closest("li")?.textContent).toContain("Emma");
    await press("Undo"); expect(rows("To watch or read")).toEqual(["Heat", "Dune", "Emma"]);
    await run("watchread.delete.v1", { name: "dune" }); await send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "w:x" });
    await press("More"); await press("Deleted titles"); await press("Bring back Dune"); expect(top()?.textContent).toContain("Nothing left to bring back."); expect(rows("To watch or read")).toHaveLength(3);
  });
});

describe("files", () => {
  const file = async (name: string, content: string) => { const el = document.querySelector<HTMLInputElement>('input[type="file"]'); await act(async () => { Object.defineProperty(el, "files", { value: [new File([content], name)], configurable: true }); el?.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(20); };
  it("brings in a list after showing it, says which rows it could not read, and takes it back later", async () => {
    await seed("Dune book"); await mount(); await press("More"); await press("Import a list");
    await file("notes.txt", "hello\nworld"); expect(top()?.textContent).toContain("no column named Title or Name"); expect(text()).not.toContain("Add 0");
    await file("goodreads.csv", "Title,Author,Exclusive Shelf,Date Read,My Rating\nDune,Frank Herbert,read,2020/01/01,5\nCirce,Madeline Miller,read,2024/02/11,4\n,Nobody,read,,\nEmma,Jane Austen,to-read,,0");
    expect([...document.querySelectorAll(".wr-sample tbody tr")].map((r) => [...r.children].map((c) => c.textContent))).toEqual([["Circe", "Book", "Finished 11 Feb 2024"], ["Emma", "Book", "To watch or read"]]);
    expect(top()?.textContent).toContain("1 title is already here, so it is not added again."); expect(top()?.textContent).toContain("1 row could not be read"); expect(top()?.textContent).toContain("Row 4");
    await press("Add 2 titles"); expect(rows("To watch or read")).toEqual(["Emma", "Dune"]); expect(text()).toContain("Added 2 titles from goodreads.csv.");
    await press("More"); await press("Import a list"); expect(top()?.textContent).toContain("Last time: 2 titles from goodreads.csv, today."); await press("Take them back"); expect(rows("To watch or read")).toEqual(["Dune"]);
  });
  it("marks what is here as finished when the file has it so, only when asked, and takes all of it back", async () => {
    await seed("Dune book\nCirce book\nHeat film"); await run("watchread.move.v1", { name: "Circe", to: "underway" }); await mount(); await press("More"); await press("Import a list");
    const titles = async () => (await run<{ titles: Record<string, unknown>[] }>("watchread.list.v1", {})).titles.map((t) => [t.name, t.state, t.ended, t.verdict, t.began]).sort(), was = await titles();
    await file("goodreads.csv", "Title,Author,Exclusive Shelf,Date Read,My Rating\nDune,Frank Herbert,read,2024/02/29,5\nCirce,Madeline Miller,read,,3\nEmma,Jane Austen,to-read,,0");
    const box = [...document.querySelectorAll<HTMLInputElement>("label.mini-check input")].find((i) => i.closest("label")?.textContent?.startsWith("Mark 2 titles here as finished"));
    expect(box?.checked).toBe(false); await act(async () => { box?.click(); }); await settle();
    await press("Add 1 title"); expect(text()).toContain("Added 1 title from goodreads.csv. Marked 2 titles as finished.");
    expect((await titles()).filter(([, state]) => state === "finished")).toEqual([["Circe", "finished", undefined, "fine", expect.any(String)], ["Dune", "finished", "2024-02-29", "loved", undefined]]);
    await press("Undo"); expect(await titles()).toEqual(was);
  });
  it("asks which number is the day only when nothing in the file says it", async () => {
    await seed("Dune book"); await mount(); await press("More"); await press("Import a list");
    const ended = () => document.querySelector(".wr-sample tbody tr")?.lastElementChild?.textContent;
    await file("films.csv", "Title,Kind,Date watched\nHeat,film,3/12/2024"); expect(top()?.textContent).toContain("Dates in this file"); await press("Day first"); expect(ended()).toMatch(/3 Dec|Dec 3/); expect(top()?.textContent).toMatch(/3\/12\/2024 is read as (3 December|December 3)/);
    await press("Month first"); expect(ended()).toMatch(/12 Mar|Mar 12/); expect(top()?.textContent).toMatch(/3\/12\/2024 is read as (12 March|March 12)/);
    await file("films.csv", "Title,Kind,Date watched\nHeat,film,3/12/2024\nTampopo,film,3/25/2024"); expect(ended()).toMatch(/12 Mar|Mar 12/); expect(top()?.textContent).not.toContain("Dates in this file");
  });
  it("puts what a file has up next behind what is up next here, in the file's order", async () => {
    await run("watchread.add.v1", { name: "Mine", kind: "film" }); await run("watchread.upnext.v1", { name: "Mine", to: "last" }); host.clock.advance(1000);
    await bringIn("old.csv", [{ name: "Second", kind: "film", next: 2 }, { name: "None", kind: "film" }, { name: "First", kind: "film", next: 1 }]);
    await mount(); expect(rows("Up next")).toEqual(["Mine", "First", "Second"]);
  });
  it("saves all that was kept with the list, however much, and brings it back in parts that Mini takes", async () => {
    await seed("Dune book\nHeat film");
    for (let i = 0; i < 320; i++) await run("watchread.thoughts.add.v1", { name: ["Dune", "Heat", "Emma"][Math.floor(i / 140)], text: `Thought ${i} ${"x".repeat(200)}` }).catch(async () => { await seed("Emma book"); await run("watchread.thoughts.add.v1", { name: "Emma", text: `Thought ${i} ${"x".repeat(200)}` }); });
    let saved: Blob | undefined; vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { saved = b; return "blob:x"; }, revokeObjectURL: () => {} }));
    await mount(); await press("More"); await press("Export your list"); await press("Save as a spreadsheet file"); await settle(80);
    const file = await (saved as Blob).text();
    expect([...file.matchAll(/^Thought (\d+) /gm)]).toHaveLength(320);
    const parts: number[] = [], call = shell.call; shell.call = (a, i) => { if (a === "watchread.import.v1") parts.push(JSON.stringify(i).length); return call(a, i); };
    const big = Array.from({ length: 6 }, (_, i) => ({ name: `Book ${i}`, kind: "book" as const, thoughts: Array.from({ length: 150 }, () => ({ text: "é".repeat(1000), on: "2026-12-01" })) }));
    expect((await bringIn("old.csv", big)).added).toBe(6);
    expect(parts).toHaveLength(2); expect((await run<{ titles: { name: string }[] }>("watchread.list.v1", { query: "Book" })).titles.map((t) => t.name).filter((n) => n.startsWith("Book "))).toEqual(big.map((b) => b.name));
    shell.call = call;
  });
  it("copies the list as text", async () => {
    await seed("Dune book from Ravi"); await mount(); await press("More"); await press("Export your list");
    const writeText = vi.fn(async (_t: string) => {}); vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await press("Copy as text"); expect(writeText).toHaveBeenCalledWith("To watch or read\nDune, book, from Ravi"); expect(top()?.textContent).toContain("Copied");
  });
});

describe("staying true", () => {
  it("shows what changed elsewhere without losing what is typed", async () => {
    await seed("Dune book"); await mount(); await press("Add title"); await type(BOX, "Emma book");
    await seed("Heat film"); await send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "w:x" });
    expect(rows("To watch or read")).toEqual(["Heat", "Dune"]); expect(field(BOX).value).toBe("Emma book"); expect(field("Title").value).toBe("Emma");
    await send("storage.changed", { appId: "dev.mini.notes", workspace: "local:ws_1", key: "x" });
  });
  it("turns to the new day while it is open", async () => {
    await seed("Heat film"); await run("watchread.move.v1", { name: "heat", to: "finished" }); await mount({}); await press("Finished"); expect(line("Heat")).toBe("Film · today");
    host.clock.advance(5 * 3_600_000); await act(async () => { for (const t of shell.ticks) t(); }); await settle(); expect(line("Heat")).toBe("Film · yesterday");
  });
  it("opens the title it is asked for, beside the list where there is room, and Escape gives the keyboard back", async () => {
    wide = true; await seed("Dune book\nHeat film"); const id = await idOf("Dune"); await mount({ title: id });
    const aside = root.querySelector("aside"); expect(aside?.getAttribute("aria-label")).toBe("Dune"); await key(aside, "Escape"); await settle(30);
    expect(root.querySelector("aside")).toBeNull(); expect(document.activeElement?.closest("li")?.getAttribute("data-id")).toBe(id);
    await send("params", { title: await idOf("Heat") }); expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe("Heat");
  });
  it("says which title is open for its links, opens one from a link, and says so when it is gone", async () => {
    wide = true; await seed("Dune book\nHeat film"); await mount();
    const id = await idOf("Dune");
    expect(shell.linkable.at(-1)).toBeNull();
    await act(async () => { shell.open?.(`mine:${id}`); }); await settle(80);
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe("Dune");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${id}`, title: "Dune" });
    await press("More for Dune"); await press("Linked items…");
    expect(shell.showLinked).toBe(1);
    await act(async () => { shell.open?.("mine:nope"); }); await settle(80);
    expect(text()).toContain("That title is gone, or you can’t open it.");
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe("Dune");
  });
  it("moves with the arrow keys between rows, and one Tab stop holds a list", async () => {
    await seed("Dune book\nHeat film\nEmma book"); await mount();
    const names = () => document.activeElement?.closest("li")?.querySelector(".mini-lr-title")?.textContent, first = root.querySelector<HTMLElement>('li [data-col="open"]'); first?.focus();
    await key(first, "ArrowDown"); expect(names()).toBe("Heat"); await key(document.activeElement, "End"); expect(names()).toBe("Emma"); await key(document.activeElement, "Home"); expect(names()).toBe("Dune");
    expect([...root.querySelectorAll<HTMLElement>("li button")].filter((b) => b.tabIndex === 0).map((b) => b.closest("li")?.querySelector(".mini-lr-title")?.textContent)).toEqual(["Dune", "Dune"]);
  });
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  it("a pick opens above the rows and makes room, and goes the same way", async () => {
    await seed("Dune film\nHeat film\nEmma book"); await mount(); applyMotion("full"); const seen = watchMoves();
    await press("Pick one for me"); expect(seen.some((s) => s.startsWith("comes") && s.includes("Picked:"))).toBe(true); expect(seen.some((s) => s.startsWith("slides") && s.includes("Heat"))).toBe(true);
    seen.length = 0; await press("Put the pick away"); expect(seen.some((s) => s.startsWith("slides") && s.includes("Heat"))).toBe(true);
  });
  it("the next episode rolls, a finished title asks how it was, and nothing moves with motion off", async () => {
    wide = true; await seed("The Bear series"); const id = await idOf("The Bear"); await run("watchread.move.v1", { id, to: "underway" }); await mount({ title: id }); applyMotion("full"); const seen = watchMoves(), aside = () => root.querySelector("aside") as HTMLElement;
    await press("Next episode", aside()); expect(seen).toContain("rolls 2"); expect(seen.some((s) => s.startsWith("comes"))).toBe(false);
    seen.length = 0; await press("Finished", aside()); expect(seen).toContainEqual(expect.stringMatching(/^comes How was it/)); expect(seen).toContain("goes Next episode"); expect(seen).toContainEqual(expect.stringMatching(/^slides Notes/));
    seen.length = 0; applyMotion("off"); await press("Next season", aside()); expect(seen).toEqual([]);
  });
});

describe("finding it again and passing it on", () => {
  const search = () => document.querySelector('input[type="search"]') as HTMLInputElement;
  const eight = "Dune book\nHeat film\nEmma book\nStoner book\nTampopo film\nPerfect Days film\nThe Bear series\nPiranesi book";
  const idOf = async (name: string) => (await run<{ titles: { id: string; name: string }[] }>("watchread.list.v1", { limit: 100 })).titles.find((t) => t.name === name)?.id ?? "";
  it("says under a title the words of its notes that a search found, and nothing when the title says it", async () => {
    await seed(eight); await run("watchread.update.v1", { id: await idOf("Stoner"), notes: "Ana read it twice on the train to Porto and could not stop talking about the ending" });
    await mount(); await type("Search your titles", "ending");
    expect(rows("To watch or read")).toEqual(["Stoner"]); expect(line("Stoner")).toBe("“…talking about the ending”");
    await type("Search your titles", "stoner"); expect(line("Stoner")).toBe("Book");
  });
  it("goes from the search into the list and back, and opens the first with Enter", async () => {
    wide = true; await seed(eight); await mount();
    await key(search(), "ArrowDown"); expect(document.activeElement?.closest("li")).toBe(root.querySelector("li[data-id]"));
    await key(document.activeElement as Element, "ArrowUp"); expect(document.activeElement).toBe(search());
    await type("Search your titles", "emma"); await key(search(), "Enter");
    expect(root.querySelector(".wr-beside h2")?.textContent).toBe("Emma");
  });
  it("shows only what was loved among what is finished", async () => {
    await seed("Dune book\nHeat film\nEmma book\nStoner book\nTampopo film");
    for (const [name, verdict] of [["Dune", "loved"], ["Heat", "fine"], ["Emma", "loved"], ["Stoner", ""], ["Tampopo", "notForMe"]] as const) { const id = await idOf(name); await run("watchread.move.v1", { id, to: "finished" }); if (verdict) await run("watchread.update.v1", { id, verdict }); }
    await mount(); await press("Finished");
    await type("How it was", "loved");
    expect(rows("2026").sort()).toEqual(["Dune", "Emma"]);
  });
  it("opens the links of the notes, and copies a title as one line without who told of it", async () => {
    const copied: string[] = []; vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { copied.push(t); } } });
    await seed("Dune, book, by Frank Herbert, 1965, from Ravi"); const id = await idOf("Dune");
    await run("watchread.update.v1", { id, notes: "See https://www.imdb.com/title/tt1/, and https://example.org/a (nice)." });
    await mount({ title: id });
    expect([...document.querySelectorAll(".wr-links a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Open imdb.com", "https://www.imdb.com/title/tt1/"], ["Open example.org", "https://example.org/a"]]);
    await press("More for Dune"); await press("Copy to send to someone");
    expect(copied).toEqual(["Dune, book, by Frank Herbert, 1965"]); expect(text()).toContain("Copied: Dune, book, by Frank Herbert, 1965");
    vi.unstubAllGlobals();
  });
});

describe("going on and looking back", () => {
  const finish = (name: string, on: string, verdict = "") => run("watchread.move.v1", { name, to: "finished", on, verdict });
  it("shows how far a book is, offers to finish on the last page, and keeps the list near when much is under way", async () => {
    await seed(["Dune book", ...["A", "B", "C", "D", "E"].map((x) => `Show ${x} series`), "Heat film"].join("\n"));
    for (const name of ["dune", ...["a", "b", "c", "d", "e"].map((x) => `show ${x}`)]) await run("watchread.move.v1", { name, to: "underway" });
    await run("watchread.update.v1", { id: await idOf("Dune"), page: 412, pages: 412 }); await mount();
    expect(rows("Under way")).toHaveLength(4); await press("Show 2 more"); expect(rows("Under way")).toHaveLength(6);
    expect(line("Dune")).toBe("Page 412 of 412, Last page"); await press("Dune is finished"); expect(rows("Under way")).not.toContain("Dune");
  });
  it("keeps the last episode that is typed, and forgets it with another season", async () => {
    await seed("The Bear series"); await run("watchread.move.v1", { name: "bear", to: "underway" }); await mount(); await press("The Bear");
    await key(await type("Last episode", "8"), "Enter"); expect(line("The Bear")).toBe("Season 1, episode 1 of 8, 8 episodes left"); expect(top()?.querySelector(".wr-bar")).not.toBeNull();
    await key(await type("Season", "2"), "Enter"); expect(line("The Bear")).toBe("Season 2, episode 1");
  });
  it("says the year that came, and leads to the goal that cannot be", async () => {
    const said = () => { const el = document.activeElement as HTMLInputElement; return [el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent, el.getAttribute("aria-invalid"), document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent]; };
    await seed("Dune book\nHeat film"); await finish("dune", "2025-03-20"); await finish("heat", "2026-03-20"); await mount(); await press("Your year");
    // The keyboard stays on the button, so the heading is what is read out.
    await press("Go back to 2025"); expect(root.querySelector('[aria-live="polite"].wr-year-name')?.textContent).toBe("2025");
    await press("Go on to 2026"); await press("Set a goal");
    await type("Goal for films", "5"); await type("Goal for books", "2000"); await press("Save goals"); await settle(30);
    expect(said()).toEqual(["Goal for books", "true", expect.stringContaining("whole number up to 999")]);
    expect(field("Goal for films").getAttribute("aria-invalid")).not.toBe("true");
  });
  it("sets a goal from the year, counts what is finished for it, and takes it back", async () => {
    await seed("Dune book\nEmma book"); await finish("dune", "2026-03-20"); await mount(); await press("Your year");
    expect(text()).toContain("How many books or films would you like to finish in 2026?"); await press("Set a goal");
    await type("Goal for books", "2"); await press("Save goals"); expect(top()).toBeNull(); expect(root.querySelector(".wr-goal")?.textContent).toContain("1 of 2 books"); expect(buttons().filter((b) => /goal/i.test(nameOf(b)))).toHaveLength(0);
    await press("Your list"); await press("Start Emma"); await run("watchread.goal.set.v1", { film: 3 }); await press("Emma"); await press("Finished", top() ?? undefined); expect(text()).toContain("Finished: Emma. Goal reached, 2 books");
  });
  it("offers a goal for the year to come in December, and shows it by itself", async () => {
    await seed("Dune book"); await finish("dune", "2026-03-20"); await mount(); await press("Your year");
    await press("Plan for 2027"); expect(top()?.textContent).toContain("Goals for 2027"); expect(top()?.textContent).toContain("1 in 2026"); expect(top()?.textContent).not.toContain("so far");
    await type("Goal for books", "12"); await press("Save goals");
    expect(root.querySelector(".wr-year-name")?.textContent).toBe("2027"); expect(root.querySelector(".wr-goal")?.textContent).toBe("0 of 12 booksStarts on the first day of the year"); expect(text()).toContain("This year has not begun.");
    await press("Change"); expect(top()?.textContent).toContain("Goals for 2027"); await press("Cancel");
    await press("Go back to 2026"); expect(buttons().some((b) => nameOf(b) === "Plan for 2027")).toBe(false); expect(nameOf(button("Go on to 2027"))).toBe("Go on to 2027");
    expect((await run<{ goals: unknown }>("watchread.list.v1", {})).goals).toEqual({ 2027: { book: 12 } });
  });
  it("offers no goal for the year to come before December", async () => {
    host.clock.set(new Date(2026, 10, 30, 12)); await seed("Dune book"); await finish("dune", "2026-03-20"); await mount(); await press("Your year"); expect(text()).not.toContain("2027");
  });
  it("keeps the goals that are being written for the year they were begun in, also past midnight on New Year's Eve", async () => {
    host.clock.set(new Date(2026, 11, 31, 23, 59)); await seed("Dune book"); await finish("dune", "2026-03-20"); await run("watchread.goal.set.v1", { book: 2, film: 5 });
    await mount(); await press("Your year"); await press("Change"); await type("Goal for books", "3");
    host.clock.set(new Date(2027, 0, 1, 0, 1)); await act(async () => { for (const tick of shell.ticks) tick(); }); await settle(20);
    expect(top()?.textContent).toContain("Goals for 2026"); expect(top()?.textContent).toContain("1 so far");
    await press("Save goals"); expect(top()).toBeNull();
    expect((await run<{ goals: unknown }>("watchread.list.v1", {})).goals).toEqual({ 2026: { book: 3, film: 5 } });
    expect(root.querySelector(".wr-year-name")?.textContent).toBe("2026");
  });
  it("says in the dialog what cannot be a goal, and saving nothing new says nothing", async () => {
    await seed("Dune book"); await mount(); await press("More"); await press("Set a goal for the year");
    await type("Goal for books", "2000"); await press("Save goals"); expect(top()?.textContent).toContain("whole number up to 999"); await type("Goal for books", ""); await press("Save goals"); expect(top()).toBeNull(); expect(text()).not.toContain("Saved your goals");
  });
  it("opens a month to what was finished in it, moves between months with the arrows, and goes back a year", async () => {
    await seed("Dune book\nHeat film\nEmma book"); await finish("dune", "2026-03-20", "loved"); await finish("heat", "2026-05-02"); await finish("emma", "2025-11-01"); await mount({ tab: "year" });
    expect(root.querySelector(".wr-sum")?.textContent).toBe("2 finished in 2026"); expect([...root.querySelectorAll(".wr-month:not(:disabled)")].map(nameOf)).toEqual(["March: 1 book", "May: 1 film"]);
    await press("March: 1 book"); expect([...root.querySelectorAll(".wr-month-list .mini-lr-title")].map((e) => e.textContent)).toEqual(["Dune"]);
    await key(document.activeElement, "ArrowRight"); expect(nameOf(document.activeElement as Element)).toBe("May: 1 film"); await press("March: 1 book"); expect(root.querySelector(".wr-month-list")).toBeNull();
    await press("Dune, book"); expect(top()?.textContent).toContain("Finished"); await press("Close");
    await press("Go back to 2025"); expect(root.querySelector(".wr-sum")?.textContent).toBe("1 finished in 2025"); expect(text()).not.toContain("Set a goal"); expect(button("No year before this one").hasAttribute("disabled")).toBe(true);
    const copied: string[] = []; vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { copied.push(t); } } }); await press("Copy as text"); expect(copied).toEqual(["2025: 1 book\n\nNovember\n- Emma (book)"]);
  });
});

describe("what is not out yet", () => {
  it("is understood from a line, stands by itself with the next one first, and is never picked", async () => {
    await seed("Heat film\nTampopo film\nDune Three film, out 18 Dec 2027\nHamnet film out 9 Jan"); await mount();
    expect(rows("Not out yet")).toEqual(["Hamnet", "Dune Three"]); expect(line("Hamnet")).toBe("Film · out 9 Jan 2027"); expect(rows("To watch or read")).toEqual(["Heat", "Tampopo"]);
    expect(buttons().some((b) => nameOf(b) === "Start Hamnet")).toBe(false); expect(root.querySelector(".wr-sum")?.textContent).toBe("2 to watch or read");
    expect(section("To watch or read")?.textContent).toContain("Pick one for me"); await press("Pick one for me"); await press("Another"); expect(["Heat", "Tampopo"]).toContain(root.querySelector(".wr-picked .wr-state")?.textContent);
    await press("Hamnet"); expect(top()?.textContent).toContain("Comes out in 16 days"); await press("Add to Schedule");
    expect(shell.send).toHaveBeenLastCalledWith({ intent: "create.event", data: { title: "Hamnet comes out", start: "2027-01-09", back: { view: "main", params: { title: await idOf("Hamnet") } } } });
  });
  it("takes a day in the form, and moves up to the list with a word once it is out", async () => {
    await seed("Heat film\nHamnet film"); await mount(); await press("Hamnet"); await press("More for Hamnet"); await press("Edit"); await type("Comes out on", "2026-12-25"); await press("Save changes"); await press("Close");
    expect(rows("Not out yet")).toEqual(["Hamnet"]); host.clock.advance(5 * 3_600_000); await act(async () => { for (const t of shell.ticks) t(); }); await settle();
    expect(rows("To watch or read")).toEqual(["Hamnet", "Heat"]); expect(line("Hamnet")).toBe("Film · out today"); expect(section("Not out yet")).toBeUndefined();
  });
});

describe("lists of their own", () => {
  it("puts a title on a new list, shows only that list with how much is finished, and what is added then goes on it", async () => {
    await seed("Dune book\nHeat film\nEmma book"); await mount(); expect(root.querySelector(".wr-filters")).toBeNull();
    await press("Dune"); await press("New list"); expect(document.activeElement).toBe(field("Name of the new list")); await key(await type("Name of the new list", "Book club"), "Enter");
    expect(button("Book club", top() ?? undefined).getAttribute("aria-pressed")).toBe("true"); expect(document.activeElement?.textContent).toBe("New list"); await press("Close");
    await press("Emma"); await press("Book club", top() ?? undefined); await press("Close");
    await type("Your lists", "Book club"); expect(rows("To watch or read")).toEqual(["Dune", "Emma"]); expect(root.querySelector(".wr-list")?.textContent).toContain("2 titles, 0 finished");
    await press("Add title"); await key(await type(BOX, "Circe book"), "Enter"); expect(rows("To watch or read")).toEqual(["Circe", "Dune", "Emma"]);
    await run("watchread.move.v1", { name: "circe", to: "finished" }); await send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "w:x" }); expect(root.querySelector(".wr-list")?.textContent).toContain("3 titles, 1 finished");
    await press("Show every list"); expect(rows("To watch or read")).toHaveLength(3);
  });
  it("renames a list, copies it, and takes it away and brings it back", async () => {
    const copied: string[] = []; vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { copied.push(t); } } });
    await seed("Dune book #bookclub\nHeat film\nEmma book, from Ravi #bookclub"); await mount(); await type("Your lists", "Bookclub");
    await press("More for Bookclub"); await press("Rename"); await type("Name", ""); await press("Rename", top() ?? undefined); expect(top()?.textContent).toContain("Give the list a name"); expect(document.activeElement).toBe(field("Name")); expect(document.getElementById(field("Name").getAttribute("aria-describedby") ?? "")?.textContent).toContain("Give the list a name"); await type("Name", "Book club"); await press("Rename", top() ?? undefined);
    expect(root.querySelector(".wr-list h2")?.textContent).toBe("Book club"); expect(rows("To watch or read")).toEqual(["Dune", "Emma"]);
    await press("More for Book club"); await press("Copy as text"); expect(copied).toEqual(["Book club\n- Dune, book\n- Emma, book"]);
    await press("More for Book club"); await press("Remove the list"); expect(rows("To watch or read")).toHaveLength(3); expect(text()).toContain("Removed the list: Book club"); expect(root.querySelector(".wr-list")).toBeNull();
    await press("Undo"); await type("Your lists", "Book club"); expect(rows("To watch or read")).toEqual(["Dune", "Emma"]);
  });
});

describe("thoughts and lines", () => {
  const changed = () => send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "said:x" });
  const kept = () => [...(top()?.querySelectorAll(".wr-thoughts > li") ?? [])].map((li) => [li.querySelector(".wr-thought")?.textContent, li.querySelector(".wr-thought-foot .muted")?.textContent]);
  it("keeps one with where they are now, changes it, and brings a deleted one back", async () => {
    await seed("Dune book"); await mount(); await press("Dune"); expect(top()?.textContent).not.toContain("Thoughts and lines"); await press("Start", top() ?? undefined); await run("watchread.update.v1", { id: await idOf("Dune"), page: 143 }); await send("storage.changed", { appId: "dev.mini.watchread", workspace: "local:ws_1", key: "u:x" });
    await press("Keep one"); expect(document.activeElement).toBe(field("What do you want to keep")); expect(field("Where in it (optional)").value).toBe("Page 143"); await press("Keep it"); expect(top()?.textContent).toContain("Write down what you want to keep first."); expect(document.getElementById(field("What do you want to keep").getAttribute("aria-describedby") ?? "")?.textContent).toBe("Write down what you want to keep first.");
    await type("What do you want to keep", "Fear is the mind-killer."); await act(async () => { field("These are its own words").click(); }); await press("Keep it");
    expect(kept()).toEqual([["“Fear is the mind-killer.”", "Page 143 · today"]]); await settle(30); expect(document.activeElement?.textContent).toBe("Keep one");
    await press("Change: Fear is"); await type("Where in it (optional)", "Page 12"); await press("Save changes"); expect(kept()[0]?.[1]).toBe("Page 12 · today"); await press("Undo"); await changed(); expect(kept()[0]?.[1]).toBe("Page 143 · today");
    await press("Delete: Fear is"); expect(kept()).toEqual([]); await press("Undo"); await changed(); expect(kept()).toHaveLength(1);
  });
  it("puts Escape on an empty box back to its button, and shows the last few of many", async () => {
    await seed("Dune book"); const id = await idOf("Dune"); await run("watchread.move.v1", { id, to: "underway" }); for (let i = 1; i <= 8; i++) await run("watchread.thoughts.add.v1", { id, text: `Thought ${i}` });
    await mount(); await press("Dune"); expect(kept().map((k) => k[0])).toEqual(["Thought 8", "Thought 7", "Thought 6", "Thought 5"]); await press("Show 4 more"); expect(kept()).toHaveLength(8);
    await press("Keep one"); await key(field("What do you want to keep"), "Escape"); await settle(30); expect(top()?.textContent).toContain("Thoughts and lines"); expect(document.activeElement?.textContent).toBe("Keep one");
    // What was typed is not lost by Escape, nor when the page is closed over it.
    await press("Keep one"); await key(await type("What do you want to keep", "Half a thou"), "Escape"); expect(field("What do you want to keep").value).toBe("Half a thou"); await press("Close"); await press("Dune"); await press("Keep one"); expect(field("What do you want to keep").value).toBe("Half a thou"); await press("Cancel");
    await press("New list"); await key(await type("Name of the new list", "Boo"), "Escape"); expect(document.activeElement?.textContent).toBe("New list");
  });
});

describe("sent from another app", () => {
  const page = { intent: "share.url", data: { url: "https://www.imdb.com/title/tt1/", title: "Heat (1995) - IMDb" } };
  it("opens the form with what the page says, and adds nothing before Add", async () => {
    await seed("Dune book"); await mount(page);
    expect(field("Title").value).toBe("Heat"); expect(field("Year").value).toBe("1995"); expect(field("Notes").value).toBe(page.data.url); expect(rows("To watch or read")).not.toContain("Heat");
    await press("Add title", top() as HTMLElement); expect(text()).toContain("Added: Heat"); expect(await idOf("Heat")).not.toBe("");
  });
  it("comes on the empty page too, with one form", async () => {
    await mount(page); expect(document.querySelectorAll(".wr-box")).toHaveLength(1); await press("Add title", top() as HTMLElement); expect(await idOf("Heat")).not.toBe("");
  });
  it("waits for what is being written, and reads marked words as a list", async () => {
    await seed("Dune book"); await mount(); await press("Add title"); await type(BOX, "Alien film"); await send("params", { intent: "share.text", data: { text: "Heat film\nEmma book" } });
    expect(field(BOX).value).toBe("Alien film"); expect(text()).toContain("What you sent comes next"); await press("Add title", top() as HTMLElement); await settle(20);
    expect(field(BOX).value).toBe("Heat film\nEmma book"); await press("Add 2 titles"); expect(await idOf("Emma")).not.toBe("");
  });
});

describe("a last day", () => {
  it("puts what is not there for long first, and what is finished stays until it was given back", async () => {
    await seed("Dune book, library, due 9 Jan\nHeat film, Netflix, until 31 Dec\nAlien film\nEmma book"); await mount();
    // Nine January is more than two weeks away.
    expect(rows("Not for long")).toEqual(["Heat"]); expect(line("Heat")).toContain("until 31 Dec"); expect(line("Dune")).toContain("due back 9 Jan"); expect(rows("To watch or read")).not.toContain("Heat");
    const id = await idOf("Dune"); await run("watchread.move.v1", { id, to: "finished" }); await run("watchread.move.v1", { id: await idOf("Heat"), to: "finished" }); await send("events.change", {}); await act(async () => { render(null, root); }); await mount();
    expect(rows("To give back")).toEqual(["Dune"]); await press("Dune was given back"); await settle(20); expect(section("To give back")).toBeUndefined(); expect(text()).toContain("Given back: Dune");
    await press("Undo"); await settle(20); expect(rows("To give back")).toEqual(["Dune"]);
    await act(async () => { root.querySelector<HTMLElement>(`li[data-id="${id}"] button`)?.click(); }); await settle(); expect(text()).toContain("Due back 9 Jan"); await press("Given back", top() ?? document); await settle(20); expect(section("To give back")).toBeUndefined();
  });
  it("is asked for in the form, and read out of a line", async () => {
    await seed("Emma book"); await mount(); await press("Add title"); await type(BOX, "Persuasion book from the library until 9 Jan"); expect(field("You have it until").value).toBe("2027-01-09"); await press("Add title", top() as HTMLElement); expect(line("Persuasion")).toContain("due back 9 Jan");
  });
});

it("puts titles up next from their page, in the person's order", async () => {
  await seed("Dune book\nHeat film, Netflix, until 31 Dec\nAlien film"); await mount();
  const next = async (name: string, item: string) => { await act(async () => { root.querySelector<HTMLElement>(`li[data-id="${await idOf(name)}"] button`)?.click(); }); await settle(); await press(`More for ${name}`); await press(item); await settle(20); await act(async () => { [...(top()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => nameOf(b) === "Close")?.click(); }); await settle(); };
  await next("Heat", "Put up next"); await next("Dune", "Put up next"); expect(rows("Up next")).toEqual(["Heat", "Dune"]); expect(section("Not for long")).toBeUndefined(); expect(rows("To watch or read")).toEqual(["Alien"]);
  await next("Dune", "Put first in “Up next”"); expect(rows("Up next")).toEqual(["Dune", "Heat"]); await next("Heat", "Take out of “Up next”"); expect(rows("Up next")).toEqual(["Dune"]); expect(rows("Not for long")).toEqual(["Heat"]);
});
