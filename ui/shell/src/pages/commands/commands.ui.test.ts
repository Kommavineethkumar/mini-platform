// @vitest-environment happy-dom
// "Your commands" as a person uses it: a command made from a starter and by hand, its word and its key with their clashes, and taken away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, toasts } from "../../state/store";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS } from "../../state/shortcutsModel";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { CommandsPage } from "./index";

const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [], entry: { ui: "index.html" },
  actions: [
    { id: "books.add.v1", title: "Add a book", sideEffect: "local", handler: "worker" },
    { id: "books.sort.v1", title: "Sort books", sideEffect: "local", handler: "worker" },
  ],
};
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: a.id === "books.add.v1" ? { title: { type: "string" } } : { order: { type: "array", items: { type: "string" } } }, required: a.id === "books.add.v1" ? ["title"] : ["order"] }, output: { type: "object", properties: { id: { type: "string" } } } }));
let stored: Record<string, any> = {};
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, iconUrl: () => "", coreSettings: async () => stored, saveCoreSettings: async (s: Record<string, unknown>) => { stored = { ...stored, ...s }; } } };
});

let root: HTMLElement;
const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)!.trim() === name)!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const type = async (el: HTMLInputElement, text: string) => { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string, code: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const field = (label: string) => root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
const kept = () => stored.launcher?.commands ?? [];

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); stored = {}; toasts.value = []; launcherSettings.value = NO_LAUNCHER_SETTINGS; shortcutPrefs.value = EMPTY_PREFS;
  apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: M }] as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; shortcutPrefs.value = EMPTY_PREFS; vi.unstubAllGlobals(); });
const open = async (params: object = {}) => { await act(async () => { render(h(CommandsPage, { params } as never), root); }); await flush(); };

describe("Your commands", () => {
  it("starts with one thing to press, and only the starters this Mini can do", async () => {
    await open();
    expect(root.textContent).toContain("Make your first command");
    expect([...root.querySelectorAll(".cmd-starter")].map((e) => e.textContent)).toEqual([expect.stringContaining("Search a website")]);
  });

  it("makes a command by hand: the step asks for what its action needs, with a word and a key", async () => {
    await open({ sub: "new" });
    await press(button("Add the first step"));
    const find = field("Find an action");
    await type(find, "book");
    // One that needs a list a person cannot type is not offered.
    expect([...root.querySelectorAll('[role="option"]')].map((e) => e.textContent)).toEqual(["Add a bookBooks"]);
    await key(find, "Enter", "Enter");
    expect(button("Add another step")).toBeTruthy();
    const word = root.querySelector<HTMLInputElement>(".cmd-word")!;
    await type(word, "bk");
    await press(button("Record a shortcut"));
    // A key Mini uses says what for, and is taken only on a press.
    await key(root.querySelector(".sc-rec-box")!, "k", "KeyK", { ctrlKey: true });
    expect(root.querySelector(".cmd-clash")!.textContent).toMatch(/^Ctrl\+K is the shortcut for .+\.Use it herePress another$/);
    await press(button("Press another"));
    await key(root.querySelector(".sc-rec-box")!, "(", "Digit9", { ctrlKey: true, shiftKey: true });
    await press(button("Save"));
    expect(kept()).toEqual([{ id: "add-a-book", title: "Add a book", icon: "zap", asks: [{ key: "title", title: "Title" }], do: "run", action: "books.add.v1", input: { title: "{title}" } }]);
    expect(stored.launcher.aliases).toEqual({ "own:add-a-book": "bk" });
    expect(JSON.stringify(stored.shortcuts)).toContain("row:own:add-a-book");
    expect(root.textContent).toContain("Saved. Find it in the command bar.");
  });

  it("says who has a word already, and keeps what was typed until it is settled", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, aliases: { "own:a": "bk" }, commands: [{ id: "a", title: "Books", do: "open", app: M.id }, { id: "b", title: "More", do: "open", app: M.id }] } };
    await act(async () => { await loadLauncherSettings(); });
    await open({ sub: "b" });
    await type(root.querySelector<HTMLInputElement>(".cmd-word")!, "bk");
    expect(root.textContent).toContain("“bk” is already your word for Books.");
    await press(button("Save"));
    expect(stored.launcher.aliases).toEqual({ "own:a": "bk" });
    // Gone elsewhere and back: the page still has it.
    act(() => render(null, root)); await open();
    expect([root.querySelector<HTMLInputElement>(".cmd-name")!.value, root.querySelector<HTMLInputElement>(".cmd-word")!.value]).toEqual(["More", "bk"]);
    await type(root.querySelector<HTMLInputElement>(".cmd-word")!, "mo");
    await press(button("Save"));
    expect(stored.launcher.aliases).toEqual({ "own:a": "bk", "own:b": "mo" });
  });

  it("asks before leaving what is not saved, and Undo brings a deleted one back with its word", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, aliases: { "own:a": "bk" }, commands: [{ id: "a", title: "Books", do: "open", app: M.id }, { id: "b", title: "More", do: "open", app: M.id }] } };
    await act(async () => { await loadLauncherSettings(); });
    await open({ sub: "a" });
    await type(root.querySelector<HTMLInputElement>(".cmd-name")!, "My books");
    await press([...root.querySelectorAll<HTMLButtonElement>(".cmd-row")][1]!);
    expect(root.textContent).toContain("Discard your changes?");
    await press(button("Keep editing"));
    await press(button("Save"));
    expect(kept()[0].title).toBe("My books");
    await press(button("Delete this command"));
    expect(kept().map((c: { id: string }) => c.id)).toEqual(["b"]);
    await act(async () => { toasts.value.at(-1)!.onAction!(); }); await flush();
    expect(kept().map((c: { id: string }) => c.id).sort()).toEqual(["a", "b"]);
    expect(stored.launcher.aliases).toEqual({ "own:a": "bk" });
  });
});
