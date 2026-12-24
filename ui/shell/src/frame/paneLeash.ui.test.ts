// @vitest-environment happy-dom
// The leash glyph in a pane header (TRUST-SPEC.md 6.12, row 9c): it shows the app's leash level and end only for a line the
// earned leash touched, and a press opens that line in the Trust ledger (Settings, Agent and access, `line`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine } from "@mini/types";
import { api } from "../api/client";
import { apps, layout, titles } from "../state/store";
import { CORE } from "../state/layout";
import { leashOpensSheet, stopPaneLeash } from "./PaneLeash";
import { PaneTouchMount, paneTrustFor } from "./PaneTouch";
// Loaded up front, so the sheet PaneTouchMount loads lazily is ready when the beads are pressed.
import "./PaneTrustSheet";
import { labTouch, resetLabsForTest } from "../state/labs";
import { PaneHeader } from "./Panes";

const DAY = 86_400_000;
const root = document.createElement("div");
document.body.appendChild(root);
const item = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as const;
let lines: TrustLine[] = [];
const widened = (o: Partial<TrustLine> = {}): TrustLine => ({
  id: "rule:r2", ref: { store: "rule", id: "r2" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 12 * DAY, revocable: "now", status: "active",
  leash: { level: 2, since: Date.now() - DAY, endsAt: Date.now() + 12 * DAY, uses: 3, rewinds: 0, forgiven: 0, cleanStreak: 3, max: 3, because: "You widened this." }, ...o,
});
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  apps.value = [{ id: item.appId, manifest: { name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane"] }], actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] } } as never];
});
afterEach(() => { act(() => render(null, root)); stopPaneLeash(); apps.value = []; titles.value = {}; vi.restoreAllMocks(); });

it("shows nothing when no line of the app was touched by the leash", async () => {
  lines = [widened({ leash: { level: 1, since: Date.now() - DAY, endsAt: null, uses: 0, rewinds: 0, forgiven: 0, cleanStreak: 0, max: 3 }, expiresAt: null })];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  expect(api.trust).toHaveBeenCalledWith({ includeBlocks: true });
  expect(root.querySelector(".pl-glyph")).toBeNull();
  expect(root.querySelector(".phead")!.textContent).toBe("Notes");
});

it("shows the level and end, and a press opens the line in the ledger", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  const glyph = root.querySelector<HTMLButtonElement>(".pl-glyph")!;
  expect(glyph).not.toBeNull();
  expect(glyph.dataset.level).toBe("2");
  expect(glyph.getAttribute("aria-label")).toMatch(/^More room for the Agent: Asks once per task\. Ends .+\. Open it in What you've allowed$/);
  expect(glyph.querySelectorAll(".lp-beads i.on")).toHaveLength(2);
  expect(glyph.querySelector(".pl-end")!.textContent).toMatch(/^Ends /);
  act(() => glyph.click());
  const opened = layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");
  expect(opened?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r2" });
});

it("goes away when the line is struck and the lines are read again", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).not.toBeNull();
  lines = [widened({ status: "revoked" })];
  const { rulesTick } = await import("../state/store");
  act(() => { rulesTick.value++; });
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
});

it("is never shown on a core page or in the band's breadcrumb", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item, band: true }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
  act(() => render(h(PaneHeader, { item: { id: "s1", appId: CORE, viewId: "settings", slot: "pane" } }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
});

// Round two hundred and two: the glyph is drawn only in a pane's header, so with What it can touch on it opens the pane's own
// Trust ledger sheet at its line (TRUST-SPEC.md 6.11), over the pane; with the switch off it still opens Settings › Trust.
describe("the leash beads open the pane's Trust ledger sheet", () => {
  const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const settingsOpened = () => layout.value.items.some((i) => i.appId === CORE && i.viewId === "settings" && (i.params as { line?: string } | undefined)?.line === "rule:r9");
  const sheetRoot = document.createElement("div");
  document.body.appendChild(sheetRoot);
  let revoke: ReturnType<typeof vi.fn>;
  let restore: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
    vi.spyOn(api, "rules").mockImplementation(async () => []);
    vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
    vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
    revoke = vi.fn(); restore = vi.fn();
    vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
    vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  });
  afterEach(() => { act(() => render(null, sheetRoot)); paneTrustFor.value = null; resetLabsForTest(); });

  it("opens the sheet for Notes at the line, shown, opened and focused, with nothing struck and Settings left alone", async () => {
    labTouch.value = true;
    lines = [widened({ id: "rule:r9", ref: { store: "rule", id: "r9" } }), widened({ id: "rule:m1", ref: { store: "rule", id: "m1" }, action: "mail.send.v1", leash: undefined })];
    act(() => render(h(PaneHeader, { item }), root));
    act(() => render(h(PaneTouchMount, {}), sheetRoot));
    await flush();
    const glyph = must(root.querySelector<HTMLButtonElement>(".pl-glyph"));
    expect(glyph.getAttribute("aria-label")).toMatch(/^More room for the Agent: Asks once per task\. Ends .+\. Open it in What you've allowed in Notes$/);
    act(() => glyph.click());
    expect(paneTrustFor.value).toEqual({ appId: item.appId, line: "rule:r9" });
    expect(settingsOpened()).toBe(false);
    await settle(); await settle();
    const sheet = must(document.body.querySelector<HTMLElement>("[data-testid=pane-trust]"));
    expect(document.body.textContent).toContain("What you've allowed in Notes");
    expect([...sheet.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.id)).toEqual(["tl-app-tl-line-rule_r9"]);
    const row = must(sheet.querySelector<HTMLElement>("#tl-app-tl-line-rule_r9"));
    expect(row.classList.contains("lit")).toBe(true);
    expect(row.querySelector(".tl-details")).not.toBeNull();
    expect(document.activeElement).toBe(row);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("still opens Settings › Trust at the line with What it can touch off", async () => {
    lines = [widened({ id: "rule:r9", ref: { store: "rule", id: "r9" } })];
    act(() => render(h(PaneHeader, { item }), root));
    await flush();
    const glyph = must(root.querySelector<HTMLButtonElement>(".pl-glyph"));
    expect(glyph.getAttribute("aria-label")).toMatch(/Open it in What you've allowed$/);
    act(() => glyph.click());
    expect(paneTrustFor.value).toBeNull();
    expect(settingsOpened()).toBe(true);
  });

  it("opens the sheet only for a line the sheet lists for the app", () => {
    const actions = [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }];
    const at = [widened({ id: "rule:a" }), widened({ id: "rule:b", action: "notes.delete.v?" }), widened({ id: "rule:c", action: "notes.delete.v1" })];
    expect(leashOpensSheet(at, "rule:a", item.appId, actions, true)).toBe(true);
    expect(leashOpensSheet(at, "rule:c", item.appId, actions, true)).toBe(true);
    expect(leashOpensSheet(at, "rule:a", item.appId, actions, false)).toBe(false);
    // A pattern the header reads but the sheet would not list (it would only say the line is gone), and a line not read.
    expect(leashOpensSheet(at, "rule:b", item.appId, actions, true)).toBe(false);
    expect(leashOpensSheet(at, "rule:zz", item.appId, actions, true)).toBe(false);
  });
});
