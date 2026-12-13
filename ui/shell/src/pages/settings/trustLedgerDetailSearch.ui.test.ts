// @vitest-environment happy-dom
// Round two hundred and twenty-six: the Trust ledger's search also reads what a row's Details shows (the kind, the risk, the day
// and the place a yes was given from, its uses, a payment's cap...). A row found only there has its Details open while the search
// stands, with the rows that hold the words marked, and the summary line says so; Hide details shuts it for that search, and a
// cleared search leaves only the Details the person opened. It is the same in a pane's sheet. Nothing is struck or restored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  forgetLedgerPicks();
  lines = [
    line("rule:r1"),
    line("rule:r2", { action: "notes.create.v1", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
    line("rule:r3", { action: "phone.call.v1", kind: "run", where: "*", whereLabel: "Anywhere" }),
    line("rule:r4", { kind: "pay", action: "shop.pay.v1", where: "*", whereLabel: "Anywhere", risk: "high", constraints: { amountMax: { value: 50, currency: "EUR" } } }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (forApp?: LedgerApp) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search the ledger"]'));
const typeSearch = (v: string) => act(() => { const el = search(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const rowOf = (action: string) => must(rows().find((r) => r.querySelector(".tl-sentence")?.textContent?.includes(action)));
const detailsOf = (row: HTMLElement) => row.querySelector<HTMLElement>("dl.tl-details");
const hits = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>("dl.tl-details > .hit > dt")].map((d) => d.textContent);
const summaryLine = () => root.querySelector(".tl-summary")?.textContent ?? "";
const openMenu = (row: HTMLElement) => act(() => { must(row.querySelector<HTMLButtonElement>('button[aria-label^="More for: "]')).click(); });
const menuItem = (t: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === t);

describe("a search that finds a line only in its Details", () => {
  it("lists it with its Details open and the matching row marked, and says so under the bar", async () => {
    await mount();
    expect(rows()).toHaveLength(4);
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    typeSearch("phone");
    await flush();
    // r2 was given from the phone (only its Details says so); r3's action names the phone on the row itself.
    expect(rows()).toHaveLength(2);
    const given = rowOf("notes");
    const named = rowOf("phone");
    expect(must(detailsOf(given)).textContent).toContain("from your phone");
    expect(hits(given)).toEqual(["Given"]);
    expect(detailsOf(named)).toBeNull();
    expect(summaryLine()).toBe("2 yeses match “phone”. 1 matches only in its details, which are open.");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("finds a line by its risk and a payment's cap, and never by a Details label", async () => {
    await mount();
    typeSearch("high");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(hits(rows()[0])).toEqual(["Risk"]);
    typeSearch("eur");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(hits(rows()[0])).toEqual(["Most per payment"]);
    typeSearch("most per payment");
    await flush();
    expect(rows()).toHaveLength(0);
    expect(root.textContent).toContain("Nothing under Yeses or Blocks matches “most per payment”.");
  });

  it("shuts the Details it opened once the search is cleared, and keeps the ones the person opened", async () => {
    await mount();
    openMenu(rowOf("editor"));
    act(() => { must(menuItem("Details")).click(); });
    await flush();
    expect(detailsOf(rowOf("editor"))).not.toBeNull();
    typeSearch("phone");
    await flush();
    expect(detailsOf(rowOf("notes"))).not.toBeNull();
    typeSearch("");
    await flush();
    expect(rows()).toHaveLength(4);
    expect(detailsOf(rowOf("notes"))).toBeNull();
    expect(detailsOf(rowOf("editor"))).not.toBeNull();
    expect(hits(rowOf("editor"))).toEqual([]);
  });

  it("lets Hide details shut it for this search, and opens it again for a new one", async () => {
    await mount();
    typeSearch("phone");
    await flush();
    openMenu(rowOf("notes"));
    act(() => { must(menuItem("Hide details")).click(); });
    await flush();
    expect(detailsOf(rowOf("notes"))).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(summaryLine()).toBe("2 yeses match “phone”.");
    openMenu(rowOf("notes"));
    expect(menuItem("Details")).toBeTruthy();
    act(() => { must(menuItem("Details")).click(); });
    await flush();
    expect(detailsOf(rowOf("notes"))).not.toBeNull();
    openMenu(rowOf("notes"));
    act(() => { must(menuItem("Hide details")).click(); });
    await flush();
    expect(detailsOf(rowOf("notes"))).toBeNull();
    typeSearch("your phone");
    await flush();
    expect(detailsOf(rowOf("notes"))).not.toBeNull();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("does the same in the ledger's sheet over a pane", async () => {
    await mount(NOTES);
    expect(rows()).toHaveLength(1);
    typeSearch("phone");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].id).toBe("tl-app-tl-line-rule_r2");
    expect(hits(rows()[0])).toEqual(["Given"]);
    expect(summaryLine()).toBe("1 yes matches “phone”. 1 matches only in its details, which are open.");
  });
});
