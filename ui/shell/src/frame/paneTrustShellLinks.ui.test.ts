// @vitest-environment happy-dom
// Round two hundred and seventeen (TRUST-SPEC.md 6.11, "With a split pane open, the ledger opens as a sheet filtered to the
// focused pane's app"): the links to one Trust line that the shell draws itself, not an app's frame, open the ledger's sheet
// over the pane whose app the line reaches, as a step's mark does since round two hundred and fourteen: a refusal's toast, a
// refusal's card on any of Mini's own pages (through the Kind failures fix runner), the Activity page's refusal card and the
// Library's Open beside an app's yes. With the lab off, one pane, the lines not read or a line no pane's app lists, each opens
// Settings › Trust at the line as before. It only opens: nothing is struck, restored or granted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent, InstalledApp, Rule, TrustLine } from "@mini/types";
import { HostError, api } from "../api/client";
import { labPremended, labTouch, resetLabsForTest } from "../state/labs";
import { apps, failToast, focusedId, layout, setLedgerLinkOpener, toasts, winW, wireKindFixes } from "../state/store";
import { CORE, type ViewItem } from "../state/layout";
import { setKindFixRunner } from "../pages/common/kindFailures";
import { humanError } from "../pages/common/errors";
import { ErrorState } from "../pages/common/ui";
import { ActivityPage } from "../pages/activity";
import { LibraryPage } from "../pages/library";
import type { PageProps } from "../pages/common/shell";
import { PaneTouchMount, openLedgerLinkOr, paneTouchFor, paneTrustFor, paneTrustLines, wireLedgerLinks } from "./PaneTouch";
// Loaded up front, so the sheet PaneTouchMount loads lazily is ready when a link opens it.
import "./PaneTrustSheet";

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const NOW = Date.now();
const DAY = 86_400_000;
const NOTES_ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const AGENT_ACTIONS = [{ id: "agent.run.v1", title: "Run", sideEffect: "local" }];
const notesApp = {
  id: NOTES, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x", grants: [], settings: {},
  manifest: { id: NOTES, name: "Notes", version: "1.0.0", publisher: { name: "Mini" }, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: NOTES_ACTIONS, capabilities: [], settings: [] },
} as unknown as InstalledApp;
const agentApp = { id: AGENT, enabled: true, manifest: { id: AGENT, name: "Agent", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: AGENT_ACTIONS } } as unknown as InstalledApp;

const line = (id: string, o: Partial<TrustLine> = {}): TrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "deny", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW - 3 * DAY, expiresAt: null, endsWith: "never", revocable: "now", status: "active", ...o,
} as TrustLine);
// The rule the refusal names, a yes your organisation gave (the Library's Open), and a line for another app.
const RULE: Rule = { id: "r1", actorKind: "agent", actionPattern: "notes.delete.v1", where: "*", decision: "deny", source: "local", createdAt: NOW - 3 * DAY };
const LEDGER = [
  line("rule:r1"),
  line("rule:o1", { source: "org", decision: "allow", kind: "other", action: "notes.create.v1", locked: { orgId: "o1" }, revocable: "admin-only" }),
  line("rule:m1", { action: "mail.send.v1", kind: "send" }),
];
const blocked = (rule = "r1") => new HostError(403, { code: "denied_by_rule", message: "A rule blocks notes.delete.v1.", detail: { rule } } as never);
const pane = (id: string, appId: string, viewId = "main"): ViewItem => ({ id, appId, viewId, slot: "pane" }) as unknown as ViewItem;

let root: HTMLElement;
let saved: { apps: typeof apps.value; layout: typeof layout.value; w: number; focus: string | null };
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  toasts.value = [];
  saved = { apps: apps.peek(), layout: layout.peek(), w: winW.peek(), focus: focusedId.peek() };
  apps.value = [notesApp, agentApp];
  winW.value = 1600;
  layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
  focusedId.value = "a";
  paneTrustLines.value = LEDGER;
  vi.spyOn(api, "rules").mockImplementation(async () => [RULE]);
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines: LEDGER })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  wireLedgerLinks();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paneTouchFor.value = null; paneTrustFor.value = null; paneTrustLines.value = null;
  apps.value = saved.apps; layout.value = saved.layout; winW.value = saved.w; focusedId.value = saved.focus;
  setLedgerLinkOpener(() => false); setKindFixRunner(null);
  toasts.value = [];
  vi.restoreAllMocks(); resetLabsForTest();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(h("div", null, vnode, h(PaneTouchMount, {})), root); }); await flush(); };
const settingsOpened = () => layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");
const last = () => toasts.value[toasts.value.length - 1];
const button = (label: string, scope: ParentNode = document) => {
  const b = [...scope.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label || x.getAttribute("aria-label") === label);
  if (!b) throw new Error(`missing button ${label}`);
  return b;
};
const sheetRows = () => [...document.body.querySelectorAll<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)")].map((r) => r.id);
const nothingChanged = () => { expect(revoke).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); };

describe("openLedgerLinkOr", () => {
  it("opens the pane's sheet at the line, and otherwise hands the link to Settings", async () => {
    labTouch.value = true;
    const toSettings = vi.fn();
    await mount(null);
    act(() => openLedgerLinkOr({ section: "agent", row: "trust", line: "rule:r1" }, toSettings));
    await flush();
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:r1" });
    expect(toSettings).not.toHaveBeenCalled();
    expect(sheetRows()).toContain("tl-app-tl-line-rule_r1");
    expect(sheetRows()).not.toContain("tl-app-tl-line-rule_m1");
    paneTrustFor.value = null;
    // A line no pane's app lists, a link to the whole ledger or to another row: Settings, as before.
    openLedgerLinkOr({ section: "agent", row: "trust", line: "rule:m1" }, toSettings);
    openLedgerLinkOr({ section: "agent", row: "trust" }, toSettings);
    openLedgerLinkOr({ section: "agent", row: "agent-mode" }, toSettings);
    expect(toSettings).toHaveBeenCalledTimes(3);
    expect(paneTrustFor.value).toBeNull();
    nothingChanged();
  });

  it("reads nothing while What it can touch is off", () => {
    const read = vi.spyOn(paneTrustLines, "peek");
    const toSettings = vi.fn();
    openLedgerLinkOr({ section: "agent", row: "trust", line: "rule:r1" }, toSettings);
    expect(toSettings).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    expect(paneTrustFor.value).toBeNull();
  });
});

describe("a refusal's toast", () => {
  beforeEach(() => { labPremended.value = true; });

  it("Open the rule opens Trust ledger for Notes at the rule, not Settings", async () => {
    labTouch.value = true;
    await mount(null);
    failToast(blocked());
    expect(last().action).toBe("Open the rule");
    act(() => { last().onAction?.(); });
    await flush();
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:r1" });
    expect(settingsOpened()).toBeUndefined();
    expect(document.body.textContent).toContain("What you've allowed in Notes");
    nothingChanged();
  });

  it("opens Settings at the line with the lab off, one pane or the lines not read", () => {
    const cases: (() => void)[] = [
      () => { labTouch.value = false; },
      () => { labTouch.value = true; layout.value = { mode: 1, items: [pane("a", AGENT)] }; },
      () => { labTouch.value = true; paneTrustLines.value = null; },
    ];
    for (const set of cases) {
      layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
      paneTrustLines.value = LEDGER;
      set();
      failToast(blocked());
      act(() => { last().onAction?.(); });
      expect(paneTrustFor.value).toBeNull();
      expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r1" });
    }
    nothingChanged();
  });

  it("opens Settings while the frame has not handed over the pane's sheet", () => {
    labTouch.value = true;
    setLedgerLinkOpener(() => false);
    failToast(blocked());
    act(() => { last().onAction?.(); });
    expect(paneTrustFor.value).toBeNull();
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r1" });
  });
});

describe("a refusal's card on Mini's own pages", () => {
  beforeEach(() => { labPremended.value = true; wireKindFixes(); });

  it("Open the rule opens the pane's sheet at the rule, and Settings with the lab off", async () => {
    labTouch.value = true;
    await mount(h(ErrorState, { error: humanError(blocked()), cause: blocked(), title: "Delete “Q3 plan” wasn’t allowed" }));
    act(() => { button("Open the rule", root).click(); });
    await flush();
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:r1" });
    expect(settingsOpened()).toBeUndefined();
    paneTrustFor.value = null;
    labTouch.value = false;
    await mount(h(ErrorState, { error: humanError(blocked()), cause: blocked(), title: "Delete “Q3 plan” wasn’t allowed" }));
    act(() => { button("Open the rule", root).click(); });
    expect(paneTrustFor.value).toBeNull();
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r1" });
    nothingChanged();
  });
});

describe("the Activity page's refusal card", () => {
  const ev: ActivityEvent = {
    id: "e1", at: NOW, actor: { kind: "agent", runId: "run_abcdef123456" } as never, appId: NOTES, kind: "action.denied", action: "notes.delete.v1",
    summary: "Blocked: Delete note", result: "denied",
    detail: { invocation: "i1", error: { code: "denied_by_rule", message: "A rule blocks notes.delete.v1.", detail: { rule: "r1" } } },
  } as ActivityEvent;
  const page = async () => {
    vi.spyOn(api, "activity").mockResolvedValue([ev] as never);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
    const navigate = vi.fn();
    await mount(h(ActivityPage, { navigate, openApp: () => {}, toast: () => {}, params: { id: "e1" } } as unknown as PageProps));
    act(() => { button("Open the rule", root.querySelector("[data-denial]") ?? root).click(); });
    await flush();
    return navigate;
  };
  beforeEach(() => { labPremended.value = true; layout.value = { mode: 2, items: [pane("v", CORE, "activity"), pane("n", NOTES)] }; focusedId.value = "v"; });

  it("opens Trust ledger for Notes over the pane beside it at the rule", async () => {
    labTouch.value = true;
    const navigate = await page();
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:r1" });
    expect(navigate).not.toHaveBeenCalled();
    expect(sheetRows()).toContain("tl-app-tl-line-rule_r1");
    nothingChanged();
  });

  it("opens Settings at the rule as before with the lab off", async () => {
    const navigate = await page();
    expect(paneTrustFor.value).toBeNull();
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "trust", line: "rule:r1" });
  });
});

describe("the Library's Open beside an app's yes", () => {
  const page = async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    vi.spyOn(api, "app").mockResolvedValue(notesApp as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    const navigate = vi.fn();
    await mount(h(LibraryPage, { navigate, openApp: vi.fn(), toast: vi.fn(), params: { appId: NOTES } } as unknown as PageProps));
    act(() => { button("Open Agent's permission in What you've allowed", root).click(); });
    await flush();
    return navigate;
  };
  beforeEach(() => { labTouch.value = true; layout.value = { mode: 2, items: [pane("l", CORE, "library"), pane("n", NOTES)] }; focusedId.value = "l"; });

  it("opens Trust ledger for Notes over the Notes pane at that yes", async () => {
    const navigate = await page();
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:o1" });
    expect(navigate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("What you've allowed in Notes");
    nothingChanged();
  });

  it("opens Settings at the yes as before with no Notes pane beside it", async () => {
    layout.value = { mode: 2, items: [pane("l", CORE, "library"), pane("a", AGENT)] };
    const navigate = await page();
    expect(paneTrustFor.value).toBeNull();
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "trust", line: "rule:o1" });
  });
});
