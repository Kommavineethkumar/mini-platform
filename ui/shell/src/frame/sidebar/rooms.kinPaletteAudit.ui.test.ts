// @vitest-environment happy-dom
// Kin, round two hundred and eighty-eight: an audit of the palette's rows for single relatives that rounds two hundred and
// seventy-three to two hundred and eighty-five added ("Reopen …", "Open … in Notes", "Open … beside this", "Show … in the
// window …"), as a person meets them together, with a rich thread the real apps build (the Browser's `tabToEntry`, Notes'
// `sidebarEntries`, the Agent's `chatEntries` and `foundEntries`), the Browser's and Notes' real answers as the palette opens
// (`keptClosedIds`, `kinThere`), the shell's real palette rows and handlers, and the real Palette:
//   - a word like "related" listed every one of them, a dozen beside the thread's own rows, past SIMPLE_FIRST's menu budget;
//     now the palette shows the first four as it ranks them, nearest relative first, and the rest are one press away on "Show
//     what is related to this" and still found by their names;
//   - a tab a cited page's row already brings forward, and a note a made note's row already opens, had a second row that read
//     the same or did the same; now each is offered once;
//   - Open beside and the window rows now say the verb, then the relative's name, as the others do;
//   - a thread lists what it came from farthest first; the rows now go nearest first.
// With the lab off: no row, and the palette's list as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries, foundEntries, type FoundRun } from "../../../../../apps/agent/src/ui/sidebar";
import { keptClosedIds, type ClosedTab } from "../../../../../apps/browser/src/core/closed";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import { kinThere, kinThereAnswer } from "../../../../../apps/notes/src/kinOpen";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { kinGraph, kinThreadListed } from "../../state/rooms";
import { __resetRoomsForTests, kinSeenNames, kinShown, saveAsRoom, toggleKin } from "../../state/roomsStore";
import type { RuntimeBus, RuntimePeer } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_ONE_PALETTE_SHOWN, KIN_WINDOW_PREFIX, checkKinClosedTargets, isKinOneRow, kinClosedName, kinOneRowsCapped } from "../roomsCommands";
import { Palette } from "../Palette";
import { frameById } from "../bridge";
import { sidebarCommand, sidebarQuery } from "./commands";
import { KIN_KEPT_ACTION, KIN_THERE_ACTION, kinKept, kinKeptAtOpen, kinNotKept, kinThereAtOpen, knownInTrash } from "./kinReopen";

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
/** Wait, within a bound, until `snap` reads the same for several turns in a row (the palette loads, asks and draws again). */
async function quiet(snap: () => string): Promise<void> {
  let last = snap(), same = 0;
  for (let i = 0; i < 100 && same < 10; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const next = snap();
    same = next === last ? same + 1 : 0;
    last = next;
  }
}
const kinRows = () => paletteCommands().filter((c) => c.available() && c.name.startsWith("rooms.kin"));
const oneRows = () => kinRows().filter((c) => isKinOneRow(c.name));
/** The real palette, open, with `words` typed; what it lists, by title. */
async function typed(words: string): Promise<string[]> {
  if (!paletteOpen.value) { paletteOpen.value = true; act(() => render(h(Palette, {}), host)); }
  const field = must(host.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
  act(() => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const listed = () => [...host.querySelectorAll('[role="option"] .tl .a')].map((x) => x.textContent ?? "");
  await quiet(() => listed().join("|"));
  return listed();
}
/** The single-relative Kin rows among what the palette lists, by title. */
const oneOf = (listed: string[]) => { const t = new Set(oneRows().map((r) => r.title)); return listed.filter((x) => t.has(x)); };

describe("the palette's rows for single relatives, together", () => {
  beforeEach(() => { labKin.value = true; seenThenClosed(); });

  it("go nearest first, one row per relative, with no two that read the same", () => {
    const rows = oneRows();
    // Every kind is here: two closed tabs, a closed note, Open beside for relatives here (three side by side are offered too, so
    // the nearest has its own), a window row for each tab elsewhere; one step away first, in the thread's order (what it came
    // from, then what came from it, newest first), then two steps away.
    expect(rows.map((r) => r.title)).toEqual([
      "Open Queue design beside this",
      "Reopen Tax form",
      "Open Old plan in Notes",
      "Open Retry plan beside this",
      "Show Ring buffers in the window Reading",
      "Show Durable queues in the window Queues",
      "Open Queue notes beside this",
      "Reopen Lunch menu",
    ]);
    // Backoff math, two steps on, would be a fourth Open beside: past the three of a kind the palette builds, it is reached on
    // the thread ("Show what is related to this"), as before.
    expect(rows.some((r) => r.title.includes("Backoff math"))).toBe(false);
    // Nearest first: the thread itself lists Lunch menu, two steps back, before everything (from where it started).
    const thread = kinThreadListed(kinGraph(sidebarEntries.value, [], undefined, kinSeenNames.value), keyOf(BACK)).list;
    expect(thread[0]?.title).toBe("Lunch menu");
    expect(thread.find((r) => r.title === "Lunch menu")?.depth).toBe(2);
    // One row per relative, and no title twice.
    const keys = rows.map((r) => decodeURIComponent(r.name.slice(r.name.indexOf(":") + 1)));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(kinRows().map((r) => r.title)).size).toBe(kinRows().length);
    // The private tab is never named.
    expect(JSON.stringify(kinRows())).not.toMatch(/Salary|t7/);
  });

  it("say the verb first, then the relative's name, in plain words with no codename or id", () => {
    for (const r of oneRows()) {
      expect(r.title).toMatch(/^(Reopen \S.*|Open \S.* in Notes|Open \S.* beside this|Show \S.* in (the window \S.*|another window))$/);
      expect(`${r.title} ${r.sub}`).not.toMatch(/\bkin\b|\bt\d\b|\bn_\w+|\bb\d\b|\bw\d\b|dev\.mini|:/i);
      expect(r.sub.charAt(0)).toBe(r.sub.charAt(0).toUpperCase());
      expect(r.sub.endsWith(".")).toBe(false);
    }
  });

  it("show at most four at once for a word like related, the nearest, with the rest one press away", async () => {
    // Uncapped there are eight, beside the thread's own rows: more than SIMPLE_FIRST's ten for a menu once they are all listed.
    expect(oneRows().length).toBeGreaterThan(KIN_ONE_PALETTE_SHOWN);
    const listed = await typed("related");
    // The Browser and Notes were asked as it opened, by ids only, and both still have theirs.
    expect(vi.mocked(sidebarQuery).mock.calls.map(([appId, , args]) => [appId, args.action])).toEqual(expect.arrayContaining([[B, KIN_KEPT_ACTION], [N, KIN_THERE_ACTION]]));
    expect(oneOf(listed)).toEqual(["Open Queue design beside this", "Reopen Tax form", "Open Old plan in Notes", "Open Retry plan beside this"]);
    const kin = listed.filter((t) => kinRows().some((r) => r.title === t));
    expect(kin.length).toBeLessThanOrEqual(10);
    // The rest are on the whole thread, one press away.
    expect(listed).toContain("Show what is related to this");
    act(() => { runCommand("rooms.kin"); });
    expect(kinShown.value).toBe(keyOf(BACK));
  });

  it("finds every row by its relative's name, however far down the thread", async () => {
    for (const [words, title] of [
      ["lunch menu", "Reopen Lunch menu"], ["tax form", "Reopen Tax form"], ["old plan", "Open Old plan in Notes"],
      ["durable", "Show Durable queues in the window Queues"], ["ring buffers", "Show Ring buffers in the window Reading"],
      ["retry plan", "Open Retry plan beside this"], ["queue notes", "Open Queue notes beside this"], ["queue design", "Open Queue design beside this"],
    ] as const) {
      const listed = await typed(words);
      expect(oneOf(listed), words).toContain(title);
      expect(oneOf(listed)[0], words).toBe(title);
    }
  });

  it("are listed in full again once the thread is shown in the sidebar, where each relative has its own buttons", () => {
    act(() => { toggleKin(keyOf(BACK)); });
    // The palette's own row for the whole thread is no longer offered, and nothing was dropped from the commands themselves.
    expect(kinRows().some((r) => r.name === "rooms.kin")).toBe(false);
    expect(kinRows().some((r) => r.name === "rooms.kinHide")).toBe(true);
    expect(oneRows()).toHaveLength(8);
    expect(oneRows().map((r) => r.title)).toContain("Reopen Lunch menu");
  });
});

describe("one act, one row", () => {
  beforeEach(() => { labKin.value = true; });
  const CONV = { id: "c1", title: "Queues chat", updatedAt: T - 100, lastRunId: "r1", lastStatus: "done" as const };
  const CHAT = must(chatEntries([CONV as never], "c1").map(stamp(A))[0], "chat row");

  it("a tab elsewhere that the chat's cited page brings forward has that one row, not a window row too", () => {
    const RUN = { id: "r1", conversationId: "c1", startedAt: T - 900, endedAt: T - 800, steps: [], sources: [{ url: "https://example.com/t9", title: "Durable queues" }], files: [] } as unknown as FoundRun;
    const tab = must(browserRows([{ id: "t9", title: "Durable queues", view: "b9", at: 300, tab: { agent: true, run: { id: "r1", foundBy: { appId: A, id: "c1" } } } }])[0]);
    const ring = linked(RING0, [{ rel: "found", id: "c1", appId: A }]);
    sidebarEntries.value = [CHAT, ...foundEntries(CONV, RUN).map(stamp(A)), tab, ring];
    layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
    focusedId.value = "a";
    expect(oneRows().map((r) => `${r.name.split(":")[0]} ${r.title}`)).toEqual([
      "rooms.kinPage Show Durable queues in the window Queues",
      // A related tab elsewhere that no cited page names keeps its own window row.
      "rooms.kinWindow Show Ring buffers in the window Reading",
    ]);
    // The left-out window row, pressed from a key set for it, says why rather than acting twice.
    expect(runCommand(`${KIN_WINDOW_PREFIX}${encodeURIComponent(keyOf(tab))}`)).toBe(false);
  });

  it("a note the chat made, kept by a room after it left the sidebar, has one Open … in Notes row", () => {
    const RUN = { id: "r1", conversationId: "c1", startedAt: T - 900, endedAt: T - 800, steps: [], sources: [], files: [{ action: "notes.create.v1", app: N, id: "n_plan", title: "Queue plan", existed: false, at: T - 840 }] } as unknown as FoundRun;
    const found = foundEntries(CONV, RUN).map(stamp(A));
    const made = notesEntries([note("n_plan", "Queue plan\nbody", { madeBy: { appId: A, id: "c1" } } as Partial<Note>)]).map(stamp(N, "nn"));
    layout.value = { mode: 3, items: [v("a", A), v("nn", N), v("b", B)] };
    focusedId.value = "a";
    sidebarEntries.value = [CHAT, ...found, ...made];
    saveAsRoom({ name: "Research" });
    sidebarEntries.value = [CHAT, ...found];
    expect(kinRows().filter((r) => r.title === "Open Queue plan in Notes").map((r) => r.name.split(":")[0])).toEqual(["rooms.kinNote"]);
  });
});

describe("a closed note in Trash", () => {
  // From round two hundred and eighty-two's "Not built": Notes' answer did not say why a note is not there, so the palette's
  // words could not either. Now Notes names those in Trash (`kinThereAnswer`, its `trash`), and a press says so.
  const BIN = note("n_bin", "Ring notes\nbody");
  const front = linked(BACK0, [{ rel: "opened", id: "n_old", appId: N }, { rel: "opened", id: "n_bin", appId: N }, { rel: "opened", id: "n_gone", appId: N }]);
  /** Notes' real answer, as its App sends it: Old plan in Trash, Ring notes still there, Lost draft deleted for good. */
  const notesAnswer = (withTrash: boolean) => vi.mocked(sidebarQuery).mockImplementation(async (appId, cmd, args) => {
    if (appId !== N || cmd !== "action" || args.action !== KIN_THERE_ACTION) return null;
    const stored = new Map<string, unknown>([["n_old", { ...OLD, pinned: false, trashedAt: T - 5 }], ["n_bin", { ...BIN, pinned: false }]]);
    const { there, trash } = await kinThereAnswer(args.ids, { live: async () => [], stored: async (id) => stored.get(id), current: () => true });
    return withTrash ? { done: true, there, trash } : { done: true, there };
  });
  /** Wait, within a bound, until `ok` holds (Notes answers, and an announcement is set, after a few turns). */
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 50 && !ok(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    if (!ok()) throw new Error(`timed out waiting for ${what}`);
  };
  const answered = () => until(() => kinThereAtOpen.value !== null, "Notes' answer");
  const said = async (text: string) => { await until(() => politeText.value === text, `"${text}" (heard "${politeText.value}")`); return politeText.value; };
  const nameOf = (id: string) => kinClosedName({ key: `${N}\u001f${id}` }, "note");
  beforeEach(() => {
    labKin.value = true;
    sidebarEntries.value = [front, ...notesEntries([OLD, BIN, note("n_gone", "Lost draft\nbody")]).map(stamp(N, "nn"))];
    sidebarEntries.value = [front];
  });

  it("is left out, and a press says it is in Trash and how to bring it back, while a deleted one says Notes can't find it", async () => {
    notesAnswer(true);
    expect(oneRows().map((r) => r.title)).toEqual(["Open Old plan in Notes", "Open Ring notes in Notes", "Open Lost draft in Notes"]);
    checkKinClosedTargets();
    await answered();
    expect(oneRows().map((r) => r.title)).toEqual(["Open Ring notes in Notes"]);
    expect(knownInTrash({ key: `${N}\u001fn_old` })).toBe(true);
    expect(knownInTrash({ key: `${N}\u001fn_gone` })).toBe(false);
    expect(runCommand(nameOf("n_old"))).toBe(false);
    expect(await said("Old plan is in Trash in Notes, so nothing opened. Restore it in Notes to open it.")).toBeTruthy();
    resetAnnouncements();
    expect(runCommand(nameOf("n_gone"))).toBe(false);
    expect(await said("Notes can't find Lost draft in this workspace now, so nothing opened.")).toBeTruthy();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // Only ids went to Notes.
    expect(JSON.stringify(vi.mocked(sidebarQuery).mock.calls)).not.toMatch(/Old plan|Ring notes|Lost draft/);
  });

  it("says only that Notes can't find it when Notes does not say which are in Trash (an older Notes)", async () => {
    notesAnswer(false);
    checkKinClosedTargets();
    await answered();
    expect(knownInTrash({ key: `${N}\u001fn_old` })).toBe(false);
    expect(runCommand(nameOf("n_old"))).toBe(false);
    expect(await said("Notes can't find Old plan in this workspace now, so nothing opened.")).toBeTruthy();
  });

  it("is never said once Notes publishes other rows (the answer no longer holds)", async () => {
    notesAnswer(true);
    checkKinClosedTargets();
    await answered();
    expect(knownInTrash({ key: `${N}\u001fn_old` })).toBe(true);
    sidebarEntries.value = [front, ...notesEntries([note("n_new", "New one\nbody")]).map(stamp(N, "nn"))];
    expect(knownInTrash({ key: `${N}\u001fn_old` })).toBe(false);
  });
});

describe("with the lab off", () => {
  it("lists none of them, and the palette's ranked list is left as it was", async () => {
    seenThenClosed();
    expect(labKin.value).toBe(false);
    expect(oneRows()).toEqual([]);
    const items = [{ id: "command:rooms.kinReopen:x" }, { id: "command:rooms.kinBesideOne:y" }, { id: "command:rooms.kinWindow:z" }, { id: "command:rooms.kinPage:a" }, { id: "command:rooms.kinFile:b" }];
    expect(kinOneRowsCapped(items)).toBe(items);
    const listed = await typed("related");
    expect(listed.some((t) => /^(Reopen|Show what is related)/.test(t))).toBe(false);
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
  });
  it("with it on, keeps the first four single-relative rows as ranked and every other row", () => {
    labKin.value = true;
    const items = ["rooms.kin", "rooms.kinReopen:a", "rooms.kinBesideOne:b", "x.other", "rooms.kinWindow:c", "rooms.kinPage:d", "rooms.kinClosedNote:e", "rooms.kinStack"].map((n) => ({ id: `command:${n}` }));
    expect(kinOneRowsCapped(items).map((i) => i.id.slice(8))).toEqual(["rooms.kin", "rooms.kinReopen:a", "rooms.kinBesideOne:b", "x.other", "rooms.kinWindow:c", "rooms.kinPage:d", "rooms.kinStack"]);
    // Four or fewer: the same array back.
    const few = items.slice(0, 5);
    expect(kinOneRowsCapped(few)).toBe(few);
  });
});
