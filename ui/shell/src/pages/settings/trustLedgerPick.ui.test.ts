// @vitest-environment happy-dom
// Round two hundred and twenty: the Trust ledger remembers the person's own Sort and Source picks for the session, per place:
// Settings › Trust, and the ledger's sheet over a pane (`forApp`). A remembered source opens only where Yeses holds a line of it,
// and the status line then says what is shown. Picks live in memory only, a link to a line still clears the source for that open
// without changing what is remembered, and opening the ledger strikes, restores or stores nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Rule, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { forgetLedgerPicks, rememberedPick } from "./trustPick";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
const MAIL: LedgerApp = { id: "dev.mini.mail", name: "Mail", actions: [{ id: "mail.send.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] | null = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;
let stored: ReturnType<typeof vi.spyOn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  forgetLedgerPicks();
  lines = [
    line("rule:n1", { uses: 2, lastUsedAt: Date.now() - 3 * DAY }),
    line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "notes.*", expiresAt: Date.now() + 5 * DAY, uses: 1, lastUsedAt: Date.now() - DAY }),
    line("rule:m1", { action: "mail.send.v1", kind: "send", expiresAt: Date.now() + 9 * DAY }),
    line("rule:m2", { action: "mail.send.v1", kind: "send", source: "guest", expiresAt: Date.now() + 12 * DAY }),
    line("rule:b1", { decision: "deny", kind: "delete", action: "notes.delete.v1" }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => (lines ? { lines } : null)) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  stored = vi.spyOn(Storage.prototype, "setItem");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (o: { forApp?: LedgerApp; focusLine?: string; rules?: Rule[] } = {}) => {
  act(() => { render(null, root); });
  act(() => { render(h(TrustLedger, { rules: o.rules ?? [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp: o.forApp, focusLine: o.focusLine }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const sortList = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort"]'));
const sourceList = () => root.querySelector<HTMLSelectElement>('select[aria-label="Source"]');
const choose = (el: HTMLSelectElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const order = () => rows().map((r) => r.id);
const used = () => rows().map((r) => r.querySelector(".tl-used")?.textContent ?? null);
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const tab = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === text));
const nothingChanged = () => {
  expect(revoke).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  expect(stored.mock.calls.some(([k]) => String(k).includes("pick") || String(k).includes("sort"))).toBe(false);
};

describe("the Trust ledger remembers the person's sort and source", () => {
  it("opens Settings again sorted by last used once the person picked it, with the chips, and nothing struck or stored", async () => {
    await mount();
    expect(sortList().value).toBe("expiry");
    choose(sortList(), "used");
    await flush();
    await mount();
    expect(sortList().value).toBe("used");
    expect(order()).toEqual(["tl-line-req_t1", "tl-line-rule_n1", "tl-line-rule_m1", "tl-line-rule_m2"]);
    expect(used()[0]).toMatch(/^Used 1 time, last /);
    expect(used()[2]).toBe("Not used yet");
    // The sort explains itself by its chips; only a remembered source is said on opening.
    expect(said()).toBe("");
    nothingChanged();
  });

  it("opens Settings again with the picked source and says what it shows", async () => {
    await mount();
    choose(must(sourceList()), "task");
    await flush();
    await mount();
    expect(must(sourceList()).value).toBe("task");
    expect(order()).toEqual(["tl-line-req_t1"]);
    expect(said()).toBe("Showing 1 permission marked Task.");
    // Show all sources and All sources are the person's picks too: the next open is whole again.
    choose(must(sourceList()), "all");
    await flush();
    await mount();
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toHaveLength(4);
    expect(said()).toBe("");
    nothingChanged();
  });

  it("keeps Settings and a pane's sheet apart", async () => {
    await mount({ forApp: NOTES });
    choose(must(sourceList()), "task");
    choose(sortList(), "newest");
    await flush();
    await mount();
    expect(sortList().value).toBe("expiry");
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toHaveLength(4);
    await mount({ forApp: NOTES });
    expect(sortList().value).toBe("newest");
    expect(must(sourceList()).value).toBe("task");
    expect(order()).toEqual(["tl-app-tl-line-req_t1"]);
    expect(said()).toBe("Showing 1 permission marked Task.");
    // Round two hundred and thirty-two: a pick also holds the list and the search, untouched here.
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all", view: "yes", query: "" });
    expect(rememberedPick("sheet")).toEqual({ sort: "newest", source: "task", view: "yes", query: "" });
    nothingChanged();
  });

  it("opens with every source where Yeses holds no line of the remembered one, and keeps the pick for later", async () => {
    await mount({ forApp: NOTES });
    choose(must(sourceList()), "task");
    await flush();
    // Mail's sheet holds no Task line: it opens whole, quietly, rather than "Nothing under Yeses is marked Task.".
    await mount({ forApp: MAIL });
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toEqual(["tl-app-tl-line-rule_m1", "tl-app-tl-line-rule_m2"]);
    expect(said()).toBe("");
    expect(button("Show all sources")).toBeUndefined();
    await mount({ forApp: NOTES });
    expect(must(sourceList()).value).toBe("task");
    nothingChanged();
  });

  it("lets a link to a line clear the source for that open without forgetting the pick", async () => {
    await mount();
    choose(must(sourceList()), "guest");
    await flush();
    await mount({ focusLine: "rule:n1" });
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toContain("tl-line-rule_n1");
    expect(document.activeElement?.id).toBe("tl-line-rule_n1");
    expect(rememberedPick("settings").source).toBe("guest");
    await mount();
    expect(must(sourceList()).value).toBe("guest");
    expect(order()).toEqual(["tl-line-rule_m2"]);
    nothingChanged();
  });

  // Round two hundred and thirty-two: the list is remembered too, so the ledger now opens on Blocks after Blocks was pressed, and a
  // remembered source is checked against the list it opens on (it was always Yeses before).
  it("keeps a source only while the list the ledger opens on holds it, Blocks once that tab is remembered", async () => {
    lines = (lines ?? []).concat(line("grant:g1", { ref: { store: "grant", id: "g1" }, decision: "deny", kind: "delete", source: "app", action: "files.delete.v1" }));
    await mount();
    tab("Blocked").click();
    await flush();
    choose(must(sourceList()), "app");
    await flush();
    await mount();
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    expect(must(sourceList()).value).toBe("app");
    expect(order()).toEqual(["tl-line-grant_g1"]);
    expect(said()).toBe("Showing 1 rule marked App.");
    tab("Allowed").click();
    await flush();
    await mount();
    // Yeses holds no App line: it opens whole, quietly, and the pick is kept for later.
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toHaveLength(4);
    expect(said()).toBe("");
    expect(rememberedPick("settings").source).toBe("app");
    nothingChanged();
  });

  it("falls back to ends soonest on an older host with no use counts, and forgets every pick on a reload", async () => {
    await mount();
    choose(sortList(), "used");
    await flush();
    lines = null;
    await mount({ rules: [{ id: "n1", actorKind: "agent", actionPattern: "notes.create.v1", where: "*", decision: "allow", source: "local", createdAt: Date.now() } as Rule] });
    expect(sortList().value).toBe("expiry");
    expect([...sortList().options].map((o) => o.value)).toEqual(["expiry", "newest"]);
    forgetLedgerPicks();
    lines = [line("rule:n1")];
    await mount();
    expect(sortList().value).toBe("expiry");
    nothingChanged();
  });
});

// Round two hundred and thirty-two: the Yeses or Blocks tab and the search are remembered per place with the sort and source, and a
// link that opens the ledger at a line still opens on that line's own list.
describe("the Trust ledger remembers the person's tab and search", () => {
  const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
  const typeSearch = (v: string) => act(() => { const el = search(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const summaryLine = () => root.querySelector(".tl-summary")?.textContent ?? "";

  it("opens Settings again on Blocks once the person pressed it, and on Yeses once they pressed that", async () => {
    await mount();
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    tab("Blocked").click();
    await flush();
    await mount();
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    expect(order()).toEqual(["tl-line-rule_b1"]);
    expect(summaryLine()).toBe("1 rule. Change them in Rules below.");
    expect(said()).toBe("");
    tab("Allowed").click();
    await flush();
    await mount();
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(order()).toHaveLength(4);
    nothingChanged();
  });

  it("keeps Settings and a pane's sheet apart, and remembers Show Blocked as a press", async () => {
    await mount({ forApp: NOTES });
    typeSearch("delete");
    await flush();
    // Nothing under Yeses matches; Show blocks is the person's press to the other list.
    act(() => { must(button("Show Blocked")).click(); });
    await flush();
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    await mount();
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("");
    await mount({ forApp: NOTES });
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("delete");
    expect(order()).toEqual(["tl-app-tl-line-rule_b1"]);
    expect(rememberedPick("sheet")).toEqual({ sort: "expiry", source: "all", view: "blocks", query: "delete" });
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all", view: "yes", query: "" });
    nothingChanged();
  });

  it("opens again with the search typed, its count under the bar, and forgets a cleared one", async () => {
    await mount();
    typeSearch("mail");
    await flush();
    await mount();
    expect(search().value).toBe("mail");
    expect(order()).toEqual(["tl-line-rule_m1", "tl-line-rule_m2"]);
    expect(summaryLine()).toBe("2 permissions match “mail”.");
    typeSearch("");
    await flush();
    await mount();
    expect(search().value).toBe("");
    expect(order()).toHaveLength(4);
    nothingChanged();
  });

  it("opens with no search where the list it opens on holds no match, and keeps the search for later", async () => {
    await mount({ forApp: NOTES });
    typeSearch("task");
    await flush();
    expect(order()).toEqual(["tl-app-tl-line-req_t1"]);
    // Mail's sheet holds no line that matches: it opens whole rather than "Nothing under Yeses or Blocks matches".
    await mount({ forApp: MAIL });
    expect(search().value).toBe("");
    expect(order()).toEqual(["tl-app-tl-line-rule_m1", "tl-app-tl-line-rule_m2"]);
    expect(rememberedPick("sheet").query).toBe("task");
    await mount({ forApp: NOTES });
    expect(search().value).toBe("task");
    expect(order()).toEqual(["tl-app-tl-line-req_t1"]);
    nothingChanged();
  });

  it("lets a link to a line open on that line's own list with no search, without forgetting the picks", async () => {
    await mount();
    typeSearch("mail");
    await flush();
    // A link to a block opens on Blocks, though Yeses and a search were remembered.
    await mount({ focusLine: "rule:b1" });
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("");
    expect(document.activeElement?.id).toBe("tl-line-rule_b1");
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all", view: "yes", query: "mail" });
    tab("Blocked").click();
    await flush();
    // A link to a yes opens on Yeses, though Blocks is now remembered.
    await mount({ focusLine: "rule:n1" });
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.id).toBe("tl-line-rule_n1");
    expect(rememberedPick("settings").view).toBe("blocks");
    await mount();
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    nothingChanged();
  });
});
