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
    expect(said()).toBe("Showing 1 yes marked Task.");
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
    expect(said()).toBe("Showing 1 yes marked Task.");
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all" });
    expect(rememberedPick("sheet")).toEqual({ sort: "newest", source: "task" });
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

  it("keeps a source picked under Blocks only while Yeses, where the ledger opens, holds it", async () => {
    lines = (lines ?? []).concat(line("grant:g1", { ref: { store: "grant", id: "g1" }, decision: "deny", kind: "delete", source: "app", action: "files.delete.v1" }));
    await mount();
    tab("Blocks").click();
    await flush();
    choose(must(sourceList()), "app");
    await flush();
    await mount();
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toHaveLength(4);
    expect(rememberedPick("settings").source).toBe("app");
    tab("Blocks").click();
    await flush();
    choose(must(sourceList()), "you");
    await flush();
    await mount();
    expect(must(sourceList()).value).toBe("you");
    expect(order()).toEqual(["tl-line-rule_m1", "tl-line-rule_n1"]);
    expect(said()).toBe("Showing 2 yeses marked You.");
    nothingChanged();
  });

  it("falls back to ends soonest on an older host with no use counts, and forgets every pick on a reload", async () => {
    await mount();
    choose(sortList(), "used");
    await flush();
    lines = null;
    await mount({ rules: [] });
    expect(sortList().value).toBe("expiry");
    expect([...sortList().options].map((o) => o.value)).toEqual(["expiry", "newest"]);
    forgetLedgerPicks();
    lines = [line("rule:n1")];
    await mount();
    expect(sortList().value).toBe("expiry");
    nothingChanged();
  });
});
