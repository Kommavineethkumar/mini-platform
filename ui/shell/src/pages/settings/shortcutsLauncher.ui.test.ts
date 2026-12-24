// @vitest-environment happy-dom
// Settings › Shortcuts › Launcher: the launcher's rows that can have a key, and recording one asked for from a row's Actions menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";

vi.mock("../../frame/commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({ PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox" }], COMMANDS: { openInbox: () => {} } }),
}));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});
vi.mock("../../frame/Palette", () => ({ buildItems: () => [{ id: "launch:dev.t.books/find", title: "Search my shelf" }, { id: "app:dev.t.books", title: "Books" }], SETTINGS: [] }));

import { launcherSettings } from "../../state/launcherSettings";
import { rowWantsKey, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, bindable, buildCatalog, parsePrefs } from "../../state/shortcutsModel";
import { cmdForRow, rowEntries } from "../../frame/picker/rowKeys";
import { Shortcuts } from "./Shortcuts";

const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
const FIND = "launch:dev.t.books/find";
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async () => { act(() => render(h(Shortcuts, { navigate: () => {}, toast: () => {}, openApp: () => {} } as never), root)); await flush(); await flush(10); };
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="group"][aria-label="Command bar"] [data-cmd]')];
const recBox = () => root.querySelector<HTMLElement>(".sc-rec-box");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  shortcutPrefs.value = EMPTY_PREFS; launcherSettings.value = NO_LAUNCHER_SETTINGS; rowWantsKey.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

describe("the launcher's rows in Shortcuts", () => {
  it("has no Launcher group until there is a row to list", async () => {
    await mount();
    expect(rows()).toEqual([]);
  });

  it("lists own commands and rows with a word or a pin, by the launcher's names, and nothing twice", async () => {
    launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { [FIND]: "b" }, pins: ["command:openInbox"], commands: [{ id: "plan", title: "Plan my day", do: "ask", prompt: "x" }] };
    await mount();
    expect(rows().map((r) => r.dataset.cmd)).toEqual(["row:own:plan", `row:${FIND}`]);
    expect(rows()[1]!.textContent).toContain("Search my shelf");
    expect(rows()[1]!.textContent).toContain("Your word: b");
  });

  it("records a key for the row its Actions menu named", async () => {
    await mount();
    await act(async () => { rowWantsKey.value = FIND; }); await flush(120);
    expect(rowWantsKey.value).toBeNull();
    expect(document.activeElement).toBe(recBox());
    expect(rows().map((r) => r.dataset.cmd)).toEqual([`row:${FIND}`]);
    act(() => { recBox()!.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "J", shiftKey: true, bubbles: true, cancelable: true, ...mod })); }); await flush();
    expect(shortcutPrefs.value.overrides).toEqual({ [`row:${FIND}`]: { key: "Mod+Shift+J" } });
    expect(rows()[0]!.dataset.cmd).toBe(`row:${FIND}`);
  });

  it("records on the key a command or an app already has in the list", async () => {
    await mount();
    await act(async () => { rowWantsKey.value = "command:openInbox"; }); await flush(120);
    expect(recBox()!.closest<HTMLElement>("[data-cmd]")!.dataset.cmd).toBe("openInbox");
    expect(rows()).toEqual([]);
  });
});

describe("the rules", () => {
  it("binds only an id the launcher takes, and keeps a long one", () => {
    const long = `row:launch:dev.t.books/${"a".repeat(150)}`;
    expect([`row:${FIND}`, "row:own:plan", long, "open:dev.t.books", "closeView"].map(bindable)).toEqual([true, true, true, true, true]);
    expect(["row:", "row:nothing:x", "row:own:a b", `row:own:${"a".repeat(300)}`, "a b"].map(bindable)).toEqual([false, false, false, false, false]);
    expect(Object.keys(parsePrefs({ bindings: { [`row:${FIND}`]: { key: "Mod+Shift+J" }, "row:bad": { key: "Mod+J" } } }).overrides)).toEqual([`row:${FIND}`]);
  });

  it("names an app's key as the list does, and says when a bound row has gone", () => {
    const base = buildCatalog([], () => true, [{ id: "dev.t.books", name: "Books" }]);
    const has = (c: string) => base.some((e) => e.cmd === c);
    expect(cmdForRow("app:dev.t.books", has)).toBe("open:dev.t.books");
    expect(cmdForRow("app:dev.t.gone", has)).toBe("row:app:dev.t.gone");
    const [gone] = rowEntries(NO_LAUNCHER_SETTINGS, { "row:own:old": { key: "Mod+Shift+J" } }, [], base, new Map([[FIND, "x"]]));
    expect(gone).toMatchObject({ cmd: "row:own:old", title: "old", sub: "Not in the command bar right now" });
  });
});
