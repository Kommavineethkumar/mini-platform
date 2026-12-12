// @vitest-environment happy-dom
// "Layouts I had" in the palette (Half-remembered, labs.recall): with the lab on, a recorded layout is found by an app name
// or a time word and picking "Bring back this layout" puts it on screen; with the lab off the palette shows no such row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, undoLayout, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
// The floating palette hands picks to the main window through the desktop; here the hand-off is only watched.
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(10, 0, 0, 0); return d.getTime(); })();
const SPLIT: ShellLayout = { mode: 2, items: [{ id: "a", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "b", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const seed = (more = false) => {
  const e = captureRecall(SPLIT, { maxCols: 3, now: yesterday, where: { workspace: "" }, name: (i) => NAMES[i.appId]!, id: "rc1" })!;
  let r: RecallRecord = noteRecall(emptyRecall, e, yesterday);
  if (more) {
    // Earlier today, in the room "Write": the Terminal beside Notes.
    const t = Date.now() - 60_000;
    const l: ShellLayout = { mode: 2, items: [{ id: "c", appId: "dev.mini.term", viewId: "main", slot: "pane" }, { id: "d", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    r = noteRecall(r, captureRecall(l, { maxCols: 3, now: t, where: { workspace: "", room: "Write" }, name: (i) => NAMES[i.appId]!, id: "rc2" })!, t);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function open(query: string) { act(() => render(h(Palette, {}), root)); await flush(); await type(query); await flush(); }

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Layouts I had", () => {
  it("shows nothing with the lab off", async () => {
    await open("browser yesterday");
    expect(option("Bring back this layout")).toBeUndefined();
  });

  it("finds a layout by app and time word and brings it back", async () => {
    labRecall.value = true;
    await open("browser yesterday");
    const row = option("Bring back this layout: Browser, Notes");
    expect(row?.textContent).toContain("Layouts I had");
    expect(row?.textContent).toContain("Yesterday");
    await act(async () => { row!.click(); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
  });
});

describe("Layouts I had…: the clue form", () => {
  const form = () => root.querySelector<HTMLElement>(".rcl");
  const chip = (group: string, text: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent === text)!;
  const results = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
  const list = () => root.querySelector<HTMLElement>(".rcl-list")!;
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

  it("opens from the Layouts I had… row, starts from the typed words, and Escape goes back to the search", async () => {
    await open("notes");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(form()).not.toBeNull();
    expect(root.querySelector(".palette")).not.toBeNull();
    // Chips are the apps and rooms seen; "notes" picked Notes.
    expect([...root.querySelectorAll('[data-group="rcl-apps"] .rcl-chip')].map((b) => b.textContent)).toEqual(["Terminal", "Notes", "Browser"]);
    expect(chip("rcl-apps", "Notes").getAttribute("aria-pressed")).toBe("true");
    expect(chip("rcl-room", "Write")).toBeTruthy();
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    // Focus starts on the first chip; arrows move within the group, Space picks.
    expect(document.activeElement).toBe(chip("rcl-apps", "Terminal"));
    await key(document.activeElement!, "ArrowRight");
    expect(document.activeElement).toBe(chip("rcl-apps", "Notes"));
    await key(document.activeElement!, "Escape");
    expect(form()).toBeNull();
    expect(option("Layouts I had…")).toBeTruthy();
    expect(document.activeElement).toBe(field());
  });

  it("narrows live with chips and brings the chosen layout back with Return", async () => {
    await open("browser");
    const row = option("Bring back this layout: Browser, Notes")!;
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key(field(), "Tab");
    expect(form()).not.toBeNull();
    // Seeded with Browser as a maybe: it leads, and the layout without it stays, lower (a maybe only ranks).
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    await act(async () => { chip("rcl-apps", "Browser").click(); }); // unpick: no clue, the newest first
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    await act(async () => { chip("rcl-when", "Yesterday").click(); });
    // Yesterday fits the split from yesterday fully; today's is a day off, so it stays, lower.
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    expect(root.querySelector(".rcl-opt .why")!.textContent).toBe("Maybe, fits: yesterday.");
    // Adding the room: today's layout in Write (room fits, a day off) now leads yesterday's (day fits, no room).
    await act(async () => { chip("rcl-room", "Write").click(); });
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    expect(root.querySelector('[aria-label="75 percent fit"]')).toBeTruthy();
    await act(async () => { chip("rcl-room", "Write").click(); }); // unpick
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    await key(list(), "Enter");
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
    expect(paletteOpen.value).toBe(false);
  });

  it("Not it hides a result from this search and remembers it, so it ranks lower next time", async () => {
    await open("notes");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    await key(list(), "Delete");
    expect(results()).toEqual(["Browser, Notes"]);
    expect(root.querySelector(".rcl-count")!.textContent).toMatch(/Not it, noted/);
    expect(Object.values(JSON.parse(localStorage.getItem(NOT_IT_KEY)!))).toHaveLength(1);
    // Next search: back in the list, below the other one.
    await key(list(), "Escape");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    expect(root.querySelectorAll(".rcl-opt")[1]!.textContent).toContain("You said Not it before.");
    // The mouse can say it too.
    await act(async () => { root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label^="Not it: Browser"]')!.click(); });
    expect(results()).toEqual(["Terminal, Notes"]);
  });
});

describe("Half-remembered, round six: fuzzy clues and a partial restore", () => {
  const results = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
  const list = () => root.querySelector<HTMLElement>(".rcl-list")!;
  const panes = () => [...root.querySelectorAll<HTMLButtonElement>(".rcl-pane")];
  const restoreBtn = () => [...root.querySelectorAll<HTMLButtonElement>(".rcl-pick button")].find((b) => /^Restore/.test(b.textContent ?? ""))!;
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

  it("finds a layout from misspelled words and says why", async () => {
    await open("broswer yesteday");
    const row = option("Bring back this layout: Browser, Notes")!;
    expect(row.textContent).toMatch(/Browser, Yesterday \d/);
    expect(option("Bring back this layout: Terminal, Notes")).toBeUndefined();
  });

  it("brings back only the picked panes through the undoable path", async () => {
    await open("nots");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    list().focus();
    await key(list(), "ArrowRight");
    // The map starts with the pane the clue named (Notes) picked, and takes focus.
    expect(panes().map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Left: Terminal", "false"], ["Right: Notes", "true"]]);
    expect(document.activeElement).toBe(panes()[0]);
    expect(restoreBtn().textContent).toBe("Restore these (1)");
    await act(async () => { panes()[0]!.click(); });
    expect(restoreBtn().textContent).toBe("Restore all");
    await act(async () => { panes()[0]!.click(); panes()[1]!.click(); });
    expect(restoreBtn().disabled).toBe(true);
    // Escape closes the map first, not the form.
    await key(document.activeElement!, "Escape");
    expect(root.querySelector(".rcl-pick")).toBeNull();
    expect(root.querySelector(".rcl")).not.toBeNull();
    // The mouse way in: Pick panes on the row.
    await act(async () => { root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label="Pick panes: Terminal, Notes"]')!.click(); });
    await act(async () => { restoreBtn().click(); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.notes"]);
    expect(layout.value.mode).toBe(1);
    expect(paletteOpen.value).toBe(false);
    expect(toasts.value.at(-1)?.text).toMatch(/^Brought back Notes \(1 of 2 panes\) from today/);
    expect(toasts.value.at(-1)?.action).toBe("Undo");
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });
});

describe("Half-remembered, round ten: how sure, and the floating palette", () => {
  const chip = (group: string, text: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text))!;
  const results = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
  const whys = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".why")?.textContent ?? "");
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

  it("a picked chip starts as a maybe; marking it sure filters, and each result says which", async () => {
    await open("notes");
    await act(async () => { option("Layouts I had…")!.click(); });
    await act(async () => { chip("rcl-when", "Yesterday").click(); });
    // Two maybes: both layouts stay, ranked; the How sure row lists both clues.
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    expect([...root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]))
      .toEqual([["Sure about Notes", "false"], ["Sure about Yesterday", "false"]]);
    expect(chip("rcl-when", "Yesterday").dataset.level).toBe("maybe");
    expect(whys()).toEqual(["Maybe, fits: Notes, yesterday.", "Maybe, fits: Notes. Maybe, missed: a day off yesterday."]);
    expect(root.querySelector(".rcl-count")!.textContent).toBe("2 layouts, best fit first. Maybe clues only change the order.");
    // Sure of yesterday: the layout from today leaves the list.
    await act(async () => { chip("rcl-sure", "Yesterday").click(); });
    expect(results()).toEqual(["Browser, Notes"]);
    expect(whys()).toEqual(["Sure: yesterday. Maybe, fits: Notes."]);
    expect(chip("rcl-when", "Yesterday").dataset.level).toBe("sure");
    expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".rcl-count")!.textContent).toBe("1 layout with what you are sure of, best fit first.");
    // S on a picked chip flips it back to a maybe from the keyboard.
    chip("rcl-when", "Yesterday").focus();
    await key(chip("rcl-when", "Yesterday"), "s");
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    // Sure of the room too, which yesterday's layout was not in: nothing fits, and the form says what to do.
    await key(chip("rcl-when", "Yesterday"), "s");
    await act(async () => { chip("rcl-room", "Write").click(); });
    await act(async () => { chip("rcl-sure", "Room Write").click(); });
    expect(results()).toEqual([]);
    expect(root.querySelector(".rcl-count")!.textContent).toBe("Nothing fits what you are sure of.");
    // Round thirteen: the form offers to loosen the weakest clue instead.
    expect(root.querySelector(".rcl-empty")!.textContent).toMatch(/^Nothing left\. Loosen “yesterday”\?/);
    // Unpicking the room forgets that it was sure.
    await act(async () => { chip("rcl-room", "Write").click(); });
    expect(results()).toEqual(["Browser, Notes"]);
    expect([...root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')]).toHaveLength(2);
  });

  it("opens from the floating palette, reads the switch there, and restores in the main window", async () => {
    // The floating palette's window starts with the switch off and reads it from the core settings when shown.
    labRecall.value = false;
    const client = await import("../api/client");
    const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
    act(() => render(h(Palette, { standalone: true }), root));
    await flush();
    expect(settings).toHaveBeenCalled();
    expect(labRecall.value).toBe(true);
    await type("notes");
    await flush();
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(root.querySelector(".rcl")).not.toBeNull();
    await act(async () => { chip("rcl-sure", "Notes").click(); });
    expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
    await key(root.querySelector(".rcl-list")!, "Enter");
    await flush();
    // Nothing changed in this window: the main window is asked to run the restore through its own undoable path.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const bridge = await import("../state/desktopBridge");
    expect(bridge.dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: expect.stringMatching(/^recall:rc2(#|$)/) }); // with the sentence saying why, if any (state/recallWhy.ts)
    expect(bridge.closeFloatingPalette).toHaveBeenCalled();
    settings.mockRestore();
  });
});

describe("Half-remembered, round thirteen: how sure in words, and loosening", () => {
  const results = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
  const whys = () => [...root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".why")?.textContent ?? "");
  const sureRow = () => [...root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".rcl button")].find((b) => b.textContent === text);
  beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

  it("typed sureness shows on the palette rows and seeds the How sure row like a pressed chip", async () => {
    await open("definitely notes yesterday");
    expect(option("Bring back this layout: Browser, Notes")!.textContent).toContain("Sure: Notes. Maybe, fits: yesterday.");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(sureRow()).toEqual([["Sure about Notes", "true"], ["Sure about Yesterday", "false"]]);
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    expect(whys()).toEqual(["Sure: Notes. Maybe, fits: yesterday.", "Sure: Notes. Maybe, missed: a day off yesterday."]);
  });

  it("after Not it on every result, offers to loosen the weakest clue, and one press puts it back", async () => {
    await open("definitely browser");
    await act(async () => { option("Layouts I had…")!.click(); });
    expect(results()).toEqual(["Browser, Notes"]);
    expect(root.querySelector(".rcl-loosen")).toBeNull();
    await act(async () => { root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label^="Not it: Browser"]')!.click(); });
    expect(results()).toEqual([]);
    expect(root.querySelector(".rcl-loosen")!.textContent).toBe("Nothing left. Loosen “Browser”?Make it a maybe");
    // Nothing comes back until the press.
    await act(async () => { button("Make it a maybe")!.click(); });
    expect(results()).toEqual(["Terminal, Notes"]); // the layout said Not it to stays hidden
    expect(root.querySelector(".rcl-count")!.textContent).toContain("Made “Browser” a maybe.");
    expect(sureRow()).toEqual([["Sure about Browser", "false"]]);
    await act(async () => { button("Put it back")!.click(); });
    expect(results()).toEqual([]);
    expect(sureRow()).toEqual([["Sure about Browser", "true"]]);
    expect(button("Put it back")).toBeUndefined();
    expect(root.querySelector(".rcl-loosen")).not.toBeNull();
  });
});
