// @vitest-environment happy-dom
// Round two hundred and seventy-seven, over a pane. (a) A Restore in the Trust ledger sheet says its result in the sheet's status
// line and raises the window's toast, which is now shown but not said: the toast card is no live region and opts out of the
// stack's, so a screen reader hears the result once; a toast from anywhere else is said as before. (b) Details opened from a
// row's menu in the sheet is said and takes the keyboard; the sheet is a dialog that hears Escape first, so while the keyboard is
// in the Details, Escape hides them (the keyboard back on the row's menu) and the next Escape closes the sheet; with the keyboard
// anywhere else, open Details never stand in the way of Escape closing the sheet. (c) The command bar offers the sheet for the
// focused pane on the same terms the pane's View options do, and only while What it can touch is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, focusedId, layout, paletteOpen, toast, toasts, winW } from "../state/store";
import { CORE, type ViewItem } from "../state/layout";
import { invalidateLoadCache } from "../pages/common/hooks";
import { forgetLedgerPicks } from "../pages/settings/trustPick";
import { PaneTouchMount, openPaneTrust, paneTouchFor, paneTrustFor, paneTrustLines } from "./PaneTouch";
import { Toasts } from "./Overlays";
import { PANE_TRUST_COMMANDS, PANE_TRUST_OPEN, PANE_TRUST_PALETTE_COMMANDS, paneTrustTarget } from "./paneTrustCommands";
import { PALETTE_COMMANDS, runCommand } from "./commands";
import "./PaneTrustSheet";

const APP = "dev.mini.notes";
const OTHER = "dev.mini.mail";
const DAY = 86_400_000;
const ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const manifest = { id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS, capabilities: [{ id: "net.fetch" }] };
const otherManifest = { id: OTHER, name: "Mail", version: "1.0.0", views: [], actions: [{ id: "mail.send.v1", title: "Send", sideEffect: "external" }], capabilities: [] };

let root: HTMLElement;
let toastRoot: HTMLElement;
let opener: HTMLButtonElement;
let saved: { apps: typeof apps.value; layout: typeof layout.value; w: number; focus: string | null };
let ledger: HostTrustLine[];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: Date.now() - 3 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const pane = (id: string, appId: string, viewId = "main"): ViewItem => ({ id, appId, viewId, slot: "pane" }) as unknown as ViewItem;

beforeEach(() => {
  invalidateLoadCache();
  forgetLedgerPicks();
  root = document.createElement("div"); document.body.appendChild(root);
  toastRoot = document.createElement("div"); document.body.appendChild(toastRoot);
  opener = document.createElement("button"); opener.textContent = "View options"; document.body.appendChild(opener);
  resetLabsForTest();
  labTouch.value = true;
  toasts.value = [];
  saved = { apps: apps.peek(), layout: layout.peek(), w: winW.peek(), focus: focusedId.peek() };
  apps.value = [{ id: APP, manifest } as never, { id: OTHER, manifest: otherManifest } as never];
  ledger = [line("rule:n1")];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "rules").mockImplementation(async () => []);
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines: ledger })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  vi.spyOn(api, "app").mockImplementation((async (id: string) => ({ id, version: "1.0.0", manifest, scope: { kind: "user" }, enabled: true, required: false, grants: [] as Grant[] } as unknown as InstalledApp)) as never);
  vi.spyOn(api, "activity").mockImplementation((async () => []) as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
});
afterEach(() => {
  act(() => render(null, root)); act(() => render(null, toastRoot)); root.remove(); toastRoot.remove(); opener.remove();
  paneTouchFor.value = null; paneTrustFor.value = null; paneTrustLines.value = null; paletteOpen.value = false;
  apps.value = saved.apps; layout.value = saved.layout; winW.value = saved.w; focusedId.value = saved.focus;
  toasts.value = [];
  vi.restoreAllMocks(); resetLabsForTest(); forgetLedgerPicks(); invalidateLoadCache();
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = async (ready: () => boolean) => { for (let i = 0; i < 300 && !ready(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); await flush(); };
const sheet = () => must(document.body.querySelector<HTMLElement>("[data-testid=pane-trust]"));
const sheetRow = () => document.body.querySelector<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)");
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); await Promise.resolve(); }); await flush(); };
const pressEscape = async () => {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await flush();
};
const menuItem = (words: string) => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === words));
const rowMenu = () => must(must(sheetRow()).querySelector<HTMLButtonElement>('button[aria-label^="More for: "]'));
const openSheet = async () => {
  act(() => render(h(PaneTouchMount, {}), root));
  opener.focus();
  act(() => { openPaneTrust(APP); });
  await until(() => !!sheetRow());
};
const card = (text: string) => must([...toastRoot.querySelectorAll<HTMLElement>(".mini-toast")].find((el) => el.textContent?.includes(text)));

describe("a Restore in the sheet", () => {
  it("is said once, by the sheet's status line, and its toast is shown but not said", async () => {
    ledger = [line("rule:n1", { status: "revoked", revokedAt: Date.now() - DAY })];
    restore.mockImplementation(async () => { ledger = [line("rule:n1")]; return {}; });
    await openSheet();
    const words = must(sheetRow()).querySelector(".tl-sentence")?.textContent ?? "";
    await press(must(sheetRow()).querySelector<HTMLElement>(".tl-restore"));
    expect(sheet().querySelector('[role="status"].tl-said')?.textContent).toBe(`Restored: ${words}.`);
    expect(toasts.value.map((t) => [t.text, t.quiet])).toEqual([["Restored", true]]);
    // Another toast raised meanwhile is said as before.
    act(() => { toast("Copied"); });
    act(() => { render(h(Toasts, {}), toastRoot); });
    expect(card("Restored").hasAttribute("role")).toBe(false);
    expect(card("Restored").getAttribute("aria-live")).toBe("off");
    expect(card("Copied").getAttribute("role")).toBe("status");
    expect(card("Copied").hasAttribute("aria-live")).toBe(false);
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe("Details in the sheet", () => {
  it("is said and takes the keyboard; Escape hides it, back on the row's menu, and the next Escape closes the sheet", async () => {
    await openSheet();
    const words = must(sheetRow()).querySelector(".tl-sentence")?.textContent ?? "";
    await press(rowMenu());
    await press(menuItem("Details"));
    const details = must(must(sheetRow()).querySelector<HTMLElement>("dl.tl-details"));
    expect(sheet().querySelector('[role="status"].tl-said')?.textContent).toBe(`Details open: ${words}.`);
    expect(document.activeElement).toBe(details);
    await pressEscape();
    expect(must(sheetRow()).querySelector("dl.tl-details")).toBeNull();
    expect(paneTrustFor.value).not.toBeNull();
    expect(document.activeElement).toBe(rowMenu());
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("left open with the keyboard elsewhere, Escape closes the sheet straight away", async () => {
    await openSheet();
    await press(rowMenu());
    await press(menuItem("Details"));
    act(() => { rowMenu().focus(); });
    await flush();
    expect(must(sheetRow()).querySelector("dl.tl-details")).not.toBeNull();
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("the command bar's Open the Trust ledger for this pane", () => {
  const split = () => {
    winW.value = 1600;
    layout.value = { mode: 2, items: [pane("a", OTHER), pane("n", APP)] };
    focusedId.value = "n";
    paneTrustLines.value = ledger;
  };
  const entry = () => must(PANE_TRUST_PALETTE_COMMANDS.find((c) => c.name === PANE_TRUST_OPEN));

  it("is one entry in the bar's list, in plain words", () => {
    expect(PALETTE_COMMANDS.filter((c) => c.name === PANE_TRUST_OPEN)).toHaveLength(1);
    expect(entry().title).toBe("See what you've allowed in this app");
    expect(`${entry().title} ${entry().sub}`).not.toMatch(/touch\.|paneTrust|labs|dev\.mini/);
  });

  it("is offered for the focused pane when its View options would offer the sheet, and opens it over that pane", () => {
    split();
    expect(paneTrustTarget()).toBe(APP);
    expect(entry().available()).toBe(true);
    paletteOpen.value = true;
    expect(runCommand(PANE_TRUST_OPEN)).toBe(true);
    expect(paneTrustFor.value).toEqual({ appId: APP });
    expect(paletteOpen.value).toBe(false);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("is not offered, and does nothing by name, where the menu offers no sheet", () => {
    const cases: [string, () => void][] = [
      ["the lab off", () => { split(); labTouch.value = false; }],
      ["one pane", () => { split(); layout.value = { mode: 1, items: [pane("n", APP)] }; }],
      ["Mini's own page in front", () => { split(); layout.value = { mode: 2, items: [pane("s", CORE, "settings"), pane("n", APP)] }; focusedId.value = "s"; }],
      ["no line read yet", () => { split(); paneTrustLines.value = null; }],
      ["no line the sheet lists for the app in front", () => { split(); focusedId.value = "a"; }],
    ];
    for (const [why, set] of cases) {
      resetLabsForTest(); labTouch.value = true; paneTrustFor.value = null;
      set();
      expect(entry().available(), why).toBe(false);
      const run = must(PANE_TRUST_COMMANDS[PANE_TRUST_OPEN]);
      run();
      expect(paneTrustFor.value, why).toBeNull();
    }
  });
});
