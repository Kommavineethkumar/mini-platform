// @vitest-environment happy-dom
// Round two hundred and seventy-four: the keyboard in the Trust ledger sheet over a pane. The sheet is a dialog, which hears Escape
// before the row does, so Escape in a renewal or in the ways to end an agent closed the whole sheet with them. Now each is a layer
// of its own: Escape closes only it, the keyboard back on the row; the next Escape closes the sheet and gives the keyboard back to
// what opened it (a button, or the pane's map whose Open the Trust ledger swapped in the sheet). A Try again that fails again is
// said again. Nothing is struck, restored or renewed by any of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps } from "../state/store";
import { invalidateLoadCache } from "../pages/common/hooks";
import { forgetLedgerPicks } from "../pages/settings/trustPick";
import { STILL_FAILING } from "../pages/settings/trustLogic";
import { PaneTouchMount, openPaneTrust, paneTouchFor, paneTrustFor } from "./PaneTouch";
import { PaneTrustSheet } from "./PaneTrustSheet";

const APP = "dev.mini.notes";
const DAY = 86_400_000;
const ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const manifest = { id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS, capabilities: [{ id: "net.fetch" }] };

let root: HTMLElement;
let opener: HTMLButtonElement;
let savedApps: typeof apps.value;
let ledger: HostTrustLine[];
let revoke: ReturnType<typeof vi.fn>;
let renew: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: Date.now() - 3 * DAY, expiresAt: Date.now() + 2 * DAY, endsWith: "time", revocable: "now", status: "expiring", ...o,
});
const harness = () => line("harness:ag1:1", { ref: { store: "harness", id: "ag1:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" },
  action: "notes.*", kind: "edit", expiresAt: Date.now() + 20 * DAY, status: "active" });

beforeEach(() => {
  invalidateLoadCache();
  forgetLedgerPicks();
  root = document.createElement("div"); document.body.appendChild(root);
  opener = document.createElement("button"); opener.textContent = "View options"; document.body.appendChild(opener);
  resetLabsForTest();
  labTouch.value = true;
  savedApps = apps.peek();
  apps.value = [{ id: APP, manifest } as never];
  ledger = [line("rule:n1")];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "rules").mockImplementation(async () => []);
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines: ledger })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  vi.spyOn(api, "app").mockImplementation((async (id: string) => ({ id, version: "1.0.0", manifest, scope: { kind: "user" }, enabled: true, required: false, grants: [] as Grant[] } as unknown as InstalledApp)) as never);
  vi.spyOn(api, "activity").mockImplementation((async () => []) as never);
  vi.spyOn(api, "previewRenewTrust").mockImplementation((async () => ({ sentence: "x", needsConfirm: false, expiresAt: Date.now() + 30 * DAY, risk: "high", kind: "delete" })) as never);
  revoke = vi.fn(); renew = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "renewTrust").mockImplementation(renew as never);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); opener.remove();
  paneTouchFor.value = null; paneTrustFor.value = null; apps.value = savedApps;
  vi.restoreAllMocks(); resetLabsForTest(); forgetLedgerPicks(); invalidateLoadCache();
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Wait for a sheet loaded on first use (the mount loads it as its own chunk). */
const until = async (ready: () => boolean) => { for (let i = 0; i < 300 && !ready(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); await flush(); };
const sheetRow = () => document.body.querySelector<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)");
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); await Promise.resolve(); }); await flush(); };
const pressEscape = async () => {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await flush();
};
const openSheet = async () => {
  act(() => render(h(PaneTouchMount, {}), root));
  opener.focus();
  act(() => { openPaneTrust(APP); });
  await until(() => !!sheetRow());
};

describe("Escape in the Trust ledger sheet", () => {
  it("closes the sheet and gives the keyboard back to what opened it", async () => {
    await openSheet();
    expect(must(document.querySelector("[role=dialog]")).contains(document.activeElement)).toBe(true);
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("gives the keyboard back to what opened the map, when the map's Open the Trust ledger swapped in the sheet", async () => {
    act(() => render(h(PaneTouchMount, {}), root));
    opener.focus();
    act(() => { paneTouchFor.value = { appId: APP }; });
    await until(() => !!button("See what you've allowed"));
    await press(button("See what you've allowed"));
    await until(() => !!sheetRow());
    expect(paneTouchFor.value).toBeNull();
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes an open renewal first, the keyboard on the row, and only the next Escape closes the sheet", async () => {
    await openSheet();
    await press(document.querySelector<HTMLElement>("[data-testid=pane-trust] .tl-renew-soon"));
    const renewing = must(document.querySelector<HTMLElement>(".tl-renew-line"));
    expect(renewing.contains(document.activeElement)).toBe(true);
    await pressEscape();
    expect(document.querySelector(".tl-renew-line")).toBeNull();
    expect(paneTrustFor.value).not.toBeNull();
    // The renewal came from the banner's Renew, so the keyboard goes back to it, named by its line.
    expect(document.activeElement).toBe(document.querySelector(".tl-renew-soon"));
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(renew).not.toHaveBeenCalled();
  });

  it("closes the ways to end an agent first, the keyboard back on its Strike", async () => {
    ledger = [harness()];
    await openSheet();
    const strike = must(must(sheetRow()).querySelector<HTMLElement>(".tl-strike"));
    expect(strike.getAttribute("aria-label")).toBe(`Remove: ${must(sheetRow()).querySelector(".tl-sentence")?.textContent}`);
    await press(strike);
    expect(must(document.querySelector(".tl-end")).contains(document.activeElement)).toBe(true);
    await pressEscape();
    expect(document.querySelector(".tl-end")).toBeNull();
    expect(paneTrustFor.value).not.toBeNull();
    expect(document.activeElement).toBe(must(sheetRow()).querySelector(".tl-strike"));
    await pressEscape();
    expect(paneTrustFor.value).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("leaves Escape in a renewal in Settings to the renewal, as before", async () => {
    const { TrustLedger } = await import("../pages/settings/TrustLedger");
    act(() => render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false }), root));
    await flush();
    await press(document.querySelector<HTMLElement>(".tl-renew-soon"));
    expect(document.querySelector(".tl-renew-line")).not.toBeNull();
    // An Escape pressed outside the renewal is not its own: it stays open.
    opener.focus();
    await pressEscape();
    expect(document.querySelector(".tl-renew-line")).not.toBeNull();
    must(document.querySelector<HTMLElement>(".tl-renew-line button")).focus();
    await pressEscape();
    expect(document.querySelector(".tl-renew-line")).toBeNull();
  });
});

describe("the sheet's own card", () => {
  it("says a Try again that fails again each time it fails", async () => {
    vi.spyOn(api, "rules").mockImplementation(() => Promise.reject(Object.assign(new Error("The host could not read the rules."), { status: 500 })));
    act(() => render(h(PaneTrustSheet, { appId: APP, onClose: () => {} }), root));
    await flush();
    const status = () => must(document.querySelector('[data-testid=pane-trust] [role="status"].tl-said'));
    const tryAgain = () => must([...document.querySelectorAll<HTMLButtonElement>(".tl-load-failed button")].find((b) => b.textContent?.trim() === "Try again"));
    expect(status().childNodes.length).toBe(0);
    await press(tryAgain());
    const first = must(status().firstElementChild);
    expect(status().textContent).toBe(STILL_FAILING);
    expect(document.activeElement).toBe(tryAgain());
    await press(tryAgain());
    expect(status().textContent).toBe(STILL_FAILING);
    expect(status().firstElementChild).not.toBe(first);
    expect(document.activeElement).toBe(tryAgain());
  });
});
