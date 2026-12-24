// @vitest-environment happy-dom
// Round two hundred and seventy-seven, the gaps round two hundred and seventy-four left. (a) Restore, Renew, Keep 30 days,
// Disconnect and Add a line each say their result in the ledger's status line and also raise a toast, and the window's toasts are a
// polite live region, so a screen reader heard each result twice. The toast now asks to be shown but not said (`quiet`), while the
// status line still says the longer words once; a strike, which raises no toast, is as before. (b) Details opened from a row's
// menu said nothing; now the status line says which line's Details opened, the keyboard goes to them, Escape hides them with the
// keyboard back on the row's menu, and Hide details leaves it on the menu's button. Nothing is struck, restored or widened by any of
// it beyond the press itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { toasts } from "../../state/store";
import { shellToast } from "../common/shell";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import { detailsOpenSaid } from "./trustLogic";

const DAY = 86_400_000;
const NOW = Date.now();
const SENTENCE = "Allow the agent to do anything in Notes for 30 days";
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let toast: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 20 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const guest = () => line("agent:ag_1", { ref: { store: "agent", id: "ag_1" }, source: "guest", who: { kind: "external", name: "Cursor", id: "ag_1" }, kind: "connect", action: "connect",
  expiresAt: null, endsWith: "disconnect" });

beforeEach(() => {
  forgetLedgerPicks();
  lines = [];
  toasts.value = [];
  toast = vi.fn();
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async () => ({}));
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); toasts.value = []; vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast, replayOn: false }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rowOf = (id: string) => must(document.getElementById(`tl-line-${id}`));
const sentenceOf = (id: string) => rowOf(id).querySelector(".tl-sentence")?.textContent ?? "";
const status = () => must(root.querySelector('[role="status"].tl-said'));
const buttonIn = (scope: ParentNode, words: string) => must([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words));
/** A press as a browser makes it: the control takes the keyboard, then is clicked (happy-dom moves no focus on a click). */
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); await Promise.resolve(); }); await flush(); await flush(); };
const menuOf = (id: string) => must(rowOf(id).querySelector<HTMLButtonElement>('button[aria-label^="More for: "]'));
const menuItem = (words: string) => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === words));
const pressEscape = async () => {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await flush(); await flush();
};
const type = (label: string, value: string) => act(() => {
  const l = must([...root.querySelectorAll("label")].find((x) => x.textContent?.trim() === label));
  const el = must(root.querySelector<HTMLInputElement>(`#${l.getAttribute("for")}`));
  el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("a result the status line says raises a toast that is shown but not said", () => {
  it("Restore: the status line says it, the toast is quiet", async () => {
    lines = [line("rule:a", { status: "revoked", revokedAt: NOW - DAY })];
    vi.spyOn(api, "restoreTrust").mockImplementation((async () => { lines = [line("rule:a")]; return {}; }) as never);
    await mount();
    const words = sentenceOf("rule_a");
    await press(rowOf("rule_a").querySelector<HTMLElement>(".tl-restore"));
    expect(status().textContent).toBe(`Restored: ${words}.`);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Restored", { quiet: true });
  });

  it("Renew: the status line says it with its end, the toast is quiet", async () => {
    lines = [line("rule:a", { status: "expiring", expiresAt: NOW + 2 * DAY })];
    vi.spyOn(api, "previewRenewTrust").mockImplementation((async () => ({ sentence: "x", needsConfirm: false, expiresAt: NOW + 30 * DAY, risk: "medium", kind: "edit" })) as never);
    vi.spyOn(api, "renewTrust").mockImplementation((async () => { lines = [line("rule:a", { expiresAt: NOW + 30 * DAY })]; return { line: { expiresAt: NOW + 30 * DAY } }; }) as never);
    await mount();
    const words = sentenceOf("rule_a");
    await press(menuOf("rule_a"));
    await press(menuItem("Renew"));
    await press(buttonIn(must(root.querySelector(".tl-renew-line")), "Renew for 30 days"));
    expect(status().textContent).toMatch(new RegExp(`^Renewed: ${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\. It ends on `));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Renewed", { quiet: true });
  });

  it("Keep 30 days: the status line says it, the toast is quiet", async () => {
    lines = [line("rule:d", { expiresAt: null, endsWith: undefined, legacy: true })];
    vi.spyOn(api, "keepTrust").mockImplementation((async () => {
      lines = [line("rule:d", { expiresAt: NOW + 30 * DAY })];
      return { kept: [line("rule:d", { expiresAt: NOW + 30 * DAY })], skipped: [] };
    }) as never);
    await mount();
    await press(rowOf("rule_d").querySelector<HTMLElement>(".tl-keep"));
    expect(status().textContent).not.toBe("");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Kept for 30 days", { quiet: true });
  });

  it("Disconnect: the status line says it, the toast is quiet", async () => {
    lines = [guest()];
    vi.spyOn(api, "revokeAgent").mockImplementation((async () => { lines = [{ ...guest(), status: "revoked", revokedAt: Date.now() }]; return {}; }) as never);
    await mount();
    await press(buttonIn(rowOf("agent_ag_1"), "Disconnect"));
    await press(buttonIn(must(document.querySelector('[role="dialog"]')), "Disconnect"));
    expect(status().textContent).toBe("Disconnected Cursor. It has to ask before it connects again.");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Cursor was disconnected", { quiet: true });
  });

  it("Add a line: the status line says it, the toast is quiet", async () => {
    vi.spyOn(api, "previewTrustLine").mockImplementation((async () => ({ sentence: SENTENCE, expiresAt: NOW + 30 * DAY })) as never);
    vi.spyOn(api, "createTrustLine").mockImplementation((async () => ({ line: {} })) as never);
    await mount();
    await press(buttonIn(root, "Add a permission"));
    type("Action", "notes.*");
    await flush(350);
    type("Type the sentence above to confirm", SENTENCE);
    await press(buttonIn(root, SENTENCE));
    expect(status().textContent).toBe(`Added: ${SENTENCE}.`);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Permission added", { quiet: true });
  });

  it("a strike still raises no toast at all, and is said once by the status line", async () => {
    lines = [line("rule:a")];
    revoke.mockImplementation(async () => { lines = [line("rule:a", { status: "revoked", revokedAt: Date.now() })]; return {}; });
    await mount();
    await press(rowOf("rule_a").querySelector<HTMLElement>(".tl-strike"));
    expect(status().textContent).toBe(`Removed: ${sentenceOf("rule_a")}. It will ask next time.`);
    expect(toast).not.toHaveBeenCalled();
  });

  it("Settings' page toast carries quiet through to the window's toast, and every other page toast is said as before", () => {
    shellToast("Restored", undefined, "quiet");
    shellToast("Rule added");
    shellToast("Could not save", undefined, "error");
    expect(toasts.value.map((t) => [t.text, t.quiet === true, t.icon])).toEqual([["Restored", true, undefined], ["Rule added", false, undefined], ["Could not save", false, "warn"]]);
  });
});

describe("Details from a row's menu", () => {
  it("says which line's Details opened, puts the keyboard on them, and Escape hides them with the keyboard back on the menu", async () => {
    lines = [line("rule:a"), line("rule:b", { action: "calendar.*" })];
    await mount();
    const words = sentenceOf("rule_a");
    await press(menuOf("rule_a"));
    await press(menuItem("Details"));
    const details = must(rowOf("rule_a").querySelector<HTMLElement>("dl.tl-details"));
    expect(status().textContent).toBe(`Details open: ${words}.`);
    expect(status().textContent).toBe(detailsOpenSaid({ sentence: words }));
    expect(document.activeElement).toBe(details);
    expect(details.getAttribute("aria-label")).toBe(`Details: ${words}`);
    // Reached from script only: it is not one more stop in the row's Tab order.
    expect(details.tabIndex).toBe(-1);
    await pressEscape();
    expect(rowOf("rule_a").querySelector("dl.tl-details")).toBeNull();
    expect(document.activeElement).toBe(menuOf("rule_a"));
    expect(revoke).not.toHaveBeenCalled();
  });

  it("Hide details from the menu leaves the keyboard on the menu's button and says nothing new", async () => {
    lines = [line("rule:a")];
    await mount();
    await press(menuOf("rule_a"));
    await press(menuItem("Details"));
    const said = status().firstElementChild;
    await press(menuOf("rule_a"));
    await press(menuItem("Hide details"));
    expect(rowOf("rule_a").querySelector("dl.tl-details")).toBeNull();
    expect(document.activeElement).toBe(menuOf("rule_a"));
    expect(status().firstElementChild).toBe(said);
  });

  it("opened a second time, it is said again", async () => {
    lines = [line("rule:a")];
    await mount();
    await press(menuOf("rule_a"));
    await press(menuItem("Details"));
    const first = must(status().firstElementChild);
    await pressEscape();
    await press(menuOf("rule_a"));
    await press(menuItem("Details"));
    expect(status().textContent).toBe(`Details open: ${sentenceOf("rule_a")}.`);
    expect(status().firstElementChild).not.toBe(first);
    expect(document.activeElement).toBe(rowOf("rule_a").querySelector("dl.tl-details"));
  });

  it("Escape with the keyboard elsewhere leaves open Details as they are", async () => {
    lines = [line("rule:a"), line("rule:b", { action: "calendar.*" })];
    await mount();
    await press(menuOf("rule_a"));
    await press(menuItem("Details"));
    act(() => { must(rowOf("rule_b").querySelector<HTMLElement>(".tl-strike")).focus(); });
    await pressEscape();
    expect(rowOf("rule_a").querySelector("dl.tl-details")).not.toBeNull();
  });
});
