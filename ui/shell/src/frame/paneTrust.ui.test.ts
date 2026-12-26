// @vitest-environment happy-dom
// Round one hundred and ninety-nine: the Trust ledger for a pane's app (TRUST-SPEC.md 6.11, "With a split pane open, the ledger
// opens as a sheet filtered to the focused pane's app"). "What Notes can touch" has Open the Trust ledger beside its line on
// agents, which swaps it for a sheet over the pane holding the ledger narrowed to Notes' lines, with Open the whole ledger for
// the rest. Opening it strikes, restores or grants nothing; the lab off shows neither sheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, layout, winW } from "../state/store";
import type { ViewItem } from "../state/layout";
import { PaneTouchMenuItem, PaneTouchMount, openPaneTrust, paneTouchFor, paneTouchLabel, paneTrustFor, paneTrustLines, paneTrustOffered, sheetListsLine } from "./PaneTouch";
import { PaneTouchSheet, type PaneTouchApi } from "./PaneTouchSheet";
import { PaneTrustSheet, ledgerAppOf } from "./PaneTrustSheet";

const APP = "dev.mini.notes";
const NOW = Date.now();
const DAY = 86_400_000;
const ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const manifest = { id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS, capabilities: [{ id: "net.fetch" }] };

let root: HTMLElement;
let savedApps: typeof apps.value;
let ledger: HostTrustLine[];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  savedApps = apps.peek();
  apps.value = [{ id: APP, manifest } as never];
  ledger = [line("rule:n1"), line("rule:m1", { action: "mail.send.v1", kind: "send" })];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "rules").mockImplementation(async () => []);
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines: ledger })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paneTouchFor.value = null; paneTrustFor.value = null; apps.value = savedApps;
  vi.restoreAllMocks(); resetLabsForTest();
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const rows = () => [...document.body.querySelectorAll<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)")].map((r) => r.id);

/** The map's sheet's host: reads only, and throws on anything that would grant. */
const touchHost = (lines: HostTrustLine[] | null) => ({
  app: vi.fn(async (id: string) => ({ id, version: "1.0.0", manifest, scope: { kind: "user" }, enabled: true, required: false, grants: [] as Grant[] } as unknown as InstalledApp & { grants: Grant[] })),
  activity: vi.fn(async () => []),
  trust: vi.fn(async () => (lines ? { lines } : null)),
  revokeGrant: vi.fn(async () => { throw new Error("never"); }),
  revokeTrust: vi.fn(async () => { throw new Error("never"); }),
  restoreTrust: vi.fn(async () => { throw new Error("never"); }),
}) as unknown as PaneTouchApi;

describe("Open the Trust ledger in What Notes can touch", () => {
  it("sits beside the line on agents and hands the app to the ledger's sheet, closing the map", async () => {
    const onClose = vi.fn();
    const openTrust = vi.fn();
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose, api: touchHost([line("rule:n1")]), notify: () => {}, openTrust }), root));
    await flush();
    expect(document.body.querySelector("[data-testid=pane-touch-agents]")).not.toBeNull();
    act(() => { must(button("See what you've allowed")).click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openTrust).toHaveBeenCalledWith(APP);
  });

  it("is not offered without a way to open it, or when the ledger could not be read", async () => {
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: touchHost([line("rule:n1")]), notify: () => {} }), root));
    await flush();
    expect(button("See what you've allowed")).toBeUndefined();
    act(() => render(null, root));
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: touchHost(null), notify: () => {}, openTrust: vi.fn() }), root));
    await flush();
    expect(button("See what you've allowed")).toBeUndefined();
  });
});

describe("the Trust ledger sheet over the pane", () => {
  beforeEach(() => { labTouch.value = true; });

  it("swaps the map's sheet for the ledger narrowed to the app, and Done closes it", async () => {
    paneTouchFor.value = { appId: APP };
    act(() => render(h(PaneTouchMount, {}), root));
    act(() => { openPaneTrust(APP); });
    await flush();
    expect(paneTouchFor.value).toBeNull();
    expect(document.body.querySelector("[data-testid=pane-touch]")).toBeNull();
    expect(document.body.textContent).toContain("What you've allowed in Notes");
    expect(document.body.textContent).toContain("What you said may happen in Notes without asking. Remove one and Mini asks again next time.");
    expect(rows()).toEqual(["tl-app-tl-line-rule_n1"]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    act(() => { must(button("Done")).click(); });
    await flush();
    expect(paneTrustFor.value).toBeNull();
    expect(document.body.querySelector("[data-testid=pane-trust]")).toBeNull();
  });

  it("opens the whole ledger on a press, closing the sheet", async () => {
    const onClose = vi.fn();
    const openWhole = vi.fn();
    act(() => render(h(PaneTrustSheet, { appId: APP, onClose, openWhole }), root));
    await flush();
    act(() => { must(button("See everything you've allowed")).click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openWhole).toHaveBeenCalledTimes(1);
  });

  // Round two hundred and forty-seven: with no line for the app, the sheet's empty list links to how modes work. The sheet closes
  // first and the mode is opened once it has gone (it gives the keyboard back as it closes); with Settings on screen behind it,
  // Default mode there is lit and the keyboard lands on the mode picked. Nothing is struck, restored or changed.
  it("closes, then opens the agent's mode, from the empty list", async () => {
    ledger = [line("rule:m1", { action: "mail.send.v1", kind: "send" })];
    const onClose = vi.fn();
    const openMode = vi.fn();
    act(() => render(h(PaneTrustSheet, { appId: APP, onClose, openMode }), root));
    await flush();
    expect(document.body.textContent).toContain("Nothing yet for Notes");
    act(() => { must(button("Open the agent’s mode")).click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(openMode).not.toHaveBeenCalled();
    await flush();
    expect(openMode).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("lights Default mode in Settings behind it once closed, the keyboard on the mode picked", async () => {
    ledger = [];
    const behind = document.createElement("div");
    behind.innerHTML = '<div class="set-group" data-setting="agent-mode"><button type="button" role="radio" aria-checked="false" data-name="ask">Ask</button>'
      + '<button type="button" role="radio" aria-checked="true" data-name="read">Read</button></div>';
    document.body.appendChild(behind);
    const onClose = vi.fn(() => { act(() => render(null, root)); });
    act(() => render(h(PaneTrustSheet, { appId: APP, onClose }), root));
    await flush();
    act(() => { must(button("Open the agent’s mode")).click(); });
    await flush();
    expect(document.body.querySelector("[data-testid=pane-trust]")).toBeNull();
    expect(document.activeElement).toBe(behind.querySelector('[data-name="read"]'));
    expect(must(behind.querySelector("[data-setting]")).classList.contains("set-flash")).toBe(true);
    behind.remove();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("says so when the app is no longer installed", async () => {
    act(() => render(h(PaneTrustSheet, { appId: "dev.gone", onClose: () => {} }), root));
    await flush();
    expect(document.body.textContent).toContain("This app is no longer installed.");
    expect(rows()).toEqual([]);
  });

  it("shows neither sheet with the lab off", async () => {
    labTouch.value = false;
    paneTrustFor.value = { appId: APP };
    act(() => render(h(PaneTouchMount, {}), root));
    await flush();
    expect(document.body.querySelector("[data-testid=pane-trust]")).toBeNull();
  });

  it("opening the map from the pane's menu closes the ledger's sheet", () => {
    paneTrustFor.value = { appId: APP };
    const item: ViewItem = { id: "v1", appId: APP, viewId: "main" } as ViewItem;
    act(() => render(h(PaneTouchMenuItem, { item, onClose: () => {} }), root));
    const entry = must([...root.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => b.textContent?.includes(paneTouchLabel("Notes"))));
    act(() => entry.click());
    expect(paneTrustFor.value).toBeNull();
    expect(paneTouchFor.value).toEqual({ appId: APP });
  });

  it("reads the app from the apps the shell holds", () => {
    expect(ledgerAppOf(APP, apps.value)).toEqual({ id: APP, name: "Notes", actions: ACTIONS });
    expect(ledgerAppOf("dev.gone", apps.value)).toBeUndefined();
  });
});

// Round two hundred and eight: the ledger's sheet straight from a pane's View options menu, with a split pane open, shown only
// when the lines the pane headers already read hold one the sheet lists for the app. It only opens.
describe("Trust ledger for Notes in a pane's View options menu", () => {
  let savedLayout: typeof layout.value;
  let savedW: number;
  const split = (): ViewItem => ({ id: "v1", appId: APP, viewId: "main", slot: "pane" }) as unknown as ViewItem;
  const entry = () => [...root.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "What you've allowed in Notes");
  beforeEach(() => {
    labTouch.value = true;
    savedLayout = layout.peek(); savedW = winW.peek();
    winW.value = 1600;
    layout.value = { mode: 2, items: [split(), { id: "v2", appId: "dev.mini.mail", viewId: "main", slot: "pane" } as unknown as ViewItem] };
    paneTrustLines.value = ledger;
  });
  afterEach(() => { paneTrustLines.value = null; layout.value = savedLayout; winW.value = savedW; });

  it("sits under What Notes can touch and opens the sheet over the pane, closing the menu and the map", async () => {
    paneTouchFor.value = { appId: APP };
    const onClose = vi.fn();
    act(() => render(h("div", null, h(PaneTouchMenuItem, { item: split(), onClose }), h(PaneTouchMount, {})), root));
    const items = [...root.querySelectorAll<HTMLElement>("[role=menuitem]")].map((b) => b.textContent?.trim());
    expect(items).toEqual([paneTouchLabel("Notes"), "What you've allowed in Notes"]);
    act(() => { must(entry()).click(); });
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(paneTouchFor.value).toBeNull();
    expect(paneTrustFor.value).toEqual({ appId: APP });
    expect(document.body.textContent).toContain("What you said may happen in Notes without asking. Remove one and Mini asks again next time.");
    expect(rows()).toEqual(["tl-app-tl-line-rule_n1"]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("is not offered when no line read reaches the app, before the lines are read, or with the lab off", () => {
    paneTrustLines.value = [line("rule:m1", { action: "mail.send.v1", kind: "send" })];
    act(() => render(h(PaneTouchMenuItem, { item: split(), onClose: () => {} }), root));
    expect(entry()).toBeUndefined();
    expect(root.textContent).toContain(paneTouchLabel("Notes"));
    paneTrustLines.value = null;
    act(() => render(h(PaneTouchMenuItem, { item: split(), onClose: () => {} }), root));
    expect(entry()).toBeUndefined();
    paneTrustLines.value = ledger;
    labTouch.value = false;
    act(() => render(h(PaneTouchMenuItem, { item: split(), onClose: () => {} }), root));
    expect(root.textContent).toBe("");
  });

  it("is offered only with a split pane open, not for a view alone on the stage or docked", () => {
    layout.value = { mode: 1, items: [split()] };
    act(() => render(h(PaneTouchMenuItem, { item: split(), onClose: () => {} }), root));
    expect(entry()).toBeUndefined();
    layout.value = { mode: 2, items: [split()] };
    act(() => render(h(PaneTouchMenuItem, { item: { ...split(), slot: "dock" } as ViewItem, onClose: () => {} }), root));
    expect(entry()).toBeUndefined();
    act(() => render(h(PaneTouchMenuItem, { item: split(), onClose: () => {} }), root));
    expect(entry()).toBeDefined();
  });

  it("counts the lines the sheet lists: the app's own grant, its actions exact, by pattern or for every app, struck ones too", () => {
    const acts = ACTIONS;
    expect(sheetListsLine(line("g:1", { who: { kind: "app", name: "Notes", id: APP } as never }), APP, acts)).toBe(true);
    expect(sheetListsLine(line("g:2", { who: { kind: "app", name: "Mail", id: "dev.mini.mail" } as never }), APP, acts)).toBe(false);
    expect(sheetListsLine(line("rule:p", { action: "notes.*" }), APP, acts)).toBe(true);
    expect(sheetListsLine(line("rule:a", { action: "*" }), APP, acts)).toBe(true);
    expect(sheetListsLine(line("rule:c", { action: "cap:vault.fill" }), APP, acts)).toBe(false);
    expect(paneTrustOffered([line("rule:s", { status: "revoked" })], APP, acts)).toBe(true);
    expect(paneTrustOffered([], APP, acts)).toBe(false);
    expect(paneTrustOffered(null, APP, acts)).toBe(false);
  });
});
