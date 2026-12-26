// @vitest-environment happy-dom
// "A page you watch changes" in the routine sheet: which page, trying it on that page first, and what is kept.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, Routine } from "../src/core";
import { PAGE_EVENT } from "../src/events";
import { type RoutineRow, api } from "../src/ui/api";
import { ChooseRecipe } from "../src/ui/ChooseRecipe";
import { PagePicks } from "../src/ui/PagePicks";
import { PAGE_PICKS, pageStart } from "../src/ready/pages";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const recipe = {
  id: "keep", title: "Note the page", description: "", icon: "note", category: "notes", mode: "ask", apps: ["dev.mini.notes"], prompt: "", actions: ["notes.append.v1"],
  steps: [{ action: "notes.append.v1", input: { title: "Changed", text: "- {{page}}" } }], inputs: [{ name: "page", label: "Page address", type: "url", required: true }],
} as unknown as Recipe;
const PAGES = [
  { id: "w_1", title: "Flights to Goa", url: "https://fly.example/goa", setBy: "you", looksFor: "Tells you when something changes on the page." },
  { id: "w_2", title: "Gala tickets", url: "https://hall.example/gala", setBy: "you", looksFor: "Tells you when the page says “Book now”.", once: true },
];
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function sheet(o: { routine?: Partial<RoutineRow>; pages?: object[] | Error; r?: Recipe; start?: object } = {}) {
  const pages = o.pages ?? PAGES;
  const call = vi.spyOn(mini, "call").mockImplementation((async (action: string) => {
    if (action === "browser.watch.choices.v1") { if (pages instanceof Error) throw pages; return { watches: pages }; }
    return { bots: [], conversations: [] };
  }) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast: vi.fn(), setTitle() {} } });
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({ id: "rt" } as never);
  root = document.createElement("div"); document.body.append(root);
  const r = o.r ?? recipe;
  const row = o.routine && { id: "rt_a", recipeId: r.id, label: "Mine", inputs: {}, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], schedule: { kind: "event" }, triggerOnEvent: PAGE_EVENT, eventInputs: { page: "url" }, ...o.routine } as RoutineRow;
  await act(() => render(<RoutineSheet recipe={r} routine={row} start={o.start as never} actions={[{ id: "notes.append.v1", appId: "dev.mini.notes", title: "Add to a note", sideEffect: "local" } as never]} installed={new Set(["dev.mini.browser", "dev.mini.notes"])} onSaved={vi.fn()} onClose={vi.fn()} />, root));
  await settle();
  return { call, save, saved: () => save.mock.calls.at(-1)?.[0] as Routine };
}
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const press = async (name: string) => {
  const b = all("button, [role=option]").find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`No “${name}” in ${document.body.textContent}`);
  await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); });
};
const said = () => document.body.textContent ?? "";
const which = () => [...document.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.text === "Any page you watch"));
const shows = () => which()?.selectedOptions[0]?.text;
const choose = (name: string) => act(async () => {
  const s = which(), o = [...(s?.options ?? [])].find((x) => x.text === name);
  if (!s || !o) throw new Error(`No page “${name}”`);
  s.value = o.value;
  s.dispatchEvent(new Event("change", { bubbles: true }));
});

it("waits for one of the pages the person watches, with that page as the answer", async () => {
  const t = await sheet();
  await press("When something happens");
  await press("A page you watch changes");
  await settle();
  expect(said()).toContain("Runs at most once every 10 minutes for each page.");
  expect(shows()).toBe("Any page you watch");
  await choose("Gala tickets");
  expect(said()).toContain("Tells you when the page says “Book now”. Browser stops watching after that, so this runs once.");
  await press("Save");
  expect(t.saved()).toMatchObject({ schedule: { kind: "event" }, triggerOnEvent: PAGE_EVENT, watch: { id: "w_2", title: "Gala tickets" }, eventInputs: { page: "url" }, cooldownSec: 600, notify: "when-needed" });
});

it("keeps no page for any page, and none for another event", async () => {
  const t = await sheet({ routine: { watch: { id: "w_1", title: "Flights to Goa" } } });
  expect(shows()).toBe("Flights to Goa");
  await choose("Any page you watch");
  await press("Save");
  expect(t.saved()).not.toHaveProperty("watch");
});

it("keeps the page of a saved routine when the Browser does not answer, and says so when it is no longer watched", async () => {
  const quiet = await sheet({ routine: { watch: { id: "w_9", title: "Old page" } }, pages: new Error("Browser is off") });
  expect(shows()).toBe("Old page");
  expect(said()).not.toContain("no longer watches");
  await press("Save");
  expect(quiet.saved()).toMatchObject({ watch: { id: "w_9", title: "Old page" } });
  await act(() => render(null, root)); root.remove();
  await sheet({ routine: { watch: { id: "w_9", title: "Old page" } } });
  expect(said()).toContain("Browser no longer watches this page, so nothing starts it. Choose another one.");
});

it("says what to do when no page is watched yet", async () => {
  await sheet({ start: { event: PAGE_EVENT, eventInputs: { page: "url" } }, pages: [] });
  expect(said()).toContain("You don’t watch a page yet. Open one in Browser and choose Watch this page in its More menu.");
});

it("can be tried on the page before it is saved, without changing anything", async () => {
  const t = await sheet({ start: { event: PAGE_EVENT, eventInputs: { page: "url" }, watch: { id: "w_1", title: "Flights to Goa" } } });
  await press("Try it");
  await settle();
  expect(said()).toContain("What it would do for Flights to Goa"); // the one page: nothing to choose
  expect(said()).toContain("https://fly.example/goa");
  await press("Back");
  expect(said()).toContain("Which page"); // the form again, as it was
  expect(shows()).toBe("Flights to Goa");
  await choose("Any page you watch");
  await press("Try it");
  await settle();
  expect(said()).toContain("Try it with a page you watch");
  await act(async () => { const row = all('[data-start="w_2"]')[0]; (row?.querySelector("button") ?? row)?.click(); await new Promise((r) => setTimeout(r, 0)); });
  await settle();
  expect(said()).toContain("What it would do for Gala tickets");
  await press("Back");
  expect(said()).toContain("Try it with a page you watch");
  expect(t.save).not.toHaveBeenCalled();
  expect(t.call.mock.calls.map(([a]) => a)).not.toContain("notes.append.v1");
});

it("refuses to put a page's address into a command", async () => {
  const t = await sheet({ start: { event: PAGE_EVENT, eventInputs: { page: "url" } }, r: { ...recipe, actions: ["terminal.run.v1"], steps: [{ action: "terminal.run.v1", input: { command: "open {{page}}" } }] } as never });
  await press("Save");
  expect(all('[role="alert"]')[0]?.textContent).toContain("so it can’t come from a web page");
  expect(t.save).not.toHaveBeenCalled();
});

it("asks which recipe to run when the page is what the person came with", async () => {
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  root = document.createElement("div"); document.body.append(root);
  await act(() => render(<ChooseRecipe when="“Flights to Goa” changes" recipes={[{ ...recipe, id: "other", title: "Tidy a folder", inputs: [] }, recipe]} installed={new Set()} onPick={vi.fn()} onMessage={vi.fn()} onMake={vi.fn()} onClose={vi.fn()} />, root));
  expect(said()).toContain("Choose what should run when “Flights to Goa” changes.");
  expect(said()).not.toContain("Send a message to a chat");
  expect(all(".pk-t").map((x) => x.textContent)).toEqual(["Note the page", "Tidy a folder"]); // what takes a page comes first
});

const TEXTS = { ...recipe, inputs: [{ name: "what", label: "What changed", type: "text" }], steps: [{ action: "notes.append.v1", input: { title: "Changed", text: "- {{what}}" } }] } as unknown as Recipe;
it("uses what the page says only once it is ticked, says what that means, and tries it on what it last said", async () => {
  const t = await sheet({ r: TEXTS, start: { event: PAGE_EVENT, eventInputs: {}, watch: { id: "w_1", title: "Flights to Goa" } }, pages: [{ ...PAGES[0], last: { news: "₹3,900, down from ₹4,300" } }] });
  await settle();
  const from = [...document.querySelectorAll("select")].find((x) => x.getAttribute("aria-label")?.includes("comes from")) as HTMLSelectElement;
  expect([...from.options].map((o) => o.text)).toEqual(["The same every time", "Use what the page is called", "Use what is new on the page", "Use what it said before", "Use the new price", "Use the day that the news names", "Use every line that changed, new and gone", "Use the lines that are new", "Use the lines that are gone", "Use the page that changed"]);
  expect(from.value).toBe("");
  expect(said()).not.toContain("the page’s own words");
  expect(t.call).toHaveBeenCalledWith("browser.watch.choices.v1", {});
  await act(async () => { from.value = "news"; from.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(said()).toContain("These are the page’s own words. Mini puts them there as plain text and never follows them.");
  await press("Save");
  expect(t.saved()).toMatchObject({ eventInputs: { what: "news" }, watch: { id: "w_1" } });
  await act(() => render(null, root)); root.remove();
  const again = await sheet({ r: TEXTS, routine: { eventInputs: { what: "news" }, watch: { id: "w_1", title: "Flights to Goa" } }, pages: [{ ...PAGES[0], last: { news: "₹3,900, down from ₹4,300" } }] });
  await press("Try it"); await settle();
  expect(again.call).toHaveBeenCalledWith("browser.watch.choices.v1", { words: true });
  expect(said()).toContain("₹3,900, down from ₹4,300");
  expect(said()).toContain("What is new is what the page said when it last changed.");
});

const ALL = [["notes.append.v1", "notes"], ["notes.todo.add.v1", "notes"], ["teamboard.task.create.v1", "teamboard"], ["schedule.event.create.v1", "schedule"]].map(([id, app]) => ({ id: id as string, appId: `dev.mini.${app}` }));
async function picks(o: { last?: object; actions?: object[]; catalogue?: string; routines?: object[]; pages?: object[] | Error } = {}) {
  const pages = o.pages ?? [{ ...PAGES[0], ...(o.last ? { last: o.last } : {}) }], onPick = vi.fn(), onOpen = vi.fn(), openView = vi.fn();
  const call = vi.spyOn(mini, "call").mockImplementation((async () => { if (pages instanceof Error) throw pages; return { watches: pages }; }) as never);
  Object.defineProperty(mini, "ui", { configurable: true, value: { openView, toast: vi.fn(), setTitle() {} } });
  root = document.createElement("div"); document.body.append(root);
  await act(() => render(<PagePicks watch={{ id: "w_1", title: "Flights to Goa" }} actions={(o.actions ?? ALL) as never} catalogue={(o.catalogue ?? "checked") as never} installed={new Set(["dev.mini.notes"])} recipes={[]} routines={(o.routines ?? []) as never} onPick={onPick} onOpen={onOpen} />, root));
  await settle();
  return { call, onPick, onOpen, openView };
}

it("offers ready-made ones for the page, each with what it would write of the last change", async () => {
  const t = await picks({ last: { news: "₹3,900 from 12 March 2027", date: "2027-03-12" } });
  expect(t.call).toHaveBeenCalledWith("browser.watch.choices.v1", { words: true });
  expect(all(".pk-t").map((x) => x.textContent)).toEqual(["Write it in a note", "Add a to-do", "Make a task on Board", "Put its day in Schedule"]);
  expect(all(".pk-d").map((x) => x.textContent)).toEqual([expect.stringMatching(/, Flights to Goa · New: ₹3,900 from 12 March 2027$/), "Look at Flights to Goa: ₹3,900 from 12 March 2027", "Look at Flights to Goa: New: ₹3,900 from 12 March 2027", "12 March 2027: Flights to Goa"]);
  expect(said()).toContain("what it would have done with the page’s last change");
  await act(async () => all("button.pk-row")[1]?.click());
  expect(t.onPick.mock.calls[0]?.[0]).toMatchObject({ id: "page-change-todo" });
});

it("says when a line is only an example, and when the Browser does not answer", async () => {
  await picks(); expect(said()).toContain("has not changed yet, so under each is an example");
  await act(() => render(null, root)); root.remove();
  await picks({ pages: new Error("off") }); expect(said()).toContain("Look at Flights to Goa: ₹3,900 from 12 March");
});

it("says which app is missing and shows the way to it, but not before the apps are known", async () => {
  const t = await picks({ actions: ALL.slice(0, 2) });
  expect(said()).toContain("Needs Board, which is not installed or is off here.");
  expect(all("button.pk-row")).toHaveLength(2);
  await press("Get Schedule");
  expect(t.openView).toHaveBeenCalledWith(expect.objectContaining({ view: "library", params: expect.objectContaining({ appId: "dev.mini.schedule" }) }));
  await act(() => render(null, root)); root.remove();
  await picks({ actions: [], catalogue: "pending" }); expect(said()).not.toContain("Needs Board");
});

it("opens the one that does it for this page already", async () => {
  const r = { id: "rt_1", recipeId: "page-change-note", watch: { id: "w_1", title: "x" }, enabled: true }, t = await picks({ routines: [r, { ...r, id: "rt_2", recipeId: "page-change-todo", watch: { id: "w_2", title: "y" } }] });
  expect(all(".pk-d")[0]?.textContent).toBe("It does this already. Open it to change it.");
  await act(async () => all("button.pk-row")[0]?.click());
  expect(t.onOpen).toHaveBeenCalledWith(r); expect(t.onPick).not.toHaveBeenCalled();
});

it("opens a ready-made one filled in, with the page's words said to be the page's, and saves it for that page", async () => {
  const p = PAGE_PICKS[0]!, t = await sheet({ r: p.recipe, start: pageStart(p, { id: "w_1", title: "Flights to Goa" }) });
  await settle();
  expect(said()).toContain("the page’s own words");
  await press("Save");
  expect(t.saved()).toMatchObject({ recipeId: "page-change-note", label: "Write it in a note: Flights to Goa", watch: { id: "w_1" }, eventInputs: { name: "title", url: "url", lines: "lines" } });
});
