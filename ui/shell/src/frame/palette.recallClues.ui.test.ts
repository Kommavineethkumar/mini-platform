// @vitest-environment happy-dom
// Consolidated Palette/Recall UI suite (clue not it, forget, forget thing, not it, palette forget, sketch, sketch places, who, why) using paletteRecallHarness.
import { labRecall } from "../state/labs";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { RECALL_KEY, RECALL_TITLES_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { withWhy } from "../state/recallWhy";
import { apps, focusedId, layout, toasts } from "../state/store";
import { Palette } from "./Palette";
import { runCommand } from "./commands";
import { recallHereCommand } from "./recallCommands";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const env = usePaletteRecallEnv();
const { field, option, open } = env;
describe("Palette · clue not it", () => {
  // Half-remembered, Not it loosens a clue in the clue form (labs.recall; command.html#recall: "Not it loosens your weakest
  // clue instead of starting over"). After "Not it" on a "Layouts I had" result, while layouts are still left, one line
  // offers to make the sure clue that adds the most layouts a maybe. Nothing changes before the person's press; the press
  // loosens it, with Put it back, and nothing is restored until a layout is picked.

  const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.files": "Files" };
  const at = (d: number, hour: number) => new Date(2026, 11, d, hour, 0).getTime();
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => ({ id: `p${k}`, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const })) });
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    // Oldest first, as the record is kept. Today is 9 December.
    ([[lay("notes", "browser", "term"), at(4, 10)], [lay("browser", "notes"), at(8, 10)], [lay("term", "notes"), at(8, 14)], [lay("browser", "term"), at(8, 16)], [lay("notes", "files"), at(9, 10)]] as const)
      .forEach(([l, t], k) => {
        const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
        r = noteRecall(r, e, t);
      });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  const offer = () => env.root.querySelector<HTMLElement>(".rcl .rcl-notit");
  const notIt = (label: string) => must(env.root.querySelector<HTMLButtonElement>(`.rcl-opt [aria-label="Not it: ${label}"]`), `Not it on ${label}`);
  const count = () => env.root.querySelector(".rcl-count")?.textContent ?? "";
  async function openForm() {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    const el = field(); el.value = "layouts i had";
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
  }
  async function sureOfNotesYesterday() {
    await act(async () => { chip("rcl-apps", "Notes").click(); });
    await act(async () => { chip("rcl-when", "Yesterday").click(); });
    await act(async () => { chip("rcl-sure", "Notes").click(); });
    await act(async () => { chip("rcl-sure", "Yesterday").click(); });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 15, 0));
    seed();
    labRecall.value = true;
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.files", "Files")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Half-remembered: Not it loosens a clue in Layouts I had", () => {
    it("offers the clue to loosen after Not it, loosens only on the press, and Put it back restores it", async () => {
      await openForm();
      await sureOfNotesYesterday();
      expect(results().sort()).toEqual(["Browser, Notes", "Terminal, Notes"]);
      expect(offer()).toBeNull();
      await act(async () => { notIt("Browser, Notes").click(); });
      expect(results()).toEqual(["Terminal, Notes"]);
      const line = must(offer(), "Not it offer");
      expect(line.textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
      // Nothing changed before the press.
      expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
      const btn = must(line.querySelector("button"), "loosen");
      expect(btn.textContent).toBe("Make it a maybe");
      await act(async () => { btn.click(); });
      expect(results()).toEqual(["Terminal, Notes", "Notes, Files", "Notes, Browser, Terminal"]);
      expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("false");
      expect(chip("rcl-sure", "Notes").getAttribute("aria-pressed")).toBe("true");
      expect(count()).toContain("Made “yesterday” a maybe.");
      expect(offer()).toBeNull();
      // Nothing was restored.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const back = must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl .rcl-loosened button")].find((b) => b.textContent === "Put it back"), "put back");
      await act(async () => { back.click(); });
      expect(results()).toEqual(["Terminal, Notes"]);
      expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
      // The offer does not come back by itself after Put it back.
      expect(offer()).toBeNull();
    });

    it("offers nothing for maybe clues, and goes away when the clues change", async () => {
      await openForm();
      await act(async () => { chip("rcl-apps", "Notes").click(); });
      await act(async () => { chip("rcl-when", "Yesterday").click(); });
      await act(async () => { notIt("Notes, Files").click(); });
      // Every clue is a maybe: Not it only hides.
      expect(offer()).toBeNull();
      await act(async () => { chip("rcl-sure", "Notes").click(); });
      await act(async () => { notIt("Terminal, Notes").click(); });
      expect(must(offer(), "offer").textContent).toContain("Not that one? Make “Notes” a maybe and 1 more layout fits.");
      // Changing a clue by hand takes the offer away.
      await act(async () => { chip("rcl-when", "Yesterday").click(); });
      expect(offer()).toBeNull();
    });
  });
});

describe("Palette · forget", () => {
  // Half-remembered, Forget this layout in the clue form (labs.recall; command.html#recall: the history's clear-all, one
  // layout at a time). Forget on a "Layouts I had" result, or Shift+Delete, takes that layout out of the record on this
  // device, says so, and offers Undo while the form is open. Nothing is restored, and nothing goes before the press.

  const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.files": "Files" };
  const at = (d: number, hour: number) => new Date(2026, 11, d, hour, 0).getTime();
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => ({ id: `p${k}`, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const })) });
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    // Oldest first, as the record is kept. Today is 9 December.
    ([[lay("notes", "browser", "term"), at(4, 10)], [lay("browser", "notes"), at(8, 10)], [lay("term", "notes"), at(8, 14)], [lay("browser", "term"), at(8, 16)], [lay("notes", "files"), at(9, 10)]] as const)
      .forEach(([l, t], k) => {
        const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
        r = noteRecall(r, e, t);
      });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  const forgetBtn = (label: string) => must(env.root.querySelector<HTMLButtonElement>(`.rcl-opt [aria-label="Forget this layout: ${label}"]`), `Forget on ${label}`);
  const kept = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { appId: string }[] }[]).map((e) => e.panes.map((p) => p.appId.replace("dev.mini.", "")).join("+"));
  const count = () => env.root.querySelector(".rcl-count")?.textContent ?? "";
  async function openForm() {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    const el = field(); el.value = "layouts i had";
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 15, 0));
    seed();
    labRecall.value = true;
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.files", "Files")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Half-remembered: Forget this layout in Layouts I had", () => {
    it("forgets only on the press, says so, and Undo puts it back while the form is open", async () => {
      await openForm();
      expect(results()).toContain("Browser, Notes");
      expect(kept()).toContain("browser+notes");
      await act(async () => { forgetBtn("Browser, Notes").click(); });
      expect(results()).not.toContain("Browser, Notes");
      expect(kept()).not.toContain("browser+notes");
      expect(kept()).toHaveLength(4);
      expect(count()).toContain("Forgot Browser, Notes from your layout history.");
      // Nothing was restored.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const undo = must(env.root.querySelector<HTMLButtonElement>('.rcl .rcl-forgot [aria-label="Undo forget: Browser, Notes"]'), "Undo");
      await act(async () => { undo.click(); });
      expect(results()).toContain("Browser, Notes");
      expect(kept()).toContain("browser+notes");
      expect(count()).toContain("Put Browser, Notes back in your layout history.");
      expect(env.root.querySelector(".rcl .rcl-forgot")).toBeNull();
    });

    it("Shift+Delete forgets the selected layout; Delete alone is still Not it", async () => {
      await openForm();
      const list = must(env.root.querySelector<HTMLElement>(".rcl .rcl-list"), "list");
      const first = results()[0] ?? "";
      await act(async () => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
      expect(results()).not.toContain(first);
      // Not it only hides it here: it is still kept.
      expect(kept()).toHaveLength(5);
      const second = results()[0] ?? "";
      await act(async () => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
      expect(results()).not.toContain(second);
      expect(kept()).toHaveLength(4);
      expect(count()).toContain(`Forgot ${second} from your layout history.`);
    });

    it("offers no Forget and changes nothing with the lab off", async () => {
      labRecall.value = false;
      const before = localStorage.getItem(RECALL_KEY);
      act(() => render(h(Palette, {}), env.root));
      await flush();
      const el = field(); el.value = "layouts i had";
      await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      expect(option("Layouts I had…")).toBeUndefined();
      expect(env.root.querySelector(".rcl")).toBeNull();
      expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    });
  });
});

describe("Palette · forget thing", () => {
  // Half-remembered, Forget this thing in the sketch (labs.recall; command.html#recall: "To forget: this page's Forget
  // button"). Forget on a sketch result, or Shift+Delete, takes that one file, site or note out of every layout kept on this
  // device, keeps the layouts with only the app there, says so, and offers Undo while the sketch is open. Nothing opens,
  // and nothing changes before the press.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Five tables, each left of a note.
  const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    FILES.forEach((file, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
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

  const forgetBtn = (label: string) => env.root.querySelector<HTMLButtonElement>(`.rsk .rcl-opt [aria-label="Forget this thing: ${label}"]`);
  const storedPaths = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { params?: { path?: string } }[] }[])
    .map((e) => e.panes[0]?.params?.path?.replace("/Users/me/", "") ?? "-");
  const count = () => env.root.querySelector(".rsk .rcl-count")?.textContent ?? "";
  const list = () => must(env.root.querySelector<HTMLElement>(".rsk [role='listbox']"), "results list");

  describe("Half-remembered: Forget this thing in the sketch", () => {
    it("forgets one file from every kept layout on the press, keeps the layouts, and Undo puts it back", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("budget");
      // A maybe name only changes the order: the budget files come first.
      expect(results().slice(0, 3).sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3-final.csv", "Open again: Files, budget-q3.csv"]);
      const before = localStorage.getItem(RECALL_KEY);
      const btn = must(forgetBtn("Files, budget-q3.csv"), "Forget");
      expect(btn.textContent).toBe("Forget");
      // Nothing changed before the press.
      expect(localStorage.getItem(RECALL_KEY)).toBe(before);
      await act(async () => { btn.click(); });
      expect(storedPaths()).toEqual(["-", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"]);
      expect(results()).not.toContain("Open again: Files, budget-q3.csv");
      expect(count()).toContain("Forgot Files, budget-q3.csv from your layout history. Its layout keeps only Files there.");
      // The layouts are all still kept.
      expect(JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{}").entries).toHaveLength(5);
      // The kept thing is no longer offered to place.
      expect(chips("rsk-kept").map((b) => b.textContent)).not.toContain("budget-q3.csv");
      // Nothing opened.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const undo = must(env.root.querySelector<HTMLButtonElement>(".rsk .rsk-forgot button[aria-label='Undo forget: Files, budget-q3.csv']"), "Undo");
      await act(async () => { undo.click(); });
      expect(storedPaths()).toEqual(FILES);
      expect(results()).toContain("Open again: Files, budget-q3.csv");
      expect(count()).toContain("Put Files, budget-q3.csv back in your layout history.");
      expect(env.root.querySelector(".rsk .rsk-forgot")).toBeNull();
    });

    it("Shift+Delete forgets the result in focus, and Delete alone is still Not it", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("pricing");
      const first = results()[0] ?? "";
      expect(first).toMatch(/^Open again: Files, pricing/);
      await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
      // Not it only hides it here: nothing is forgotten.
      expect(results()).not.toContain(first);
      expect(storedPaths()).toEqual(FILES);
      const next = results()[0] ?? "";
      await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
      const file = next.replace("Open again: Files, ", "");
      expect(storedPaths()).not.toContain(file);
      expect(storedPaths().filter((p) => p === "-")).toHaveLength(1);
      expect(count()).toContain(`Forgot Files, ${file} from your layout history.`);
    });

    it("offers no Forget for a pane that kept only its app", async () => {
      let r: RecallRecord = emptyRecall;
      const t = Date.now() - 3_600_000;
      const l: ShellLayout = { mode: 2, items: [pane("t", "dev.mini.term"), pane("n", "dev.mini.notes", { noteId: "n1" })] };
      r = noteRecall(r, must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc0" }), "entry"), t);
      localStorage.setItem(RECALL_KEY, JSON.stringify(r));
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      expect(results()).toEqual(["Open again: Terminal"]);
      expect(env.root.querySelector(".rsk .rcl-opt button[aria-label^='Forget']")).toBeNull();
      await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
      expect(localStorage.getItem(RECALL_KEY)).toBe(JSON.stringify(r));
    });
  });
});

describe("Palette · not it", () => {
  // Half-remembered, Not it loosens a clue (labs.recall; command.html#recall: "Not it loosens your weakest clue instead of
  // starting over"). After "Not it" on a sketch result, while things are still left, one line offers to loosen the sure clue
  // that adds the most new things. Nothing changes before the person's press; the press loosens it, with Put it back, and
  // nothing opens until a result is pressed.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Five tables, each left of a note.
  const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    FILES.forEach((file, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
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

  const offer = () => env.root.querySelector<HTMLElement>(".rsk .rsk-notit");
  const notIt = (label: string) => must([...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].find((o) => o.querySelector(".a")?.textContent === label)
    ?.querySelector<HTMLButtonElement>('button[aria-label^="Not it"]'), `Not it on ${label}`);

  describe("Half-remembered: Not it loosens a clue", () => {
    it("offers the word to take out after Not it, loosens only on the press, and Put it back restores it", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("budget q3");
      await act(async () => { chip("rsk-sure", "“budget q3” in its name").click(); });
      expect(results().sort()).toEqual(["Open again: Files, budget-q3-final.csv", "Open again: Files, budget-q3.csv"]);
      expect(offer()).toBeNull();
      await act(async () => { notIt("Open again: Files, budget-q3.csv").click(); });
      expect(results()).toEqual(["Open again: Files, budget-q3-final.csv"]);
      const line = must(offer(), "Not it offer");
      expect(line.textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
      // Nothing changed before the press.
      expect(nameField().value).toBe("budget q3");
      const btn = must(line.querySelector("button"), "loosen");
      expect(btn.textContent).toBe("Take that word out");
      await act(async () => { btn.click(); });
      expect(results().sort()).toEqual(["Open again: Files, budget-q3-final.csv", "Open again: Files, pricing-q3-draft.csv", "Open again: Files, pricing-q3.csv"]);
      expect(nameField().value).toBe("q3");
      expect(chip("rsk-sure", "“q3” in its name").getAttribute("aria-pressed")).toBe("true");
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain("Took “budget” out of the name. “q3” stays sure.");
      expect(offer()).toBeNull();
      // Nothing opened.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const back = must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button[aria-label^='Put']"), "put back");
      await act(async () => { back.click(); });
      expect(nameField().value).toBe("budget q3");
      expect(results()).toEqual(["Open again: Files, budget-q3-final.csv"]);
      // The offer does not come back by itself after Put it back.
      expect(offer()).toBeNull();
    });

    it("makes a sure clue a maybe, and offers nothing for maybe clues", async () => {
      seed();
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      await typeName("q3");
      await act(async () => { notIt(results()[0] ?? "").click(); });
      // Every clue is a maybe: Not it only hides.
      expect(offer()).toBeNull();
      await act(async () => { chip("rsk-sure", "“q3” in its name").click(); });
      await act(async () => { notIt("Open again: Files, pricing-q3.csv").click(); });
      const line = must(offer(), "Not it offer");
      expect(line.textContent).toContain("Not that one? Make “q3” in its name a maybe and 1 more thing fits.");
      await act(async () => { must(line.querySelector("button"), "maybe").click(); });
      expect(chip("rsk-sure", "“q3” in its name").getAttribute("aria-pressed")).toBe("false");
      expect(results()).toContain("Open again: Files, budget-q2.csv");
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain("Made “q3” in its name a maybe.");
    });
  });
});

describe("Palette · palette forget", () => {
  // Half-remembered, Forget on the palette's typed rows (labs.recall; command.html#recall: "To forget: this page's Forget
  // button"). A selected "Bring back this layout" row has Forget in its detail, and Shift+Delete does the same: every kept
  // time of that layout comes off this device. A selected "Open again" row forgets that one thing out of every layout that
  // held it. A line says what went, with Undo while the palette is open. Nothing is restored or opened, nothing changes
  // before the press, and the floating palette reads the record again first so it keeps what the main window noted.

  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  const entry = (l: ShellLayout, at: number, id: string) => must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id }), "entry");
  const v = (id: string, a: string, params?: Record<string, unknown>) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const now = Date.now();
    // The report left of Notes twice (hours apart), Browser beside Notes, and the Terminal beside Notes.
    ([
      [{ mode: 2, items: [v("p", "reader", { path: PDF }), v("n", "notes")] }, now - 30 * 3_600_000, "rc1"],
      [{ mode: 2, items: [v("b", "browser"), v("n", "notes")] }, now - 20 * 3_600_000, "rc2"],
      [{ mode: 2, items: [v("t", "term"), v("n", "notes")] }, now - 10 * 3_600_000, "rc3"],
      [{ mode: 2, items: [v("p", "reader", { path: PDF }), v("n", "notes")] }, now - 2 * 3_600_000, "rc4"],
    ] as [ShellLayout, number, string][]).forEach(([l, t, id]) => { r = noteRecall(r, entry(l, t, id), t); });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const stored = (): RecallRecord => JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}") as RecallRecord;
  const keptApps = () => stored().entries.map((e) => e.panes.map((p) => p.appId.replace("dev.mini.", "")).join("+"));
  const keptPaths = () => stored().entries.flatMap((e) => e.panes.map((p) => (p.params as { path?: string } | undefined)?.path ?? "-"));

  const forgotLine = () => env.root.querySelector(".pal-recall-forgot")?.textContent ?? "";
  async function open(query: string, standalone = false) {
    act(() => render(h(Palette, { standalone }), env.root));
    await flush();
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const key = async (k: string, shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); };

  beforeEach(() => {
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [v("t", "term")] };
  });

  describe("Half-remembered: Forget on the palette's typed rows", () => {
    it("Forget on a Layouts I had row takes that layout off this device, says so, and Undo puts it back", async () => {
      await open("browser notes");
      await select("Bring back this layout: Browser, Notes");
      expect(keptApps()).toContain("browser+notes");
      const btn = must(env.root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Forget this layout: Browser, Notes"]'), "Forget");
      await act(async () => { btn.click(); });
      expect(keptApps()).not.toContain("browser+notes");
      expect(keptApps()).toHaveLength(3);
      expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
      expect(forgotLine()).toContain("Forgot Browser, Notes from your layout history.");
      // Nothing was restored, and the palette is still open.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      expect(field()).not.toBeNull();
      const undo = must(env.root.querySelector<HTMLButtonElement>('.pal-recall-forgot [aria-label="Undo forget: Browser, Notes"]'), "Undo");
      await act(async () => { undo.click(); });
      expect(keptApps()).toContain("browser+notes");
      expect(option("Bring back this layout: Browser, Notes")).toBeDefined();
      expect(forgotLine()).toContain("Put Browser, Notes back in your layout history.");
      expect(env.root.querySelector('.pal-recall-forgot [aria-label^="Undo forget"]')).toBeNull();
    });

    it("Shift+Delete on an Open again row forgets that thing in every layout that held it; Delete alone changes nothing", async () => {
      await open("the pdf left of notes");
      await select("Open again: Reader, q3-report.pdf");
      expect(env.root.querySelector('.pal-detail [aria-label="Forget this thing: Reader, q3-report.pdf"]')).not.toBeNull();
      // Delete inside the field edits it as ever (at the end of the field it says Not it, which hides the row for this
      // search and keeps nothing either; palette.recallTypedThingNotIt.ui.test.ts).
      field().setSelectionRange(0, 0);
      await key("Delete");
      expect(keptPaths().filter((p) => p === PDF)).toHaveLength(2);
      await key("Delete", true);
      expect(keptPaths()).not.toContain(PDF);
      // The layouts stay, with only Reader where it stood.
      expect(keptApps()).toEqual(["reader+notes", "browser+notes", "term+notes", "reader+notes"]);
      expect(forgotLine()).toContain("Forgot Reader, q3-report.pdf from your layout history (in 2 layouts). Those layouts keep only Reader there.");
      expect(option("Open again: Reader, q3-report.pdf")).toBeUndefined();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>('.pal-recall-forgot [aria-label="Undo forget: Reader, q3-report.pdf"]'), "Undo").click(); });
      expect(keptPaths().filter((p) => p === PDF)).toHaveLength(2);
    });

    it("offers no Forget on rows that are not a kept layout or thing", async () => {
      await open("browser notes");
      await select("Layouts I had…");
      expect(env.root.querySelector('.pal-detail [aria-label^="Forget this"]')).toBeNull();
      const before = localStorage.getItem(RECALL_KEY);
      await key("Delete", true);
      expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    });

    it("the floating palette forgets without restoring anything and keeps a layout the main window noted meanwhile", async () => {
      labRecall.value = false;
      const client = await import("../api/client");
      const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
      await open("browser notes", true);
      expect(labRecall.value).toBe(true);
      await select("Bring back this layout: Browser, Notes");
      // While it was open, the main window noted the Browser alone.
      const t = Date.now() - 60_000;
      localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(stored(), entry({ mode: 1, items: [v("b", "browser")] }, t, "rc5"), t)));
      await key("Delete", true);
      expect(keptApps()).toEqual(["reader+notes", "term+notes", "reader+notes", "browser"]);
      const bridge = await import("../state/desktopBridge");
      expect(bridge.dispatchPalettePayload).not.toHaveBeenCalled();
      expect(bridge.closeFloatingPalette).not.toHaveBeenCalled();
      settings.mockRestore();
    });

    it("shows no Forget and changes nothing with the lab off", async () => {
      labRecall.value = false;
      const before = localStorage.getItem(RECALL_KEY);
      await open("browser notes");
      expect(option("Bring back this layout")).toBeUndefined();
      expect(env.root.querySelector('[aria-label^="Forget this"]')).toBeNull();
      await key("Delete", true);
      expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    });
  });
});

describe("Palette · sketch", () => {
  // The sketch (Half-remembered, labs.recall): "Sketch where it was" in the clue form. Tab on a "Things I had" row opens it
  // drawn from the typed words; placing apps on the miniature screen and saying what it was narrows the list; a press opens
  // that one view beside the pane you are in, with Undo. From the floating palette the main window opens it.

  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  // Two hours ago: the PDF left of Notes. An hour ago: Notes left of a web page.
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string }[] = [
      { l: { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 2 * 3_600_000, id: "rc1" },
      { l: { mode: 2, items: [{ id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: "https://atlas.example.com/plan" } }] }, at: Date.now() - 3_600_000, id: "rc2" },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const cell = (n: number) => must(env.root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  async function open(query: string, standalone = false) {
    act(() => render(h(Palette, standalone ? { standalone: true } : {}), env.root));
    await flush();
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }

  beforeEach(() => {
    // Midday, so "two hours ago" is still today whenever the suite runs; only the clock is held, timers run as usual.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Half-remembered: sketch where it was", () => {
    it("does nothing with the lab off", async () => {
      expect(runCommand("recall:thing:rc1/0")).toBe(false);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("puts the sketch away when the lab goes off under it", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
      await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      await act(async () => { labRecall.value = false; });
      await flush();
      expect(env.root.querySelector(".rsk")).toBeNull();
      expect(option("Open again: Reader, q3-report.pdf")).toBeUndefined();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("Tab on a Things I had row opens the sketch drawn from the words, and a press opens the thing beside, with Undo", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
      await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      // The thing on the left, Notes beside it, a PDF: the screen says so to a screen reader too.
      expect(cell(0).getAttribute("aria-label")).toMatch(/^On the left: the thing, a pdf/);
      expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: Notes, maybe/);
      expect(chip("rsk-kind", "A PDF").getAttribute("aria-pressed")).toBe("true");
      expect(results()[0]).toBe("Open again: Reader, q3-report.pdf");
      // Two hours ago is yesterday when this runs just after midnight; the relation is what is being checked.
      expect(env.root.querySelector(".rsk .rcl-opt .why")?.textContent).toMatch(/^Left of Notes, (Today|Yesterday)/);
      // Nothing has changed yet.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush();
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.reader"]);
      expect(cols[1]?.params).toEqual({ path: PDF });
      const t = must(toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf")), "toast");
      expect(t.action).toBe("Undo");
      act(() => { must(t.onAction, "undo")(); });
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("drawn by hand: Notes on the left, the thing beside it, a PDF; a sure side filters and loosens with Put it back", async () => {
      labRecall.value = true;
      await open("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      const sketchBtn = must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was"), "mode");
      await act(async () => { sketchBtn.click(); });
      expect(env.root.querySelector(".rcl-count")?.textContent).toContain("Put an app beside the question mark");
      // The thing to the middle, then Notes on the left.
      await act(async () => { cell(1).click(); });
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(0).click(); });
      // The thing's own cell takes no app.
      await act(async () => { cell(1).click(); });
      expect(env.root.querySelector(".rcl-count")?.textContent).toContain("The thing is there.");
      // Notes left of the thing: the web page that stood right of Notes.
      expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
      // It was a PDF: the PDF shows, though it stood left of Notes, and says which clue it missed.
      await act(async () => { chip("rsk-kind", "A PDF").click(); });
      expect(results()).toEqual(["Open again: Reader, q3-report.pdf"]);
      expect(env.root.querySelector(".rsk .rcl-opt .why")?.textContent).toContain("Missed: left of Notes, not right");
      // Sure Notes was on the left: the PDF leaves the list.
      await key(cell(0), "s");
      expect(cell(0).getAttribute("data-level")).toBe("sure");
      expect(results()).toEqual([]);
      expect(env.root.querySelector(".rcl-count")?.textContent).toContain("Nothing fits what you are sure of.");
      // One press makes that clue a maybe again, and Put it back undoes it.
      expect(env.root.querySelector(".rsk .rcl-loosen")?.textContent).toContain("Loosen “Notes, on the left”?");
      await act(async () => { must([...env.root.querySelectorAll<HTMLButtonElement>(".rsk .rcl-loosen button")][0], "loosen").click(); });
      expect(results()).toEqual(["Open again: Reader, q3-report.pdf"]);
      expect(cell(0).getAttribute("data-level")).toBe("maybe");
      await act(async () => { must([...env.root.querySelectorAll<HTMLButtonElement>(".rsk .rcl-loosened button")][0], "put back").click(); });
      expect(results()).toEqual([]);
      // Not it hides a result for this sketch.
      await act(async () => { chip("rsk-kind", "A PDF").click(); });
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label^="Not it"]'), "not it").click(); });
      expect(results()).toEqual([]);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("from the floating palette, the main window opens it", async () => {
      labRecall.value = false;
      const client = await import("../api/client");
      const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
      await open("the pdf left of notes", true);
      expect(labRecall.value).toBe(true);
      await open("the pdf left of notes", true);
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush();
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const bridge = await import("../state/desktopBridge");
      // The command carries the sentence saying why (state/recallWhy.ts) after a "#".
      expect(bridge.dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: expect.stringMatching(/^recall:thing:rc1\/0(#|$)/) });
      settings.mockRestore();
    });
  });
});

describe("Palette · sketch places", () => {
  // Half-remembered, a kept thing in the sketch (labs.recall; command.html#recall "the table, Tuesday, next to the Atlas
  // notes"): "Or a kept thing" places one kept title, file or site beside the question mark, not only its app; typed words
  // that name a kept title seed it. Titles show only with "Keep titles too" on. Nothing opens until the person's press.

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

  describe("Half-remembered: a kept thing in the sketch", () => {
    it("places the Atlas notes beside the thing by hand, finds the table that stood there, and opens it only on a press", async () => {
      seed(true);
      labRecall.value = true;
      await sketchByHand();
      expect(chips("rsk-kept").map((b) => b.textContent)).toEqual(["q3-pricing.csv", "“Atlas launch notes”", "budget.csv", "“Groceries”"]);
      expect(chip("rsk-kept", "“Atlas").getAttribute("aria-label")).toBe("Notes, “Atlas launch notes”");
      await act(async () => { chip("rsk-kept", "“Atlas").click(); });
      await act(async () => { cell(1).click(); });
      expect(env.root.querySelector(".rcl-count")?.textContent).toContain("“Atlas launch notes” is in the middle.");
      expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: “Atlas launch notes” in Notes, maybe/);
      expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("“Atlas launch notes”");
      await act(async () => { chip("rsk-kind", "A table").click(); });
      expect(results()).toEqual(["Open again: Files, q3-pricing.csv", "Open again: Files, budget.csv"]);
      const whys = [...env.root.querySelectorAll(".rsk .rcl-opt .why")].map((w) => w.textContent ?? "");
      expect(whys[0]).toMatch(/^Left of “Atlas launch notes”, Today/);
      expect(whys[1]).toContain("Missed: Notes, not “Atlas launch notes”");
      // Sure it was the Atlas notes: the other table leaves the list. Nothing has opened.
      await key(cell(1), "s");
      expect(results()).toEqual(["Open again: Files, q3-pricing.csv"]);
      expect(chip("rsk-sure", "“Atlas launch notes”, in the middle").getAttribute("aria-pressed")).toBe("true");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush(10);
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.files"]);
      expect(cols[1]?.params).toEqual({ path: "/Users/me/q3-pricing.csv" });
      const t = must(toasts.value.find((x) => x.text.startsWith("Opened Files, q3-pricing.csv")), "toast");
      act(() => { must(t.onAction, "undo")(); });
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("when nothing is left, one press widens the kept thing to any note, with Put it back", async () => {
      seed(true);
      labRecall.value = true;
      await sketchByHand();
      await act(async () => { chip("rsk-kept", "“Atlas").click(); });
      await act(async () => { cell(1).click(); });
      await act(async () => { chip("rsk-kind", "A table").click(); });
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label="Not it: Files, q3-pricing.csv"]'), "not it").click(); });
      // Not it on the pricing table, and sure of the Atlas notes: nothing is left.
      await key(cell(1), "s");
      expect(results()).toEqual([]);
      const loosen = must(env.root.querySelector(".rsk .rcl-loosen"), "loosen line");
      expect(loosen.textContent).toContain("Loosen “Atlas launch notes”, in the middle?");
      // A sure clue is made a maybe first.
      await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
      expect(results()).toEqual(["Open again: Files, budget.csv"]);
      expect(cell(1).getAttribute("data-level")).toBe("maybe");
      // It was a PDF, not a table: nothing fits, and the kept thing is widened to any note before a clue is taken off.
      await act(async () => { chip("rsk-kind", "A PDF").click(); });
      expect(results()).toEqual([]);
      const widen = must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosen button"), "widen");
      expect(widen.textContent).toBe("Any Notes");
      await act(async () => { widen.click(); });
      expect(results()).toEqual(["Open again: Files, budget.csv"]);
      expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("Notes");
      expect(env.root.querySelector(".rcl-count")?.textContent).toContain("Widened “Atlas launch notes” to any Notes.");
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back").click(); });
      expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("“Atlas launch notes”");
      expect(results()).toEqual([]);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("typed words that name a kept title seed it, and with Keep titles too off no title is offered", async () => {
      seed(true);
      labRecall.value = true;
      await open("the table next to the atlas notes");
      const row = must(option("Open again: Files, q3-pricing.csv"), "things row");
      await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: “Atlas launch notes” in Notes, maybe/);
      expect(results()[0]).toBe("Open again: Files, q3-pricing.csv");
      act(() => render(null, env.root));
      localStorage.clear(); __resetRecallForTests();
      seed(false);
      await sketchByHand();
      expect(chips("rsk-kept").map((b) => b.textContent)).toEqual(["q3-pricing.csv", "budget.csv"]);
    });
  });
});

describe("Palette · who", () => {
  // Who, in the sketch (Half-remembered, labs.recall): the Who row offers Me, the Agent and the apps that sent something kept in
  // the layout record; a maybe only reorders and says it in the reason, a sure one leaves out the rest; typed words ("from
  // the Agent") seed it. Nothing opens until a press, and then beside the pane you are in, with Undo.

  const NAMES: Record<string, string> = { "dev.mini.agent": "Agent", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const SENT = "https://atlas.example.com/plan", MINE = "https://news.example.org/today";
  // Three hours ago: a page the Agent sent (the host stamped `from` on its intent) left of Notes. An hour ago: a page the person
  // opened left of Notes.
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string }[] = [
      { l: { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: SENT, intent: "open.url", from: "dev.mini.agent", data: { url: SENT } } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 3 * 3_600_000, id: "rc1" },
      { l: { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: MINE } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 3_600_000, id: "rc2" },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, who: true, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const cell = (n: number) => must(env.root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  async function open(query: string, standalone = false) {
    act(() => render(h(Palette, standalone ? { standalone: true } : {}), env.root));
    await flush();
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }

  beforeEach(() => {
    // Midday, so "two hours ago" is still today whenever the suite runs; only the clock is held, timers run as usual.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    apps.value = [app("dev.mini.agent", "Agent"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  const why = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt .why")].map((o) => o.textContent ?? "");
  async function sketch(query = "layouts i had") {
    await open(query);
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const mode = [...env.root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was");
    if (mode) await act(async () => { mode.click(); });
    expect(env.root.querySelector(".rsk")).not.toBeNull();
  }

  describe("Half-remembered: who, in the sketch", () => {
    it("offers Me and the Agent; a maybe reorders and says so, a sure one filters; a press opens it beside, with Undo", async () => {
      labRecall.value = true;
      await sketch();
      const who = [...env.root.querySelectorAll<HTMLButtonElement>('[data-group="rsk-who"] .rcl-chip')].map((b) => b.textContent);
      expect(who).toEqual(["Me", "The Agent"]);
      // Notes on the right of the thing: both pages, the newer first.
      await act(async () => { chip("rsk-brush", "Notes").click(); });
      await act(async () => { cell(1).click(); });
      expect(results()).toEqual(["Open again: Browser, news.example.org", "Open again: Browser, atlas.example.com"]);
      // The Agent sent it, maybe: the Agent's page first, saying so; the other still shows, saying what it missed.
      await act(async () => { chip("rsk-who", "The Agent").click(); });
      expect(results()).toEqual(["Open again: Browser, atlas.example.com", "Open again: Browser, news.example.org"]);
      expect(why()[0]).toMatch(/, from the Agent$/);
      expect(why()[1]).toContain("Missed: you opened it, not the Agent");
      // Sure: only the Agent's page, and the How sure row names it.
      await key(chip("rsk-who", "The Agent"), "s");
      expect(chip("rsk-who", "The Agent").getAttribute("data-level")).toBe("sure");
      expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
      expect(why()[0]).toContain("Sure: from the Agent");
      expect(chip("rsk-sure", "The Agent").getAttribute("aria-pressed")).toBe("true");
      // Me instead: the clue keeps its level, so only the person's own page.
      await act(async () => { chip("rsk-who", "Me").click(); });
      expect(chip("rsk-who", "Me").getAttribute("data-level")).toBe("sure");
      expect(results()).toEqual(["Open again: Browser, news.example.org"]);
      expect(why()[0]).toContain("Sure: you opened it");
      // Nothing changed until the press.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush();
      const cols = columns(layout.value);
      expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.browser"]);
      expect(cols[1]?.params).toEqual({ url: MINE });
      const t = must(toasts.value.find((x) => x.text.startsWith("Opened Browser")), "toast");
      expect(t.action).toBe("Undo");
      act(() => { must(t.onAction, "undo")(); });
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("typed words seed the Who row, sure when typed so, and the sender is not read as the neighbour", async () => {
      labRecall.value = true;
      await sketch("the page definitely from the agent left of notes");
      expect(chip("rsk-who", "The Agent").getAttribute("aria-pressed")).toBe("true");
      expect(chip("rsk-who", "The Agent").getAttribute("data-level")).toBe("sure");
      expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: Notes/);
      expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
    });
  });
});

describe("Palette · why", () => {
  // Half-remembered, the sentence saying why (labs.recall; command.html#recall: "The best match is restored in place with a
  // sentence saying why"): the toast that says a layout or a thing came back repeats which clues it fit and missed, the
  // words its result showed, from the clue form, the sketch, a typed row, and from the floating palette through the main
  // window. A command without the sentence, or with a tail that is not one, runs the same and says no reason.

  const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const PDF = "/Users/me/Downloads/q3-report.pdf";
  // Two hours ago: the PDF left of Notes. An hour ago: Notes left of a web page.
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string }[] = [
      { l: { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 2 * 3_600_000, id: "rc1" },
      { l: { mode: 2, items: [{ id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: "https://atlas.example.com/plan" } }] }, at: Date.now() - 3_600_000, id: "rc2" },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const key = async (el: Element, k: string, shiftKey = false) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }); };
  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const toastText = (start: string) => must(toasts.value.find((x) => x.text.startsWith(start)), `toast ${start}`).text;
  // The clock as recallWhen writes it here ("today, 11:00 AM" or "today 11 AM", by locale): only what follows is checked.
  const WHEN = "today[^.]*";
  const cols = () => columns(layout.value).map((c) => c.appId);
  async function open(query: string, standalone = false) {
    act(() => render(h(Palette, standalone ? { standalone: true } : {}), env.root));
    await flush();
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function hover(row: HTMLElement) { await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); }

  beforeEach(() => {
    // Midday, so "two hours ago" is still today; only the clock is held, timers run as usual.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Half-remembered: the sentence saying why", () => {
    it("a thing opened from the sketch says which clues it fit, and Undo still works", async () => {
      labRecall.value = true;
      await open("the pdf left of notes");
      await hover(must(option("Open again: Reader, q3-report.pdf"), "things row"));
      await key(field(), "Tab");
      expect(env.root.querySelector(".rsk")).not.toBeNull();
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush();
      expect(cols()).toEqual(["dev.mini.term", "dev.mini.reader"]);
      const text = toastText("Opened Reader, q3-report.pdf");
      // The moment is said once, by the toast; the reason adds what it fit.
      expect(text).toMatch(new RegExp(`^Opened Reader, q3-report\\.pdf, from ${WHEN}\\. It fit left of Notes\\.$`));
      expect(text.match(/today/gi)?.length).toBe(1);
      act(() => { must(toasts.value.find((x) => x.text === text)?.onAction, "undo")(); });
      expect(cols()).toEqual(["dev.mini.term"]);
    });

    it("a layout brought back from the clue form says which clues it fit and how sure", async () => {
      labRecall.value = true;
      await open("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      await act(async () => { chip("rcl-apps", "Browser").click(); });
      await key(chip("rcl-apps", "Browser"), "s");
      const first = must(env.root.querySelector<HTMLElement>(".rcl .rcl-opt .why"), "why").textContent ?? "";
      expect(first).toContain("Sure: Browser.");
      await key(must(env.root.querySelector(".rcl .rcl-list"), "list"), "Enter");
      await flush();
      expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
      expect(toastText("Brought back")).toMatch(new RegExp(`^Brought back Notes, Browser from ${WHEN}\\. It fit Browser for sure\\.$`));
    });

    it("with no clue picked, the toast says no reason", async () => {
      labRecall.value = true;
      await open("layouts i had");
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      await key(must(env.root.querySelector(".rcl .rcl-list"), "list"), "Enter");
      await flush();
      expect(toastText("Brought back")).not.toContain("It fit");
    });

    it("a typed row says what its line said", async () => {
      labRecall.value = true;
      await open("browser");
      const row = must(option("Bring back this layout"), "layout row");
      await hover(row);
      await key(field(), "Enter");
      await flush();
      expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
      expect(toastText("Brought back")).toContain(". It fit Browser");
    });

    it("Shift+Return on a typed Things I had row opens it here and still says why", async () => {
      labRecall.value = true;
      focusedId.value = "t";
      await open("the pdf left of notes");
      await hover(must(option("Open again: Reader, q3-report.pdf"), "things row"));
      await key(field(), "Enter", true);
      await flush();
      expect(cols()).toEqual(["dev.mini.reader"]);
      expect(toastText("Opened Reader, q3-report.pdf here, in place of Terminal")).toContain(". It fit left of Notes");
    });

    it("from the floating palette the sentence rides to the main window, which says it", async () => {
      labRecall.value = false;
      const client = await import("../api/client");
      const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
      await open("the pdf left of notes", true);
      await open("the pdf left of notes", true);
      await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
      await key(must(env.root.querySelector(".rsk .rcl-list"), "list"), "Enter");
      await flush();
      // Nothing opened in the floating palette's own window.
      expect(cols()).toEqual(["dev.mini.term"]);
      const bridge = await import("../state/desktopBridge");
      const sent = must(vi.mocked(bridge.dispatchPalettePayload).mock.calls[0]?.[0], "payload") as { command: string };
      expect(sent.command).toMatch(/^recall:thing:rc1\/0#It%20fit%20left%20of%20Notes/);
      // The main window runs it.
      act(() => render(null, env.root));
      await act(async () => { expect(runCommand(sent.command)).toBe(true); });
      await flush();
      expect(cols()).toEqual(["dev.mini.term", "dev.mini.reader"]);
      expect(toastText("Opened Reader, q3-report.pdf")).toContain(". It fit left of Notes");
      settings.mockRestore();
    });

    it("a command with no sentence, or a tail that is not one, opens the same and says no reason", async () => {
      labRecall.value = true;
      await act(async () => { expect(runCommand(`recall:rc2#${encodeURIComponent("Open the Vault now")}`)).toBe(true); });
      await flush();
      expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
      expect(toastText("Brought back")).toMatch(new RegExp(`^Brought back Notes, Browser from ${WHEN}\\.$`));
      toasts.value = [];
      focusedId.value = columns(layout.value)[0]?.id ?? null;
      await act(async () => { runCommand(recallHereCommand(withWhy("recallThing:rc1/0", "It fit left of Notes."))); });
      await flush();
      expect(toastText("Opened Reader, q3-report.pdf here")).toMatch(new RegExp(`from ${WHEN}\\. It fit left of Notes\\.$`));
    });
  });
});
