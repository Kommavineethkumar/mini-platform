// @vitest-environment happy-dom
// Round two hundred and ninety-eight: Trust ledger for Notes over a pane keeps every line it showed when `trust.changed` arrives.
// The sheet is the Trust ledger narrowed to one app (`forApp`), so it reads as the ledger does: every line at once, no paging, and
// `trust.changed` reads them all again (and the rules). With 300 of Notes' lines, filled after the first paint, a line added for
// Notes, one for another app, one struck elsewhere and one renewed keep every row shown, each once; only changed rows are drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { invalidateLoadCache } from "../pages/common/hooks";
import { RowMenu } from "../pages/settings/SettingsUi";
import { forgetLedgerPicks } from "../pages/settings/trustPick";
import { resetLabsForTest } from "../state/labs";
import { apps, rulesTick } from "../state/store";
import { PaneTrustSheet } from "./PaneTrustSheet";

const APP = "dev.mini.notes";
const DAY = 86_400_000;
const N = 300;
const ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const manifest = { id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS };

let root: HTMLElement;
let savedApps: typeof apps.value;
let lines: HostTrustLine[] = [];
let reads = 0;
let menusDrawn = 0;
const before = options.diffed;

/** Line `i`: a yes for one of Notes' actions (or `action`), each ending a day after the one before. */
const line = (i: number, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: `rule:n${i}`, ref: { store: "rule", id: `n${i}` }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" },
  kind: "edit", action: ACTIONS[i % 2].id, where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
  givenAt: Date.now() - 3 * DAY, expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  resetLabsForTest();
  forgetLedgerPicks();
  invalidateLoadCache();
  savedApps = apps.peek();
  apps.value = [{ id: APP, manifest } as never];
  lines = Array.from({ length: N }, (_, i) => line(i));
  reads = 0; menusDrawn = 0;
  options.diffed = (v: VNode) => { if (v.type === RowMenu) menusDrawn++; before?.(v); };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "rules").mockImplementation(async () => []);
  vi.spyOn(api, "trust").mockImplementation((async () => { reads++; return { lines: structuredClone(lines) }; }) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  options.diffed = before;
  act(() => render(null, root)); root.remove();
  apps.value = savedApps;
  vi.restoreAllMocks(); resetLabsForTest(); forgetLedgerPicks(); invalidateLoadCache();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const ids = () => [...document.body.querySelectorAll<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)")].map((r) => r.id);
const changed = async () => {
  const n = reads;
  act(() => { rulesTick.value++; });
  await until(() => reads > n);
  await flush(); await flush();
};
const keptAll = (was: string[]) => {
  const now = ids();
  expect(new Set(now).size).toBe(now.length);
  expect(was.filter((id) => !now.includes(id))).toEqual([]);
};

describe("Trust ledger for Notes over a pane, with a live change after every row is drawn", () => {
  it("keeps every line it showed, each once, and draws again only the rows that changed", async () => {
    act(() => { render(h(PaneTrustSheet, { appId: APP, onClose: () => {} }), root); });
    await until(() => ids().length === N);
    const shown = ids();

    // A line for Notes added elsewhere: one row more, drawn alone.
    lines = [...lines, line(1000, { expiresAt: Date.now() + 40.5 * DAY })];
    menusDrawn = 0;
    await changed();
    await until(() => ids().length === N + 1);
    keptAll(shown);
    expect(menusDrawn).toBe(1);

    // A line for another app: not Notes', so nothing here changes or is drawn.
    lines = [...lines, line(1001, { action: "mail.send.v1", kind: "send" })];
    menusDrawn = 0;
    await changed();
    expect(ids()).toHaveLength(N + 1);
    keptAll(shown);
    expect(menusDrawn).toBe(0);

    // A line far down struck elsewhere stays, struck with Restore; one renewed moves; nothing lost or doubled.
    lines = lines.map((l) => (l.id === "rule:n290" ? { ...l, status: "revoked", revokedAt: Date.now() } : l.id === "rule:n4" ? { ...l, expiresAt: Date.now() + 400 * DAY } : l));
    menusDrawn = 0;
    await changed();
    await until(() => document.getElementById("tl-app-tl-line-rule_n290")?.querySelector("button.tl-restore") != null);
    expect(ids()).toHaveLength(N + 1);
    keptAll(shown);
    expect(menusDrawn).toBeLessThanOrEqual(2);
  });
});
