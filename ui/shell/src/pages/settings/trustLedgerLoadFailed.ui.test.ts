// @vitest-environment happy-dom
// Round two hundred and fifty: when the first read of the Trust ledger fails (TRUST-SPEC.md 6.11, Error: "The standard
// ErrorState with retry"), the ledger says so with the standard card and its Try again, keeps the lines built from the rules on
// screen and says they are only those, never says there are no lasting yeses, and lands the keyboard on the list once a read
// works. An older host (404, read as `null`) is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine, Rule } from "@mini/types";
import { api } from "../../api/client";
import { invalidateLoadCache } from "../common/hooks";
import { labPremended } from "../../state/labSignals";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import type { LedgerApp } from "./trustForApp";
import { GONE_LINE, LOADED_AFTER_FAILING, LOAD_FAILED_SAFE, LOAD_FAILED_TITLE, STILL_FAILING, ledgerRowId } from "./trustLogic";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }] };
let root: HTMLElement;
let answers: (() => Promise<{ lines: HostTrustLine[] } | null>)[] = [];
let trust: MockInstance<typeof api.trust>;
let revoke: ReturnType<typeof vi.fn>;
let deleteRule: ReturnType<typeof vi.fn>;

const fail = () => Promise.reject(Object.assign(new Error("The host could not read the ledger."), { status: 500 }));
const ok = (lines: HostTrustLine[]) => () => Promise.resolve({ lines });
const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.create.v1", where: "*", decision: "allow", source: "local", createdAt: Date.now() - DAY, ...o });
const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const HOST_LINES = [
  line("rule:r1"),
  line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "notes.*", expiresAt: Date.now() + 5 * DAY }),
];

beforeEach(() => {
  invalidateLoadCache();
  forgetLedgerPicks();
  answers = [];
  trust = vi.spyOn(api, "trust").mockImplementation((() => (answers.shift() ?? fail)()) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); deleteRule = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "deleteRule").mockImplementation(deleteRule as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); invalidateLoadCache(); labPremended.value = false;
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (o: { rules?: Rule[]; forApp?: LedgerApp; focusLine?: string } = {}) => {
  act(() => { render(h(TrustLedger, { rules: o.rules ?? [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp: o.forApp, focusLine: o.focusLine }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const card = () => root.querySelector<HTMLElement>(".tl-load-failed");
const retry = () => must([...must(card()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Try again"));
const summaryLine = () => root.querySelector(".tl-summary")?.textContent ?? "";
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const exportButton = () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Export this list"));
const pressRetry = async () => { const b = retry(); b.focus(); act(() => { b.click(); }); await flush(); await flush(); await flush(); };
const nothingChanged = () => { expect(revoke).not.toHaveBeenCalled(); expect(deleteRule).not.toHaveBeenCalled(); };

describe("the Trust ledger when its first read fails", () => {
  it("says so with the standard card and keeps the lines built from the rules, said to be only those", async () => {
    await mount({ rules: [rule()] });
    const c = must(card());
    expect(c.textContent).toContain(LOAD_FAILED_TITLE);
    expect(c.textContent).toContain("The host could not read the ledger.");
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect(retry()).toBeTruthy();
    expect(rows()).toHaveLength(1);
    expect(summaryLine()).toBe("Until the list loads, only the 1 permission from your rules is shown.");
    // The error is said once, by the card, not again under the list.
    expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(exportButton().disabled).toBe(true);
    expect(root.textContent).not.toContain("Add a permission");
    nothingChanged();
  });

  it("never says there are no lasting permissions when the rules hold none", async () => {
    await mount();
    expect(card()).not.toBeNull();
    expect(root.textContent).not.toContain("Nothing yet");
    expect(root.querySelector(".tl-mode")).toBeNull();
    expect(summaryLine()).toBe("Until the list loads, only your rules can be read, and they hold no permission.");
    act(() => { must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === "Blocked")).click(); });
    expect(root.textContent).not.toContain("Nothing is blocked.");
    expect(summaryLine()).toBe("Until the list loads, only your rules can be read, and they hold no blocked action.");
  });

  it("reads again on Try again and, once it works, shows every line with the keyboard on the first row", async () => {
    await mount({ rules: [rule()] });
    answers.push(ok(HOST_LINES));
    await pressRetry();
    expect(trust).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(rows()[0]);
    expect(said()).toBe(LOADED_AFTER_FAILING);
    // The task's yes was there all along: it is not said as added elsewhere.
    expect(said()).not.toContain("elsewhere");
    expect(summaryLine()).not.toContain("Until the list loads");
    expect(exportButton().disabled).toBe(false);
    nothingChanged();
  });

  it("keeps the card and the keyboard on Try again when it fails again, and says so", async () => {
    await mount({ rules: [rule()] });
    await pressRetry();
    expect(trust).toHaveBeenCalledTimes(2);
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(retry());
    expect(said()).toBe(STILL_FAILING);
    expect(rows()).toHaveLength(1);
    nothingChanged();
  });

  it("lands on the empty list's own button when a read that works finds no line", async () => {
    await mount();
    answers.push(ok([]));
    await pressRetry();
    expect(card()).toBeNull();
    expect(root.textContent).toContain("Nothing yet");
    expect(document.activeElement).toBe(root.querySelector("button.tl-mode"));
  });

  it("leaves the keyboard where it was when a read works without the card holding it", async () => {
    await mount({ rules: [rule()] });
    const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
    box.focus();
    answers.push(ok(HOST_LINES));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await flush(); await flush();
    expect(trust).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(box);
    expect(said()).toBe(LOADED_AFTER_FAILING);
  });

  it("does not say a linked line is gone while the ledger cannot be read, and opens it once it can", async () => {
    await mount({ rules: [], focusLine: "req:t1" });
    expect(said()).not.toBe(GONE_LINE);
    answers.push(ok(HOST_LINES));
    await pressRetry();
    await flush();
    expect(document.activeElement?.id).toBe(ledgerRowId("req:t1"));
    expect(said()).not.toBe(GONE_LINE);
  });

  it("shows the card in a pane's sheet too", async () => {
    await mount({ forApp: NOTES, rules: [rule()] });
    expect(must(card()).textContent).toContain(LOAD_FAILED_TITLE);
    expect(rows()).toHaveLength(1);
    answers.push(ok(HOST_LINES));
    await pressRetry();
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(rows()[0]);
    expect(rows()[0].id.startsWith("tl-app-")).toBe(true);
  });

  it("says what the failure did not change, with Pre-mended's card", async () => {
    labPremended.value = true;
    await mount({ rules: [rule()] });
    expect(must(card()).textContent).toContain(LOAD_FAILED_SAFE);
    expect(retry()).toBeTruthy();
  });

  it("is unchanged for an older host without the read model", async () => {
    answers.push(() => Promise.resolve(null));
    await mount({ rules: [rule()] });
    expect(card()).toBeNull();
    expect(summaryLine()).not.toContain("Until the list loads");
    expect(rows()).toHaveLength(1);
  });
});
