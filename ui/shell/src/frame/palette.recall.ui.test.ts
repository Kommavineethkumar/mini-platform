// @vitest-environment happy-dom
// Consolidated Palette/Recall UI suite (core recall, beside, beside sure, check, here, name, name word, workspace, workspace clue, take back, long paste, now new, pick up) using paletteRecallHarness.
import { closeFloatingPalette, dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { parked } from "../state/frames";
import { labRecall } from "../state/labs";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { NOT_IT_KEY, RECALL_KEY, RECALL_TITLES_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { keepOpened, openedList, openedOn } from "../state/openedLately";
import { setLockedPanes } from "../state/paneLocks";
import { THING_NOT_IT_KEY } from "../state/recallThingNotIt";
import { runtimeBus } from "../state/runtimeBus";
import { apps, contexts, focusedId, layout, newWorkspaceOpen, openWorkspaceSearch, paletteOpen, peerWindows, recents, titles, toasts, undoLayout } from "../state/store";
import { usageInfo } from "../state/usage";
import { folderSetup } from "../state/workspaceFolder";
import { Palette } from "./Palette";
import { handlePaletteDispatch, runCommand } from "./commands";
import { sidebarCreate } from "./sidebar/commands";
import type { InvokeRequest } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

const defaultActions = async () => [] as unknown[];
const defaultInvoke = async (_r: any) => ({ status: "ok", invocation: "i", output: {} });
const defaultUsage = async () => ({ enabled: false, apps: [] as unknown[] });
const mockApi = vi.hoisted(() => ({
  actions: async () => [] as unknown[],
  invoke: async (_r: any): Promise<any> => ({ status: "ok", invocation: "i", output: {} }),
  usage: async () => ({ enabled: false, apps: [] as unknown[] }),
}));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: () => mockApi.actions(),
      coreSettings: async () => ({}),
      saveCoreSettings: async () => ({}),
      invoke: (r: any) => mockApi.invoke(r),
      usage: () => mockApi.usage(),
      usageRecord: async () => ({}),
      iconUrl: () => "",
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const env = usePaletteRecallEnv();
const { field, option, type, open } = env;
beforeEach(() => {
  mockApi.actions = defaultActions;
  mockApi.invoke = defaultInvoke;
  mockApi.usage = defaultUsage;
});
describe("Palette · core recall", () => {
  // "Layouts I had" in the palette (Half-remembered, labs.recall): with the lab on, a recorded layout is found by an app name
  // or a time word and picking "Bring back this layout" puts it on screen; with the lab off the palette shows no such row.

  const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(10, 0, 0, 0); return d.getTime(); })();
  const SPLIT: ShellLayout = { mode: 2, items: [{ id: "a", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "b", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
  const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const seed = (more = false) => {
    const e = captureRecall(SPLIT, { maxCols: 3, now: yesterday, where: { workspace: "" }, name: (i) => NAMES[i.appId], id: "rc1" })!;
    let r: RecallRecord = noteRecall(emptyRecall, e, yesterday);
    if (more) {
      // Earlier today, in the room "Write": the Terminal beside Notes.
      const t = Date.now() - 60_000;
      const l: ShellLayout = { mode: 2, items: [{ id: "c", appId: "dev.mini.term", viewId: "main", slot: "pane" }, { id: "d", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
      r = noteRecall(r, captureRecall(l, { maxCols: 3, now: t, where: { workspace: "", room: "Write" }, name: (i) => NAMES[i.appId], id: "rc2" })!, t);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  beforeEach(() => {
    seed();
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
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
    const form = () => env.root.querySelector<HTMLElement>(".rcl");
    const chip = (group: string, text: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent === text)!;
    const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
    const list = () => env.root.querySelector<HTMLElement>(".rcl-list")!;
    const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

    it("opens from the Layouts I had… row, starts from the typed words, and Escape goes back to the search", async () => {
      await open("notes");
      await act(async () => { option("Layouts I had…")!.click(); });
      expect(form()).not.toBeNull();
      expect(env.root.querySelector(".palette")).not.toBeNull();
      // Chips are the apps and rooms seen; "notes" picked Notes.
      expect([...env.root.querySelectorAll('[data-group="rcl-apps"] .rcl-chip')].map((b) => b.textContent)).toEqual(["Terminal", "Notes", "Browser"]);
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
      expect(env.root.querySelector(".rcl-opt .why")!.textContent).toBe("Maybe, fits: yesterday.");
      // Adding the room: today's layout in Write (room fits, a day off) now leads yesterday's (day fits, no room).
      await act(async () => { chip("rcl-room", "Write").click(); });
      expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
      expect(env.root.querySelector('[aria-label="75 percent fit"]')).toBeTruthy();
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
      expect(env.root.querySelector(".rcl-count")!.textContent).toMatch(/Not it, noted/);
      expect(Object.values(JSON.parse(localStorage.getItem(NOT_IT_KEY)!))).toHaveLength(1);
      // Next search: back in the list, below the other one.
      await key(list(), "Escape");
      await act(async () => { option("Layouts I had…")!.click(); });
      expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
      expect(env.root.querySelectorAll(".rcl-opt")[1].textContent).toContain("You said Not it before.");
      // The mouse can say it too.
      await act(async () => { env.root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label^="Not it: Browser"]')!.click(); });
      expect(results()).toEqual(["Terminal, Notes"]);
    });
  });

  describe("Half-remembered, round six: fuzzy clues and a partial restore", () => {
    const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
    const list = () => env.root.querySelector<HTMLElement>(".rcl-list")!;
    const panes = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rcl-pane")];
    const restoreBtn = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rcl-pick button")].find((b) => /^Restore/.test(b.textContent ?? ""))!;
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
      await act(async () => { panes()[0].click(); });
      expect(restoreBtn().textContent).toBe("Restore all");
      await act(async () => { panes()[0].click(); panes()[1].click(); });
      expect(restoreBtn().disabled).toBe(true);
      // Escape closes the map first, not the form.
      await key(document.activeElement!, "Escape");
      expect(env.root.querySelector(".rcl-pick")).toBeNull();
      expect(env.root.querySelector(".rcl")).not.toBeNull();
      // The mouse way in: Pick panes on the row.
      await act(async () => { env.root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label="Pick panes: Terminal, Notes"]')!.click(); });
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
    const chip = (group: string, text: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text))!;
    const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
    const whys = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".why")?.textContent ?? "");
    const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    beforeEach(() => { localStorage.clear(); __resetRecallForTests(); seed(true); labRecall.value = true; });

    it("a picked chip starts as a maybe; marking it sure filters, and each result says which", async () => {
      await open("notes");
      await act(async () => { option("Layouts I had…")!.click(); });
      await act(async () => { chip("rcl-when", "Yesterday").click(); });
      // Two maybes: both layouts stay, ranked; the How sure row lists both clues.
      expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
      expect([...env.root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]))
        .toEqual([["Sure about Notes", "false"], ["Sure about Yesterday", "false"]]);
      expect(chip("rcl-when", "Yesterday").dataset.level).toBe("maybe");
      expect(whys()).toEqual(["Maybe, fits: Notes, yesterday.", "Maybe, fits: Notes. Maybe, missed: a day off yesterday."]);
      expect(env.root.querySelector(".rcl-count")!.textContent).toBe("2 layouts, best fit first. Maybe clues only change the order.");
      // Sure of yesterday: the layout from today leaves the list.
      await act(async () => { chip("rcl-sure", "Yesterday").click(); });
      expect(results()).toEqual(["Browser, Notes"]);
      expect(whys()).toEqual(["Sure: yesterday. Maybe, fits: Notes."]);
      expect(chip("rcl-when", "Yesterday").dataset.level).toBe("sure");
      expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
      expect(env.root.querySelector(".rcl-count")!.textContent).toBe("1 layout with what you are sure of, best fit first.");
      // S on a picked chip flips it back to a maybe from the keyboard.
      chip("rcl-when", "Yesterday").focus();
      await key(chip("rcl-when", "Yesterday"), "s");
      expect(results()).toEqual(["Browser, Notes", "Terminal, Notes"]);
      // Sure of the room too, which yesterday's layout was not in: nothing fits, and the form says what to do.
      await key(chip("rcl-when", "Yesterday"), "s");
      await act(async () => { chip("rcl-room", "Write").click(); });
      await act(async () => { chip("rcl-sure", "Room Write").click(); });
      expect(results()).toEqual([]);
      expect(env.root.querySelector(".rcl-count")!.textContent).toBe("Nothing fits what you are sure of.");
      // Round thirteen: the form offers to loosen the weakest clue instead.
      expect(env.root.querySelector(".rcl-empty")!.textContent).toMatch(/^Nothing left\. Loosen “yesterday”\?/);
      // Unpicking the room forgets that it was sure.
      await act(async () => { chip("rcl-room", "Write").click(); });
      expect(results()).toEqual(["Browser, Notes"]);
      expect([...env.root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')]).toHaveLength(2);
    });

    it("opens from the floating palette, reads the switch there, and restores in the main window", async () => {
      // The floating palette's window starts with the switch off and reads it from the core settings when shown.
      labRecall.value = false;
      const client = await import("../api/client");
      const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
      act(() => render(h(Palette, { standalone: true }), env.root));
      await flush();
      expect(settings).toHaveBeenCalled();
      expect(labRecall.value).toBe(true);
      await type("notes");
      await flush();
      await act(async () => { option("Layouts I had…")!.click(); });
      expect(env.root.querySelector(".rcl")).not.toBeNull();
      await act(async () => { chip("rcl-sure", "Notes").click(); });
      expect(results()).toEqual(["Terminal, Notes", "Browser, Notes"]);
      await key(env.root.querySelector(".rcl-list")!, "Enter");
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
    const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".a")!.textContent);
    const whys = () => [...env.root.querySelectorAll<HTMLElement>(".rcl-opt")].map((o) => o.querySelector(".why")?.textContent ?? "");
    const sureRow = () => [...env.root.querySelectorAll('[data-group="rcl-sure"] .rcl-chip')].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]);
    const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>(".rcl button")].find((b) => b.textContent === text);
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
      expect(env.root.querySelector(".rcl-loosen")).toBeNull();
      await act(async () => { env.root.querySelector<HTMLButtonElement>('.rcl-opt [aria-label^="Not it: Browser"]')!.click(); });
      expect(results()).toEqual([]);
      expect(env.root.querySelector(".rcl-loosen")!.textContent).toBe("Nothing left. Loosen “Browser”?Make it a maybe");
      // Nothing comes back until the press.
      await act(async () => { button("Make it a maybe")!.click(); });
      expect(results()).toEqual(["Terminal, Notes"]); // the layout said Not it to stays hidden
      expect(env.root.querySelector(".rcl-count")!.textContent).toContain("Made “Browser” a maybe.");
      expect(sureRow()).toEqual([["Sure about Browser", "false"]]);
      await act(async () => { button("Put it back")!.click(); });
      expect(results()).toEqual([]);
      expect(sureRow()).toEqual([["Sure about Browser", "true"]]);
      expect(button("Put it back")).toBeUndefined();
      expect(env.root.querySelector(".rcl-loosen")).not.toBeNull();
    });
  });
});

describe("Palette · beside", () => {
  // "Things I had" in the palette (Half-remembered, labs.recall): "the pdf left of notes" finds the one view that stood
  // there, and picking "Open again" opens it beside the pane you are in, with its kept file, and Undo puts things back.
  // With the lab off there is no such row.

  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  const seed = () => {
    const at = Date.now() - 2 * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" });
    if (!e) throw new Error("no recall entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
  };

  beforeEach(() => {
    seed();
    apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Things I had", () => {
    it("shows nothing with the lab off", async () => {
      await open("the pdf left of notes");
      expect(option("Open again")).toBeUndefined();
      expect(runCommand("recallThing:rc1/0")).toBe(false);
    });

    it("finds the thing by what stood beside it and opens it beside the pane you are in, with Undo", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      const row = option("Open again: Reader, q3-report.pdf");
      expect(row?.textContent).toContain("Things I had");
      expect(row?.textContent).toContain("Left of Notes");
      await act(async () => { must(row, "row").click(); });
      await flush();
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.reader"]);
      expect(cols[1]?.params).toEqual({ path: PDF });
      const t = toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf"));
      expect(t?.action).toBe("Undo");
      act(() => { must(must(t, "toast").onAction, "toast action")(); });
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("only focuses the thing when it is already open", async () => {
      labRecall.value = true;
      layout.value = { mode: 2, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }, { id: "r", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }] };
      const before = layout.value;
      await act(async () => { expect(runCommand("recallThing:rc1/0")).toBe(true); });
      await flush();
      expect(columns(layout.value).map((c) => c.id)).toEqual(columns(before).map((c) => c.id));
      expect(toasts.value.some((x) => x.text === "Reader, q3-report.pdf is already open.")).toBe(true);
    });

    it("says so when the app is gone", async () => {
      labRecall.value = true;
      apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
      await act(async () => { runCommand("recallThing:rc1/0"); });
      await flush();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      expect(toasts.value.some((x) => /not installed/.test(x.text))).toBe(true);
    });
  });
});

describe("Palette · beside sure", () => {
  // "Things I had" with how sure, in the palette (Half-remembered, labs.recall): "the pdf definitely left of notes" says the
  // side was sure; "the pdf definitely right of notes" finds nothing for sure, so one row names the clue to loosen and opens
  // the sketch, seeded with the same levels, where only a press loosens it, with Put it back. Nothing opens on its own.

  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  const seed = () => {
    const at = Date.now() - 2 * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" });
    if (!e) throw new Error("no recall entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
  };

  beforeEach(() => {
    seed();
    apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Things I had, how sure", () => {
    it("shows no loosen row with the lab off", async () => {
      await open("the pdf definitely right of notes");
      expect(option("for sure")).toBeUndefined();
    });

    it("says which clue was typed as sure on the row", async () => {
      labRecall.value = true;
      await open("the pdf definitely left of notes");
      const row = option("Open again: Reader, q3-report.pdf");
      expect(row?.textContent).toContain("Sure: left of Notes.");
      expect(row?.textContent).toContain("Maybe, fits: a PDF.");
    });

    it("names the sure clue that leaves nothing, and loosens it only on a press in the sketch, with Put it back", async () => {
      labRecall.value = true;
      const before = layout.value;
      await open("the pdf definitely right of notes");
      expect(option("Open again")).toBeUndefined();
      const row = option("Nothing fits “right of Notes” for sure");
      expect(row?.textContent).toContain("As a maybe, 1 thing comes back");
      await act(async () => { must(row, "loosen row").click(); });
      await flush();
      // The sketch opens with the side still sure: nothing is listed, and the one clue to loosen is offered.
      expect(env.root.textContent).toContain("Nothing fits what you are sure of.");
      expect(env.root.textContent).toContain("Nothing left. Loosen “Notes, on the left”?");
      // No result offers it (the kept file still shows as a chip to place, under "Or a kept thing").
      expect(env.root.querySelector(".rsk .rcl-list")?.textContent).not.toContain("q3-report.pdf");
      expect(layout.value).toBe(before);
      const loosen = [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Make it a maybe");
      await act(async () => { must(loosen, "loosen button").click(); });
      await flush();
      expect(env.root.textContent).toContain("Made “Notes, on the left” a maybe.");
      expect(env.root.textContent).toContain("Reader, q3-report.pdf");
      expect(layout.value).toBe(before);
      const back = [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Put it back");
      await act(async () => { must(back, "put back").click(); });
      await flush();
      expect(env.root.textContent).toContain("Nothing fits what you are sure of.");
      expect(layout.value).toBe(before);
    });
  });
});

describe("Palette · check", () => {
  // Half-remembered, is it still there? (labs.recall; state/recallCheck.ts): "Open again" and "Bring back this layout" look up
  // each kept note and file through its own app first. A deleted note or a moved file says so instead of opening an empty pane;
  // a layout leaves that pane out and names it, with Undo as before. Nothing is restored from Trash for the person.

  const fake = vi.hoisted(() => ({
    live: ["n1"] as string[],
    trash: [] as string[],
    files: ["src/a.ts"] as string[],
    calls: [] as { action: string; context?: { workspace?: string } }[],
  }));

  const NAMES: Record<string, string> = { "dev.mini.editor": "Editor", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });
  /** Recorded two hours ago: the Editor on src/a.ts, then a note (n1 unless told). */
  const seed = (noteId = "n1", path = "src/a.ts") => {
    const at = Date.now() - 2 * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [pane("e", "dev.mini.editor", { path }), pane("n", "dev.mini.notes", { noteId })] };
    const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" });
    if (!e) throw new Error("no recall entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
  };
  const apps3 = () => columns(layout.value).map((c) => c.appId);
  const toast = (re: RegExp) => toasts.value.find((t) => re.test(t.text));

  beforeEach(() => {
    fake.live = ["n1"]; fake.trash = []; fake.files = ["src/a.ts"]; fake.calls = [];
    const a = (appId: string, id: string) => ({ appId, appName: appId, id, title: id, sideEffect: "none" });
    mockApi.actions = async () => [a("dev.mini.notes", "notes.list.v1"), a("dev.mini.notes", "notes.trash.list.v1"), a("dev.mini.editor", "editor.files.recent.v1")];
    mockApi.invoke = async (r: { action: string; input?: { path?: string }; context?: { workspace?: string } }) => {
      fake.calls.push({ action: r.action, ...(r.context ? { context: r.context } : {}) });
      const ok = (output: unknown) => ({ status: "ok", invocation: "i", output });
      if (r.action === "notes.list.v1") return ok({ notes: fake.live.map((id) => ({ id })) });
      if (r.action === "notes.trash.list.v1") return ok({ notes: fake.trash.map((id) => ({ id })) });
      if (r.action === "editor.files.recent.v1") return ok({ workspace: "", files: [{ path: r.input?.path, exists: fake.files.includes(r.input?.path ?? "") }] });
      throw new Error(`unexpected ${r.action}`);
    };
    apps.value = [app("dev.mini.editor", "Editor"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [pane("t", "dev.mini.term")] };
    layoutMode.value = "shell"; toasts.value = [];
    labRecall.value = true;
  });

  describe("Open again, still there?", () => {
    it("opens a note that is still there, after asking Notes", async () => {
      seed();
      await act(async () => { expect(runCommand("recallThing:rc1/1")).toBe(true); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term", "dev.mini.notes"]);
      expect(fake.calls.map((c) => c.action).sort()).toEqual(["notes.list.v1", "notes.trash.list.v1"]);
      expect(toast(/^Opened Notes/)?.action).toBe("Undo");
    });

    it("says a deleted note is gone and opens nothing", async () => {
      seed("n3");
      await act(async () => { runCommand("recallThing:rc1/1"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term"]);
      expect(toast(/no longer there/)?.text).toBe("That note is no longer there. It was deleted, so Mini didn't open it.");
    });

    it("says where a note in Trash can be restored, and restores nothing itself", async () => {
      seed("n2"); fake.trash = ["n2"];
      await act(async () => { runCommand("recallThing:rc1/1"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term"]);
      expect(toast(/Trash/)?.text).toBe("That note is in Trash in Notes. Restore it there to open it again.");
      expect(fake.calls.every((c) => c.action.endsWith(".list.v1") || c.action === "editor.files.recent.v1")).toBe(true);
    });

    it("says a moved file is gone", async () => {
      seed("n1", "src/old.ts");
      await act(async () => { runCommand("recallThing:rc1/0"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term"]);
      expect(toast(/old\.ts/)?.text).toBe("old.ts is no longer there. It was moved or deleted, so Mini didn't open it.");
    });

    it("opens nothing when the workspace changed while the apps answered", async () => {
      seed("n3");
      await act(async () => { runCommand("recallThing:rc1/1"); contexts.value = { active: { workspace: "other" } } as never; });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term"]);
      expect(toast(/workspace changed/)).toBeTruthy();
    });
  });

  describe("Bring back this layout, still there?", () => {
    it("leaves out a pane whose note was deleted and names it, with Undo", async () => {
      seed("n3");
      await act(async () => { runCommand("recall:rc1"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.editor"]);
      const t = toast(/^Brought back/);
      expect(t?.text).toContain("Left out: that note (deleted).");
      expect(t?.action).toBe("Undo");
    });

    it("restores everything when all of it is still there", async () => {
      seed();
      await act(async () => { runCommand("recall:rc1"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.editor", "dev.mini.notes"]);
      expect(toast(/^Brought back/)?.text).not.toContain("Left out");
    });

    it("brings back nothing when every picked pane is gone", async () => {
      seed("n2"); fake.trash = ["n2"];
      await act(async () => { runCommand("recall:rc1@1"); });
      await flush();
      expect(apps3()).toEqual(["dev.mini.term"]);
      expect(toast(/^Nothing/)?.text).toBe("Nothing you picked can be opened again: that note (in Trash).");
    });

    it("checks nothing and runs at once when no pane holds a note or a file", async () => {
      const at = Date.now() - 3_600_000;
      const e = captureRecall({ mode: 1, items: [pane("x", "dev.mini.notes")] }, { maxCols: 3, now: at, where: { workspace: "" }, name: () => "Notes", id: "rc2" });
      if (!e) throw new Error("no entry");
      localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
      act(() => { runCommand("recall:rc2"); });
      expect(apps3()).toEqual(["dev.mini.notes"]);
      expect(fake.calls).toEqual([]);
    });
  });
});

describe("Palette · here", () => {
  // Open here (Half-remembered, labs.recall): the hub's "the answer reopens in the pane you are in". Shift+Return on a
  // "Things I had" row, or "Open here" (or Shift+Return) in the sketch, opens the thing in the focused column's place, at its
  // width, and Undo on the toast brings that pane back. A pane lent view only, the dock or no focused column is never
  // replaced: it opens beside and the toast says why. Nothing opens without the press, and nothing with the lab off.

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  // Two hours ago: the PDF left of Notes.
  const seed = () => {
    const at = Date.now() - 2 * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" }), "entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
  };
  // The person's screen: Browser on the left (focused, a third wide), the Terminal on the right, Notes in the dock.
  const SCREEN: ShellLayout = {
    mode: 2,
    items: [
      { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 1, params: { url: "https://atlas.example.com/plan" } },
      { id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane", size: 2 },
      { id: "d", appId: "dev.mini.notes", viewId: "main", slot: "dock", size: 200 },
    ],
  };

  const key = async (el: Element, k: string, shiftKey = false) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }); };
  const ids = () => columns(layout.value).map((c) => c.id);
  const appsOnScreen = () => columns(layout.value).map((c) => c.appId);
  async function open(query: string, standalone = false) {
    act(() => render(h(Palette, standalone ? { standalone: true } : {}), env.root));
    await flush();
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function selectThingRow() {
    const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
    layout.value = SCREEN;
    focusedId.value = "w";
    setLockedPanes(new Set());
  });

  describe("Half-remembered: open here", () => {
    it("does nothing with the lab off", () => {
      expect(runCommand("recallThing:rc1/0@here")).toBe(false);
      expect(runCommand("recall:thing:rc1/0@here")).toBe(false);
      expect(layout.value).toBe(SCREEN);
    });

    it("Shift+Return on a Things I had row opens it in the focused pane's place, at its width, and Undo brings the pane back", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      await selectThingRow();
      // The row's hint names both ways before anything is pressed.
      expect(env.root.querySelector(".rcl-hint")?.textContent).toContain("opens it here, in that pane's place");
      expect(layout.value).toBe(SCREEN);
      await key(field(), "Enter", true);
      await flush();
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.reader", "dev.mini.term"]);
      expect(cols[0]?.params).toEqual({ path: PDF });
      expect(cols[0]?.size).toBe(1);
      expect(focusedId.value).toBe(cols[0]?.id);
      // The dock is left as it was.
      expect(layout.value.items.find((i) => i.slot === "dock")?.id).toBe("d");
      const t = must(toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf here, in place of Browser")), "toast");
      expect(t.action).toBe("Undo");
      act(() => { must(t.onAction, "undo")(); });
      expect(ids()).toEqual(["w", "t"]);
      expect(columns(layout.value)[0]?.params).toEqual({ url: "https://atlas.example.com/plan" });
    });

    it("plain Return still opens it beside", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      await selectThingRow();
      await key(field(), "Enter");
      await flush();
      expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
      expect(toasts.value.some((x) => x.text.startsWith("Opened Reader, q3-report.pdf, from"))).toBe(true);
    });

    it("Open here in the sketch, and Shift+Return there, replace the focused pane", async () => {
      labRecall.value = true;
      focusedId.value = "t";
      await open("the pdf left of notes");
      await selectThingRow();
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      expect(env.root.querySelector(".rsk .rcl-foot")?.textContent).toContain("open here");
      const here = must(env.root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label^="Open here"]'), "open here");
      expect(layout.value).toBe(SCREEN);
      await act(async () => { here.click(); });
      await flush();
      expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.reader"]);
      expect(columns(layout.value)[1]?.size).toBe(2);
      expect(toasts.value.some((x) => x.text.startsWith("Opened Reader, q3-report.pdf here, in place of Terminal"))).toBe(true);

      // Shift+Return on the sketch's list does the same.
      layout.value = SCREEN; focusedId.value = "t"; toasts.value = [];
      await open("the pdf left of notes");
      await selectThingRow();
      await key(field(), "Tab");
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter", true);
      await flush();
      expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.reader"]);
    });

    it("a pane lent view only is never replaced: it opens beside and says why", async () => {
      labRecall.value = true;
      setLockedPanes(new Set(["w"]));
      await act(async () => { expect(runCommand("recallThing:rc1/0@here")).toBe(true); });
      await flush();
      expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
      expect(toasts.value.some((x) => x.text.includes("lent to you view only, so it opened beside it"))).toBe(true);
    });

    it("with the focus in the dock it opens beside and says why", async () => {
      labRecall.value = true;
      focusedId.value = "d";
      await act(async () => { runCommand("recallThing:rc1/0@here"); });
      await flush();
      expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
      expect(layout.value.items.find((i) => i.slot === "dock")?.id).toBe("d");
      expect(toasts.value.some((x) => x.text.includes("No pane had the focus, so it opened beside."))).toBe(true);
    });

    it("the same thing already open is only focused", async () => {
      labRecall.value = true;
      layout.value = { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "r", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }] };
      const before = layout.value;
      await act(async () => { runCommand("recallThing:rc1/0@here"); });
      await flush();
      expect(layout.value).toBe(before);
      expect(focusedId.value).toBe("r");
    });

    it("from the floating palette, Shift+Return hands the main window the here command", async () => {
      labRecall.value = false;
      const client = await import("../api/client");
      const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
      await open("the pdf left of notes", true);
      await open("the pdf left of notes", true);
      await selectThingRow();
      await key(field(), "Enter", true);
      await flush();
      expect(layout.value).toBe(SCREEN);
      const bridge = await import("../state/desktopBridge");
      expect(bridge.dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: expect.stringMatching(/^recallThing:rc1\/0@here(#|$)/) }); // with the sentence saying why after @here (state/recallWhy.ts)
      settings.mockRestore();
    });
  });
});

describe("Palette · name", () => {
  // Half-remembered, words in its name (labs.recall; command.html#recall): the sketch's "Words in its name" field reads the
  // words against each view's kept file name, site or title (titles only with "Keep titles too" on). A maybe reorders, a
  // sure name leaves out what misses it, typed words seed the field, and nothing opens until the person's press.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three hours ago: budget.csv left of the Groceries note. Two hours ago: q3-pricing.csv left of the Atlas launch notes.
  const seed = (keepTitles: boolean) => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string; titles: Record<string, string> }[] = [
      { l: { mode: 2, items: [pane("u", "dev.mini.files", { path: "/Users/me/budget.csv" }), pane("m", "dev.mini.notes", { noteId: "n2" })] }, at: Date.now() - 3 * 3_600_000, id: "rc1", titles: { m: "Groceries" } },
      { l: { mode: 2, items: [pane("t", "dev.mini.files", { path: "/Users/me/q3-pricing.csv" }), pane("n", "dev.mini.notes", { noteId: "n1" })] }, at: Date.now() - 2 * 3_600_000, id: "rc2", titles: { n: "Atlas launch notes" } },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id, title: (i) => x.titles[i.id] }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
    if (keepTitles) localStorage.setItem(RECALL_TITLES_KEY, "1");
  };

  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const chips = (group: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)];
  const chip = (group: string, text: string) => must(chips(group).find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const cell = (n: number) => must(env.root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  async function sketchByHand() {
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const btn = must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was"), "mode");
    await act(async () => { btn.click(); });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    apps.value = [app("dev.mini.files", "Files"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  const nameField = () => must(env.root.querySelector<HTMLInputElement>("#rsk-name"), "name field");
  async function typeName(text: string) {
    const el = nameField(); el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  }

  describe("Half-remembered: words in its name", () => {
    it("a typed word reorders the tables, sure leaves out the other, and only a press opens it", async () => {
      seed(false);
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await act(async () => { chip("rsk-kind", "A table").click(); });
      expect(results()).toEqual(["Open again: Files, q3-pricing.csv", "Open again: Files, budget.csv"]);
      expect(env.root.querySelector("#rsk-name-hint")?.textContent).toContain("Titles are kept only with Keep titles too on.");
      await typeName("budget");
      expect(results()).toEqual(["Open again: Files, budget.csv", "Open again: Files, q3-pricing.csv"]);
      const whys = [...env.root.querySelectorAll(".rsk .rcl-opt .why")].map((w) => w.textContent ?? "");
      expect(whys[1]).toContain("Missed: no “budget” in its name");
      // Sure of the name, from the How sure row: the pricing table leaves the list.
      await act(async () => { chip("rsk-sure", "“budget” in its name").click(); });
      expect(results()).toEqual(["Open again: Files, budget.csv"]);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      // Return in the field moves to the things; Return there opens it beside, with Undo.
      await key(nameField(), "Enter");
      expect(document.activeElement).toBe(env.root.querySelector(".rsk .rcl-list"));
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush(10);
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.files"]);
      expect(cols[1]?.params).toEqual({ path: "/Users/me/budget.csv" });
    });

    it("a sure name that fits nothing is loosened to a maybe on a press, and the field follows Put it back", async () => {
      seed(false);
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("invoice");
      await act(async () => { chip("rsk-sure", "“invoice” in its name").click(); });
      expect(results()).toEqual([]);
      const loosen = must(env.root.querySelector(".rsk .rcl-loosen"), "loosen line");
      expect(loosen.textContent).toContain("Loosen “invoice” in its name?");
      await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
      expect(results().length).toBe(2);
      expect(nameField().value).toBe("invoice");
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back").click(); });
      expect(results()).toEqual([]);
      // Clearing the field takes the clue off.
      await typeName("");
      expect(results().length).toBe(2);
      expect(chips("rsk-sure").some((b) => b.textContent?.includes("in its name"))).toBe(false);
    });

    it("typed words that name a kept title seed the field, sure when said so, with Keep titles too on", async () => {
      seed(true);
      labRecall.value = true;
      await open("definitely the pricing table next to the groceries note");
      const row = must(option("Open again: Files"), "things row");
      await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      expect(nameField().value).toBe("pricing");
      expect(env.root.querySelector("#rsk-name-hint")?.textContent).toBe("Read against kept titles, file names and sites.");
      expect(chip("rsk-sure", "“pricing” in its name").getAttribute("aria-pressed")).toBe("true");
      expect(results()[0]).toBe("Open again: Files, q3-pricing.csv");
    });
  });
});

describe("Palette · name word", () => {
  // Half-remembered, loosening a name one word at a time (labs.recall; command.html#recall): when a sure name of several
  // words leaves nothing, the sketch offers to take out the one word that brings the most back. The words left stay sure,
  // the field follows, Put it back restores the word, and nothing opens until the person presses a result.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three tables, each left of a note: budget-q3.csv, budget-q2.csv and pricing-q3.csv.
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string }[] = [
      { l: { mode: 2, items: [pane("a", "dev.mini.files", { path: "/Users/me/budget-q3.csv" }), pane("m", "dev.mini.notes", { noteId: "n1" })] }, at: Date.now() - 5 * 3_600_000, id: "rc1" },
      { l: { mode: 2, items: [pane("b", "dev.mini.files", { path: "/Users/me/budget-q2.csv" }), pane("n", "dev.mini.notes", { noteId: "n2" })] }, at: Date.now() - 4 * 3_600_000, id: "rc2" },
      { l: { mode: 2, items: [pane("c", "dev.mini.files", { path: "/Users/me/pricing-q3.csv" }), pane("o", "dev.mini.notes", { noteId: "n3" })] }, at: Date.now() - 3 * 3_600_000, id: "rc3" },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const chips = (group: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)];
  const chip = (group: string, text: string) => must(chips(group).find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const cell = (n: number) => must(env.root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  async function sketchByHand() {
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const btn = must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was"), "mode");
    await act(async () => { btn.click(); });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    apps.value = [app("dev.mini.files", "Files"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  const nameField = () => must(env.root.querySelector<HTMLInputElement>("#rsk-name"), "name field");
  async function typeName(text: string) {
    const el = nameField(); el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  }

  describe("Half-remembered: loosening a name one word at a time", () => {
    it("takes out only the word that brings things back, keeps the rest sure, and Put it back restores it", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("budget q4");
      await act(async () => { chip("rsk-sure", "“budget q4” in its name").click(); });
      expect(results()).toEqual([]);
      const loosen = must(env.root.querySelector(".rsk .rcl-loosen"), "loosen line");
      expect(loosen.textContent).toContain("Nothing left with every word. Take “q4” out of the name?");
      const btn = must(loosen.querySelector("button"), "loosen");
      expect(btn.textContent).toBe("Take that word out");
      // Nothing changed before the press.
      expect(nameField().value).toBe("budget q4");
      await act(async () => { btn.click(); });
      expect(results().sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3.csv"]);
      expect(nameField().value).toBe("budget");
      expect(chip("rsk-sure", "“budget” in its name").getAttribute("aria-pressed")).toBe("true");
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain("Took “q4” out of the name. “budget” stays sure.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const back = must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back");
      expect(back.getAttribute("aria-label")).toBe("Put “q4” back");
      await act(async () => { back.click(); });
      expect(results()).toEqual([]);
      expect(nameField().value).toBe("budget q4");
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain("Put “q4” back.");
    });

    it("a name of one word that fits nothing is still made a maybe", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("invoice");
      await act(async () => { chip("rsk-sure", "“invoice” in its name").click(); });
      const loosen = must(env.root.querySelector(".rsk .rcl-loosen"), "loosen line");
      expect(loosen.textContent).toContain("Loosen “invoice” in its name?");
      expect(loosen.querySelector("button")?.textContent).toBe("Make it a maybe");
    });
  });
});

describe("Palette · workspace", () => {
  // Half-remembered in "Search this workspace" (labs.recall; command.html#recall lists SRC-20 among the flows it changes).
  // The scoped search used to leave every Half-remembered row out, so a layout or thing recorded in this workspace could
  // only be found by widening to everything. With the lab on, the scoped search now lists what you had open in the
  // workspace in front, in a group of its own after the apps, and never a layout from another workspace. Nothing opens until
  // a row is pressed; "Search everything" shows the rest. Since round seventy-five a layout row opens the clue form limited
  // to this workspace (frame/palette.recallWorkspaceClue.ui.test.ts); a Things I had row still does not, since the sketch
  // reads every workspace.

  const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files" };
  const must = <T,>(x: T | null | undefined, what: string): T => {
    if (x == null) throw new Error(`missing ${what}`);
    return x;
  };
  const v = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
  const H = 3_600_000;
  /** Browser and Notes in Design (ws-a) an hour ago; Terminal and Notes in Home (ws-b) two hours ago. */
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const now = Date.now();
    const rows: [ShellLayout, number, string, string][] = [
      [lay("browser", "notes"), now - H, "ws-a", "Design"],
      [lay("term", "notes"), now - 2 * H, "ws-b", "Home"],
    ];
    for (const [k, [l, t, ws, name]] of rows.entries()) {
      const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: ws, workspaceName: name }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, t);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const options = () => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')];
  const groups = () => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="group"]')].map((g) => g.getAttribute("aria-label"));
  async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240); }
  async function openScoped(query: string) {
    act(() => { openWorkspaceSearch("", true); });
    act(() => render(h(Palette, {}), env.root));
    await flush();
    await type(query);
  }
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const key = async (k: string) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };

  beforeEach(() => {
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    contexts.value = { local: [{ id: "ws-a", name: "Design" }, { id: "ws-b", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
    layout.value = { mode: 1, items: [v("t", "files")] }; focusedId.value = null;
  });

  describe("Half-remembered in Search this workspace", () => {
    it("lists only what was had open in the workspace in front, under its own heading, and opens nothing until pressed", async () => {
      await openScoped("notes");
      expect(env.root.querySelector(".pal-scoped-label")?.textContent).toContain("Only looking in Design");
      expect(groups()).toEqual(["What you had open in Design, 1 result"]);
      const head = must(env.root.querySelector('[data-group="scope:recall"] .pal-sec'), "heading");
      expect(head.textContent).toBe("What you had open in Design1");
      const row = must(option("Bring back this layout: Browser, Notes"), "Design's layout");
      // The heading names the workspace, so the row does not repeat it.
      expect(row.textContent).not.toContain("Design");
      // Home's layout is never listed here.
      expect(option("Terminal, Notes")).toBeUndefined();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);

      await act(async () => { row.click(); });
      await flush();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
    });

    it("does not open the clue form from a Things I had row in the scoped search, since the sketch reads every workspace", async () => {
      await openScoped("the browser next to notes");
      await select("Open again: Browser");
      expect(env.root.querySelector(".rcl-hint")).toBeNull();
      await key("Tab");
      expect(env.root.querySelector(".rcl")).toBeNull();
      expect(option("Open again: Browser")).toBeDefined();
    });

    it("a layout only another workspace kept is not found here; Search everything shows it", async () => {
      await openScoped("terminal");
      expect(option("Bring back this layout")).toBeUndefined();
      // No loosen row either: it would open a form that counts other workspaces.
      expect(option("Nothing fits")).toBeUndefined();
      expect(groups()).toEqual([]);
      const widen = must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Search everything"), "Search everything");
      await act(async () => { widen.click(); });
      await flush();
      expect(option("Bring back this layout: Terminal, Notes")?.textContent).toContain("Home");
    });

    it("finds one thing by what stood beside it, only among this workspace's layouts", async () => {
      // Home's Terminal stood beside Notes, but only Design's layouts are read: no row for it, only Design's own view.
      await openScoped("the terminal next to notes");
      expect(option("Open again: Terminal")).toBeUndefined();
      expect(options().filter((o) => o.textContent?.includes("Open again")).every((o) => o.textContent?.includes("Open again: Browser"))).toBe(true);
      await type("the browser next to notes");
      const row = must(option("Open again: Browser"), "Design's thing");
      expect(must(row.closest('[role="group"]'), "group").getAttribute("data-group")).toBe("scope:recall");
    });

    it("shows no such group with the lab off", async () => {
      labRecall.value = false;
      await openScoped("notes");
      expect(groups()).toEqual([]);
      expect(option("Bring back this layout")).toBeUndefined();
    });
  });
});

describe("Palette · workspace clue", () => {
  // Half-remembered, a clue form limited to one workspace (labs.recall; command.html#recall lists SRC-20, "Search this
  // workspace", among the flows it changes). Round seventy-three listed this workspace's layouts in the scoped search but
  // left out the clue form, since the form read every workspace. Now Tab, or Narrow it down, on a layout row there opens the
  // form with the workspace in front as a sure clue: only its layouts are listed until the person marks the clue a maybe,
  // removes it, or presses the usual loosen line, with Put it back. The workspace is a chip row in the form opened from the
  // ordinary search too. Nothing is restored until a layout is picked.

  const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files" };
  const must = <T,>(x: T | null | undefined, what: string): T => {
    if (x == null) throw new Error(`missing ${what}`);
    return x;
  };
  const v = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
  const H = 3_600_000;
  /** Browser and Notes in Design (ws-a); Terminal and Notes, and Terminal and Files, in Home (ws-b). */
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const now = Date.now();
    const rows: [ShellLayout, number, string, string][] = [
      [lay("browser", "notes"), now - H, "ws-a", "Design"],
      [lay("term", "notes"), now - 2 * H, "ws-b", "Home"],
      [lay("term", "files"), now - 3 * H, "ws-b", "Home"],
    ];
    for (const [k, [l, t, ws, name]] of rows.entries()) {
      const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: ws, workspaceName: name }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, t);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const option = (text: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const chipNames = (group: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].map((b) => b.textContent);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  const count = () => env.root.querySelector(".rcl-count")?.textContent ?? "";
  const button = (text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl button")].find((b) => b.textContent?.trim() === text), text);
  async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240); }
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const key = async (k: string) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };
  async function openScopedForm() {
    act(() => { openWorkspaceSearch("", true); });
    act(() => render(h(Palette, {}), env.root));
    await flush();
    await type("notes");
    await select("Bring back this layout: Browser, Notes");
    await key("Tab");
  }

  beforeEach(() => {
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    contexts.value = { local: [{ id: "ws-a", name: "Design" }, { id: "ws-b", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
    layout.value = { mode: 1, items: [v("t", "files")] }; focusedId.value = null;
  });

  describe("the clue form from Search this workspace", () => {
    it("offers Narrow it down on a layout row, naming the workspace it starts in", async () => {
      act(() => { openWorkspaceSearch("", true); });
      act(() => render(h(Palette, {}), env.root));
      await flush();
      await type("notes");
      await select("Bring back this layout: Browser, Notes");
      expect(env.root.querySelector(".rcl-hint")?.textContent).toContain("starting with only Design");
    });

    it("opens with the workspace in front as a sure clue, listing only its layouts, and restores only on a pick", async () => {
      await openScopedForm();
      expect(env.root.querySelector(".rcl")).not.toBeNull();
      expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
      expect(chip("rcl-ws", "Design").getAttribute("aria-pressed")).toBe("true");
      expect(chip("rcl-ws", "Design").dataset.level).toBe("sure");
      expect(chip("rcl-sure", "Workspace Design").getAttribute("aria-pressed")).toBe("true");
      expect(results()).toEqual(["Browser, Notes"]);
      expect(count()).toContain("Only layouts from Design.");
      // "notes" typed in the search is a maybe clue too.
      expect(env.root.querySelector(".rcl .why")?.textContent).toBe("Sure: in Design. Maybe, fits: Notes.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);

      await act(async () => { must(env.root.querySelector<HTMLElement>(".rcl .rcl-opt"), "result").click(); });
      await flush();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
    });

    it("made a maybe, looks in every workspace, this one first; removed, lists them all", async () => {
      await openScopedForm();
      await act(async () => { chip("rcl-sure", "Workspace Design").click(); });
      expect(results()).toEqual(["Browser, Notes", "Terminal, Notes", "Terminal, Files"]);
      expect([...env.root.querySelectorAll(".rcl .why")].map((w) => w.textContent)[1]).toBe("Maybe, fits: Notes. Maybe, missed: in Home, not Design.");
      await act(async () => { chip("rcl-ws", "Design").click(); });
      expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
      expect(env.root.querySelector('[data-group="rcl-ws"] [aria-pressed="true"]')).toBeNull();
      expect(results()).toHaveLength(3);
    });

    it("when nothing in this workspace fits, offers to loosen the workspace, with Put it back", async () => {
      await openScopedForm();
      await act(async () => { chip("rcl-apps", "Terminal").click(); });
      await act(async () => { chip("rcl-sure", "Terminal").click(); });
      expect(results()).toEqual([]);
      expect(env.root.querySelector(".rcl-empty")?.textContent).toContain("Nothing left. Loosen “workspace Design”?");
      await act(async () => { button("Make it a maybe").click(); });
      expect(results()).toEqual(["Terminal, Notes", "Terminal, Files"]);
      expect(count()).toContain("Made “workspace Design” a maybe.");
      await act(async () => { button("Put it back").click(); });
      expect(results()).toEqual([]);
      // Nothing was restored by any of it.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);
    });
  });

  describe("the workspace chips in the ordinary clue form", () => {
    it("are offered with none picked, so every workspace is read, and picking one narrows to it", async () => {
      act(() => render(h(Palette, {}), env.root));
      await flush();
      await type("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
      expect(results()).toHaveLength(3);
      await act(async () => { chip("rcl-ws", "Home").click(); });
      expect(chip("rcl-ws", "Home").dataset.level).toBe("maybe");
      expect(results()).toEqual(["Terminal, Notes", "Terminal, Files", "Browser, Notes"]);
      await act(async () => { chip("rcl-sure", "Workspace Home").click(); });
      expect(results()).toEqual(["Terminal, Notes", "Terminal, Files"]);
    });
  });
});

describe("Palette · take back", () => {
  // Half-remembered, take back a Not it (labs.recall; command.html#recall: "a wrong guess teaches Mini which clue to relax",
  // and "every result says which clues matched"). Right after a Not it in the clue form or the sketch, Undo shows the result
  // again with its mark as it was. A result said Not it in an earlier search says so on the clue form, the sketch and the
  // palette's typed rows, and Take back (a button, or T in the lists) takes the mark off this device, with Undo in the lists.
  // Nothing is restored, opened, fetched or sent.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three tables, each left of a note, and two layouts of other apps beside Notes; the newest last.
  const FILES = ["budget-q2.csv", "budget-q3.csv", "budget-q3-final.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const layouts: ShellLayout[] = [
      ...FILES.map((file, k): ShellLayout => ({ mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] })),
      { mode: 2, items: [pane("b", "dev.mini.browser"), pane("n9", "dev.mini.notes")] },
      { mode: 2, items: [pane("t", "dev.mini.term"), pane("n8", "dev.mini.notes")] },
    ];
    layouts.forEach((l, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const Q = "the budget table left of notes";

  const palRows = (prefix: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].filter((o) => o.textContent?.includes(prefix));
  const thingRows = () => palRows("Open again: ").map((o) => must(/Open again: (Files, [\w.-]+\.csv)/.exec(o.textContent ?? "")?.[1], "row label"));
  const option = (text: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
  const opts = (sel: string) => [...env.root.querySelectorAll<HTMLElement>(`${sel} .rcl-opt`)].map((o) => ({ el: o, a: o.querySelector(".a")?.textContent ?? "", why: o.querySelector(".why")?.textContent ?? "" }));
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const press = async (sel: string) => { await act(async () => { must(env.root.querySelector<HTMLButtonElement>(sel), sel).click(); }); };
  const thingMarks = () => JSON.parse(localStorage.getItem(THING_NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  const layoutMarks = () => JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  const reopen = async (query: string) => { act(() => render(null, env.root)); await open(query); };
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [pane("t0", "dev.mini.term")] };
  });

  describe("Half-remembered: take back a Not it", () => {
    it("a typed Open again row says it was said Not it before, and Take back lets it rank first again", async () => {
      await open(Q);
      const before = thingRows();
      const top = must(before[0], "top row");
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Not it: ${top}"]`);
      expect(Object.keys(thingMarks())).toHaveLength(1);

      await reopen(Q);
      expect(thingRows()[0]).not.toBe(top);
      const marked = must(option(`Open again: ${top}`), "marked row");
      expect(marked.textContent).toContain("You said Not it before.");
      expect(palRows("Open again: ").filter((o) => o.textContent?.includes("You said Not it before."))).toHaveLength(1);
      await select(`Open again: ${top}`);
      expect(env.root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("You said Not it before, so it ranks lower.");
      await press(`.pal-detail [aria-label="Take back Not it: ${top}"]`);
      expect(thingMarks()).toEqual({});
      expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
      expect(env.root.querySelector(".pal-recall-forgot")?.textContent).toContain(`Took back your Not it on ${top}. It ranks as before.`);
      expect(thingRows()).toEqual(before);
      expect(option(`Open again: ${top}`)?.textContent).not.toContain("You said Not it before.");
      // Nothing opened.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("in the sketch, Undo right after Not it shows the thing again with no mark kept", async () => {
      await open(Q);
      await select(`Open again: ${must(thingRows()[0], "top")}`);
      await key(field(), "Tab");
      const first = must(opts(".rsk")[0], "first sketch result").a;
      const label = first.replace("Open again: ", "");
      await press(`.rsk .rcl-opt [aria-label="Not it: ${label}"]`);
      expect(opts(".rsk").map((x) => x.a)).not.toContain(first);
      expect(Object.keys(thingMarks())).toHaveLength(1);
      expect(env.root.querySelector(".rsk-takeback")?.textContent).toContain("Pressed it by mistake? Undo shows it again.");
      await press(`.rsk-takeback [aria-label="Undo Not it: ${label}"]`);
      expect(opts(".rsk")[0]?.a).toBe(first);
      expect(opts(".rsk")[0]?.why).not.toContain("You said Not it before.");
      expect(thingMarks()).toEqual({});
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain(`Undid Not it on ${label}. It shows here again.`);
      expect(env.root.querySelector(".rsk-takeback")).toBeNull();
    });

    it("in the sketch, T takes back a Not it from an earlier search, and Undo puts it back", async () => {
      await open(Q);
      const top = must(thingRows()[0], "top");
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Not it: ${top}"]`);
      await reopen(Q);
      await select(`Open again: ${must(thingRows()[0], "new top")}`);
      await key(field(), "Tab");
      const marked = must(opts(".rsk").find((x) => x.a === `Open again: ${top}`), "marked result");
      expect(marked.why).toContain("You said Not it before.");
      expect(marked.el.querySelector(`[aria-label="Take back Not it: ${top}"]`)).not.toBeNull();
      // Select it, then T on the list.
      await act(async () => { marked.el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      expect(env.root.querySelector(".rsk")?.querySelector(".rcl-foot")?.textContent).toContain("take back");
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "t");
      expect(thingMarks()).toEqual({});
      expect(opts(".rsk")[0]?.a).toBe(`Open again: ${top}`);
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain(`Took back your Not it on ${top}. It ranks as before.`);
      await press(`.rsk-takeback [aria-label="Undo take back: ${top}"]`);
      expect(Object.values(thingMarks())).toEqual([expect.objectContaining({ n: 1 })]);
      expect(opts(".rsk").find((x) => x.a === `Open again: ${top}`)?.why).toContain("You said Not it before.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("in Layouts I had, Undo after Not it shows the layout again, and Take back clears a mark from before", async () => {
      await open("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      const names = () => opts(".rcl").map((x) => x.a);
      expect(names()).toContain("Browser, Notes");
      await press('.rcl-opt [aria-label="Not it: Browser, Notes"]');
      expect(names()).not.toContain("Browser, Notes");
      expect(Object.keys(layoutMarks())).toHaveLength(1);
      await press('.rcl-takeback [aria-label="Undo Not it: Browser, Notes"]');
      expect(names()).toContain("Browser, Notes");
      expect(layoutMarks()).toEqual({});

      // Said again, then read in a later search: it says so, and Take back clears it.
      await press('.rcl-opt [aria-label="Not it: Browser, Notes"]');
      await reopen("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      const marked = must(opts(".rcl").find((x) => x.a === "Browser, Notes"), "marked layout");
      expect(marked.why).toContain("You said Not it before.");
      await press('.rcl-opt [aria-label="Take back Not it: Browser, Notes"]');
      expect(layoutMarks()).toEqual({});
      expect(opts(".rcl").find((x) => x.a === "Browser, Notes")?.why ?? "").not.toContain("You said Not it before.");
      expect(env.root.querySelector(".rcl .rcl-count")?.textContent).toContain("Took back your Not it on Browser, Notes. It ranks as before.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("a typed Layouts I had row says it was said Not it before, and Take back clears the mark", async () => {
      await open("browser notes");
      await select("Bring back this layout: Browser, Notes");
      await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
      await reopen("browser notes");
      const row = must(option("Bring back this layout: Browser, Notes"), "row");
      expect(row.textContent).toContain("You said Not it before.");
      await select("Bring back this layout: Browser, Notes");
      await press('.pal-detail [aria-label="Take back Not it: Browser, Notes"]');
      expect(layoutMarks()).toEqual({});
      expect(option("Bring back this layout: Browser, Notes")?.textContent).not.toContain("You said Not it before.");
      expect(env.root.querySelector(".pal-detail [aria-label=\"Take back Not it: Browser, Notes\"]")).toBeNull();
    });

    it("offers no Take back and keeps nothing with the lab off", async () => {
      labRecall.value = false;
      await open(Q);
      expect(thingRows()).toEqual([]);
      expect(env.root.querySelector('[aria-label^="Take back Not it"]')).toBeNull();
      expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
    });
  });
});

describe("Palette · long paste", () => {
  // The hotkey palette hands a pick to the main window in one small message (the host drops anything over 8 KB). A paste too
  // big for that is refused in plain words and stays in the field; a short one is sent as before.

  const agentApp = { id: "dev.mini.agent", enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", category: "agent", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } } as never;

  const field = () => {
    const el = env.root.querySelector<HTMLInputElement>('[role="combobox"]');
    if (!el) throw new Error("the palette field is not mounted");
    return el;
  };
  const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  async function typeAndAsk(text: string) {
    act(() => render(h(Palette, { standalone: true }), env.root));
    await flush();
    const el = field();
    el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); });
    await flush();
  }

  beforeEach(() => {
    apps.value = [agentApp];
    paletteSession.value = { shown: true, locked: false, seq: 1 };
    paletteOpen.value = true;
  });

  describe("a long paste in the hotkey palette", () => {
    it("is refused with a plain message and keeps the palette open", async () => {
      await typeAndAsk("x".repeat(9 * 1024));
      expect(dispatchPalettePayload).not.toHaveBeenCalled();
      expect(closeFloatingPalette).not.toHaveBeenCalled();
      expect(env.root.textContent).toContain("That is too long to send from here. Open Mini and paste it there.");
      expect(field().value).toHaveLength(9 * 1024);
    });

    it("counts bytes, not characters", async () => {
      await typeAndAsk("é".repeat(4000));
      expect(dispatchPalettePayload).not.toHaveBeenCalled();
      expect(closeFloatingPalette).not.toHaveBeenCalled();
    });

    it("still sends a short prompt", async () => {
      await typeAndAsk("summarise my week");
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "agent", text: "summarise my week" });
      expect(closeFloatingPalette).toHaveBeenCalled();
    });
  });
});

describe("Palette · now new", () => {
  // "Open now" and "New…" through the palette as a person uses them: a name goes to what is open, "go to" lists all of it, its
  // Actions menu closes it, and "new" makes things, at once or after a short form.

  const A = (id: string, appId: string, appName: string, title: string, sideEffect = "local", properties: Record<string, unknown> = {}) => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties } });
  const ACTIONS = [
    A("notes.create.v1", "dev.mini.notes", "Notes", "Create a note", "local", { text: { type: "string" } }), A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes", "none"),
    A("notes.get.v1", "dev.mini.notes", "Notes", "Read a note", "none"),
    A("teamboard.task.create.v1", "dev.mini.teamboard", "Board", "Create a team board task", "external", { title: { type: "string" } }),
    A("files.create.v1", "dev.mini.files", "Files", "Create a workspace file", "local", { path: { type: "string" } }), A("files.folder.create.v1", "dev.mini.files", "Files", "Create a workspace folder", "local", { path: { type: "string" } }),
  ];
  let notes: unknown[] = [];
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  const app = (id: string, name: string) => ({ id: `dev.mini.${id}`, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], actions: [] } });
  const pane = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });

  const field = () => must(env.root.querySelector<HTMLInputElement>('[role="combobox"]'));
  const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
  const group = (key: string) => [...env.root.querySelectorAll<HTMLElement>(`[data-group="${key}"] [role="option"]`)];
  const open = () => group("launcher:open-now").map((o) => title(o));
  const selected = () => title(env.root.querySelector('[role="option"][aria-selected="true"]'));
  const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
  const set = async (el: HTMLInputElement, v: string) => { el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const show = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), env.root)); await flush(); if (typed) await set(field(), typed); await flush(); };
  const menu = async () => { await key("k", { ctrlKey: true, metaKey: false }); return [...env.root.querySelectorAll<HTMLElement>(".lp-act")]; };
  /** What a press does after its code has loaded (makeRun.ts comes with the first one). */
  const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await flush(20); expect(ok()).toBe(true); };

  beforeEach(() => {
    notes = []; calls.length = 0; toasts.value = []; usageInfo.value = null;
    mockApi.actions = async () => ACTIONS;
    mockApi.usage = async () => ({ enabled: true, apps: [] });
    mockApi.invoke = async (r: { action: string; input: Record<string, unknown> }) => {
      if (r.action === "notes.search.v1") return { status: "ok", invocation: "i", output: { notes } };
      calls.push(r);
      return { status: "ok", invocation: "i", output: r.action === "notes.create.v1" ? { id: "n9" } : {} };
    };
    apps.value = [app("editor", "Editor"), app("notes", "Notes"), app("files", "Files"), app("teamboard", "Board"), app("browser", "Browser"), app("vault", "Vault"), app("terminal", "Terminal")] as never;
    layout.value = { mode: 2, items: [pane("e", "editor"), pane("n", "notes")] };
    titles.value = { e: { title: "budget.ts" }, n: { title: "Q3 plan", subtitle: "Notes" } };
    focusedId.value = "n"; focusedId.value = "e";
    paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  });

  describe("open now", () => {
    it("goes to an open view by the name of what it shows, and opens nothing new", async () => {
      await show("q3");
      expect(open()).toEqual(["Go to Q3 plan · Notes"]);
      expect(selected()).toBe("Go to Q3 plan · Notes");
      expect(env.root.querySelector(".pal-foot-main")?.textContent).toContain("Go to it");
      await key("Enter");
      expect([focusedId.value, layout.value.items.map((i) => i.id), paletteOpen.value]).toEqual(["n", ["e", "n"], false]);
    });

    it("adds nothing with nothing typed, for the view in front, or while Mini is locked", async () => {
      await show("");
      expect(open()).toEqual([]);
      await set(field(), "budget"); expect(open()).toEqual([]);
      act(() => render(null, env.root));
      paletteSession.value = { shown: true, locked: true, seq: 2 };
      await show("q3", { standalone: true });
      expect(open()).toEqual([]);
    });

    it("brings back a view that waits hidden, behind what is on screen", async () => {
      layout.value = { mode: 1, items: [pane("e", "editor")] };
      parked.value = [{ item: pane("t", "terminal"), lastActive: 5 }];
      await show("terminal");
      expect([open(), group("launcher:open-now")[0]?.textContent]).toEqual([["Go to Terminal"], expect.stringContaining("Behind Editor")]);
      await key("Enter");
      expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.terminal"]);
    });

    it("lists everything open for go to, the last one used first, so Return goes back to it", async () => {
      parked.value = [{ item: pane("t", "terminal"), lastActive: 5 }];
      act(() => openWorkspaceSearch("go to "));
      await show("");
      expect(open()).toEqual(["Q3 plan · Notes", "Terminal", "budget.ts · Editor"]);
      expect(selected()).toBe("Q3 plan · Notes");
      await key("Enter");
      expect(focusedId.value).toBe("n");
    });

    it("says the app first when it only tells how things stand, not a name", async () => {
      titles.value = { e: { title: "budget.ts" }, n: { title: "Notes", subtitle: "2 to read" } };
      await show("notes");
      expect(open()).toEqual(["Go to Notes · 2 to read"]);
    });

    it("names a private tab and the Vault by the app alone", async () => {
      layout.value = { mode: 3, items: [pane("e", "editor"), pane("b", "browser"), pane("v", "vault")] };
      titles.value = { b: { title: "Private tab", subtitle: "Private · 2 tabs" }, v: { title: "Chase login", subtitle: "Vault" } };
      await show("go to");
      expect(open()).toEqual(expect.arrayContaining(["Browser", "Vault"]));
      expect(env.root.querySelector('[data-group="launcher:open-now"]')?.textContent).not.toMatch(/Chase|rivate/);
      await set(field(), "chase"); expect(open()).toEqual([]);
    });

    it("goes to another window", async () => {
      peerWindows.value = [{ windowId: "w2", title: "Studio", views: [{ appId: "dev.mini.files", viewId: "main" }], focusedAt: 1 }];
      const focus = vi.spyOn(runtimeBus(), "focus");
      await show("files");
      expect(group("launcher:open-now")[0]?.textContent).toContain("In the other window");
      await key("Enter");
      expect(focus).toHaveBeenCalledWith("w2");
      expect(layout.value.items).toHaveLength(2);
    });

    it("lists an open note once, with what Notes can do with it, and closing last", async () => {
      notes = [{ id: "n1", title: "Q3 plan", text: "" }];
      await show("q3 plan"); await flush(260);
      expect([...env.root.querySelectorAll('[role="option"]')].map((o) => title(o)).filter((t) => t.includes("Q3 plan") && !/ask|save|add/i.test(t))).toEqual(["Go to Q3 plan · Notes"]);
      const rows = await menu(), said = rows.map((r) => r.querySelector(".t")?.textContent);
      expect(said[0]).toBe("Go to it");
      expect(said).toEqual(expect.arrayContaining(["Move it to a new window", "Copy its text"]));
      expect(said.slice(-2)).toEqual(["Close all others", "Close it"]);
      expect(rows.at(-1)?.className).toContain("danger");
      await act(async () => { must(rows.at(-1)).click(); }); await flush();
      expect(layout.value.items.map((i) => i.id)).toEqual(["e"]);
      const t = must(toasts.value.at(-1));
      expect([t.text, t.action]).toEqual(["Closed Q3 plan · Notes.", "Undo"]);
      // Its notice may still be up in another workspace: nothing of this one is opened there.
      const here = contexts.value;
      contexts.value = { active: { workspace: "elsewhere" }, local: [], accounts: [], orgs: [] } as never;
      const there = layout.value.items.length;
      act(() => t.onAction?.()); await flush();
      expect(layout.value.items).toHaveLength(there);
      expect(toasts.value.at(-1)?.text).toBe("That can no longer be undone from here.");
      contexts.value = here;
      act(() => t.onAction?.()); await flush();
      expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.editor", "dev.mini.notes"]);
    });

    it("asks before it closes all the others", async () => {
      await show("q3");
      const rows = await menu();
      await act(async () => { must(rows.find((r) => r.textContent?.includes("Close all others"))).click(); }); await flush();
      expect(layout.value.items).toHaveLength(2);
      const ask = must(env.root.querySelector<HTMLElement>('[data-place="ask"]:not([hidden])'));
      expect(ask.textContent).toContain("One other view closes in this window. Q3 plan · Notes stays.");
      await act(async () => { must([...ask.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Close it"))).click(); }); await flush();
      expect(layout.value.items.map((i) => i.id)).toEqual(["n"]);
    });

    it("is left out of the floating launcher, which has no views to go to", async () => {
      await show("q3", { standalone: true });
      expect(open()).toEqual([]);
    });
  });

  describe("new", () => {
    const made = () => group("launcher:make").map((o) => title(o));
    it("lists what can be made, once each, and the rest under one row that opens in place", async () => {
      await show("new");
      expect(made().slice(0, 3)).toEqual(["New note", "New board task", "New terminal"]);
      expect(made().at(-1)).toBe("More to make");
      expect([...env.root.querySelectorAll('[role="option"]')].map((o) => title(o))).not.toContain("Create a note");
      await act(async () => { must(group("launcher:make").at(-1)).click(); }); await flush();
      expect(made()).toEqual(expect.arrayContaining(["New folder", "New workspace", "New snippet", "New command…"]));
      expect(field().value).toBe("new");
    });

    it("starts an empty note, and one with a name is made and shown", async () => {
      await show("new note"); await key("Enter");
      await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.notes")?.params as { fresh?: boolean } | undefined)?.fresh === true);
      act(() => render(null, env.root)); paletteOpen.value = true;
      await show("new note Groceries"); await key("Enter");
      await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.notes")?.params as { noteId?: string } | undefined)?.noteId === "n9");
      expect(calls).toEqual([{ action: "notes.create.v1", input: { text: "Groceries" } }]);
      expect(toasts.value.at(-1)?.text).toBe("Made the note “Groceries”.");
    });

    it("makes a file in its folder and opens it, and asks for a name when there is none", async () => {
      await show("new file"); await key("Enter");
      const input = must(env.root.querySelector<HTMLInputElement>('[data-place="form"] input'));
      await set(input, "../out.md"); await key("Enter");
      expect(env.root.querySelector('[data-place="form"]')?.textContent).toContain("Use a name inside this workspace");
      expect(calls).toEqual([]);
      await set(input, "notes/todo.md"); await key("Enter");
      await until(() => calls.length === 2);
      expect(calls).toEqual([{ action: "files.folder.create.v1", input: { path: "notes" } }, { action: "files.create.v1", input: { path: "notes/todo.md" } }]);
      await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.editor")?.params as { path?: string } | undefined)?.path === "notes/todo.md");
    });

    it("asks before it adds a task the others can see", async () => {
      await show("new task Groceries");
      expect(selected()).toBe("New board task: Groceries");
      await key("Enter");
      expect(calls).toEqual([]);
      expect(env.root.querySelector(".pal-confirm")).not.toBeNull();
      await act(async () => { must([...env.root.querySelectorAll<HTMLButtonElement>(".pal-confirm button")][0]).click(); }); await flush();
      expect(calls).toEqual([{ action: "teamboard.task.create.v1", input: { title: "Groceries" } }]);
    });

    it("opens the form for a snippet with the name in it, and starts a terminal the way its own plus does", async () => {
      await show("new snippet Address"); await key("Enter");
      expect(env.root.querySelector<HTMLInputElement>('[aria-label="Snippet name"]')?.value).toBe("Address");
      act(() => render(null, env.root)); paletteOpen.value = true;
      await show("new terminal"); await key("Enter");
      await until(() => vi.mocked(sidebarCreate).mock.calls.length === 1);
      expect(sidebarCreate).toHaveBeenCalledWith("dev.mini.terminal");
    });

    it("opens the workspace's settings when it has no folder for a file yet", async () => {
      handlePaletteDispatch({ kind: "make", make: "choose-folder" });
      await until(() => toasts.value.length > 0);
      expect(layout.value.items.some((i) => i.appId === "core" && i.viewId === "settings")).toBe(true);
      expect(toasts.value.at(-1)?.text).toBe("Give this workspace a folder first. New files go in it.");
    });
    it("asks for a folder over what is open, then makes the file it was asked for", async () => {
      contexts.value = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [], active: { workspace: "local:ws_1" } } as never;
      const open = layout.value.items.length;
      handlePaletteDispatch({ kind: "make", make: "choose-folder", next: "file", name: "plan.md" });
      await until(() => folderSetup.value !== null);
      expect([layout.value.items.length, calls]).toEqual([open, []]);
      folderSetup.value?.then?.();
      await until(() => calls.length > 0);
      expect(calls).toEqual([{ action: "files.create.v1", input: { path: "plan.md" } }]);
      folderSetup.value = null; contexts.value = null;
    });

    const creative = () => layout.value.items.find((i) => i.appId === "dev.mini.creative");
    it("opens Creative with the name and the kind of a session, and starts none", async () => {
      apps.value = [...apps.value, app("creative", "Creative")] as never;
      await show("new brainstorm Pricing ideas");
      expect(made()).toEqual(["New brainstorm: Pricing ideas"]);
      expect(selected()).toBe("New brainstorm: Pricing ideas");
      await key("Enter");
      await until(() => !!creative());
      expect(creative()?.params).toEqual({ begin: { title: "Pricing ideas", kind: "brainstorm" } });
      expect([calls, vi.mocked(sidebarCreate).mock.calls]).toEqual([[], []]);
    });

    it("takes a session from the floating launcher with one of four kinds and a short name, and nothing else", async () => {
      apps.value = [...apps.value, app("creative", "Creative")] as never;
      await show("new retro Week 52", { standalone: true }); await key("Enter");
      const pick = { kind: "make", make: "session", name: "Retro Week 52", session: "review" };
      expect(dispatchPalettePayload).toHaveBeenCalledWith(pick);
      expect(creative()).toBeUndefined();
      handlePaletteDispatch(pick);
      await until(() => !!creative());
      expect(creative()?.params).toEqual({ begin: { title: "Retro Week 52", kind: "review" } });
      handlePaletteDispatch({ kind: "make", make: "session", name: "x".repeat(500), session: "party", params: { session: "s1" } });
      await until(() => JSON.stringify(creative()?.params).includes("xxx"));
      expect(creative()?.params).toEqual({ begin: { title: "x".repeat(120) } });
    });

    it("is handed to the main window from the floating launcher", async () => {
      await show("new note Groceries", { standalone: true }); await key("Enter");
      const pick = { kind: "make", make: "note", name: "Groceries" };
      expect(dispatchPalettePayload).toHaveBeenCalledWith(pick);
      expect(calls).toEqual([]);
      handlePaletteDispatch(pick);
      await until(() => calls.length === 1);
      expect(calls[0]).toEqual({ action: "notes.create.v1", input: { text: "Groceries" } });
      handlePaletteDispatch({ kind: "make", make: "workspace" });
      await until(() => newWorkspaceOpen.value);
    });
  });
});

describe("Palette · pick up", () => {
  // "Pick up again": with nothing typed, the launcher lists the last things opened from it, and opens each once its app says it
  // is still there.

  const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
  const ACTIONS = [
    A("notes.search.v1", "dev.mini.notes", "Notes"), A("notes.list.v1", "dev.mini.notes", "Notes"), A("files.search.v1", "dev.mini.files", "Files"),
    A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("browser.history.search.v1", "dev.mini.browser", "Browser"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent"),
  ];
  let out: Record<string, unknown> = {};
  const invoke = vi.fn(async (r: InvokeRequest) => {
    const o = out[r.action];
    if (o instanceof Error) throw o;
    return { status: "ok", invocation: "i", output: o ?? {} };
  });

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: id.endsWith("agent") ? "agent" : "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const INSTALLED = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.browser", "Browser"), app("dev.mini.agent", "Agent")];
  const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;

  const field = () => must(env.root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
  const options = () => [...env.root.querySelectorAll<HTMLElement>('[id="pal-list"] [role="option"]')];
  const group = (name: string) => [...env.root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
  const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? field()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(); };
  const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
  async function open(query?: string, standalone = false) {
    act(() => render(h(Palette, { standalone }), env.root));
    await flush();
    if (query !== undefined) { await type(query); await flush(240); }
  }
  const shut = () => act(() => render(null, env.root));

  beforeEach(() => {
    localStorage.clear(); openedOn.value = true; openedList.value = []; recents.value = [];
    mockApi.actions = async () => ACTIONS;
    mockApi.invoke = (r: InvokeRequest) => invoke(r);
    out = {
      "notes.search.v1": { notes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, title: `Budget ${i}`, text: "private words" })) },
      "files.search.v1": { results: [{ path: "docs/budget.md", kind: "file" }] },
      "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Budget site", url: "https://money.test/budget" }] },
      "browser.history.search.v1": { entries: [{ title: "Budget news", url: "https://news.test/budget" }] },
    };
    apps.value = INSTALLED; contexts.value = tree("ws-a");
    layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  });
  afterEach(() => { shut(); });

  const TITLE = "Pick up again";
  const rows = () => [...(group(TITLE)?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  const names = () => rows().map((o) => o.querySelector(".a")?.textContent);
  /** Search for it and open it, as a person does. */
  async function openFrom(query: string, title: string) {
    await open(query);
    await act(async () => { must(option(title), title).click(); });
    await flush(); shut();
  }
  const pressFirst = async () => { await act(async () => { must(rows()[0], "its row").click(); }); await flush(); };

  describe("Pick up again", () => {
    it("lists nothing until something was opened from here, then that thing first, one Return away", async () => {
      await open();
      expect(group(TITLE)).toBeUndefined();
      shut();
      await openFrom("budget", "Budget 3");
      layout.value = { mode: 1, items: [] };
      await open();
      expect(names()).toEqual(["Budget 3"]);
      expect(options()[0]).toBe(rows()[0]);
      // The app it is in, never the words that are in it.
      expect(rows()[0]?.querySelector(".b")?.textContent).toBe("Notes");
      expect(localStorage.getItem("mini.palette.opened")).not.toContain("private words");
      await key("Enter"); await flush();
      expect(opened("dev.mini.notes")?.params).toEqual({ noteId: "n3" });
    });
    it("shows at most four, the last opened first, and none of them once something is typed", async () => {
      for (const n of [0, 1, 2, 3, 4]) await openFrom("budget", `Budget ${n}`);
      await open();
      expect(names()).toEqual(["Budget 4", "Budget 3", "Budget 2", "Budget 1"]);
      await type("zzz");
      expect(group(TITLE)).toBeUndefined();
    });
    it("says a thing that has gone is gone, opens nothing, and drops it", async () => {
      await openFrom("budget", "Budget 3");
      out["notes.search.v1"] = { notes: [] };
      layout.value = { mode: 1, items: [] };
      await open();
      await pressFirst(); shut();
      expect(toasts.value.at(-1)?.text).toBe('"Budget 3" is no longer there. The note was moved or deleted.');
      expect(opened("dev.mini.notes")).toBeUndefined();
      await open();
      expect(group(TITLE)).toBeUndefined();
    });
    it("keeps a thing it could not check", async () => {
      await openFrom("budget", "Budget 3");
      out["notes.search.v1"] = new Error("down");
      await open();
      await pressFirst(); shut();
      expect(toasts.value.at(-1)?.text).toContain("couldn't check");
      await open();
      expect(names()).toEqual(["Budget 3"]);
    });
    it("opens a page from history again by its address", async () => {
      await openFrom("budget", "Budget news");
      layout.value = { mode: 1, items: [] };
      await open();
      expect(rows()[0]?.querySelector(".b")?.textContent).toBe("news.test");
      await pressFirst();
      expect(JSON.stringify(opened("dev.mini.browser")?.params)).toContain("https://news.test/budget");
    });
    it("takes one off the list from its Actions menu, and stays open", async () => {
      await openFrom("budget", "Budget 3"); await openFrom("budget", "Budget 4");
      await open();
      await act(async () => { must([...env.root.querySelectorAll<HTMLElement>(".pal-foot button")].find((b) => b.textContent?.startsWith("Actions")), "Actions").click(); });
      const remove = [...env.root.querySelectorAll<HTMLElement>(".lp-act")].find((a) => a.textContent?.includes("Remove from this list"));
      await act(async () => { must(remove, "Remove from this list").click(); }); await flush();
      expect(names()).toEqual(["Budget 3"]);
      expect(document.activeElement).toBe(field());
    });
    it("belongs to its workspace, and to an app that is in Mini", async () => {
      await openFrom("budget", "Budget 3");
      contexts.value = tree("ws-b");
      await open(); expect(group(TITLE)).toBeUndefined(); shut();
      contexts.value = tree("ws-a");
      apps.value = INSTALLED.slice(1);
      await open(); expect(group(TITLE)).toBeUndefined();
    });
    it("lists only a place's own things while that place is on", async () => {
      await openFrom("budget", "Budget 3"); await openFrom("budget", "Budget news");
      await open("in notes ");
      expect(names()).toEqual(["Budget 3"]);
    });
    it("keeps and shows nothing once turned off", async () => {
      await openFrom("budget", "Budget 3");
      keepOpened(false);
      await openFrom("budget", "Budget 4");
      await open();
      expect(group(TITLE)).toBeUndefined();
      expect(localStorage.getItem("mini.palette.opened")).toBeNull();
    });
    it("lifts a thing opened often over others its name matches as well", async () => {
      await openFrom("budget", "Budget 4"); await openFrom("budget", "Budget 4");
      await open("budget");
      expect(group("Notes")?.querySelector(".a")?.textContent).toBe("Budget 4");
    });
    it("asks the main window to open it from the floating launcher, and shows nothing while Mini is locked", async () => {
      await openFrom("budget", "Budget 3");
      await open(undefined, true);
      await pressFirst();
      expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: "dev.mini.notes", params: { noteId: "n3" } });
      const was = paletteSession.value;
      await act(async () => { paletteSession.value = { ...was, locked: true }; }); await flush();
      expect(group(TITLE)).toBeUndefined();
      expect(env.root.textContent).not.toContain("Budget 3");
      paletteSession.value = was;
    });
  });
});
