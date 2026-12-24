// @vitest-environment happy-dom
// Settings, Requests and the Library with no mouse: choices that move with the arrows, lists that are one Tab stop, the shortcut
// recorder left the way it was entered, and where the keyboard lands when a page swaps what it shows.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

vi.mock("../../frame/commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({ PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox", sub: "Mentions", keywords: ["inbox"] }], COMMANDS: { togglePalette: () => {}, closeView: () => {}, openInbox: () => {} } }),
}));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});

import { api } from "../../api/client";
import { must } from "../../testSupport";
import { contexts, loadContext } from "../../state/store";
import { apps, vaultLocked } from "../../state";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS } from "../../state/shortcutsModel";
import { CapabilityMap } from "../common/CapabilityMap";
import { LibraryPage } from "../library";
import { EngineChoice } from "../onboarding/EngineStep";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { RequestsPage } from "../requests";
import { AgentAccess } from "../settings/AgentAccess";
import { LassoSettings } from "../settings/Lasso";
import { ChoiceGroup } from "../settings/SettingsUi";
import { Shortcuts } from "../settings/Shortcuts";
import { TrustLedger } from "../settings/TrustLedger";
import { Vault } from "../settings/Vault";
import { Workspaces } from "../settings/Workspaces";
import { ThemesPage } from "../themes";

let root: HTMLElement;
const page = { navigate: vi.fn(), toast: vi.fn(), openApp: vi.fn() };
const settle = async (n = 5) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mount = async (child: ComponentChildren) => { act(() => { render(child, root); }); await settle(); };
const all = (sel: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(sel)];
const btn = (label: string, from: ParentNode = document) => must(all("button", from).find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (el: HTMLElement) => { el.focus(); act(() => el.click()); await settle(); };
const key = (k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { must(document.activeElement).dispatchEvent(e); }); return e; };
const at = () => document.activeElement as HTMLElement;
const stops = (els: HTMLElement[]) => els.filter((e) => e.tabIndex === 0);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; contexts.value = null; resetLabsForTest(); });

describe("choices are one Tab stop and move with the arrows", () => {
  it("the default agent mode: the arrows walk the cards, and only Space or Return changes the mode", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "ask" } as never);
    vi.spyOn(api, "rules").mockResolvedValue([] as never);
    const save = vi.spyOn(api, "saveCoreSettings" as never).mockResolvedValue({} as never);
    await mount(h(AgentAccess, page as never));
    const cards = all('[role="radiogroup"][aria-label="Default agent mode"] [role="radio"]');
    expect(cards.length).toBeGreaterThan(1);
    expect(stops(cards).length).toBe(1);
    must(stops(cards)[0]).focus();
    const from = cards.indexOf(at());
    key("ArrowDown");
    expect(at()).toBe(cards[(from + 1) % cards.length]);
    expect(save).not.toHaveBeenCalled();
  });

  it("removing a workspace: keep or delete its data", async () => {
    contexts.value = { local: [{ id: "local:a", name: "Personal" }, { id: "local:b", name: "Ferry" }], accounts: [], active: { workspace: "local:a" } } as never;
    await mount(h(Workspaces, page as never));
    await press(btn("Workspace Ferry"));
    await press(must(all('[role="menuitem"]').find((m) => m.textContent?.trim() === "Remove…")));
    const cards = all('[role="radiogroup"][aria-label="What happens to its data"] [role="radio"]');
    expect(cards.length).toBe(2);
    expect(stops(cards)).toEqual([cards[0]]);
    must(cards[0]).focus(); key("ArrowDown"); await settle(1);
    expect(cards[1]?.getAttribute("aria-checked")).toBe("true");
    expect(at()).toBe(cards[1]);
  });

  it("when a permission added by hand ends", async () => {
    vi.spyOn(api, "trust").mockResolvedValue({ lines: [] } as never);
    vi.spyOn(api, "trustLinesSupported").mockResolvedValue(true);
    await mount(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: () => {} } as never));
    await press(btn("Add a permission"));
    const ends = all('.tl-add-chips[role="radiogroup"] [role="radio"]');
    expect(must(ends[0]).closest('[role="radiogroup"]')?.getAttribute("aria-labelledby")).toBe("tl-add-end");
    expect(stops(ends).length).toBe(1);
    must(stops(ends)[0]).focus(); key("Home"); await settle(1);
    expect(at()).toBe(ends[0]); expect(ends[0]?.getAttribute("aria-checked")).toBe("true");
    key("ArrowRight"); await settle(1);
    expect(at()).toBe(ends[1]); expect(ends[1]?.getAttribute("aria-checked")).toBe("true");
  });

  it("the browser engine in setup, past one this computer cannot run", async () => {
    let picked = "system";
    const card = (id: string, disabled = false) => ({ engine: { id, label: id, builtIn: id === "system", family: "webkit", available: !disabled }, title: id, sub: "", ram: "", size: "", disabled });
    const draw = () => act(() => { render(h(ChoiceGroup, { label: "Browser engine" }, ["system", "no", "cef"].map((id) => h(EngineChoice, { key: id, card: card(id, id === "no") as never, selected: picked === id, onPick: () => { picked = id; draw(); } }))), root); });
    draw();
    const cards = all(".onb-engine");
    expect(stops(cards)).toEqual([cards[0]]);
    must(cards[0]).focus(); key("ArrowDown");
    expect(picked).toBe("cef"); expect(at()).toBe(cards[2]);
  });

  it("the engines in setup sit in that group", () => {
    expect(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../onboarding/index.tsx"), "utf8")).toContain('<ChoiceGroup class="onb-choices" label="Browser engine">');
  });

  it("a selection shortcut's icons: one stop on the icon in use, not two dozen", async () => {
    await mount(h(LassoSettings, page as never));
    await press(btn("Add shortcut"));
    const icons = all('[role="dialog"] button[aria-label^="Icon "]');
    expect(icons.length).toBeGreaterThan(20);
    expect(stops(icons).map((b) => b.getAttribute("aria-pressed"))).toEqual(["true"]);
    icons.forEach((b, i) => { vi.spyOn(b, "getBoundingClientRect").mockReturnValue({ left: (i % 8) * 30, top: Math.floor(i / 8) * 30, width: 28, height: 28, right: (i % 8) * 30 + 28, bottom: Math.floor(i / 8) * 30 + 28, x: 0, y: 0, toJSON: () => ({}) } as DOMRect); });
    must(icons[0]).focus(); key("ArrowRight"); await settle(1);
    expect(at()).toBe(icons[1]);
    key("ArrowDown"); await settle(1);
    expect(at()).toBe(icons[9]);
    expect(stops(icons)).toEqual([icons[9]]);
  });
});

describe("the shortcut recorder", () => {
  const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
  const record = () => btn("Record a key for Close view");
  beforeEach(async () => { shortcutPrefs.value = EMPTY_PREFS; await mount(h(Shortcuts, page as never)); await press(record()); });

  it("comes back to the row's Record button once a key is saved, and after Escape", async () => {
    key("J", { code: "KeyJ", ...mod, shiftKey: true }); await settle();
    expect(shortcutPrefs.value.overrides).toEqual({ closeView: { key: "Mod+Shift+J" } });
    expect(at()).toBe(record());
    await press(record());
    key("Escape", { code: "Escape" }); await settle();
    expect(at()).toBe(record());
  });

  it("Escape answers a key that is taken: recording ends, nothing changes, every shortcut works again", async () => {
    key("k", { code: "KeyK", ...mod }); await settle();
    expect(at().textContent).toBe("Move it here");
    expect(key("Escape", { code: "Escape" }).defaultPrevented).toBe(true); await settle();
    expect(recordingChord.value).toBe(false);
    expect(shortcutPrefs.value.overrides).toEqual({});
    expect(at()).toBe(record());
  });

  it("Shift+Tab leaves the box backwards on Linux too, where it comes as an unidentified key", async () => {
    expect(key("Unidentified", { code: "Tab", shiftKey: true }).defaultPrevented).toBe(false);
    key("Escape", { code: "Escape" }); await settle();
  });

  it("leaving a taken key with Tab ends recording too, and focus stays where it went", async () => {
    key("k", { code: "KeyK", ...mod }); await settle();
    const other = must(root.querySelector<HTMLElement>('input'));
    act(() => { at().dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: other })); other.focus(); }); await settle();
    expect(recordingChord.value).toBe(false);
    expect(at()).toBe(other);
  });
});

describe("Requests", () => {
  const req = (id: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
    id, kind: "action", appId: "dev.mini.notes", actor: { kind: "system" }, summary: `Do ${id}`, detail: {}, risk: "low", status: "pending", limits: {},
    createdAt: Date.now(), expiresAt: Date.now() + 9e6, routedTo: "user", ...o,
  }) as ApprovalRequest;
  let list: ApprovalRequest[];
  const rows = () => all("button.row", root);
  beforeEach(() => {
    list = [req("a"), req("b"), req("c")];
    vi.spyOn(api, "requests").mockImplementation(async () => list);
    vi.spyOn(api, "decide").mockImplementation(async (id: string) => { list = list.map((r) => (r.id === id ? { ...r, status: "allowed" as const, decidedAt: Date.now() } : r)); return { ok: true } as never; });
  });

  it("is one Tab stop with Up, Down, Home and End, and the arrows open nothing", async () => {
    await mount(h(RequestsPage, page as never));
    expect(rows().length).toBe(3);
    expect(stops(rows())).toEqual([rows()[0]]);
    must(rows()[0]).focus();
    key("ArrowDown"); expect(at()).toBe(rows()[1]);
    key("End"); expect(at()).toBe(rows()[2]);
    key("ArrowUp"); key("Home"); expect(at()).toBe(rows()[0]);
    expect(must(root.querySelector("h2")).textContent).toBe("Do a");
    key("ArrowDown"); await press(at());
    expect(must(root.querySelector("h2")).textContent).toBe("Do b");
    expect(stops(rows())).toEqual([rows()[1]]);
  });

  it("after a decision the keyboard is on the next request's row, never on its Allow, and on Waiting when none is left", async () => {
    await mount(h(RequestsPage, page as never));
    const deny = () => btn("Don't allow", root);
    for (let left = 2; left >= 1; left--) {
      await press(deny()); await settle();
      expect(rows().length).toBe(left);
      expect(at()).toBe(rows()[0]);
      // The buttons of the request that took the answered one's place wait out the click-through guard.
      await act(async () => { await new Promise((r) => setTimeout(r, CLICK_GUARD_MS + 30)); });
    }
    await press(deny()); await settle();
    expect(at().getAttribute("role")).toBe("tab");
    expect(at().textContent).toBe("Waiting");
  });

  it("in a narrow pane a request opens on Back, and Back returns to its row", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 400, configurable: true });
    try {
      await mount(h(RequestsPage, page as never));
      await press(must(rows()[1]));
      expect(rows().length).toBe(0);
      expect(at().textContent).toBe("Requests");
      await press(at());
      expect(at()).toBe(rows()[1]);
    } finally { Object.defineProperty(window, "innerWidth", { value: width, configurable: true }); }
  });
});

describe("the vault's items", () => {
  let items: { id: string; kind: string; title: string; updatedAt: number }[];
  const rows = () => all("button.row", root);
  beforeEach(async () => {
    vaultLocked.value = false;
    items = ["One", "Two", "Three"].map((title, i) => ({ id: `v${i}`, kind: "login", title, updatedAt: 1 }));
    vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 3 } as never);
    vi.spyOn(api, "vaultItems").mockImplementation(async () => items as never);
    vi.spyOn(api, "vaultDelete").mockImplementation(async (id) => { items = items.filter((i) => i.id !== id); return undefined as never; });
    await mount(h(Vault, page as never));
  });

  it("are one Tab stop with the arrow keys", () => {
    expect(rows().length).toBe(3);
    expect(stops(rows()).length).toBe(1);
    must(rows()[0]).focus();
    key("ArrowDown"); expect(at()).toBe(rows()[1]);
    key("End"); expect(at()).toBe(rows()[2]);
  });

  it("deleting one leaves the keyboard on the item shown next", async () => {
    await press(btn("Delete", root));
    await press(must(all('[role="dialog"] .df button, [role="alertdialog"] .df button').find((b) => b.textContent === "Delete")));
    expect(rows().length).toBe(2);
    expect(at()).toBe(must(rows().find((r) => r.getAttribute("aria-current") === "true")));
  });
});

describe("Themes", () => {
  it("Shift+Tab from the first control goes round to the last, on Linux too", async () => {
    await mount(h(ThemesPage, page as never));
    const inside = all('button:not([disabled]):not([tabindex="-1"])', root);
    must(inside[0]).focus();
    expect(key("Unidentified", { code: "Tab", shiftKey: true }).defaultPrevented).toBe(true);
    expect(at()).toBe(inside.at(-1));
  });
});

describe("the Library", () => {
  it("back from an app's settings the keyboard is on that app's row, not at the top of the page", async () => {
    const app = (id: string, name: string) => ({ id, enabled: true, version: "1", source: "local", scope: { kind: "user" }, grants: [], manifest: { id, version: "1", name, category: "productivity", publisher: { name: "Test" }, capabilities: [], actions: [], views: [], entry: {} } });
    const two = [app("dev.test.one", "One"), app("dev.test.two", "Two")];
    vi.spyOn(api, "apps").mockResolvedValue(two as never);
    vi.spyOn(api, "app").mockResolvedValue(two[1] as never);
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    const tree = { local: [{ id: "personal", name: "Personal" }], accounts: [], active: { workspace: "personal" } } as never;
    const show = (params: object) => act(() => { render(h(LibraryPage, { ...page, params } as never), root); });
    await act(async () => { await loadContext(true, false, tree, { apps: two as never, reqs: Promise.resolve([]), sess: Promise.resolve([]) }); });
    show({ tab: "installed" }); await settle();
    const row = (name: string) => must(all("tr", root).find((r) => r.textContent?.includes(name)), name);
    row("Two").focus();
    show({ appId: "dev.test.two" }); await settle();
    expect(all("tr", root).some((r) => r.textContent?.includes("OneTest"))).toBe(false);
    show({ tab: "installed" }); await settle();
    expect(at()).toBe(row("Two"));
  });

  it("revoking a permission on the map goes to its Undo, also when the shell has already given focus to the pane", async () => {
    labTouch.value = true;
    const pane = document.createElement("section"); pane.className = "pane"; pane.tabIndex = -1; document.body.appendChild(pane); pane.appendChild(root);
    const line = { id: "net.fetch", state: "lit" };
    const draw = (recent?: object[]) => act(() => { render(h(CapabilityMap, { appName: "One", lines: [line], recent, onRevoke: () => {} } as never), root); });
    draw(); await settle(1);
    pane.focus();
    draw([{ id: "net.fetch", onUndo: () => {} }]); await settle();
    expect(at().className).toBe("cmap-undo-btn");
  });

  it("a permission revoked with no undo leaves the keyboard on its tile", async () => {
    const pane = document.createElement("section"); pane.className = "pane"; pane.tabIndex = -1; document.body.appendChild(pane); pane.appendChild(root);
    const draw = (lines: object[], recent?: object[]) => act(() => { render(h(CapabilityMap, { appName: "One", lines, recent, onRevoke: () => {} } as never), root); });
    draw([{ id: "net.fetch", state: "lit" }]); await settle(1);
    pane.focus();
    draw([], [{ id: "net.fetch", note: "no undo here" }]); await settle();
    expect(at().getAttribute("data-cap")).toBe("net.fetch");
  });
});
