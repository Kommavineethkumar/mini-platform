// @vitest-environment happy-dom
// The jump keys (Ctrl+N on a Mac, Alt+N elsewhere) as people meet them: written beside each workspace in the switcher menu,
// one row per existing workspace in the ⌘/ sheet, and all nine in Settings › Shortcuts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, toasts } from "../state/store";
import { EMPTY_PREFS, bindings, buildCatalog, formatChord } from "../state/shortcutsModel";
import { activeBindings, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { ShortcutsSheet } from "./Overlays";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";

const tree = (n: number) => ({
  local: [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Atlas" }].slice(0, n),
  accounts: n > 2 ? [{ id: "acct", user: { id: "u", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws-c", name: "Brand site", projects: [{ id: "pr-1", name: "Launch" }] }] }] }] : [],
  active: { workspace: "ws-a" },
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "", contexts: async () => tree(3), apps: async () => [], layout: async () => null, requests: async () => [], sessions: async () => [] } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const keyText = (chord: string) => formatChord(chord, shortcutOs);
const jump = (n: number) => (shortcutOs === "mac" ? `Ctrl+${n}` : `Alt+${n}`);
const rowOf = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent === name);

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = [];
  contexts.value = tree(3) as never;
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} }; vi.clearAllMocks(); });

describe("the switcher menu", () => {
  it("writes the number key beside each workspace in order, and none beside a project", () => {
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    expect(rowOf("Personal")?.querySelector(".mi-k")?.textContent).toBe(keyText(jump(1)));
    expect(rowOf("Atlas")?.querySelector(".mi-k")?.textContent).toBe(keyText(jump(2)));
    expect(rowOf("Brand site")?.querySelector(".mi-k")?.textContent).toBe(keyText(jump(3)));
    expect(rowOf("Brand site")?.getAttribute("aria-keyshortcuts")).toBeTruthy();
    expect(rowOf("Launch")?.querySelector(".mi-k")).toBeNull();
  });

  it("shows a moved key, and none after the person removed it", () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { "workspaceGo.2": { key: "Alt+Shift+2" } } };
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    expect(rowOf("Atlas")?.querySelector(".mi-k")?.textContent).toBe(keyText("Alt+Shift+2"));
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { "workspaceGo.2": { key: null } } };
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    expect(rowOf("Atlas")?.querySelector(".mi-k")).toBeNull();
  });
});

describe("the lists of keys", () => {
  const cells = () => [...root.querySelectorAll(".sc-grid dt, .sc-grid dd")].map((c) => c.textContent);

  it("the ⌘/ sheet lists a row only for the workspaces that exist", () => {
    act(() => render(h(ShortcutsSheet, {}), root));
    const names = cells();
    for (const n of [1, 2, 3]) expect(names).toContain(`Workspace ${n}`);
    expect(names).not.toContain("Workspace 4");
    expect(names[names.indexOf("Workspace 2") + 1]).toBe(keyText(jump(2)));
    contexts.value = tree(2) as never;
    act(() => render(h(ShortcutsSheet, {}), root));
    expect(cells()).not.toContain("Workspace 3");
  });

  it("Settings lists all nine, and Make a stack, whatever the workspaces", () => {
    const list = bindings({}, { os: shortcutOs, hyper: false });
    const catalog = buildCatalog([{ name: "makeStack", title: "Make a group from the picked tabs…" }], () => true, []);
    for (let n = 1; n <= 9; n++) {
      expect(catalog.some((c) => c.cmd === `workspaceGo.${n}`)).toBe(true);
      expect(list.some((b) => b.cmd === `workspaceGo.${n}` && b.chord)).toBe(true);
    }
    expect(activeBindings.value.some((b) => b.cmd === "makeStack")).toBe(true);
  });
});
