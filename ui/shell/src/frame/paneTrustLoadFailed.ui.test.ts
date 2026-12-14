// @vitest-environment happy-dom
// Round two hundred and sixty-eight: Trust ledger for Notes over a pane reads the rules the ledger is drawn from. When that read
// failed first, the sheet showed only a red line with no way to read again; when a later one failed, the lines built from the
// rules (a host without the ledger) stayed as if current. Now the first shows the ledger's own card in its own words with Try
// again, never the empty words, and a later one keeps the lines and says they are as Mini last read them, as the ledger does for
// its own read. Nothing is struck, restored or widened by any of it.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Rule, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { resetLabsForTest } from "../state/labs";
import { apps, rulesTick } from "../state/store";
import { invalidateLoadCache } from "../pages/common/hooks";
import { clock } from "../pages/common/format";
import { forgetLedgerPicks } from "../pages/settings/trustPick";
import { LOADED_AFTER_FAILING, LOADED_AGAIN, LOAD_FAILED_TITLE, STILL_FAILING } from "../pages/settings/trustLogic";
import { PaneTrustSheet } from "./PaneTrustSheet";

const APP = "dev.mini.notes";
const DAY = 86_400_000;
const ACTIONS = [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const manifest = { id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS, capabilities: [] };
const EMPTY_WORDS = "No lasting yeses reach Notes";

let root: HTMLElement;
let savedApps: typeof apps.value;
let ruleAnswers: (() => Promise<Rule[]>)[];
let trustAnswer: () => Promise<{ lines: HostTrustLine[] } | null>;
let rules: MockInstance<typeof api.rules>;
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const fail = () => Promise.reject(Object.assign(new Error("The host could not read the rules."), { status: 500 }));
const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.delete.v1", where: "*", decision: "allow", source: "local", createdAt: Date.now() - DAY, ...o });
const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: Date.now() - 3 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const HOST_LINES = [line("rule:n1"), line("rule:n2", { action: "notes.create.v1", kind: "edit" }), line("rule:m1", { action: "mail.send.v1", kind: "send" })];
/** An older host without the ledger: the lines are built from the rules. */
const OLDER_HOST = () => Promise.resolve(null);

beforeEach(() => {
  invalidateLoadCache();
  forgetLedgerPicks();
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  savedApps = apps.peek();
  apps.value = [{ id: APP, manifest } as never];
  ruleAnswers = [];
  trustAnswer = () => Promise.resolve({ lines: HOST_LINES });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  rules = vi.spyOn(api, "rules").mockImplementation(() => (ruleAnswers.shift() ?? fail)());
  vi.spyOn(api, "trust").mockImplementation((() => trustAnswer()) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = savedApps;
  vi.restoreAllMocks(); resetLabsForTest(); forgetLedgerPicks(); invalidateLoadCache();
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const sheet = () => must(document.body.querySelector<HTMLElement>("[data-testid=pane-trust]"));
const card = () => sheet().querySelector<HTMLElement>(".tl-load-failed");
const retry = () => must([...must(card()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Try again"));
const said = () => sheet().querySelector('[role="status"].tl-said')?.textContent ?? "";
const summaryLine = () => sheet().querySelector(".tl-summary")?.textContent ?? "";
const rows = () => [...sheet().querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const mount = async () => { act(() => render(h(PaneTrustSheet, { appId: APP, onClose: () => {} }), root)); await flush(); };
const pressRetry = async () => { const b = retry(); b.focus(); act(() => { b.click(); }); await flush(); };
/** The host says the rules changed (`rulesTick`), and the sheet reads the rules again (the ledger reads its lines again too). */
const readAgain = async () => { await act(async () => { rulesTick.value++; }); await flush(); };

describe("Trust ledger for Notes when its read of the rules fails", () => {
  it("shows the ledger's own card with Try again, and never the empty words", async () => {
    await mount();
    const c = must(card());
    expect(c.textContent).toContain(LOAD_FAILED_TITLE);
    expect(c.textContent).toContain("The host could not read the rules.");
    expect(document.body.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(retry()).toBeTruthy();
    expect(sheet().textContent).not.toContain(EMPTY_WORDS);
    expect(sheet().textContent).not.toContain("couldn't read");
    expect(sheet().querySelector(".tl-mode")).toBeNull();
    expect(sheet().querySelector('input[aria-label="Search the ledger"]')).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(said()).toBe("");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("reads the rules again on Try again and, once it works, shows the lines with the keyboard on the first row", async () => {
    await mount();
    ruleAnswers.push(async () => []);
    await pressRetry();
    expect(rules).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(rows().every((r) => r.id.startsWith("tl-app-"))).toBe(true);
    expect(document.activeElement).toBe(rows()[0]);
    expect(said()).toBe(LOADED_AFTER_FAILING);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("shows the empty words only once a read finds nothing for the app, with the keyboard on its button", async () => {
    trustAnswer = () => Promise.resolve({ lines: [HOST_LINES[2]] });
    await mount();
    expect(sheet().textContent).not.toContain(EMPTY_WORDS);
    ruleAnswers.push(async () => []);
    await pressRetry();
    expect(card()).toBeNull();
    expect(sheet().textContent).toContain(EMPTY_WORDS);
    expect(document.activeElement).toBe(sheet().querySelector(".tl-mode"));
  });

  it("keeps the card and the keyboard on Try again when it fails again, and says so", async () => {
    await mount();
    await pressRetry();
    expect(rules).toHaveBeenCalledTimes(2);
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(retry());
    expect(said()).toBe(STILL_FAILING);
    expect(sheet().textContent).not.toContain(EMPTY_WORDS);
  });

  it("ends the card when a read works by itself, leaving the keyboard where it was", async () => {
    await mount();
    const done = must([...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Done"));
    done.focus();
    ruleAnswers.push(async () => []);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(done);
    expect(said()).toBe(LOADED_AFTER_FAILING);
  });

  it("puts the keyboard on the ledger's own Try again when the rules load but the ledger's read fails", async () => {
    trustAnswer = () => Promise.reject(Object.assign(new Error("The host could not read the ledger."), { status: 500 }));
    await mount();
    ruleAnswers.push(async () => [rule()]);
    await pressRetry();
    const c = must(card());
    expect(c.textContent).toContain(LOAD_FAILED_TITLE);
    expect(c.textContent).toContain("The host could not read the ledger.");
    expect(document.activeElement).toBe(retry());
    expect(summaryLine()).toBe("Until the ledger loads, only the 1 yes from your rules is shown.");
    expect(sheet().textContent).not.toContain(EMPTY_WORDS);
  });

  it("keeps the lines when a later read fails on a host without the ledger, and says they are as last read", async () => {
    trustAnswer = OLDER_HOST;
    const before = Date.now();
    ruleAnswers.push(async () => [rule()]);
    await mount();
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(1);
    await readAgain();
    const c = must(card());
    expect(c.textContent).toContain(LOAD_FAILED_TITLE);
    expect(c.textContent).toContain("The host could not read the rules.");
    expect(document.body.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(rows()).toHaveLength(1);
    expect(rows()[0].querySelector(".tl-strike")).not.toBeNull();
    expect(summaryLine()).toBe(`Until the ledger loads again, the 1 yes is shown as Mini last read it at ${clock(before)}. A change since then may not show yet.`);
    ruleAnswers.push(async () => [rule(), rule({ id: "r2", actionPattern: "notes.create.v1" })]);
    await pressRetry();
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(rows()[0]);
    expect(said()).toBe(LOADED_AGAIN);
    expect(said()).not.toContain("elsewhere");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("never says no yes reaches the app when a later read fails after one that found none", async () => {
    trustAnswer = OLDER_HOST;
    ruleAnswers.push(async () => []);
    await mount();
    expect(sheet().textContent).toContain(EMPTY_WORDS);
    await readAgain();
    expect(card()).not.toBeNull();
    expect(sheet().textContent).not.toContain(EMPTY_WORDS);
    expect(sheet().querySelector(".tl-mode")).toBeNull();
    expect(summaryLine()).toMatch(/^Until the ledger loads again, it is shown as Mini last read it at .+, when it held no lasting yes\. A change since then may not show yet\.$/);
  });

  it("says nothing when a later read of the rules fails but the host serves the ledger, whose lines are up to date", async () => {
    ruleAnswers.push(async () => []);
    await mount();
    expect(rows()).toHaveLength(2);
    await readAgain();
    expect(rules).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(summaryLine()).not.toContain("Until the ledger loads");
  });
});
