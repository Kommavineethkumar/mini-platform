// @vitest-environment happy-dom
// Round two hundred and fifty-three: when a later read of the Trust ledger fails while the lines it read before are on screen
// (TRUST-SPEC.md 6.11, Error: "The standard ErrorState with retry"), the ledger no longer keeps them quietly. The same card and
// Try again show, the lines stay with their buttons, the summary line says they are as Mini last read them and when, and nothing
// that waits for the lines is settled against them. A read that works says so; nothing is struck, restored or widened by it.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { rulesTick } from "../../state";
import { invalidateLoadCache } from "../common/hooks";
import { clock } from "../common/format";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import type { LedgerApp } from "./trustForApp";
import { GONE_LINE, LOADED_AGAIN, LOAD_FAILED_TITLE, STILL_FAILING, ledgerRowId } from "./trustLogic";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }] };
let root: HTMLElement;
let answers: (() => Promise<{ lines: HostTrustLine[] } | null>)[] = [];
let trust: MockInstance<typeof api.trust>;
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const fail = () => Promise.reject(Object.assign(new Error("The host could not read the ledger."), { status: 500 }));
const ok = (lines: HostTrustLine[]) => () => Promise.resolve({ lines });
const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const HOST_LINES = [
  line("rule:r1"),
  line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "notes.*", expiresAt: Date.now() + 5 * DAY }),
];
const struck = (l: HostTrustLine): HostTrustLine => ({ ...l, status: "revoked", revokedAt: Date.now() });

beforeEach(() => {
  invalidateLoadCache();
  forgetLedgerPicks();
  answers = [];
  trust = vi.spyOn(api, "trust").mockImplementation((() => (answers.shift() ?? fail)()) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async () => ({})); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); invalidateLoadCache();
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const props = (o: { forApp?: LedgerApp; focusLine?: string } = {}) =>
  ({ rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp: o.forApp, focusLine: o.focusLine });
const mount = async (o: { forApp?: LedgerApp; focusLine?: string } = {}) => {
  act(() => { render(h(TrustLedger, props(o)), root); });
  await flush(); await flush();
};
/** The host says the ledger changed (`trust.changed` bumps `rulesTick`), and the ledger reads its lines again. */
const readAgain = async () => { await act(async () => { rulesTick.value++; }); await flush(); await flush(); };
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const card = () => root.querySelector<HTMLElement>(".tl-load-failed");
const retry = () => must([...must(card()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Try again"));
const summaryLine = () => root.querySelector(".tl-summary")?.textContent ?? "";
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const rowOf = (id: string) => must(document.getElementById(ledgerRowId(id)));
const exportButton = () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Export this list"));
const pressRetry = async () => { const b = retry(); b.focus(); act(() => { b.click(); }); await flush(); await flush(); await flush(); };

describe("the Trust ledger when a later read fails", () => {
  it("shows the card over the lines it read before, says when they were read, and keeps every button", async () => {
    answers.push(ok(HOST_LINES));
    const before = Date.now();
    await mount();
    expect(card()).toBeNull();
    await readAgain();
    expect(trust).toHaveBeenCalledTimes(2);
    const c = must(card());
    expect(c.textContent).toContain(LOAD_FAILED_TITLE);
    expect(c.textContent).toContain("The host could not read the ledger.");
    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(rows()).toHaveLength(2);
    expect(rowOf("rule:r1").querySelector(".tl-strike")).not.toBeNull();
    expect(summaryLine()).toBe(`Until the list loads again, the 2 permissions are shown as Mini last read them at ${clock(before)}. A change since then may not show yet.`);
    expect(exportButton().disabled).toBe(true);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("reads again on Try again and, once it works, shows the lines as they are now with the keyboard on the first row", async () => {
    answers.push(ok(HOST_LINES));
    await mount();
    await readAgain();
    answers.push(ok([struck(HOST_LINES[0]), HOST_LINES[1]]));
    await pressRetry();
    expect(trust).toHaveBeenCalledTimes(3);
    expect(card()).toBeNull();
    expect(rowOf("rule:r1").querySelector(".tl-restore")).not.toBeNull();
    expect(document.activeElement).toBe(rows()[0]);
    // What changed while it could not be read is not said as made elsewhere: the status line says it loaded again.
    expect(said()).toBe(LOADED_AGAIN);
    expect(summaryLine()).not.toContain("Until the list loads");
    expect(exportButton().disabled).toBe(false);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("keeps the card, the lines and the keyboard on Try again when it fails again", async () => {
    answers.push(ok(HOST_LINES));
    await mount();
    await readAgain();
    await pressRetry();
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(retry());
    expect(said()).toBe(STILL_FAILING);
    expect(rows()).toHaveLength(2);
  });

  it("after a strike whose read again fails, says the strike, shows the card, and the row's Restore once a read works", async () => {
    answers.push(ok(HOST_LINES));
    await mount();
    const strike = must(rowOf("rule:r1").querySelector<HTMLButtonElement>(".tl-strike"));
    strike.focus();
    await act(async () => { strike.click(); });
    await flush(); await flush();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(said()).toContain("Removed:");
    expect(card()).not.toBeNull();
    expect(summaryLine()).toContain("A change since then may not show yet.");
    // A read that works by itself (the window focused again) ends the card; the keyboard is left where it was.
    const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
    box.focus();
    answers.push(ok([struck(HOST_LINES[0]), HOST_LINES[1]]));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await flush(); await flush();
    expect(card()).toBeNull();
    expect(rowOf("rule:r1").querySelector(".tl-restore")).not.toBeNull();
    expect(document.activeElement).toBe(box);
    expect(said()).toBe(LOADED_AGAIN);
    expect(said()).not.toContain("elsewhere");
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(restore).not.toHaveBeenCalled();
  });

  it("never says the ledger holds no lasting yes now when the last read found none", async () => {
    answers.push(ok([]));
    await mount();
    expect(root.textContent).toContain("Nothing yet");
    await readAgain();
    expect(card()).not.toBeNull();
    expect(root.textContent).not.toContain("Nothing yet");
    expect(root.querySelector(".tl-mode")).toBeNull();
    expect(summaryLine()).toMatch(/^Until the list loads again, it is shown as Mini last read it at .+, when it held no permission\. A change since then may not show yet\.$/);
  });

  it("does not say a linked line is gone while a later read fails, and opens it once a read works", async () => {
    answers.push(ok([HOST_LINES[0]]));
    await mount();
    await readAgain();
    act(() => { render(h(TrustLedger, props({ focusLine: "req:t1" })), root); });
    await flush(); await flush();
    expect(said()).not.toBe(GONE_LINE);
    answers.push(ok(HOST_LINES));
    await pressRetry();
    await flush();
    expect(document.activeElement?.id).toBe(ledgerRowId("req:t1"));
    expect(said()).not.toBe(GONE_LINE);
  });

  it("shows the card in a pane's sheet too, over the app's own lines", async () => {
    answers.push(ok(HOST_LINES));
    await mount({ forApp: NOTES });
    await readAgain();
    expect(must(card()).textContent).toContain(LOAD_FAILED_TITLE);
    expect(rows()).toHaveLength(2);
    expect(rows()[0].id.startsWith("tl-app-")).toBe(true);
    expect(summaryLine()).toContain("Until the list loads again, the 2 permissions are shown as Mini last read them");
    answers.push(ok(HOST_LINES));
    await pressRetry();
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(rows()[0]);
  });

  // Round two hundred and sixty-eight: on an older host the lines are built from the rules, so a later read of the rules that
  // failed (`rulesFailed`, as Settings and a pane's sheet pass it) leaves them old the same way; Try again reads the rules again.
  it("says the lines are as last read when a later read of the rules fails on an older host", async () => {
    answers.push(() => Promise.resolve(null), () => Promise.resolve(null));
    const rules = [{ id: "r1", actorKind: "agent" as const, actionPattern: "notes.create.v1", where: "*", decision: "allow" as const, source: "local" as const, createdAt: Date.now() - DAY }];
    const retryRules = vi.fn(async () => {});
    act(() => { render(h(TrustLedger, { ...props(), rules }), root); });
    await flush(); await flush();
    expect(card()).toBeNull();
    act(() => { render(h(TrustLedger, { ...props(), rules, rulesFailed: { error: "The host could not read the rules.", retry: retryRules } }), root); });
    await flush();
    expect(must(card()).textContent).toContain("The host could not read the rules.");
    expect(rows()).toHaveLength(1);
    expect(summaryLine()).toContain("Until the list loads again, the 1 permission is shown as Mini last read it at ");
    await pressRetry();
    expect(retryRules).toHaveBeenCalledTimes(1);
    act(() => { render(h(TrustLedger, { ...props(), rules: [...rules] }), root); });
    await flush();
    expect(card()).toBeNull();
    expect(said()).toBe(LOADED_AGAIN);
  });

  it("is unchanged for an older host without the read model", async () => {
    answers.push(() => Promise.resolve(null));
    await mount();
    await readAgain();
    expect(card()).toBeNull();
    expect(summaryLine()).not.toContain("Until the list loads");
  });
});
