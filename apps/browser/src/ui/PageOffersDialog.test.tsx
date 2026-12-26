// "Add from this page", the panel: which rows have which button, exactly what a press sends, what a private tab and an agent's
// tab get, and what happens when the page moves on. The page's answer is a stand-in; core/pageOffers.test.ts runs the real script.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";

interface T { id: string; url: string; private?: boolean; agent?: boolean }
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "a" }), pages = signal<Record<string, Record<string, unknown>>>({}), settings = signal<Record<string, unknown>>({ labsPageOffers: true });
const { list, evalIn, toast, send, openView, request, copyText } = vi.hoisted(() => ({ list: vi.fn(), evalIn: vi.fn(), toast: vi.fn(), send: vi.fn(), openView: vi.fn(), request: vi.fn(), copyText: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../pages", () => ({ pages, evalIn, engineInfoOfTab: () => undefined }));
vi.mock("../live", () => ({ quietToast: toast }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "personal" }, intents: { send }, ui: { openView }, request, actions: { list }, on: () => () => {} }, isVisible: () => true }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../clipboard", () => ({ copyText }));
// The real one, without the rest of the Highlights rail behind it.
vi.mock("./Highlights", () => ({ NOTES_SHEET_MAX: 20_000, highlightsToNotes: (x: { private?: boolean; title: string; markdown: string; url?: string }) => { if (x.private) return false; openView(x); return true; } }));

const { PageOffersDialog } = await import("./PageOffersDialog");
const { handed, mayUsePage, offersTab } = await import("../offersOpen");
const { readPage } = await import("../pageAdd"), { lookForSchedule } = await import("../pageDates");
const { pageDatesScript } = await import("../core/pageDatesScript"), { pageBookingScript } = await import("../core/pageBookingScript");
const { notOlder, readPageOffers } = await import("../pageOffers");

const URL_A = "https://hall.example/spring";
const APPS = { "dev.mini.schedule": "0.20.0", "dev.mini.tables": "0.4.0", "dev.mini.teamboard": "1.12.0", "dev.mini.cookbook": "0.4.0", "dev.mini.people": "0.2.0", "dev.mini.trips": "0.2.0", "dev.mini.notes": "1.27.0", "dev.mini.bills": "0.32.0" };
const NAMES: Record<string, string> = { "dev.mini.schedule": "Schedule", "dev.mini.tables": "Tables", "dev.mini.cookbook": "Cookbook", "dev.mini.people": "People", "dev.mini.trips": "Trips", "dev.mini.notes": "Notes", "dev.mini.teamboard": "Board" };
const install = (apps: Record<string, string>, off: string[] = []) => request.mockResolvedValue(Object.entries(apps).map(([id, version]) => ({ id, version, name: NAMES[id], enabled: !off.includes(id) })));
const event = (name: string, startDate = "2099-03-28T10:00") => ({ "@type": "Event", name, startDate });
const thing = { event: event("Spring workshop"), recipe: { "@type": "Recipe", name: "Lemon tart", recipeIngredient: ["4 lemons"] }, shop: { "@type": "Bakery", name: "Harbour Bakery", telephone: "0113 496 0000", address: "1 Quay Street, Leeds", "@seen": 1 }, hotel: { "@type": "Hotel", name: "Hotel Lune", address: "5 Rue des Quais, Lyon" } };
const cells = (...c: string[]) => ({ s: 0, h: 0, c: c.map((x) => [x, 1, 1, 0, 0]) });
/** What the two scripts answer: the one that reads tables, and the one that reads the rest. */
const page = (things: unknown[], tables: unknown[] = [], url = URL_A) => evalIn.mockImplementation(async (_id: string, script: string) => (script.includes("aria-rowcount") ? { url, tables, more: 0 } : { v: 1, url, title: "Harbour Hall", things }));

let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".po-acts button")].map((b) => b.getAttribute("aria-label"));
const press = (name: string) => act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)?.click(); await new Promise((r) => setTimeout(r, 5)); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const open = async (id = "a") => { await act(async () => { offersTab.value = id; render(h(PageOffersDialog, {}), root); }); await settle(); };

beforeEach(() => {
  tabs.value = { tabs: [{ id: "a", url: URL_A }, { id: "b", url: "https://other.example/" }, { id: "p", url: URL_A, private: true }, { id: "g", url: URL_A, agent: true }], activeId: "a" };
  pages.value = Object.fromEntries(["a", "b", "p", "g"].map((id) => [id, { wvId: `w-${id}`, loading: false, loadCompletion: 1 }]));
  settings.value = { labsPageOffers: true };
  for (const f of [evalIn, toast, send, openView, request, copyText]) f.mockReset();
  send.mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.schedule/view:main" }); copyText.mockResolvedValue(true);
  install(APPS); page(Object.values(thing), [{ name: "Opening hours", own: 1, rows: [cells("Mon", "9"), cells("Tue", "10")] }]);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await act(async () => { offersTab.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; });

it("lists each thing under its kind, with the button of the app that keeps it", async () => {
  await open();
  expect([...document.querySelectorAll(".po-group h3")].map((x) => x.textContent)).toEqual(["Recipe", "Event", "People and businesses", "Place", "Table"]);
  expect(buttons()).toEqual(["Save as a dish: Lemon tart", "Copy Lemon tart", "Add to schedule: Spring workshop", "Add to a task… Spring workshop", "Copy Spring workshop", "Add to People: Harbour Bakery", "Add to a trip: Harbour Bakery", "Copy Harbour Bakery", "Add to a trip: Hotel Lune", "Copy Hotel Lune", "Open in Tables: Opening hours", "Save to Notes: Opening hours", "Copy Opening hours"]);
  expect(send).not.toHaveBeenCalled(); expect(openView).not.toHaveBeenCalled();
});

it("offers only Copy where no app here takes it: not installed, turned off, too old, or not to be known", async () => {
  install({ ...APPS, "dev.mini.schedule": "0.19.0" }, ["dev.mini.cookbook", "dev.mini.tables", "dev.mini.teamboard"]);
  await open();
  expect(buttons().filter((b) => !b?.startsWith("Copy"))).toEqual(["Add to People: Harbour Bakery", "Add to a trip: Harbour Bakery", "Add to a trip: Hotel Lune", "Save to Notes: Opening hours"]);
  expect(text()).not.toMatch(/intent|install/i);
  await act(async () => { offersTab.value = null; }); request.mockRejectedValue(new Error("no"));
  await open();
  expect(buttons().every((b) => b?.startsWith("Copy"))).toBe(true);
  expect([notOlder("0.19.0", "0.19.0"), notOlder("0.20.1", "0.19.9"), notOlder("1.0.0", "0.19.0"), notOlder("0.18.9", "0.19.0"), notOlder(undefined, "0.1.0")]).toEqual([true, true, true, false, false]);
});

it("sends one thing on a press, with exactly the fields of its intent, and says what comes next", async () => {
  await open();
  await press("Add to schedule: Spring workshop");
  expect(send.mock.calls).toEqual([[{ intent: "create.event", data: { title: "Spring workshop", start: "2099-03-28T10:00", notes: `From: Harbour Hall, ${URL_A}`, url: URL_A, back: { view: "main", params: { url: URL_A } } } }]]);
  await press("Save as a dish: Lemon tart"); await press("Add to a trip: Harbour Bakery"); await press("Add to People: Harbour Bakery");
  // Any text can have a default app; a dish must not go there without a word.
  for (const [sent] of send.mock.calls.slice(1)) { expect(sent).toMatchObject({ intent: "share.text", choose: true }); expect(Object.keys(sent.data).sort()).toEqual(["app", "back", "text", "title", "url"]); }
  expect(send.mock.calls[2][0].data.text).toBe(`Venue: Harbour Bakery\nAddress: 1 Quay Street, Leeds\nPhone: 0113 496 0000\n${URL_A}`);
  expect(send.mock.calls[2][0].data.back.params.quote).toBe("Harbour Bakery");
  await press("Open in Tables: Opening hours");
  expect(send.mock.lastCall?.[0]).toEqual({ intent: "open.table", data: { name: "Opening hours", columns: ["", ""], rows: [["Mon", "9"], ["Tue", "10"]], source: { url: URL_A, title: "Harbour Hall", at: expect.any(Number) } } });
  await press("Add to a task… Spring workshop");
  expect(send.mock.lastCall?.[0]).toEqual({ intent: "task.link", data: { title: "Spring workshop", back: { view: "main", params: { url: URL_A } } } });
  await press("Save to Notes: Opening hours");
  expect(openView).toHaveBeenCalledTimes(1);
  expect(openView.mock.calls[0][0]).toMatchObject({ title: "Harbour Hall", url: URL_A, private: false, markdown: "**Opening hours**\n\n|  |  |\n| --- | ---: |\n| Mon | 9 |\n| Tue | 10 |\n" });
});

it("shows on the row itself which app opened with it, and says no more than that", async () => {
  await open();
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".po-row")].find((r) => r.querySelector("strong")?.textContent === name) as HTMLElement;
  const main = (name: string) => row(name).querySelector(".po-acts button") as HTMLButtonElement;
  expect(document.querySelector(".po-went")).toBeNull(); expect(main("Spring workshop").className).not.toContain("ghost");
  await press("Add to schedule: Spring workshop");
  expect(row("Spring workshop").querySelector(".po-went")?.textContent).toBe("Opened in Schedule");
  expect(document.querySelector(".po-said")?.textContent).toBe("Finish there to keep “Spring workshop”.");
  // The button rests, and can be pressed again; the other rows are as they were.
  expect(main("Spring workshop").className).toContain("ghost"); expect(main("Spring workshop").disabled).toBe(false);
  expect(document.querySelectorAll(".po-went")).toHaveLength(1);
  // The person picks who gets a text: the row names that app, not the one the button had in mind.
  send.mockResolvedValue({ ok: true, status: "opened", handler: "dev.mini.notes/view:capture" }); await press("Save as a dish: Lemon tart");
  expect(row("Lemon tart").querySelector(".po-went")?.textContent).toBe("Opened in Notes");
  send.mockResolvedValue({ ok: false, status: "pending", handler: "dev.mini.people/people.add" }); await press("Add to People: Harbour Bakery");
  expect(row("Harbour Bakery").querySelector(".po-went")?.textContent).toBe("Waiting for your yes in Requests");
  send.mockResolvedValue({ ok: false, status: "cancelled" }); await press("Open in Tables: Opening hours");
  expect(row("Opening hours").querySelector(".po-went")).toBeNull();
});

it("says so in plain words when nothing took it, and offers Copy from then on", async () => {
  await open();
  send.mockResolvedValue({ ok: false, status: "cancelled" }); await press("Add to schedule: Spring workshop");
  expect(document.querySelector(".po-said")?.textContent).toBe("");
  send.mockResolvedValue({ ok: false, status: "error" }); await press("Add to schedule: Spring workshop");
  expect(text()).toContain("Mini couldn't hand this on. Try again, or copy it.");
  send.mockResolvedValue({ ok: false, status: "none" }); await press("Add to schedule: Spring workshop");
  expect(text()).toContain("No app here takes this yet. You can copy it instead.");
  expect(buttons()).not.toContain("Add to schedule: Spring workshop");
  await press("Copy Spring workshop");
  expect(copyText.mock.calls[0][0]).toMatch(/^Spring workshop\n.*\nhttps:\/\/hall\.example\/spring$/s);
});

it("copies in a private tab and hands nothing on from it", async () => {
  tabs.value = { ...tabs.value, activeId: "p" };
  await open("p");
  expect(text()).toContain("In a private tab you can copy these, but not send them to another app.");
  expect(buttons().every((b) => b?.startsWith("Copy"))).toBe(true);
  await press("Copy Lemon tart"); expect(copyText).toHaveBeenCalledTimes(1);
  // Also when something asks for it past the panel.
  const { handOn } = await import("../pageOffers"), read = await readPageOffers("p");
  if (read.state !== "ready") throw new Error("not read");
  for (const o of read.offers) expect([await handOn(read.source, read.page, o), await handOn(read.source, read.page, o, "task")]).toEqual([{ did: "failed" }, { did: "failed" }]);
  expect(send).not.toHaveBeenCalled(); expect(openView).not.toHaveBeenCalled();
});

it("is not offered in an agent's tab, reads nothing there, and closes when an agent takes the tab over", async () => {
  const info = { loading: false } as never, on = (t: Partial<T>) => mayUsePage({ url: URL_A, ...t }, info, undefined);
  expect([on({}), on({ private: true }), on({ agent: true }), on({ url: "mini://newtab" })]).toEqual([true, true, false, false]);
  settings.value = {}; expect(on({})).toBe(false); expect(await readPageOffers("a")).toEqual({ state: "failed" });
  settings.value = { labsPageOffers: true };
  expect(await readPageOffers("g")).toEqual({ state: "failed" }); expect(evalIn).not.toHaveBeenCalled();
  await open();
  await act(async () => { tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => (t.id === "a" ? { ...t, agent: true } : t)) }; }); await settle();
  expect(offersTab.value).toBeNull(); expect(toast).toHaveBeenCalledWith("The list was closed because an agent is using this tab.");
});

it("counts an answer only for the page that was asked, and drops the list when that page moves on", async () => {
  page(Object.values(thing), [], "https://elsewhere.example/"); await open();
  expect(text()).toContain("This page has changed");
  page(Object.values(thing)); await press("Read again"); expect(buttons().length).toBeGreaterThan(3);
  await act(async () => { pages.value = { ...pages.value, a: { wvId: "w-a", loading: false, loadCompletion: 2 } }; }); await settle();
  expect(text()).toContain("This page has changed"); expect(buttons()).toEqual([]);
  await act(async () => { tabs.value = { ...tabs.value, activeId: "b" }; }); await settle();
  expect(offersTab.value).toBeNull();
});

it("says what it looks for when there is nothing, and what to do when a page can't be read", async () => {
  page([]); await open();
  expect(text()).toContain("Nothing on this page that Mini can hand on");
  expect(text()).toContain("Mini looks for events, recipes, people and businesses, addresses, subscriptions, bills and tables.");
  evalIn.mockResolvedValue(null); await press("Look again");
  expect(text()).toContain("Mini couldn't read this page");
});

it("folds what is over, and past 8 rows has a field that finds in both", async () => {
  page([...Array.from({ length: 9 }, (_, i) => event(`Talk ${i + 1}`, `2099-01-0${i + 1}T10:00`)), event("Old talk", "2001-01-01T10:00")]); await open();
  const past = () => document.querySelector<HTMLDetailsElement>("details.po-past");
  expect(past()?.open).toBe(false); expect(past()?.querySelector("summary")?.textContent).toBe("1 event already over");
  const field = document.querySelector<HTMLInputElement>('[role="searchbox"]') as HTMLInputElement;
  await act(async () => { field.value = "old"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(past()?.open).toBe(true); expect(document.querySelectorAll(".po-row")).toHaveLength(1);
  await act(async () => { field.value = "zebra"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(text()).toContain("Nothing in this list has those words.");
});

it("draws a page's words as letters, never as markup", async () => {
  page([{ ...event("&lt;img src=x onerror=alert(1)&gt;"), location: "&lt;b&gt;Hall&lt;/b&gt;" }]); await open();
  expect(document.querySelector(".po-row img, .po-row b")).toBeNull();
  expect(document.querySelector(".po-row strong")?.textContent).toBe("<img src=x onerror=alert(1)>");
});

it("hands a subscription to Bills with what the page says and where, and reads none of it in a private tab's row but Copy", async () => {
  const plain = evalIn.getMockImplementation(), soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  evalIn.mockImplementation(async (id: string, script: string) => (script.includes("struck") ? { v: 1, url: URL_A, title: "Harbour Hall", lines: ["Solo", "₹119 / month", `Next payment ${soon}`], lang: "en-IN" } : plain?.(id, script)));
  await open();
  expect(text()).toContain("Bill or subscription"); expect(text()).toContain("₹119 every month");
  await press("Add to Bills: Hall");
  expect(send.mock.calls).toEqual([[{ intent: "create.bill", data: { title: "Hall", prices: [{ plan: "Solo", amount: 11900, currency: "INR", every: 1, unit: "month" }], next: soon, url: URL_A } }]]);
  install({ ...APPS, "dev.mini.bills": "0.30.0" }); await act(async () => { offersTab.value = null; }); await open();
  expect(buttons()).toContain("Copy Hall"); expect(buttons()).not.toContain("Add to Bills: Hall");
  install(APPS); await act(async () => { offersTab.value = null; tabs.value = { ...tabs.value, activeId: "p" }; }); await open("p");
  expect(buttons().every((b) => b?.startsWith("Copy"))).toBe(true);
});

describe("dates and a booking", () => {
  const FLIGHT = { "@type": "FlightReservation", reservationFor: { "@type": "Flight", flightNumber: "AI 121", departureTime: "2099-05-14T22:40:00+05:30" } };
  /** The page also answers the scripts for its dates and its booking. */
  const whole = (things: unknown[] = []) => evalIn.mockImplementation(async (_id: string, script: string) => (script === pageDatesScript() ? { url: URL_A, lines: [{ text: "12 March 2099", under: "Spring fair" }, { text: "14 March 2099", under: "Book swap" }] }
    : script === pageBookingScript() ? { url: URL_A, things: [FLIGHT], lines: [] } : script.includes("aria-rowcount") ? { url: URL_A, tables: [], more: 0 } : { v: 1, url: URL_A, title: "Harbour Hall", things }));
  beforeEach(async () => { list.mockResolvedValue([{ appId: "dev.mini.schedule" }, { appId: "dev.mini.trips" }]); await lookForSchedule(-1); });
  afterEach(async () => { list.mockResolvedValue([]); await lookForSchedule(-1); });

  it("are listed for everyone, each with its one button, and nothing else without the Labs switch", async () => {
    settings.value = { labsPageOffers: false }; whole([thing.recipe]); await open();
    expect(buttons()).toEqual(["Add to a trip: Flight AI 121", "Choose dates: Dates on this page"]);
    expect(text()).toContain("Spring fair, Book swap"); expect(text()).not.toContain("Lemon tart");
    expect(send).not.toHaveBeenCalled();
    await press("Choose dates: Dates on this page");
    expect(send.mock.calls.map(([r]) => r.intent)).toEqual(["pick.dates"]);
    expect(text()).toContain("Opened in Schedule"); expect(text()).toContain("Tick the ones you want there.");
    await press("Add to a trip: Flight AI 121");
    expect(send).toHaveBeenLastCalledWith({ intent: "pick.booking", data: expect.objectContaining({ url: URL_A }) }); expect(text()).toContain("Opened in Trips");
  });
  it("stand first with the switch on, are not sent once the page moved on, and say so when no app opens", async () => {
    whole([thing.recipe]); await open();
    expect([...document.querySelectorAll(".po-group h3")].map((x) => x.textContent)).toEqual(["Booking", "Dates", "Recipe"]);
    send.mockResolvedValue({ ok: false, status: "error" }); await press("Choose dates: Dates on this page");
    expect(toast).toHaveBeenCalledWith("Mini couldn’t open Schedule. Try again."); expect(text()).not.toContain("Opened in");
    send.mockClear(); pages.value = { ...pages.value, a: { ...pages.value.a, loadCompletion: 2 } }; await settle();
    expect(text()).toContain("This page has changed"); expect(send).not.toHaveBeenCalled();
  });
  it("shows what was read before it opened, without reading the page again", async () => {
    whole(); const read = await readPage("a"); if (read.state !== "ready") throw new Error("not read"); handed.list = { read, here: { takes: new Set(), names: new Map() } }; request.mockClear(); const n = evalIn.mock.calls.length; await open();
    expect(buttons()).toHaveLength(2); expect(evalIn).toHaveBeenCalledTimes(n); expect(request).not.toHaveBeenCalled(); expect(handed.list).toBeUndefined();
  });
});
