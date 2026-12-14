// @vitest-environment happy-dom
// Kin, round two hundred and ninety-four: a keyboard and screen-reader pass over what rounds two hundred and eighty-two to two
// hundred and ninety-one added, as round two hundred and seventy-three did for the earlier pieces, with the real pulled thread
// (`Rooms.tsx` `KinThread`), the real Palette and the real apps' rows and answers (the Browser's `tabToEntry` and
// `keptClosedIds`, Notes' `sidebarEntries` and `kinThere`):
//   - every button on a thread's line is named by its visible words (its tooltip) and reached by Tab in reading order;
//   - every press says what it did once: a toast that is not quiet is a polite status of its own, so a press that also said its
//     words in the status line (Reopen, Open beside) was heard twice, and an app's refusal toasted in its own words was followed
//     by "… was not reopened."; now the toast is quiet, or the status line keeps still when the app's toast already said why;
//   - a button that goes while it has the keyboard because an app answered (Notes' `kin:there`, the Browser's `kin:kept`) leaves
//     the keyboard on its line, not on the page, and never pulls it back from where the person moved it;
//   - a palette row's second line is read once, after its title;
//   - Open beside's second line names the two it puts side by side, in the words of the toast its press shows.
// With the lab off: no button, no row, nothing said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { effect } from "@preact/signals";
import { keptClosedIds, type ClosedTab } from "../../../../../apps/browser/src/core/closed";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import { kinThere } from "../../../../../apps/notes/src/kinOpen";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { shieldFromGlance } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom, toggleKin } from "../../state/roomsStore";
import type { RuntimeBus, RuntimePeer } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toast, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_BESIDE_PREFIX, KIN_WINDOW_PREFIX, checkKinClosedTargets, isKinOneRow, kinBesideSub } from "../roomsCommands";
import { Palette } from "../Palette";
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
function browserRows(list: { id: string; title: string; view: string; at: number }[]): SbEntry[] {
  const tabs = list.map((t) => ({ id: t.id, url: `https://example.com/${t.id}`, title: t.title, lastActive: T - t.at, openedAt: T - t.at }) as Tab);
  const state = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1 } as TabsState;
  const owners = Object.fromEntries(list.map((t) => [t.id, { instance: t.view }]));
  return tabs.map((t, i) => stamp(B)(tabToEntry(t, state, i, { now: T, activeId: state.activeId, owners } as never)));
}
const note = (id: string, text: string, o: Partial<Note> = {}): Note => ({ id, text, pinned: true, createdAt: T - 900, updatedAt: T - 800, ...o }) as Note;
const peer = (windowId: string, title: string, views: string[]): RuntimePeer => ({ windowId, title, views: views.map((id) => ({ appId: B, viewId: "main", id })), focusedAt: 0 });

// ---- the thread: "Back pressure" is in front, in this window's Browser pane.
//   came from:   Queue design (open here) ← Lunch menu (closed, two steps back); Tax form (closed); Old plan (a note, unpinned)
//   came from it: Durable queues (window "Queues"), Ring buffers (window "Reading"), Retry plan (here), Queue notes (a pinned
//                note), and a private tab
const [BACK0, DESIGN0, LUNCH, TAX, DURABLE0, RING0, RETRY0, PRIV0] = browserRows([
  { id: "t2", title: "Back pressure", view: "b", at: 400 },
  { id: "t1", title: "Queue design", view: "b", at: 500 },
  { id: "t0", title: "Lunch menu", view: "b", at: 600 },
  { id: "t3", title: "Tax form", view: "b", at: 650 },
  { id: "t9", title: "Durable queues", view: "b9", at: 300 },
  { id: "t4", title: "Ring buffers", view: "b4", at: 290 },
  { id: "t5", title: "Retry plan", view: "b", at: 280 },
  { id: "t7", title: "Salary page", view: "b", at: 270 },
]);
const BACK = linked(BACK0, [{ rel: "opened", id: "t1" }, { rel: "forked", id: "t3" }, { rel: "opened", id: "n_old", appId: N }]);
const DESIGN = linked(DESIGN0, [{ rel: "opened", id: "t0" }]);
const DURABLE = linked(DURABLE0, [{ rel: "opened", id: "t2" }]);
const RING = linked(RING0, [{ rel: "opened", id: "t2" }]);
const RETRY = linked(RETRY0, [{ rel: "opened", id: "t2" }]);
const PRIV: SbEntry = { ...linked(PRIV0, [{ rel: "opened", id: "t2" }]), private: true };
const OLD = note("n_old", "Old plan\nbody");
const QNOTES = linked(notesEntries([note("n_q", "Queue notes\nbody")]).map(stamp(N, "nn"))[0], [{ rel: "opened", id: "t2", appId: B }]);
const OPEN_ROWS = [BACK, DESIGN, DURABLE, RING, RETRY, PRIV, QNOTES];
const ALL_CLOSED: ClosedTab[] = [{ url: "https://example.com/t0", title: "Lunch menu", closedAt: T - 30, tabId: "t0" }, { url: "https://example.com/t3", title: "Tax form", closedAt: T - 20, tabId: "t3" }];

/** What the Browser still keeps and what Notes still has, as each answers its question; a test may take one away. */
let closed: ClosedTab[] = [];
let stored = new Map<string, unknown>();
/** Everything the person would hear: each sentence the status line says, and each toast that is not quiet. */
let heard: string[] = [];
let stopHearing: () => void = () => {};

let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  host = document.createElement("div");
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(N, "Notes")];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("nn", N), v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  shieldFromGlance.value = false;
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
  closed = [...ALL_CLOSED];
  stored = new Map<string, unknown>([["n_old", { ...OLD, pinned: false }]]);
  bus.current = { focus: vi.fn(), showTab: vi.fn() };
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
  vi.mocked(sidebarQuery).mockImplementation(async (appId, cmd, args) => {
    if (cmd !== "action") return null;
    if (appId === B && args.action === KIN_KEPT_ACTION) return { ok: true, kept: keptClosedIds(closed, args.ids, new Set()) };
    if (appId === N && args.action === KIN_THERE_ACTION) return { done: true, there: await kinThere(args.ids, { live: async () => [], stored: async (id) => stored.get(id), current: () => true }) };
    return null;
  });
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
  heard = [];
  let seenToasts = 0;
  const offSaid = effect(() => { if (politeText.value) heard.push(politeText.value); });
  const offToasts = effect(() => {
    const ids = toasts.value.map((t) => t.id);
    for (const t of toasts.value) if (t.id > seenToasts && !t.quiet) heard.push(t.text);
    seenToasts = Math.max(seenToasts, ...ids);
  });
  stopHearing = () => { offSaid(); offToasts(); };
});
afterEach(() => {
  stopHearing();
  act(() => { render(null, host); });
  host.remove();
  peerWindows.value = [];
  shieldFromGlance.value = false;
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.unstubAllGlobals();
});

/** The thread seen with everything open (so the palette and the thread can name the closed ones), then closed. */
function seenThenClosed() {
  sidebarEntries.value = [...OPEN_ROWS, must(LUNCH), must(TAX), ...notesEntries([OLD]).map(stamp(N, "nn"))];
  sidebarEntries.value = OPEN_ROWS;
}
const oneRows = () => paletteCommands().filter((c) => c.available() && c.name.startsWith("rooms.kin") && isKinOneRow(c.name));
/** Draw the Rooms sidebar and pull the thread of `e`; what pulling it said ("Showing 8 related: …") is not a press's. */
async function pulled(e: SbEntry) {
  act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
  act(() => { toggleKin(keyOf(e)); });
  expect(kinShown.value).toBe(keyOf(e));
  await heardNothingYet();
}
const thread = () => must(host.querySelector<HTMLElement>("section.rm-kin"), "thread");
/** The thread's line for the relative called `name`. */
const lineOf = (name: string) => must([...host.querySelectorAll<HTMLElement>(".rm-kin-list li")].find((li) => li.querySelector(".rm-kin-item .t")?.textContent === name), `line ${name}`);
const itemOf = (name: string) => must(lineOf(name).querySelector<HTMLButtonElement>(".rm-kin-item"), `item ${name}`);
const buttonNamed = (name: string, words: string) => must([...lineOf(name).querySelectorAll<HTMLButtonElement>("button.rm-kin-beside")].find((b) => b.getAttribute("aria-label") === words), words);
/** Wait, within a bound, until `ok` holds. */
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 50 && !ok(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
}
/** Let what is in flight settle: wait, within a bound, until `snap` reads the same for several turns in a row. */
async function settled(snap: () => string): Promise<void> {
  let last = snap(), same = 0;
  for (let i = 0; i < 100 && same < 8; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const next = snap();
    same = next === last ? same + 1 : 0;
    last = next;
  }
}
const hearing = () => `${heard.join("|")}#${toasts.value.length}`;
/** Let what the setting up said ("Saved Research as a room") be said, then start listening afresh. */
async function heardNothingYet(): Promise<void> {
  await settled(hearing);
  heard = [];
  toasts.value = [];
}
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe("the pulled thread's buttons, by keyboard and screen reader", () => {
  beforeEach(async () => { labKin.value = true; seenThenClosed(); saveAsRoom({ name: "Research" }); await heardNothingYet(); });

  it("names every button on a line by its visible words, and reaches each by Tab right after its line", async () => {
    await pulled(BACK);
    const lines = [...thread().querySelectorAll<HTMLElement>(".rm-kin-list li:not(.rm-kin-here)")];
    const titles: string[] = [];
    for (const li of lines) {
      const buttons = [...li.querySelectorAll<HTMLButtonElement>("button")];
      // The line itself first, then its own buttons, in the order they are drawn: Tab reads them as the eye does.
      expect(buttons[0]?.classList.contains("rm-kin-item")).toBe(true);
      const item = must(buttons[0]);
      expect(must(item.getAttribute("aria-label")).startsWith(must(item.querySelector(".t")?.textContent))).toBe(true);
      for (const b of buttons.slice(1)) {
        expect(b.classList.contains("rm-kin-beside")).toBe(true);
        // An icon button's visible words are its tooltip; its name is exactly those words.
        expect(b.getAttribute("aria-label"), b.title).toBe(b.title);
        expect(b.title).not.toBe("");
        expect(b.tabIndex).toBe(0);
        expect(b.disabled).toBe(false);
        titles.push(b.title);
      }
    }
    // Every act rounds two hundred and eighty-two to two hundred and ninety-one touched is on this thread.
    expect(titles).toEqual(expect.arrayContaining(["Reopen Tax form", "Reopen Lunch menu", "Open Old plan in Notes", "Open Retry plan beside this", "Show Durable queues in the window Queues"]));
    expect(thread().querySelector("[tabindex]:not([tabindex='0']):not([tabindex='-1'])")).toBeNull();
    expect(thread().querySelector("button[tabindex='-1']")).toBeNull();
    // No name says an id or a codename.
    const names = [...thread().querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").join("|");
    expect(names).not.toMatch(/\bkin\b|\bt\d\b|\bn_\w+|\bb\d\b|\bw\d\b|dev\.mini|Salary/i);
  });

  it("says a Reopen once, from the thread and from the palette, with Undo still on its toast", async () => {
    vi.mocked(sidebarCommand).mockImplementation(async (e, cmd, args) => (e.appId === B && cmd === "action" && args?.action === KIN_REOPEN_ACTION ? { ids: [e.id], undo: `${KIN_RECLOSE_ACTION}${e.id}` } : null));
    await pulled(BACK);
    act(() => { buttonNamed("Tax form", "Reopen Tax form").click(); });
    await until(() => toasts.value.length === 1, "the toast");
    await settled(hearing);
    expect(heard).toEqual(["Reopened Tax form in the background."]);
    expect(toasts.value[0]).toMatchObject({ text: "Reopened Tax form in the background.", action: "Undo", quiet: true });
    heard = [];
    const row = must(oneRows().find((r) => r.title === "Reopen Lunch menu"), "Reopen row");
    expect(runCommand(row.name)).toBe(true);
    await until(() => toasts.value.length === 2, "the second toast");
    await settled(hearing);
    expect(heard).toEqual(["Reopened Lunch menu in the background."]);
  });

  it("says Open beside once, from the palette, and its second line names the two as its toast does", async () => {
    const rows = oneRows().filter((r) => r.name.startsWith(KIN_BESIDE_PREFIX));
    expect(rows.map((r) => [r.title, r.sub])).toEqual([
      ["Open Queue design beside this", "Queue design and Back pressure, each in a pane of its own, with Undo"],
      ["Open Retry plan beside this", "Back pressure and Retry plan, each in a pane of its own, with Undo"],
      ["Open Queue notes beside this", "Back pressure and Queue notes, each in a pane of its own, with Undo"],
    ]);
    // The same words as "Open 2 side by side from this thread" uses for its own pair.
    for (const r of rows) expect(r.sub).toMatch(/^.+ and .+, each in a pane of its own, with Undo$/);
    expect(kinBesideSub(null)).not.toBe(must(rows[0]).sub);
    const retry = must(rows.find((r) => r.title === "Open Retry plan beside this"));
    expect(runCommand(retry.name)).toBe(true);
    await until(() => toasts.value.length === 1, "the toast");
    await settled(hearing);
    expect(heard).toEqual(["Back pressure and Retry plan side by side."]);
    expect(must(toasts.value[0]).text).toBe(`${retry.sub.replace(/, each in a pane of its own, with Undo$/, "")} side by side.`);
    expect(toasts.value[0]).toMatchObject({ action: "Undo", quiet: true });
  });

  it("says the window press, Open in Notes and a row no longer offered once, with no toast", async () => {
    vi.mocked(sidebarCommand).mockImplementation(async (e, cmd) => (e.appId === N && cmd === "activate" ? { opened: true } : null));
    await pulled(BACK);
    act(() => { buttonNamed("Durable queues", "Show Durable queues in the window Queues").click(); });
    await settled(hearing);
    expect(heard).toEqual(["Showing Durable queues in the window Queues."]);
    heard = [];
    act(() => { buttonNamed("Old plan", "Open Old plan in Notes").click(); });
    await until(() => heard.length > 0, "Open in Notes said");
    await settled(hearing);
    expect(heard).toEqual(["Opened Old plan in Notes."]);
    heard = [];
    // A window row pressed from a key set for it after that window closed.
    const stale = `${KIN_WINDOW_PREFIX}${encodeURIComponent(keyOf(RING))}`;
    peerWindows.value = [];
    expect(runCommand(stale)).toBe(false);
    await settled(hearing);
    expect(heard).toEqual(["That tab is no longer related to what is in front, or no longer in another window, so no window was shown."]);
    expect(toasts.value).toEqual([]);
  });

  it("says an app's refusal once: in its own toast, or in the status line when no toast said it", async () => {
    const BROWSER_WORDS = "Tax form is no longer in recently closed tabs, so it can't be reopened.";
    const NOTES_WORDS = "Notes can't find that note.";
    // As the shell's own sidebarCommand does with an app's refusal: a warning toast in the app's words, and no answer.
    vi.mocked(sidebarCommand).mockImplementation(async (e, cmd) => {
      if (e.appId === B && cmd === "action") toast(BROWSER_WORDS, { private: true, icon: "warn" });
      if (e.appId === N && cmd === "activate") toast(NOTES_WORDS, { private: true, icon: "warn" });
      return null;
    });
    await pulled(BACK);
    act(() => { buttonNamed("Tax form", "Reopen Tax form").click(); });
    await until(() => kinNotKept.value.size === 1, "the refusal");
    await settled(hearing);
    expect(heard).toEqual([BROWSER_WORDS]);
    heard = [];
    act(() => { buttonNamed("Old plan", "Open Old plan in Notes").click(); });
    await until(() => kinNotKept.value.size === 2, "the second refusal");
    await settled(hearing);
    expect(heard).toEqual([NOTES_WORDS]);
    // With no toast (an odd answer), the status line still says it; with Glance-safe shortening the toast, too.
    heard = [];
    vi.mocked(sidebarCommand).mockImplementation(async () => null);
    act(() => { buttonNamed("Lunch menu", "Reopen Lunch menu").click(); });
    await until(() => kinNotKept.value.size === 3, "the third refusal");
    await settled(hearing);
    expect(heard).toEqual(["Lunch menu was not reopened."]);
  });

  it("says the refusal in the status line too while Glance-safe shortens the app's toast", async () => {
    vi.mocked(sidebarCommand).mockImplementation(async () => { toast("Tax form is no longer in recently closed tabs, so it can't be reopened.", { private: true, icon: "warn" }); return null; });
    await pulled(BACK);
    const reopen = buttonNamed("Tax form", "Reopen Tax form");
    shieldFromGlance.value = true;
    act(() => { reopen.click(); });
    await until(() => kinNotKept.value.size === 1, "the refusal");
    await settled(hearing);
    expect(heard).toContain("Tax form was not reopened.");
  });
});

describe("the keyboard, when an app's answer takes a button away", () => {
  beforeEach(async () => { labKin.value = true; seenThenClosed(); saveAsRoom({ name: "Research" }); await heardNothingYet(); });

  it("moves to the line of an Open in Notes that Notes no longer finds, as the palette opens", async () => {
    await pulled(BACK);
    const open = buttonNamed("Old plan", "Open Old plan in Notes");
    act(() => { open.focus(); });
    expect(document.activeElement).toBe(open);
    stored = new Map();
    act(() => { checkKinClosedTargets(); });
    await until(() => !open.isConnected, "the button to go");
    await until(() => document.activeElement === itemOf("Old plan"), "the keyboard on the line");
    // Nothing was said: the answer is not a press.
    expect(heard).toEqual([]);
  });

  it("moves to the line of a Reopen the Browser no longer keeps", async () => {
    await pulled(BACK);
    await settled(() => String(kinKept.value?.kept.size));
    const reopen = buttonNamed("Tax form", "Reopen Tax form");
    act(() => { reopen.focus(); });
    closed = closed.filter((c) => c.tabId !== "t3");
    act(() => { checkKinClosedTargets(); });
    await until(() => !reopen.isConnected, "the button to go");
    await until(() => document.activeElement === itemOf("Tax form"), "the keyboard on the line");
  });

  it("leaves the keyboard where the person moved it", async () => {
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    document.body.append(outside);
    try {
      await pulled(BACK);
      const open = buttonNamed("Old plan", "Open Old plan in Notes");
      act(() => { open.focus(); });
      act(() => { outside.focus(); });
      await settled(() => String(document.activeElement === outside));
      stored = new Map();
      act(() => { checkKinClosedTargets(); });
      await until(() => !open.isConnected, "the button to go");
      await settled(() => (document.activeElement as HTMLElement | null)?.textContent ?? "");
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });
});

describe("the palette's rows for single relatives, read by a screen reader", () => {
  beforeEach(() => { labKin.value = true; seenThenClosed(); });

  it("read each row's title, then its second line, once each", async () => {
    paletteOpen.value = true;
    act(() => { render(h(Palette, {}), host); });
    const field = must(host.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
    const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    const checked = new Set<string>();
    for (const words of ["lunch menu", "old plan", "retry plan", "durable"]) {
      act(() => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await settled(() => options().map((o) => o.textContent).join("|"));
      for (const r of oneRows()) {
        const opt = options().find((o) => o.querySelector(".tl .a")?.textContent === r.title);
        if (!opt) continue;
        checked.add(r.title);
        // Named from its content: no label of its own that would say the title again.
        expect(opt.getAttribute("aria-label")).toBeNull();
        expect(opt.getAttribute("aria-labelledby")).toBeNull();
        expect(opt.querySelector(".tl .b")?.textContent).toBe(r.sub);
        const text = opt.textContent ?? "";
        expect(count(text, r.title), r.title).toBe(1);
        expect(count(text, r.sub), r.sub).toBe(1);
        // Its description, when it has one, is not the second line again.
        const desc = (opt.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => host.querySelector(`#${CSS.escape(id)}`)?.textContent ?? "").join(" ");
        expect(desc.includes(r.sub)).toBe(false);
      }
    }
    expect([...checked]).toEqual(expect.arrayContaining(["Reopen Lunch menu", "Open Old plan in Notes", "Open Retry plan beside this", "Show Durable queues in the window Queues"]));
    // The palette's own status line counts results; it does not read a row's words again.
    const status = [...host.querySelectorAll<HTMLElement>('[role="status"]')].map((s) => s.textContent ?? "").join("|");
    for (const r of oneRows()) expect(status.includes(r.sub)).toBe(false);
  });
});

describe("with the lab off", () => {
  it("no button, no row, nothing said or toasted", async () => {
    seenThenClosed();
    saveAsRoom({ name: "Research" });
    await heardNothingYet();
    expect(labKin.value).toBe(false);
    expect(oneRows()).toEqual([]);
    act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
    act(() => { toggleKin(keyOf(BACK)); });
    expect(host.querySelectorAll(".rm-kin-beside").length).toBe(0);
    expect(runCommand(`${KIN_WINDOW_PREFIX}${encodeURIComponent(keyOf(DURABLE))}`)).toBe(false);
    expect(runCommand(`${KIN_BESIDE_PREFIX}${encodeURIComponent(keyOf(RETRY))}`)).toBe(false);
    act(() => { checkKinClosedTargets(); });
    await settled(hearing);
    expect(heard).toEqual([]);
    expect(toasts.value).toEqual([]);
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
  });
});
