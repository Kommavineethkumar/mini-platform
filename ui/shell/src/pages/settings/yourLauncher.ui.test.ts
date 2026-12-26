// @vitest-environment happy-dom
// Settings › General › Your launcher: everything changed about the launcher in one place, each with its way back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextUpOn, reloadNextUp } from "../../state/nextUp";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_LAUNCHER_SETTINGS, type LauncherSettings } from "@mini/types/launcherSettings";
import { apps } from "../../state/store";
import { labBar } from "../../state/labs";
import { answersOn, keepAnswers, noteAnswer, pastAnswers } from "../../state/calcHistory";
import { keepSearch, keptSearches } from "../../state/keptSearches";
import { FOUND_WORDS_KEY, foundWords } from "../../state/foundWords";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { noteOpened, openedList, openedOn } from "../../state/openedLately";
import { palettePins } from "../../frame/palette/pins";
import { General } from "./General";
import { YourLauncher, bringBack, launcherSummary } from "./YourLauncher";

const saved: { launcher: LauncherSettings }[] = [];
let stored: Record<string, unknown> = {};
let refuse = false;
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "", coreSettings: async () => stored,
    saveCoreSettings: async (s: { launcher: LauncherSettings }) => { if (refuse) throw new Error("no"); saved.push(s); stored = { ...stored, ...s }; } } };
});

const notes = { id: "dev.mini.notes", enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }], actions: [] } };
const FULL: LauncherSettings = {
  aliases: { "app:dev.mini.notes": "n", "own:plan": "p" }, hidden: ["app:dev.mini.notes", "launch:dev.mini.gone/x"], shown: [], pins: ["own:plan"],
  commands: [{ id: "plan", title: "Plan my day", do: "ask", prompt: "Plan my day" }, { id: "docs", title: "Docs", do: "link", url: "https://example.com", madeBy: { kind: "agent", name: "Agent" } }],
};
const toast = vi.fn();
let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no button ${label}`); act(() => b.click()); await settle(); };
const group = (id: string) => root.querySelector<HTMLElement>(`[data-setting="${id}"]`);
const mount = async (s: LauncherSettings = FULL, pins = false) => {
  stored = { launcher: s }; await loadLauncherSettings();
  act(() => render(h(YourLauncher, { toast, pins }), root)); await settle();
};
const alias = (name: string) => root.querySelector<HTMLInputElement>(`input[aria-label="Your word for ${name}"]`)!;
const write = async (el: HTMLInputElement, text: string) => {
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); foundWords.value = []; keptSearches.value = []; refuse = false; toast.mockClear();
  // In this order: once wired, a change to the pins alone is saved.
  launcherSettings.value = NO_LAUNCHER_SETTINGS; palettePins.value = []; saved.length = 0;
  apps.value = [notes] as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; labBar.value = false; vi.unstubAllGlobals(); });

describe("Settings › Your launcher", () => {
  it("turns Pick up again off, which empties its list, and on again", async () => {
    noteOpened({ id: "note:dev.mini.notes:1", kind: "note", title: "Budget", appId: "dev.mini.notes", ref: "1" }, "a");
    expect(openedList.value).toHaveLength(1);
    await mount(NO_LAUNCHER_SETTINGS);
    const toggle = () => root.querySelector<HTMLElement>('[data-setting="launcher-pick-up"] [role="switch"]');
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    act(() => toggle()?.click()); await settle();
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    expect(openedList.value).toEqual([]);
    expect(localStorage.getItem("mini.palette.opened")).toBeNull();
    act(() => toggle()?.click()); await settle();
    expect(openedOn.value).toBe(true);
  });
  it("turns Recent answers off, which empties the list", async () => {
    noteAnswer("120 + 45", { kind: "math", value: 165, display: "165", copy: "165", detail: "120 + 45" });
    await mount(NO_LAUNCHER_SETTINGS);
    act(() => root.querySelector<HTMLElement>('[data-setting="launcher-answers"] [role="switch"]')?.click()); await settle();
    expect([answersOn.value, pastAnswers.value.length, localStorage.getItem("mini.palette.answers")]).toEqual([false, 0, null]);
    keepAnswers(true);
  });
  it("turns the row about what is next off and on, for this device", async () => {
    await mount(NO_LAUNCHER_SETTINGS);
    const toggle = () => root.querySelector<HTMLElement>('[data-setting="launcher-next-up"] [role="switch"]');
    act(() => toggle()?.click()); await settle();
    expect([nextUpOn.value, toggle()?.getAttribute("aria-checked")]).toEqual([false, "false"]);
    reloadNextUp(); expect(nextUpOn.value).toBe(false);
    act(() => toggle()?.click()); await settle();
    expect(nextUpOn.value).toBe(true);
  });
  it("draws no empty list, and nothing to reset, when nothing was changed", async () => {
    await mount(NO_LAUNCHER_SETTINGS);
    expect(group("launcher")!.textContent).toContain("Nothing is changed.");
    expect(button("Reset…")!.disabled).toBe(true);
    for (const id of ["launcher-commands", "launcher-aliases", "launcher-hidden", "palette-pins"]) expect(group(id)).toBeNull();
  });

  it("lists each change by the launcher's own names, and says what a command does and who made it", async () => {
    await mount(FULL, true);
    await vi.waitFor(async () => { await settle(); expect(group("launcher-hidden")!.textContent).toContain("Notes"); }, { timeout: 60_000, interval: 50 });
    expect(group("launcher-hidden")!.textContent).toContain("dev.mini.gone/x");
    expect(alias("Notes").value).toBe("n");
    expect(alias("Plan my day").value).toBe("p");
    expect(root.querySelector('[data-own="plan"]')!.textContent).toContain("It asks the agent: “Plan my day”");
    expect(root.querySelector('[data-own="plan"]')!.textContent).not.toContain("Made by");
    expect(root.querySelector('[data-own="docs"]')!.textContent).toContain("Made by Agent. Mini asks you before it runs the first time.");
    expect(group("palette-pins")!.textContent).toContain("Plan my day");
    expect(group("palette-pins")!.textContent).not.toContain("this device only");
  }, 70_000); // the names come with the palette's module

  it("changes a word, says why one cannot be used, and takes one off", async () => {
    await mount();
    await vi.waitFor(async () => { await settle(); expect(alias("Notes")).toBeTruthy(); }, { timeout: 20000 });
    await write(alias("Plan my day"), "N");
    expect(root.querySelector('[role="alert"]')!.textContent).toBe("“n” is already your word for Notes. Pick another, or take it off there first.");
    expect(saved).toEqual([]);
    await write(alias("Plan my day"), "Day");
    expect(saved.at(-1)!.launcher.aliases["own:plan"]).toBe("day");
    await press("Remove your word for Plan my day");
    expect(saved.at(-1)!.launcher.aliases).toEqual({ "app:dev.mini.notes": "n" });
  }, 30_000);

  it("shows a hidden row again", async () => {
    await mount({ ...NO_LAUNCHER_SETTINGS, hidden: ["launch:dev.mini.gone/x"] });
    await press("Show dev.mini.gone/x");
    expect(saved.at(-1)!.launcher.hidden).toEqual([]);
    expect(group("launcher-hidden")).toBeNull();
  });

  it("names an app's things, and showing them again never lets the app see what is typed", async () => {
    await mount({ ...NO_LAUNCHER_SETTINGS, hidden: ["launch:dev.mini.notes/*"] });
    expect(group("launcher-hidden")!.textContent).toContain("Things from Notes");
    await press("Show Things from Notes");
    expect(saved.at(-1)!.launcher).toMatchObject({ hidden: [], shown: [] });
  });

  it("lists the apps that see what is typed, and stops one", async () => {
    await mount({ ...NO_LAUNCHER_SETTINGS, shown: ["launch:dev.mini.notes/*", "launch:dev.t.gone/*", "launch:dev.mini.notes/x"] });
    expect(launcherSummary(launcherSettings.value)).toBe("2 apps that see what you type, 1 row you chose to show");
    expect([...group("launcher-apps")!.querySelectorAll(".ti")].map((e) => e.textContent)).toEqual(expect.arrayContaining(["Notes", "dev.t.gone"]));
    await press("Stop asking Notes as you type");
    expect(saved.at(-1)!.launcher).toMatchObject({ hidden: [], shown: ["launch:dev.t.gone/*", "launch:dev.mini.notes/x"] });
    await press("Stop asking dev.t.gone as you type");
    expect(group("launcher-apps")).toBeNull();
  });

  it("deletes a command with what belonged to it, and Undo brings all of it back", async () => {
    await mount();
    await press("Delete Plan my day");
    expect(saved.at(-1)!.launcher).toMatchObject({ aliases: { "app:dev.mini.notes": "n" }, pins: [], commands: [{ id: "docs" }] });
    await act(async () => { toast.mock.calls.at(-1)![1].run(); }); await settle();
    expect(launcherSettings.value).toMatchObject({ aliases: FULL.aliases, pins: ["own:plan"], hidden: FULL.hidden });
    expect(launcherSettings.value.commands.map((c) => c.id).sort()).toEqual(["docs", "plan"]);
    expect(bringBack(NO_LAUNCHER_SETTINGS, FULL.commands[0])).toHaveLength(1);
    // One made by somebody else cannot be put back as theirs, and is never put back as the person's.
    await press("Delete Docs");
    expect(toast).toHaveBeenLastCalledWith("Deleted Docs.", undefined);
  });

  it("lists the words for found things beside the others, changes them, and takes them off", async () => {
    foundWords.value = [{ ws: "w", id: "note:n1", kind: "note", title: "Q3 plan", appId: "dev.mini.notes", ref: "n1", at: 1, n: 1, word: "q" }];
    localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify(foundWords.value));
    await mount(NO_LAUNCHER_SETTINGS);
    expect(group("launcher")?.textContent).toContain("You have 1 word of your own.");
    await write(alias("Q3 plan"), "plan");
    expect(foundWords.value.map((o) => o.word)).toEqual(["plan"]);
    await press("Remove your word for Q3 plan");
    expect(foundWords.value).toEqual([]);
    expect(group("launcher-aliases")).toBeNull();
    expect(saved).toEqual([]);
  });

  it("resets everything only after asking once", async () => {
    await mount();
    await press("Reset…");
    expect(group("launcher")!.textContent).toContain("This removes 2 commands, 2 words of your own, 2 hidden rows, 1 pin.");
    expect(document.activeElement).toBe(button("Keep them"));
    expect(saved).toEqual([]);
    await press("Keep them");
    expect(launcherSettings.value).toEqual(FULL);
    await press("Reset…"); await press("Reset");
    expect(saved.at(-1)!.launcher).toEqual(NO_LAUNCHER_SETTINGS);
    expect(palettePins.value).toEqual([]);
    expect(launcherSummary(launcherSettings.value)).toBe("");
  });

  it("lists the searches that were kept, each with a way out and back", async () => {
    keepSearch("a", "budget", "notes"); keepSearch("a", "lisbon", "app:dev.mini.gone");
    await mount(NO_LAUNCHER_SETTINGS);
    expect([...group("launcher-searches")!.querySelectorAll("[data-kept-search] .tx")].map((r) => r.textContent)).toEqual(["budgetOnly in Notes", "lisbonIts app is not in Mini now"]);
    expect(group("launcher")!.textContent).toContain("You have 2 searches you kept.");
    await press("Remove budget from your searches");
    expect(keptSearches.value.map((k) => k.q)).toEqual(["lisbon"]);
    act(() => toast.mock.calls.at(-1)![1].run()); await settle();
    expect(keptSearches.value.map((k) => k.q)).toEqual(["budget", "lisbon"]);
    await press("Reset…"); await press("Reset");
    expect(keptSearches.value).toEqual([]);
  });

  it("keeps everything when a reset cannot be saved", async () => {
    await mount(); refuse = true;
    await press("Reset…"); await press("Reset");
    expect(launcherSettings.value).toEqual(FULL);
    expect(root.querySelector('[role="status"]')!.textContent).toBe("Mini could not save that.");
  });

  it("is in General, whose More options opens by itself once something was changed", async () => {
    stored = {}; await loadLauncherSettings();
    act(() => render(h(General, { navigate: () => {}, toast } as never), root)); await settle();
    const more = () => root.querySelector<HTMLDetailsElement>('[data-more="general-more"]')!;
    expect(more().open).toBe(false);
    expect(more().contains(group("launcher"))).toBe(true);
    act(() => { launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { "app:dev.mini.notes": "n" } }; }); await settle();
    expect(more().open).toBe(true);
  });
});
