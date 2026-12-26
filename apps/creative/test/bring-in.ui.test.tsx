// @vitest-environment happy-dom
// "Bring in from other apps…" (BringIn.tsx) in an open session: More or B opens a sheet of what the other apps have, picks survive another tab and
// another search, one button adds them as one step with Undo, and nothing is asked of any app before the sheet is open.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELD_KEY, readHeld } from "../src/cardSource";
import type { Card, Entry, Item, Person } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const LISTS = ["teamboard.tasks.list.v1", "notes.list.v1", "notes.search.v1", "browser.tabs.list.v1", "browser.bookmarks.list.v1"];
const fx = vi.hoisted(() => ({ room: undefined as unknown, kind: "workspace", readOnly: false, invoke: vi.fn(), cap: vi.fn(), openView: vi.fn(), kv: new Map<string, unknown>(), narrow: false, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: fx.kind, key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async () => { const r = (fx.room as Shared).as({ id: "u_ana", name: "Ana" }, fx.readOnly); return { ...r, scope: { ...r.scope, kind: fx.kind, account: "acc", orgId: "org", workspaceId: "ws_1", ...(fx.kind === "project" ? { projectId: "prj_1" } : {}) } }; },
    },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, invoke: fx.invoke, call: async () => ({ board: { columns: [] }, tasks: [] }),
    settings: fx.settings, on: () => () => {}, onActive: () => () => {}, ui: { setTitle: () => {}, openView: fx.openView }, request: async () => ["browser", "notes", "teamboard"].map((a) => ({ id: `dev.mini.${a}`, enabled: true })),
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); } }, onViewParams: () => () => {}, activeInterval: () => () => {},
  },
}));
const { Session } = await import("../src/Session");
const { ASK_AFTER_MS } = await import("../src/BringIn");

const BEN: Person = { id: "u_ben", name: "Ben" }, NOW = Date.now();
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "agenda", by: BEN, at: NOW - 1000, ...o } });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
let answers: Record<string, unknown>, root: HTMLDivElement, room: Shared, here: string[];
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); fx.kv.clear(); fx.openView.mockReset(); fx.kind = "workspace"; fx.readOnly = false; fx.narrow = false; here = LISTS;
  for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  answers = {
    "teamboard.tasks.list.v1": { board: { columns: COLUMNS }, tasks: [{ id: "t1", title: "Fix login", columnId: "todo", assignee: "Priya" }, { id: "t2", title: "Ship the beta", columnId: "todo" }, { id: "t3", title: "Old thing", columnId: "done" }] },
    "notes.list.v1": { notes: [{ id: "n_1", title: "Trip plan", text: "Trip plan\nThe code is 4711", updatedAt: NOW }] },
    "notes.search.v1": { notes: [{ id: "n_2", title: "Hotels", text: "Hotels\nlogin at the desk", updatedAt: NOW }] },
    "browser.tabs.list.v1": { tabs: [{ url: "https://docs.example/a", title: "The docs", lastActive: 2 }] },
    "browser.bookmarks.list.v1": { bookmarks: [] },
  };
  fx.cap.mockReset().mockImplementation(async () => ({ actions: here.map((id) => ({ id })) }));
  fx.invoke.mockReset().mockImplementation(async (action: string) => { const a = answers[action]; if (a instanceof Error) throw a; return { status: "ok", output: a }; });
  room = sharedRoom();
  root = document.body.appendChild(document.createElement("div"));
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (/max-width/.test(q) ? ({ matches: fx.narrow, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } as unknown as MediaQueryList) : real(q)));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove(); vi.restoreAllMocks();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog")) n.remove();
});
const settle = async () => { for (let n = 0; n < 4; n++) await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); }); };
async function open(entries: Entry<Item>[] = []) {
  room = sharedRoom(entries); fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Weekly sync", kind: "meeting" }} onBack={() => {}} />, root); });
  await settle();
}
const key = async (k: string, on: Element = document.activeElement ?? document.body) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const bring = async () => { await key("b", document.body); };
const sheet = () => document.body.querySelector<HTMLElement>(".creative-bring-in");
const button = (name: string, within: ParentNode | null = sheet()) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const press = async (name: string, within?: ParentNode) => { const b = button(name, within ?? sheet()); if (!b) throw new Error(`No ${name}`); await act(async () => { b.click(); }); await settle(); };
const rows = () => [...(sheet()?.querySelectorAll<HTMLElement>(".bring-list li") ?? [])];
const titles = () => rows().map((r) => r.querySelector(".bring-words")?.textContent);
const tick = (title: string) => { const i = rows().find((r) => r.textContent?.includes(title))?.querySelector("input"); if (!i) throw new Error(`No ${title}`); return i; };
const pick = async (...of: string[]) => { for (const t of of) await act(async () => { tick(t).click(); }); };
const field = () => sheet()?.querySelector<HTMLInputElement>(".bring-find input") as HTMLInputElement;
const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { await new Promise((r) => setTimeout(r, ASK_AFTER_MS + 20)); }); await settle(); };
const primary = () => sheet()?.querySelector<HTMLButtonElement>(".df .btn.primary");
const asked = () => fx.invoke.mock.calls.map(([a]) => a as string);
const cards = () => room.ids().map((id) => room.value(id)).filter((v): v is Card => v?.t === "card");
const notice = () => root.querySelector(".creative-notice")?.textContent ?? "";
const laneCards = (id: string) => [...root.querySelectorAll<HTMLElement>(`[data-lane="${id}"] .card[data-card]`)];

describe("opening it", () => {
  it("is a row in More, and asks no app anything before it is open", async () => {
    await open();
    expect(asked()).toEqual([]);
    button("More", root)?.focus();
    await press("More", root);
    const row = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith("Bring in from other apps…"));
    expect(row?.getAttribute("aria-keyshortcuts")).toBe("B");
    await act(async () => { row?.click(); });
    await settle();
    expect(titles()).toEqual(["Fix login", "Ship the beta"]);
    expect(rows()[0]?.textContent).toBe("Fix loginPriya · To do");
    // Only what is looked at is read, for the session's own workspace, and never by raising a question.
    expect(fx.invoke.mock.calls).toEqual([["teamboard.tasks.list.v1", { limit: 500 }, { context: { account: "acc", org: "org", workspace: "ws_1" }, waitMs: 0 }]]);
    expect([document.activeElement, primary()?.textContent, primary()?.disabled]).toEqual([field(), "Add cards", true]);
    await press("Cancel");
    expect([sheet(), room.ids()]).toEqual([null, []]);
    expect(document.activeElement).toBe(button("More", root));
  });

  it("is not there for someone who can only look, and B is a letter in a field", async () => {
    await open([card("a")]);
    const add = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    add?.focus();
    await key("b");
    expect(sheet()).toBeNull();
    await act(() => render(null, root));
    fx.readOnly = true;
    await open([card("a")]);
    await bring();
    expect(sheet()).toBeNull();
    await press("More", root);
    expect([...document.body.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).not.toContain("Bring in from other apps…B");
  });

  it("can be run from the session's commands", async () => {
    fx.settings.labsCommands = true;
    await open();
    await key("k", document.body);
    const row = [...document.body.querySelectorAll<HTMLElement>(".cmd-row")].find((r) => r.textContent?.includes("Bring in from other apps…"));
    await act(async () => { row?.click(); });
    await settle();
    expect(titles()).toEqual(["Fix login", "Ship the beta"]);
  });
});

describe("picking and adding", () => {
  it("adds them to a lane people made themselves", async () => {
    await open([card("a"), { id: "lane:own-risks01", value: { t: "lane", title: "Risks", color: "", pos: 9000, gone: "", by: BEN, at: 1 } }]);
    root.querySelector<HTMLTextAreaElement>('[data-lane="own-risks01"] .lane-add textarea')?.focus();
    await act(async () => { (document.activeElement as HTMLElement).blur(); });
    await bring();
    await pick("Fix login");
    await act(async () => { primary()?.click(); });
    await settle();
    expect(laneCards("own-risks01").map((c) => c.querySelector(".card-text")?.textContent)).toEqual(["Fix login"]);
    expect(notice()).toContain("Risks");
  });

  it("keeps picks over tabs and searches, adds them as one step from where each came, and Undo takes them off", async () => {
    await open([card("a", { text: "Mine" })]);
    root.querySelector<HTMLTextAreaElement>('[data-lane="notes"] .lane-add textarea')?.focus();
    await act(async () => { (document.activeElement as HTMLElement).blur(); });
    await bring();
    await pick("Fix login");
    await press("Pages");
    await pick("The docs");
    await press("Notes");
    await type("desk");
    expect([titles(), fx.invoke.mock.calls.at(-1)?.slice(0, 2)]).toEqual([["Hotels"], ["notes.search.v1", { query: "desk", limit: 51 }]]);
    await pick("Hotels");
    expect(primary()?.textContent).toBe("Add 3 cards");
    await press("Tasks");
    await type("");
    expect(tick("Fix login").checked).toBe(true);
    await press("Show picked");
    expect(titles()).toEqual(["Fix login", "The docs", "Hotels"]);
    await press("Show all");
    // The lane the keyboard was in last.
    expect(sheet()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("Notes");
    expect(sheet()?.textContent).toContain("Everyone in this session will see the titles and page addresses you bring in.");
    await press("Add 3 cards");
    expect(sheet()).toBeNull();
    expect(notice()).toContain("3 cards added to Notes.");
    expect(laneCards("notes").map((c) => [c.querySelector(".card-text")?.textContent, c.querySelector(".card-source")?.textContent])).toEqual([["Fix login", "Board"], ["The docs", "docs.example"], ["Hotels", "Notes"]]);
    expect(document.activeElement).toBe(laneCards("notes")[0]);
    // A note's place stays on this device in a session others can open; its text went nowhere.
    const made = cards().filter((c) => c.text !== "Mine");
    expect(made.map((c) => (c.source as { app?: string } | undefined)?.app)).toEqual(["dev.mini.teamboard", "dev.mini.browser", undefined]);
    expect(readHeld(fx.kv.get(HELD_KEY)).map((r) => r.source.ref)).toEqual([{ kind: "note", id: "n_2", title: "Hotels" }]);
    expect(JSON.stringify([made, fx.kv.get(HELD_KEY)])).not.toMatch(/4711|at the desk/);
    // Brought in once, they are there: the sheet says so and does not take them again.
    await bring();
    expect([tick("Fix login").disabled, rows()[0]?.textContent, tick("Ship the beta").disabled]).toEqual([true, "Fix loginAlready here", false]);
    await press("Cancel");
    await press("Undo", root);
    expect(cards().map((c) => c.text)).toEqual(["Mine"]);
  });

  it("goes by the keys: Down into the list, Space or a press ticks, a letter goes on in the search, Escape clears it first", async () => {
    await open();
    await bring();
    expect(rows().map((r) => r.querySelector("input")?.tabIndex)).toEqual([0, -1]);
    await key("ArrowDown");
    expect(document.activeElement).toBe(tick("Fix login"));
    await key("ArrowDown");
    expect([document.activeElement === tick("Ship the beta"), tick("Ship the beta").tabIndex, tick("Fix login").tabIndex]).toEqual([true, 0, -1]);
    await key("ArrowUp"); await key("ArrowUp");
    expect(document.activeElement).toBe(field());
    await key("Enter");
    await key("s");
    expect(document.activeElement).toBe(field());
    await type("old");
    expect(titles()).toEqual(["Old thing"]);
    await type("nowhere");
    expect(sheet()?.querySelector(".bring-box")?.textContent).toBe("Nothing matches “nowhere”.");
    await key("Escape");
    expect([field().value, titles()]).toEqual(["", ["Fix login", "Ship the beta"]]);
    await key("Escape");
    expect(sheet()).toBeNull();
  });

  it("takes 40 at a time and says so, and draws 50 of a long list", async () => {
    answers["teamboard.tasks.list.v1"] = { board: { columns: COLUMNS }, tasks: Array.from({ length: 70 }, (_, i) => ({ id: `t${i}`, title: `Task ${String(i).padStart(2, "0")}`, columnId: "todo" })) };
    await open();
    await bring();
    expect([rows().length, sheet()?.querySelector(".bring-foot")?.textContent]).toEqual([50, "The first 50 are shown. Search to find more."]);
    await pick(...Array.from({ length: 40 }, (_, i) => `Task ${String(i).padStart(2, "0")}`));
    expect([primary()?.textContent, sheet()?.querySelector(".bring-foot")?.textContent]).toEqual(["Add 40 cards", "40 cards is the most at a time.Show picked"]);
    expect([tick("Task 41").disabled, tick("Task 03").disabled]).toEqual([true, false]);
    await pick("Task 03");
    expect(tick("Task 41").disabled).toBe(false);
  });

  it("adds to the lane shown on a narrow window, and says nothing of others in a personal workspace", async () => {
    fx.kind = "personal"; fx.narrow = true;
    await open();
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes("Actions"))?.click(); });
    await settle();
    await bring();
    expect([sheet()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent, sheet()?.textContent?.includes("Everyone")]).toEqual(["Actions", false]);
    expect(fx.invoke.mock.calls[0]?.[2]).toEqual({ waitMs: 0 });
    await pick("Fix login");
    await press("Add 1 card");
    expect([cards().map((c) => [c.text, c.lane]), notice()]).toEqual([[["Fix login", "actions"]], expect.stringContaining("1 card from Board added to Actions.")]);
  });
});

describe("when an app is not there", () => {
  const tabs = () => [...(sheet()?.querySelectorAll('[aria-label="Bring in from"] button') ?? [])].map((b) => b.textContent);
  it("offers only the apps that are here, and no choice of one", async () => {
    here = ["browser.bookmarks.list.v1", "notes.list.v1", "notes.search.v1"];
    await open();
    await bring();
    expect([tabs(), titles()]).toEqual([["Notes", "Pages"], ["Trip plan"]]);
    await press("Pages");
    expect([asked(), sheet()?.querySelector(".bring-box")?.textContent]).toEqual([["notes.list.v1", "browser.bookmarks.list.v1"], "No open pages or bookmarks in Browser."]);
    await press("Cancel");
    here = ["teamboard.tasks.list.v1"];
    await bring();
    expect([tabs(), titles().length]).toEqual([[], 2]);
  });

  it("drops one that refuses and goes on with the next, and says one line when none is left", async () => {
    answers["teamboard.tasks.list.v1"] = Object.assign(new Error("No."), { code: "forbidden" });
    await open();
    await bring();
    expect([tabs(), titles()]).toEqual([["Notes", "Pages"], ["Trip plan"]]);
    await press("Cancel");
    here = ["teamboard.tasks.list.v1"];
    await bring();
    expect(sheet()?.querySelector(".db")?.textContent).toBe("Cards can come from Board, Notes, Browser, Builder and Canvas. None of them can be read here.");
    expect([primary(), button("Close", sheet()?.querySelector(".df") ?? null)?.textContent]).toEqual([null, "Close"]);
  });

  it("says when an app did not answer, and Try again asks it again", async () => {
    const was = answers["teamboard.tasks.list.v1"];
    answers["teamboard.tasks.list.v1"] = Object.assign(new Error("Boom"), { code: "worker_error" });
    fx.kind = "project";
    await open();
    await bring();
    expect(sheet()?.querySelector(".bring-box [role=alert]")?.textContent).toBe("Board did not answer.Try again");
    answers["teamboard.tasks.list.v1"] = { ...(was as object), tasks: [] };
    await press("Try again");
    expect(sheet()?.querySelector(".bring-box")?.textContent).toBe("No open tasks on this project's Board.");
    expect(document.activeElement).toBe(field());
  });

  it("shows the shapes of rows while it waits", async () => {
    let go = () => {};
    const slow = new Promise<void>((r) => { go = r; });
    fx.invoke.mockImplementation(async (action: string) => { await slow; return { status: "ok", output: answers[action] }; });
    await open();
    await bring();
    expect([sheet()?.querySelector(".bring-box")?.getAttribute("aria-busy"), sheet()?.querySelectorAll(".mini-skel").length]).toEqual(["true", 10]);
    go();
    await settle();
    expect([titles().length, sheet()?.querySelector(".bring-box")?.getAttribute("aria-busy")]).toEqual([2, "false"]);
  });
});
