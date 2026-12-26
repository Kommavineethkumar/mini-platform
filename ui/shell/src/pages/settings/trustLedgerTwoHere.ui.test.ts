// @vitest-environment happy-dom
// Round two hundred and seventy-one: two Trust ledgers open in the same window (Settings › Trust, and a pane's sheet for Notes
// over it) share the person's own presses. A strike in one is said there in its own words, and the other, reading its lines
// again on the host's word, says nothing more, rather than Struck elsewhere; a change made by neither is still said in both.
// A ledger that closes right after its press hands that press on; once every ledger is closed, nothing is kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { rulesTick } from "../../state";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { forgetLedgerPicks } from "./trustPick";
import { openLedgersForTest } from "./trustOwnPresses";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
const NOTES_LINE = "Let the agent do anything in Notes.";
let settings: HTMLElement;
let sheet: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const struck = (l: HostTrustLine): HostTrustLine => ({ ...l, status: "revoked", revokedAt: Date.now() });
const restored = (l: HostTrustLine): HostTrustLine => ({ ...l, status: "active", revokedAt: undefined });

beforeEach(() => {
  forgetLedgerPicks();
  lines = [line("rule:n1", { expiresAt: Date.now() + 9 * DAY }), line("rule:m1", { action: "mail.*", expiresAt: Date.now() + 12 * DAY })];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async (id: string) => { lines = lines.map((l) => (l.id === id ? struck(l) : l)); return {}; });
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(vi.fn() as never);
  settings = document.createElement("div"); document.body.appendChild(settings);
  sheet = document.createElement("div"); document.body.appendChild(sheet);
});
afterEach(() => {
  act(() => { render(null, sheet); render(null, settings); });
  settings.remove(); sheet.remove();
  vi.restoreAllMocks(); forgetLedgerPicks();
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = async () => { await flush(); await flush(); };
const open = async (root: HTMLElement, forApp?: LedgerApp) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp }), root); });
  await settle();
};
const close = (root: HTMLElement) => act(() => { render(null, root); });
/** The host's word that the ledger changed (`trust.changed` bumps `rulesTick`): every open ledger reads its lines again. */
const hostSaysChanged = async (next = lines) => { lines = next; await act(async () => { rulesTick.value++; }); await settle(); };
const must = <T,>(el: T | null | undefined, what: string): T => { if (!el) throw new Error(`expected ${what}`); return el; };
const rowIn = (root: HTMLElement, id: string) => must(root.querySelector<HTMLElement>(`li.tl-row[id$="tl-line-${id}"]`), `the row ${id}`);
const said = (root: HTMLElement) => root.querySelector('[role="status"].tl-said')?.textContent ?? "";

describe("two Trust ledgers open in the same window", () => {
  it("says a strike in the sheet only in the sheet: Settings behind it shows it struck and says nothing", async () => {
    await open(settings);
    await open(sheet, NOTES);
    expect(openLedgersForTest()).toBe(2);
    await act(async () => { must(rowIn(sheet, "rule_n1").querySelector<HTMLButtonElement>(".tl-strike"), "Remove").click(); });
    await settle();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(said(sheet)).toBe(`Removed: ${NOTES_LINE} It will ask next time.`);
    await hostSaysChanged();
    expect(said(settings)).toBe("");
    expect(said(settings)).not.toContain("elsewhere");
    expect(rowIn(settings, "rule_n1").querySelector(".tl-restore")).toBeTruthy();
    expect(rowIn(settings, "rule_n1").querySelector(".tl-strike")).toBeNull();
    expect(said(sheet)).toBe(`Removed: ${NOTES_LINE} It will ask next time.`);
  });

  it("says a strike in Settings only in Settings, the sheet over it silent", async () => {
    await open(settings);
    await open(sheet, NOTES);
    await act(async () => { must(rowIn(settings, "rule_n1").querySelector<HTMLButtonElement>(".tl-strike"), "Remove").click(); });
    await settle();
    await hostSaysChanged();
    expect(said(settings)).toBe(`Removed: ${NOTES_LINE} It will ask next time.`);
    expect(said(sheet)).toBe("");
    expect(rowIn(sheet, "rule_n1").querySelector(".tl-restore")).toBeTruthy();
  });

  it("still says a change made by neither in both, and the other line's change beside a press in one", async () => {
    await open(settings);
    await open(sheet, NOTES);
    await hostSaysChanged(lines.map((l) => (l.id === "rule:n1" ? struck(l) : l)));
    expect(said(settings)).toBe(`Removed elsewhere: ${NOTES_LINE}`);
    expect(said(sheet)).toBe(`Removed elsewhere: ${NOTES_LINE}`);
    // A press on one line leaves another line's change, made by neither, said as elsewhere.
    await act(async () => { must(rowIn(sheet, "rule_n1").querySelector<HTMLButtonElement>(".tl-restore"), "Restore").click(); });
    await settle();
    await hostSaysChanged(lines.map((l) => (l.id === "rule:n1" ? restored(l) : l.id === "rule:m1" ? struck(l) : l)));
    expect(said(settings)).toBe("Removed elsewhere: Let the agent do anything in Mail.");
  });

  it("keeps the press of a sheet closed before Settings reads again, and keeps nothing once every ledger is closed", async () => {
    await open(settings);
    await open(sheet, NOTES);
    await act(async () => { must(rowIn(sheet, "rule_n1").querySelector<HTMLButtonElement>(".tl-strike"), "Remove").click(); });
    await settle();
    close(sheet);
    expect(openLedgersForTest()).toBe(1);
    await hostSaysChanged();
    expect(said(settings)).toBe("");
    close(settings);
    expect(openLedgersForTest()).toBe(0);
    // Opened again with every ledger shut, the same line put back by someone else is said as made elsewhere.
    await open(settings);
    await hostSaysChanged(lines.map((l) => (l.id === "rule:n1" ? restored(l) : l)));
    expect(said(settings)).toBe(`Restored elsewhere: ${NOTES_LINE}`);
  });
});
