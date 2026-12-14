// @vitest-environment happy-dom
// Kin, round two hundred and ninety-one: one phrase per act. Round two hundred and eighty-eight gave the palette's rows for
// single relatives their words ("Open Retry plan beside this", "Show Durable queues in the window Queues"), but the pulled
// thread's own buttons still said "Show Queues, the window Durable queues is in" (its tooltip "Durable queues is in the window
// Queues. Show that window") and "Open Retry plan beside Back pressure" (its tooltip "Open beside Back pressure"), and the
// status line after a window was shown said "Showing Queues, the window Durable queues is in." Now the thread's buttons are
// named, and their tooltips read, in the very words of the palette's row for the same relative (window, Open beside, Reopen,
// Open in Notes), and the status line says "Showing Durable queues in the window Queues." whichever asked. And round two
// hundred and eighty-eight left out a closed note's row whenever a cited or made row read the same, so two different notes of
// one title showed one row; now a closed note is left out only when a found row of the chat in front stands for that very note
// (a note Notes says this chat made, one found row for one note), so a different note of the same title keeps its row.
// The rows are the real apps' (the Browser's `tabToEntry`, Notes' `sidebarEntries` and `kinThere`, the Agent's `chatEntries`
// and `foundEntries`), with the shell's real palette rows, handlers and Rooms sidebar. With the lab off: no row, no button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries, foundEntries, type FoundRun } from "../../../../../apps/agent/src/ui/sidebar";
import { keptClosedIds, type ClosedTab } from "../../../../../apps/browser/src/core/closed";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import { kinThere } from "../../../../../apps/notes/src/kinOpen";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom, toggleKin } from "../../state/roomsStore";
import type { RuntimeBus, RuntimePeer } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_BESIDE_PREFIX, KIN_CLOSED_NOTE_PREFIX, KIN_REOPEN_PREFIX, KIN_WINDOW_PREFIX, isKinOneRow } from "../roomsCommands";
import { frameById } from "../bridge";
import { sidebarCommand, sidebarQuery } from "./commands";
import { KIN_KEPT_ACTION, KIN_RECLOSE_ACTION, KIN_REOPEN_ACTION, KIN_THERE_ACTION, kinKept, kinKeptAtOpen, kinNotKept, kinThereAtOpen } from "./kinReopen";
import { RoomsList } from "./Rooms";

const { bus } = vi.hoisted(() => ({ bus: { current: null as null | Partial<RuntimeBus> } }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarQuery: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<typeof import("../../state/runtimeBus")>()), runtimeBus: () => bus.current }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
function must<T>(x: T | null | undefined, what = "value"): T { if (x == null) throw new Error(`missing ${what}`); return x; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = 1_800_000_000_000;
const view = (title: string) => [{ id: "main", title, slots: ["pane", "dock", "sidebar-panel"] }];
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: view(name) } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
/** What the host does with a published row: it stamps the app that published it (and the view, for a note). */
const stamp = (appId: string, ownerInstance?: string) => (e: object): SbEntry => ({ ...e, appId, ...(ownerInstance ? { ownerInstance } : {}) }) as SbEntry;
/** A row with the links a room keeps once the other row has gone (the apps publish a link only while both are open). */
const linked = (e: SbEntry | undefined, from: SbEntry["from"]): SbEntry => ({ ...must(e, "row"), from });

/** Tabs as the Browser publishes them, each held by a Browser view: "b" is this window's own pane; "b9" and "b4" are elsewhere. */
function browserRows(list: { id: string; title: string; view: string; at: number; tab?: Partial<Tab> }[]): SbEntry[] {
  const tabs = list.map((t) => ({ id: t.id, url: `https://example.com/${t.id}`, title: t.title, lastActive: T - t.at, openedAt: T - t.at, ...t.tab }) as Tab);
  const state = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1 } as TabsState;
  const owners = Object.fromEntries(list.map((t) => [t.id, { instance: t.view }]));
  return tabs.map((t, i) => stamp(B)(tabToEntry(t, state, i, { now: T, activeId: state.activeId, owners } as never)));
}
const note = (id: string, text: string, o: Partial<Note> = {}): Note => ({ id, text, pinned: true, createdAt: T - 900, updatedAt: T - 800, ...o }) as Note;
const peer = (windowId: string, title: string, views: string[]): RuntimePeer => ({ windowId, title, views: views.map((id) => ({ appId: B, viewId: "main", id })), focusedAt: 0 });

// ---- the thread: "Back pressure" is in front, in this window's Browser pane.
//   came from:   Queue design (open here) ← Lunch menu (closed, two steps back); Tax form (closed); Old plan (a note, unpinned)
//   came from it: Durable queues (window "Queues"), Ring buffers (window "Reading"), Retry plan (here) → Backoff math (here,
//                two steps on), Queue notes (a pinned note), and a private tab
const [BACK0, DESIGN0, LUNCH, TAX, DURABLE0, RING0, RETRY0, BACKOFF0, PRIV0] = browserRows([
  { id: "t2", title: "Back pressure", view: "b", at: 400 },
  { id: "t1", title: "Queue design", view: "b", at: 500 },
  { id: "t0", title: "Lunch menu", view: "b", at: 600 },
  { id: "t3", title: "Tax form", view: "b", at: 650 },
  { id: "t9", title: "Durable queues", view: "b9", at: 300 },
  { id: "t4", title: "Ring buffers", view: "b4", at: 290 },
  { id: "t5", title: "Retry plan", view: "b", at: 280 },
  { id: "t6", title: "Backoff math", view: "b", at: 200 },
  { id: "t7", title: "Salary page", view: "b", at: 270 },
]);
const BACK = linked(BACK0, [{ rel: "opened", id: "t1" }, { rel: "forked", id: "t3" }, { rel: "opened", id: "n_old", appId: N }]);
const DESIGN = linked(DESIGN0, [{ rel: "opened", id: "t0" }]);
const DURABLE = linked(DURABLE0, [{ rel: "opened", id: "t2" }]);
const RING = linked(RING0, [{ rel: "opened", id: "t2" }]);
const RETRY = linked(RETRY0, [{ rel: "opened", id: "t2" }]);
const BACKOFF = linked(BACKOFF0, [{ rel: "opened", id: "t5" }]);
const PRIV: SbEntry = { ...linked(PRIV0, [{ rel: "opened", id: "t2" }]), private: true };
const OLD = note("n_old", "Old plan\nbody");
const QNOTES = linked(notesEntries([note("n_q", "Queue notes\nbody")]).map(stamp(N, "nn"))[0], [{ rel: "opened", id: "t2", appId: B }]);
const OPEN_ROWS = [BACK, DESIGN, DURABLE, RING, RETRY, BACKOFF, PRIV, QNOTES];
/** The Browser keeps both closed tabs; Notes still has Old plan. */
const CLOSED: ClosedTab[] = [{ url: "https://example.com/t0", title: "Lunch menu", closedAt: T - 30, tabId: "t0" }, { url: "https://example.com/t3", title: "Tax form", closedAt: T - 20, tabId: "t3" }];
const STORED = new Map<string, unknown>([["n_old", { ...OLD, pinned: false }]]);

let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  host = document.createElement("div");
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("nn", N), v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  peerWindows.value = [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b9"])];
  selfWindowTitle.value = "";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
  kinNotKept.value = new Set();
  kinKept.value = null;
  kinKeptAtOpen.value = null;
  kinThereAtOpen.value = null;
  bus.current = { focus: vi.fn(), showTab: vi.fn() };
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
  // The apps' own answers as the palette opens: the Browser's recently closed tabs, and Notes' lookup.
  vi.mocked(sidebarQuery).mockImplementation(async (appId, cmd, args) => {
    if (cmd !== "action") return null;
    if (appId === B && args.action === KIN_KEPT_ACTION) return { ok: true, kept: keptClosedIds(CLOSED, args.ids, new Set()) };
    if (appId === N && args.action === KIN_THERE_ACTION) return { done: true, there: await kinThere(args.ids, { live: async () => [], stored: async (id) => STORED.get(id), current: () => true }) };
    return null;
  });
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  peerWindows.value = [];
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.unstubAllGlobals();
});

/** The thread seen with everything open (so the palette can name the closed ones, as the thread does), then closed. */
function seenThenClosed() {
  sidebarEntries.value = [...OPEN_ROWS, must(LUNCH), must(TAX), ...notesEntries([OLD]).map(stamp(N, "nn"))];
  sidebarEntries.value = OPEN_ROWS;
}
const kinRows = () => paletteCommands().filter((c) => c.available() && c.name.startsWith("rooms.kin"));
const oneRows = () => kinRows().filter((c) => isKinOneRow(c.name));
/** The relative's key a single-relative palette row names. */
const keyOfRow = (name: string) => decodeURIComponent(name.slice(name.indexOf(":") + 1));
/** Draw the Rooms sidebar and pull the thread of `e`. */
function pulled(e: SbEntry) {
  act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
  act(() => { toggleKin(keyOf(e)); });
  expect(kinShown.value).toBe(keyOf(e));
}
/** The thread's line for the relative called `name`. */
const lineOf = (name: string) => must([...host.querySelectorAll<HTMLElement>(".rm-kin-list li")].find((li) => li.querySelector(".rm-kin-item .t")?.textContent === name), `line ${name}`);
/** The buttons on a thread's line other than the line itself, by their names. */
const buttonsOn = (li: HTMLElement) => [...li.querySelectorAll<HTMLButtonElement>("button.rm-kin-beside")];
/** Wait, within a bound, until `ok` holds. */
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 50 && !ok(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
}
const said = async (text: string) => { await until(() => politeText.value === text, `"${text}" (heard "${politeText.value}")`); return politeText.value; };

describe("the pulled thread's buttons and the palette's rows say one phrase per act", () => {
  beforeEach(() => { labKin.value = true; seenThenClosed(); saveAsRoom({ name: "Research" }); });

  it("names each button, and its tooltip, in the very words of the palette's row for that relative", () => {
    pulled(BACK);
    const rows = oneRows();
    // Every act is here: Reopen, Open in Notes, Open beside and the window rows.
    expect(rows.map((r) => r.name.split(":")[0]).sort()).toEqual(expect.arrayContaining(["rooms.kinBesideOne", "rooms.kinClosedNote", "rooms.kinReopen", "rooms.kinWindow"]));
    for (const r of rows) {
      // The relative the row names, found on the thread by the name the thread gives it.
      const title = r.title.replace(/^Reopen |^Open |^Show /, "").replace(/ in Notes$| beside this$| in the window \S+$| in another window$/, "");
      const btn = buttonsOn(lineOf(title)).find((b) => b.getAttribute("aria-label") === r.title);
      expect(btn, r.title).toBeTruthy();
      expect(must(btn).title, r.title).toBe(r.title);
    }
    expect(rows.map((r) => r.title)).toEqual(expect.arrayContaining([
      "Reopen Lunch menu", "Reopen Tax form", "Open Old plan in Notes", "Open Retry plan beside this", "Open Queue design beside this",
      "Show Durable queues in the window Queues", "Show Ring buffers in the window Reading",
    ]));
    // No thread button says it the old way.
    const said = [...host.querySelectorAll<HTMLButtonElement>(".rm-kin-list button")].flatMap((b) => [b.title, b.getAttribute("aria-label") ?? ""]).join("|");
    expect(said).not.toMatch(/, the window|Show that window|beside Back pressure|Open beside /);
  });

  it("the window button and the window row say the same in the status line, and do the same", async () => {
    pulled(BACK);
    const btn = must(buttonsOn(lineOf("Durable queues")).find((b) => b.classList.contains("rm-kin-window")), "window button");
    expect(btn.getAttribute("aria-label")).toBe("Show Durable queues in the window Queues");
    act(() => { btn.click(); });
    expect(await said("Showing Durable queues in the window Queues.")).toBeTruthy();
    const fromThread = [vi.mocked(must(bus.current?.focus)).mock.calls.slice(), vi.mocked(must(bus.current?.showTab)).mock.calls.slice()];
    bus.current = { focus: vi.fn(), showTab: vi.fn() };
    resetAnnouncements();
    const row = must(oneRows().find((r) => r.name.startsWith(KIN_WINDOW_PREFIX) && keyOfRow(r.name) === keyOf(DURABLE)), "window row");
    expect(row.title).toBe(btn.getAttribute("aria-label"));
    expect(runCommand(row.name)).toBe(true);
    expect(await said("Showing Durable queues in the window Queues.")).toBeTruthy();
    expect([vi.mocked(must(bus.current?.focus)).mock.calls, vi.mocked(must(bus.current?.showTab)).mock.calls]).toEqual(fromThread);
  });

  it("with one other window, both say another window", async () => {
    peerWindows.value = [peer("w3", "Main", ["b9", "b4"])];
    pulled(BACK);
    const btn = must(buttonsOn(lineOf("Ring buffers")).find((b) => b.classList.contains("rm-kin-window")), "window button");
    expect(btn.getAttribute("aria-label")).toBe("Show Ring buffers in another window");
    expect(btn.title).toBe("Show Ring buffers in another window");
    expect(oneRows().map((r) => r.title)).toContain("Show Ring buffers in another window");
    act(() => { btn.click(); });
    expect(await said("Showing Ring buffers in another window.")).toBeTruthy();
  });

  it("Reopen and Open in Notes say the same from the thread and from the palette", async () => {
    vi.mocked(sidebarCommand).mockImplementation(async (e, cmd, args) => {
      if (e.appId === B && cmd === "action" && args?.action === KIN_REOPEN_ACTION) return { ids: [e.id], undo: `${KIN_RECLOSE_ACTION}${e.id}` };
      if (e.appId === N && cmd === "activate") return { opened: true };
      return null;
    });
    pulled(BACK);
    const reopen = must(buttonsOn(lineOf("Tax form")).find((b) => b.getAttribute("aria-label") === "Reopen Tax form"), "Reopen");
    act(() => { reopen.click(); });
    const reopened = await said("Reopened Tax form in the background.");
    resetAnnouncements();
    const reopenRow = must(oneRows().find((r) => r.name.startsWith(KIN_REOPEN_PREFIX) && r.title === "Reopen Tax form"), "Reopen row");
    expect(runCommand(reopenRow.name)).toBe(true);
    expect(await said(reopened)).toBeTruthy();
    resetAnnouncements();
    const open = must(buttonsOn(lineOf("Old plan")).find((b) => b.getAttribute("aria-label") === "Open Old plan in Notes"), "Open in Notes");
    expect(open.title).toBe("Open Old plan in Notes");
    act(() => { open.click(); });
    const opened = await said("Opened Old plan in Notes.");
    resetAnnouncements();
    const noteRow = must(oneRows().find((r) => r.name.startsWith(KIN_CLOSED_NOTE_PREFIX)), "note row");
    expect(noteRow.title).toBe(open.getAttribute("aria-label"));
    expect(runCommand(noteRow.name)).toBe(true);
    expect(await said(opened)).toBeTruthy();
  });

  it("Open beside is named as its row, beside this, and the line names the row it opens beside", () => {
    pulled(BACK);
    const besideRows = oneRows().filter((r) => r.name.startsWith(KIN_BESIDE_PREFIX));
    expect(besideRows.length).toBeGreaterThan(0);
    for (const r of besideRows) {
      const btn = must(buttonsOn(lineOf(r.title.slice("Open ".length, -" beside this".length))).find((b) => b.getAttribute("aria-label") === r.title), r.title);
      expect(btn.title).toBe(r.title);
    }
    // The thread calls the row it is about "this tab" on its own line, so "this" is the same row in both places.
    expect(host.querySelector(".rm-kin-here .sb-meta")?.textContent).toBe("this tab");
  });
});

describe("a closed note is left out only for the very note a found row opens", () => {
  beforeEach(() => { labKin.value = true; });
  const CONV = { id: "c1", title: "Queues chat", updatedAt: T - 100, lastRunId: "r1", lastStatus: "done" as const };
  const CHAT = must(chatEntries([CONV as never], "c1").map(stamp(A))[0], "chat row");
  const made = (...ids: string[]) => ids.map((id) => ({ action: "notes.create.v1", app: N, id, title: "Queue plan", existed: false, at: T - 840 }));
  const run = (files: object[]) => ({ id: "r1", conversationId: "c1", startedAt: T - 900, endedAt: T - 800, steps: [], sources: [], files }) as unknown as FoundRun;
  const madeNote = (id: string) => note(id, "Queue plan\nbody", { madeBy: { appId: A, id: "c1" } } as Partial<Note>);
  /** The chat in front, with `found` rows, and Notes' rows `notes`, kept by a room, then gone from the sidebar. */
  function keptThenGone(found: SbEntry[], notes: SbEntry[], extra: SbEntry[] = []) {
    layout.value = { mode: 3, items: [v("a", A), v("nn", N), v("b", B)] };
    focusedId.value = "a";
    sidebarEntries.value = [CHAT, ...found, ...notes, ...extra];
    saveAsRoom({ name: "Research" });
    sidebarEntries.value = [CHAT, ...found, ...extra];
  }
  const planRows = () => kinRows().filter((r) => r.title === "Open Queue plan in Notes").map((r) => `${r.name.split(":")[0]} ${keyOfRow(r.name)}`);

  it("the note the chat made, which its found row opens, still has one row", () => {
    const found = foundEntries(CONV, run(made("n_plan"))).map(stamp(A));
    keptThenGone(found, notesEntries([madeNote("n_plan")]).map(stamp(N, "nn")));
    expect(planRows()).toEqual([`rooms.kinNote ${must(found[0]).id}`]);
  });

  it("a different note with the same title, not made by the chat, keeps its own row", () => {
    // A tab the chat's run found, and a note saved from that tab: two steps from the chat, never made by it.
    const [TAB] = browserRows([{ id: "t9", title: "Durable queues", view: "b", at: 300, tab: { agent: true, run: { id: "r1", foundBy: { appId: A, id: "c1" } } } }]);
    const other = notesEntries([note("n_other", "Queue plan\nbody", { source: { appId: B, id: "t9" } } as Partial<Note>)]).map(stamp(N, "nn"));
    const found = foundEntries(CONV, run(made("n_plan"))).map(stamp(A));
    keptThenGone(found, [...notesEntries([madeNote("n_plan")]).map(stamp(N, "nn")), ...other], [must(TAB)]);
    // Round two hundred and eighty-eight matched by the words, so this note's row was left out too.
    expect(planRows()).toEqual([`rooms.kinNote ${must(found[0]).id}`, `rooms.kinClosedNote ${N}\u001fn_other`]);
  });

  it("two notes of one title that the chat made, one listed by the chat, show two rows", () => {
    // The chat's run made two notes called Queue plan; the chat's found rows name one of them.
    const found = foundEntries(CONV, run(made("n_plan"))).map(stamp(A));
    keptThenGone(found, notesEntries([madeNote("n_plan"), { ...madeNote("n_plan2"), updatedAt: T - 700 }]).map(stamp(N, "nn")));
    const rows = planRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(`rooms.kinNote ${must(found[0]).id}`);
    expect([`rooms.kinClosedNote ${N}\u001fn_plan`, `rooms.kinClosedNote ${N}\u001fn_plan2`]).toContain(rows[1]);
  });

  it("two notes of one title that the chat made, both listed by the chat, show those two rows and no more", () => {
    const found = foundEntries(CONV, run(made("n_plan", "n_plan2"))).map(stamp(A));
    expect(found).toHaveLength(2);
    keptThenGone(found, notesEntries([madeNote("n_plan"), { ...madeNote("n_plan2"), updatedAt: T - 700 }]).map(stamp(N, "nn")));
    expect(planRows()).toEqual(found.map((e) => `rooms.kinNote ${e.id}`));
  });

  it("nothing is asked or sent to tell them apart", () => {
    const found = foundEntries(CONV, run(made("n_plan"))).map(stamp(A));
    keptThenGone(found, notesEntries([madeNote("n_plan"), { ...madeNote("n_plan2"), updatedAt: T - 700 }]).map(stamp(N, "nn")));
    void planRows();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
  });
});

describe("with the lab off", () => {
  it("no row and no thread button, and nothing said", () => {
    seenThenClosed();
    saveAsRoom({ name: "Research" });
    expect(labKin.value).toBe(false);
    expect(oneRows()).toEqual([]);
    act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
    act(() => { toggleKin(keyOf(BACK)); });
    expect(host.querySelectorAll(".rm-kin-beside").length).toBe(0);
    expect(politeText.value).toBe("");
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
  });
});
