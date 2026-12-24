// @vitest-environment happy-dom
// Round two hundred and fourteen (TRUST-SPEC.md 6.11, "With a split pane open, the ledger opens as a sheet filtered to the
// focused pane's app"): a link to one Trust line that an app's frame opens (a step's "Allowed by your yes" mark in the Agent)
// opens the ledger's sheet over the pane whose app the line reaches, at that line, instead of taking the person out to
// Settings › Trust. With the lab off, one pane, the lines not read or a line no pane's app lists, it opens Settings as before.
// It only opens: nothing is struck, restored or granted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, TrustLine } from "@mini/types";
import { api } from "../api/client";
import * as bridge from "./bridge";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, focusedId, layout, winW } from "../state/store";
import { CORE, type ViewItem } from "../state/layout";
import { PaneTouchMount, ledgerLinkLine, openLedgerLinkInPane, paneSheetForLine, paneTouchFor, paneTrustFor, paneTrustLines } from "./PaneTouch";
// Loaded up front, so the sheet PaneTouchMount loads lazily is ready when the link opens it.
import "./PaneTrustSheet";

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const NOW = Date.now();
const DAY = 86_400_000;
const NOTES_ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const AGENT_ACTIONS = [{ id: "agent.run.v1", title: "Run", sideEffect: "local" }];
const notesApp = { id: NOTES, enabled: true, manifest: { id: NOTES, name: "Notes", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: NOTES_ACTIONS } } as unknown as InstalledApp;
const agentApp = { id: AGENT, enabled: true, manifest: { id: AGENT, name: "Agent", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: AGENT_ACTIONS } } as unknown as InstalledApp;

const line = (id: string, o: Partial<TrustLine> = {}): TrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const MARK = { section: "agent", row: "trust", line: "rule:n1" };
const pane = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;

let root: HTMLElement;
let saved: { apps: typeof apps.value; layout: typeof layout.value; w: number; focus: string | null };
let ledger: TrustLine[];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  saved = { apps: apps.peek(), layout: layout.peek(), w: winW.peek(), focus: focusedId.peek() };
  apps.value = [notesApp, agentApp];
  winW.value = 1600;
  layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
  focusedId.value = "a";
  ledger = [line("rule:n1"), line("rule:m1", { action: "mail.send.v1", kind: "send" }), line("rule:all", { action: "*" })];
  paneTrustLines.value = ledger;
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
  paneTouchFor.value = null; paneTrustFor.value = null; paneTrustLines.value = null;
  apps.value = saved.apps; layout.value = saved.layout; winW.value = saved.w; focusedId.value = saved.focus;
  vi.restoreAllMocks(); resetLabsForTest();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const settingsOpened = () => layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");

describe("a link to one line", () => {
  it("is read only when naming one line is all it asks", () => {
    expect(ledgerLinkLine(MARK)).toBe("rule:n1");
    expect(ledgerLinkLine({ section: "agent", row: "trust", line: "req:42" })).toBe("req:42");
    expect(ledgerLinkLine({ section: "agent", row: "trust" })).toBeUndefined();
    expect(ledgerLinkLine({ ...MARK, q: "notes" })).toBeUndefined();
    expect(ledgerLinkLine({ section: "agent", row: "trust", areasOf: "dev.mini.notes" })).toBeUndefined();
    expect(ledgerLinkLine({ section: "privacy", row: "trust", line: "rule:n1" })).toBeUndefined();
    expect(ledgerLinkLine({ section: "agent", row: "trust", line: "" })).toBeUndefined();
    expect(ledgerLinkLine({ section: "agent", row: "trust", line: 7 })).toBeUndefined();
    expect(ledgerLinkLine({ section: "agent", row: "trust", line: "x".repeat(241) })).toBeUndefined();
    expect(ledgerLinkLine(["agent", "trust", "rule:n1"])).toBeUndefined();
    expect(ledgerLinkLine(null)).toBeUndefined();
  });

  it("picks the pane's app the line reaches, the focused pane's first, and none when it cannot tell", () => {
    const panes = [{ appId: AGENT, actions: AGENT_ACTIONS }, { appId: NOTES, actions: NOTES_ACTIONS }];
    expect(paneSheetForLine("rule:n1", ledger, true, panes, AGENT)).toBe(NOTES);
    expect(paneSheetForLine("rule:n1", ledger, true, panes)).toBe(NOTES);
    // A yes for every app reaches both: the focused pane's app, and with neither focused, Settings.
    expect(paneSheetForLine("rule:all", ledger, true, panes, NOTES)).toBe(NOTES);
    expect(paneSheetForLine("rule:all", ledger, true, panes, AGENT)).toBe(AGENT);
    expect(paneSheetForLine("rule:all", ledger, true, panes)).toBeUndefined();
    expect(paneSheetForLine("rule:m1", ledger, true, panes, AGENT)).toBeUndefined();
    expect(paneSheetForLine("rule:gone", ledger, true, panes, AGENT)).toBeUndefined();
    expect(paneSheetForLine("rule:n1", null, true, panes, AGENT)).toBeUndefined();
    expect(paneSheetForLine("rule:n1", ledger, false, panes, AGENT)).toBeUndefined();
    // Two panes of the same app are one app; Mini's own pages are never a sheet's app.
    expect(paneSheetForLine("rule:n1", ledger, true, [...panes, { appId: NOTES, actions: NOTES_ACTIONS }], AGENT)).toBe(NOTES);
    expect(paneSheetForLine("rule:all", ledger, true, [{ appId: CORE, actions: [] }, { appId: NOTES, actions: NOTES_ACTIONS }], CORE)).toBe(NOTES);
  });
});

describe("opening it over the pane", () => {
  beforeEach(() => { labTouch.value = true; });

  it("opens Trust ledger for Notes at the line, with nothing struck or restored and Settings not opened", async () => {
    act(() => render(h(PaneTouchMount, {}), root));
    let opened = false;
    act(() => { opened = openLedgerLinkInPane(MARK); });
    await flush();
    expect(opened).toBe(true);
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:n1" });
    expect(settingsOpened()).toBeUndefined();
    expect(document.body.textContent).toContain("What you've allowed in Notes");
    const rows = [...document.body.querySelectorAll<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)")].map((r) => r.id);
    expect(rows).toContain("tl-app-tl-line-rule_n1");
    expect(rows).not.toContain("tl-app-tl-line-rule_m1");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("leaves the link to Settings for one pane, an unread or unlisted line, or the lab off", () => {
    layout.value = { mode: 1, items: [pane("a", AGENT)] };
    expect(openLedgerLinkInPane(MARK)).toBe(false);
    layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
    winW.value = 500;
    expect(openLedgerLinkInPane(MARK)).toBe(false);
    winW.value = 1600;
    expect(openLedgerLinkInPane({ ...MARK, line: "rule:m1" })).toBe(false);
    paneTrustLines.value = null;
    expect(openLedgerLinkInPane(MARK)).toBe(false);
    paneTrustLines.value = ledger;
    labTouch.value = false;
    expect(openLedgerLinkInPane(MARK)).toBe(false);
    expect(paneTrustFor.value).toBeNull();
  });

  it("reads nothing while the lab is off", () => {
    labTouch.value = false;
    const read = vi.spyOn(paneTrustLines, "peek");
    const lay = vi.spyOn(layout, "peek");
    expect(openLedgerLinkInPane(MARK)).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(lay).not.toHaveBeenCalled();
  });
});

// The step's mark is in the Agent's frame: its openView of Settings at the line goes through AppFrame.
describe("a step's mark from the Agent's frame", () => {
  let registration: ReturnType<typeof bridge.registerFrame> | undefined;
  afterEach(() => { registration?.unregister(); registration = undefined; vi.unstubAllGlobals(); });

  const mount = async () => {
    Object.assign(window, { __MINI__: { token: "shell-token", hostUrl: "http://localhost" } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    await (await import("../api/client")).bootstrap();
    const { AppFrame } = await import("./AppFrame");
    vi.spyOn(api, "appToken").mockResolvedValue({ token: "app-token" });
    vi.spyOn(api, "started").mockResolvedValue({} as never);
    const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    const win = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => win });
    // The Notes pane's frame, registered by hand like the other panes in routing.ui.test.ts.
    registration = bridge.registerFrame({ itemId: "n", appId: NOTES, hostOrigin: "http://localhost", win: { postMessage: vi.fn() } as unknown as Window, handler: vi.fn() });
    await act(async () => { render(h("div", null, h(AppFrame, { item: layout.value.items[0], app: agentApp }), h(PaneTouchMount, {})), root); });
    const send = async (data: object) => act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: win, origin: "null", data: { mini: 1, type: "openView", ...data } }));
    });
    const restoreFrame = () => { if (original) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", original); };
    return { send, restoreFrame };
  };

  it("opens the pane's sheet with What it can touch on, and Settings as before with it off", async () => {
    labTouch.value = true;
    const { send, restoreFrame } = await mount();
    try {
      await send({ app: "core", view: "settings", params: MARK });
      await flush();
      expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:n1" });
      expect(settingsOpened()).toBeUndefined();
      expect(document.body.textContent).toContain("What you've allowed in Notes");
      // A link that asks for more than one line keeps to Settings.
      await send({ app: "core", view: "settings", params: { section: "agent", row: "trust", areasOf: NOTES } });
      expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", areasOf: NOTES });
      paneTrustFor.value = null;
      layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
      labTouch.value = false;
      await send({ app: "core", view: "settings", params: MARK });
      expect(paneTrustFor.value).toBeNull();
      expect(settingsOpened()?.params).toMatchObject(MARK);
      expect(revoke).not.toHaveBeenCalled();
      expect(restore).not.toHaveBeenCalled();
    } finally {
      act(() => render(null, root));
      restoreFrame();
    }
  });
});
