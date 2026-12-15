// @vitest-environment happy-dom
// Kin, round two hundred and eighty-two: round two hundred and seventy-six's gaps, with rows the real apps build (the Browser's
// `tabToEntry`, Notes' `sidebarEntries`, the Agent's `chatEntries`) and Notes' real answer to the new `kin:there` question
// (apps/notes/src/kinOpen.ts `kinThere`, which Notes' `sidebar.action` listener answers with), through the shell's real palette
// rows and handlers:
//   - the palette asks Notes, as it opens, which closed notes related to what is in front a press of Open would still find
//     (ids only, one question, a ready Notes frame only), and its "Open … in Notes" rows leave out a note in Trash or gone; a
//     press on such a name says so and sends nothing; the answer holds only until Notes publishes another set of rows;
//   - "Open … beside this" for each relative of what is in front other than the nearest, the thread's own Open beside (it read
//     "Open beside: …" until round two hundred and eighty-eight put the relative's name right after the verb).
// With the lab off: nothing asked, listed or said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries } from "../../../../../apps/agent/src/ui/sidebar";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import { KinThereRefusal, kinThere } from "../../../../../apps/notes/src/kinOpen";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { isNoHandler } from "../../state/uiFrames";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_BESIDE_PREFIX, KIN_CLOSED_NOTE_PREFIX, checkKinClosedTargets, kinClosedName } from "../roomsCommands";
import { sidebarCommand, sidebarQuery } from "./commands";
import { KIN_KEPT_ACTION, KIN_THERE_ACTION, KIN_THERE_MAX, canOpenNote, closedNoteIds, kinKept, kinKeptAtOpen, kinNotKept, kinThereAtOpen } from "./kinReopen";
import { Palette } from "../Palette";
import { frameById } from "../bridge";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = 1_800_000_000_000;
const SEP = "\u001f";
const view = (title: string) => [{ id: "main", title, slots: ["pane", "dock", "sidebar-panel"] }];
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: view(name) } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
/** What the host does with a published row: it stamps the app that published it and the view that did. */
const stamp = (appId: string, ownerInstance?: string) => (e: object): SbEntry => ({ ...e, appId, ...(ownerInstance ? { ownerInstance } : {}) }) as SbEntry;

function browserRows(list: Partial<Tab>[]): SbEntry[] {
  const tabs = list.map((t, i) => ({ url: `https://example.com/${t.id ?? i}`, title: `Page ${t.id ?? i}`, lastActive: T - 50 - i, openedAt: T - 60 - i, ...t }) as Tab);
  const state = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1 } as TabsState;
  const owners = Object.fromEntries(tabs.map((t) => [t.id, { instance: "b" }]));
  return tabs.map((t, i) => stamp(B)(tabToEntry(t, state, i, { now: T, activeId: state.activeId, owners } as never)));
}
const note = (id: string, text: string, o: Partial<Note> = {}): Note => ({ id, text, pinned: true, createdAt: T - 900, updatedAt: T - 800, ...o }) as Note;
const notesRows = (list: Note[]): SbEntry[] => notesEntries(list).map(stamp(N, "nn"));

// Three notes, each pinned once (so the sidebar knew their titles, as a thread names them), then unpinned: "Ring buffers" is
// still a live note, "Old plan" is in Trash now, and "Lost draft" was deleted for good.
const RING = note("n_old", "Ring buffers\nDrops the oldest entry.");
const OLD = note("n_bin", "Old plan\nbody");
const LOST = note("n_gone", "Lost draft\nbody");
/** Notes' own data: what its list shows and what its storage keeps, for the real `kinThere`. */
const LIVE: Note[] = [{ ...RING, pinned: false }];
const STORED = new Map<string, unknown>([["n_old", { ...RING, pinned: false }], ["n_bin", { ...OLD, pinned: false, trashedAt: T - 10 }]]);
/** The tab in front ("Back pressure") was opened from each of the three notes (the links a room keeps once a note has no row). */
const BACK: SbEntry = { ...must(browserRows([{ id: "t2", title: "Back pressure", url: "https://example.com/bp" }])[0]), from: ["n_old", "n_bin", "n_gone"].map((id) => ({ rel: "opened", id, appId: N })) };

let host: HTMLElement;
/** Notes' real answer to `kin:there` (App.tsx: `{done: true, there: await kinThere(ids, …)}`); a refusal reaches the shell as no answer. */
const notesAnswer = async (ids: unknown, over: Partial<Parameters<typeof kinThere>[1]> = {}) =>
  ({ done: true, there: await kinThere(ids, { live: async () => LIVE, stored: async (id) => STORED.get(id), current: () => true, ...over }) });
const notesAnswers = () => {
  vi.mocked(sidebarQuery).mockImplementation(async (appId, cmd, args) => {
    if (appId !== N || cmd !== "action" || args.action !== KIN_THERE_ACTION) return null;
    return notesAnswer(args.ids);
  });
};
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
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
  kinNotKept.value = new Set();
  kinKept.value = null;
  kinKeptAtOpen.value = null;
  kinThereAtOpen.value = null;
  sidebarEntries.value = [BACK];
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
  notesAnswers();
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const said = async () => { await settle(); return politeText.value; };
const rows = () => paletteCommands().filter((c) => c.available());
const openTitles = () => rows().filter((c) => c.name.startsWith(KIN_CLOSED_NOTE_PREFIX)).map((c) => c.title);
const nameOf = (id: string) => kinClosedName({ key: `${N}${SEP}${id}` }, "note");
const closed = (id: string) => ({ key: `${N}${SEP}${id}`, entry: null, private: false });

/** The three notes seen pinned (so the palette can name them, as the thread does), then unpinned. */
function seenThenUnpinned() {
  sidebarEntries.value = [...notesRows([RING, OLD, LOST]), BACK];
  sidebarEntries.value = [BACK];
}

describe("the palette's Open in Notes rows ask Notes first", () => {
  beforeEach(() => { labKin.value = true; seenThenUnpinned(); });

  it("asks once as it opens, ids only, and leaves out a note in Trash or gone", async () => {
    // Before the answer nothing is known: all three are offered, as before.
    expect(openTitles()).toEqual(["Open Ring buffers in Notes", "Open Old plan in Notes", "Open Lost draft in Notes"]);
    checkKinClosedTargets();
    await settle();
    // No closed tab on this thread, so the Browser is not asked; Notes is asked once, by ids only.
    expect(vi.mocked(sidebarQuery).mock.calls).toEqual([[N, "action", { id: "n_old", action: KIN_THERE_ACTION, ids: ["n_old", "n_bin", "n_gone"] }]]);
    expect(openTitles()).toEqual(["Open Ring buffers in Notes"]);
    // The pulled thread's Open follows the answer too.
    expect(canOpenNote(closed("n_bin"))).toBe(false);
    expect(canOpenNote(closed("n_old"))).toBe(true);
    // A press on a name left out (a key recorded for it, or a palette left open) says so and sends nothing.
    expect(runCommand(nameOf("n_bin"))).toBe(false);
    expect(await said()).toBe("Notes can't find Old plan in this workspace now, so nothing opened.");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // The one still there opens as before, by its id only.
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
    expect(runCommand(nameOf("n_old"))).toBe(true);
    expect(await said()).toBe("Opened Ring buffers in Notes.");
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([[expect.objectContaining({ appId: N, id: "n_old" }), "activate", { kin: true }]]);
  });

  it("the palette itself asks as it opens, and drops the rows once Notes answers", async () => {
    let answer: () => void = () => {};
    vi.mocked(sidebarQuery).mockImplementationOnce((_a, _c, args) => new Promise((r) => { answer = () => { void notesAnswer(args.ids).then(r); }; }));
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), host));
    const field = must(host.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
    act(() => { field.value = "in notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    const listed = () => [...host.querySelectorAll('[role="option"] .tl .a')].map((x) => x.textContent);
    await flush();
    expect(vi.mocked(sidebarQuery).mock.calls).toEqual([[N, "action", { id: "n_old", action: KIN_THERE_ACTION, ids: ["n_old", "n_bin", "n_gone"] }]]);
    expect(listed()).toEqual(expect.arrayContaining(["Open Ring buffers in Notes", "Open Old plan in Notes", "Open Lost draft in Notes"]));
    answer();
    await flush();
    expect(listed()).toContain("Open Ring buffers in Notes");
    expect(listed()).not.toContain("Open Old plan in Notes");
    expect(listed()).not.toContain("Open Lost draft in Notes");
  });

  it("lets that answer go once Notes publishes another set of rows", async () => {
    checkKinClosedTargets();
    await settle();
    expect(openTitles()).toEqual(["Open Ring buffers in Notes"]);
    // A note pinned since (here, another one): what is there may have changed, so nothing is known until it is asked again.
    act(() => { sidebarEntries.value = [BACK, ...notesRows([note("n_new", "Fresh\nbody")])]; });
    expect(openTitles()).toEqual(["Open Ring buffers in Notes", "Open Old plan in Notes", "Open Lost draft in Notes"]);
    checkKinClosedTargets();
    await settle();
    expect(openTitles()).toEqual(["Open Ring buffers in Notes"]);
  });

  it("changes nothing when Notes does not answer, refuses, or answers oddly, and only the newest question counts", async () => {
    // No Notes open and ready (or an older Notes that answers `{done: false}`).
    vi.mocked(sidebarQuery).mockResolvedValueOnce(null);
    checkKinClosedTargets();
    vi.mocked(sidebarQuery).mockResolvedValueOnce({ done: false });
    checkKinClosedTargets();
    await settle();
    expect(kinThereAtOpen.value).toBeNull();
    expect(openTitles()).toHaveLength(3);
    // Notes' refusal (a team space, a failed read) is `conflict`, which the shell does not take for "no handler here", so it
    // asks no other frame and reaches this as no answer.
    const refused = await notesAnswer(["n_old"], { live: async () => { throw new Error("read failed"); } }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(KinThereRefusal);
    expect(isNoHandler(refused as KinThereRefusal)).toBe(false);
    vi.mocked(sidebarQuery).mockRejectedValueOnce(refused);
    checkKinClosedTargets();
    vi.mocked(sidebarQuery).mockResolvedValueOnce({ there: "n_old" });
    checkKinClosedTargets();
    await settle();
    expect(kinThereAtOpen.value).toBeNull();
    expect(openTitles()).toHaveLength(3);
    // An id Notes names that was not asked about is ignored.
    vi.mocked(sidebarQuery).mockResolvedValueOnce({ there: ["n_old", "n_elsewhere"] });
    checkKinClosedTargets();
    await settle();
    expect([...must(kinThereAtOpen.value).there]).toEqual(["n_old"]);
    // Two questions: the first answered last says nothing is there, but the second's answer stands.
    kinThereAtOpen.value = null;
    let first: (v: unknown) => void = () => {};
    vi.mocked(sidebarQuery).mockImplementationOnce(() => new Promise((r) => { first = r; }));
    checkKinClosedTargets();
    notesAnswers();
    checkKinClosedTargets();
    await settle();
    first({ done: true, there: [] });
    await settle();
    expect(openTitles()).toEqual(["Open Ring buffers in Notes"]);
  });

  it("asks about at most forty notes, never a private one or one with a row", () => {
    const many = Array.from({ length: 50 }, (_, i) => closed(`n_m${i}`));
    expect(closedNoteIds(many)).toHaveLength(KIN_THERE_MAX);
    expect(closedNoteIds([{ ...closed("n_a"), private: true }, { ...closed("n_b"), entry: must(notesRows([RING])[0]) }, closed("n_c"), closed("n_c"), { key: `${B}${SEP}t1`, entry: null, private: false }])).toEqual(["n_c"]);
  });

  it("asks both apps when the thread has a closed tab and a closed note, each its own question", async () => {
    // "Tax form" seen while open, then closed: the thread keeps it as a closed tab.
    // (Up to three back are listed, so it takes the place of the last note.)
    const withTax = { ...BACK, from: [{ rel: "forked", id: "t3" }, ...(BACK.from ?? []).slice(0, 2)] } as SbEntry;
    sidebarEntries.value = [must(browserRows([{ id: "t3", title: "Tax form" }])[0]), { ...withTax, state: {} }];
    sidebarEntries.value = [withTax];
    vi.mocked(sidebarQuery).mockImplementation(async (appId, _c, args) => (appId === B ? { ok: true, kept: [] } : notesAnswer(args.ids)));
    checkKinClosedTargets();
    await settle();
    expect(vi.mocked(sidebarQuery).mock.calls).toEqual([
      [B, "action", { id: "t3", action: KIN_KEPT_ACTION, ids: ["t3"] }],
      [N, "action", { id: "n_old", action: KIN_THERE_ACTION, ids: ["n_old", "n_bin"] }],
    ]);
  });

  it("asks nothing in another layout, with no closed note in front's thread, or with the lab off", async () => {
    setSidebarLayout("day", "window");
    checkKinClosedTargets();
    setSidebarLayout("rooms", "window");
    focusedId.value = "nn";
    checkKinClosedTargets();
    focusedId.value = "b";
    labKin.value = false;
    checkKinClosedTargets();
    await settle();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
    expect(rows().some((c) => /^rooms\.kin/.test(c.name))).toBe(false);
    expect(canOpenNote(closed("n_old"))).toBe(false);
    expect(runCommand(nameOf("n_bin"))).toBe(false);
    expect(await said()).toBe("");
  });
});

describe("Open beside from the palette for a relative other than the nearest", () => {
  // An Agent chat made two notes; the chat and Notes are on screen, the Browser hidden. Two panes fit.
  const CHAT = { ...must(chatEntries([{ id: "c1", title: "Queues chat", updatedAt: T - 100, lastRunId: "r1", lastStatus: "done" } as never], "c1").map(stamp(A, "a"))[0]), state: { active: true } } as SbEntry;
  const made = { madeBy: { appId: A, id: "c1" } } as Partial<Note>;
  const NOTES = notesRows([note("n_q", "Queue notes\nbody", { ...made, updatedAt: T - 700 }), note("n_r", "Retry plan\nbody", { ...made, updatedAt: T - 800 })]);
  const besideTitles = () => rows().filter((c) => c.name.startsWith(KIN_BESIDE_PREFIX)).map((c) => c.title);
  beforeEach(() => {
    labKin.value = true;
    winW.value = 1200;
    layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("nn", N)] };
    focusedId.value = "a";
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app("editor", "Editor")];
    sidebarEntries.value = [CHAT, ...NOTES];
    vi.mocked(sidebarCommand).mockResolvedValue(null);
  });

  it("lists the relatives the nearest's row does not open, by name, with no codename or id", () => {
    const two = must(rows().find((c) => c.name === "rooms.kinBeside"), "the nearest's row");
    expect(two.title).toBe("Open 2 side by side from this thread");
    expect(two.sub).toMatch(/^Queues chat and Queue notes/);
    // Round two hundred and eighty-eight: the verb, the relative's name, then where, as "Open Old plan in Notes" and the thread's
    // own button say it (was "Open beside: Retry plan").
    expect(besideTitles()).toEqual(["Open Retry plan beside this"]);
    const row = must(rows().find((c) => c.name.startsWith(KIN_BESIDE_PREFIX)));
    expect(row.sub).not.toMatch(/\bkin\b|n_r|c1/i);
    expect(row.keywords).toEqual(expect.arrayContaining(["beside", "related", "retry", "plan", "kin"]));
  });

  it("opens it beside what is in front, as the thread's own Open beside does, with Undo", async () => {
    paletteOpen.value = true;
    const before = layout.value;
    expect(runCommand(must(rows().find((c) => c.name.startsWith(KIN_BESIDE_PREFIX))).name)).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(columnSlots(layout.value, layout.value.mode).map((i) => i?.id)).toEqual(["a", "nn"]);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.id}:${c}`)).toContain("n_r:activate");
    const toast = must(toasts.value.at(-1), "toast");
    expect(toast).toMatchObject({ text: "Queues chat and Retry plan side by side.", action: "Undo" });
    act(() => must(toast.onAction)());
    expect(layout.value).toEqual(before);
  });

  it("says so when the name is no longer offered, and nothing with the lab off", async () => {
    expect(runCommand(`${KIN_BESIDE_PREFIX}${encodeURIComponent(`${N}${SEP}n_zz`)}`)).toBe(false);
    expect(await said()).toBe("That is no longer related to what is in front, or can't open beside it here, so nothing changed.");
    labKin.value = false;
    resetAnnouncements();
    expect(besideTitles()).toEqual([]);
    expect(runCommand(`${KIN_BESIDE_PREFIX}x`)).toBe(false);
    expect(await said()).toBe("");
  });
});
