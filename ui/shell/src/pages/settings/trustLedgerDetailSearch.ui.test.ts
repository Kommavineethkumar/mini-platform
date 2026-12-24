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
import { SUMMARY_SAY_MS, TrustLedger } from "./TrustLedger";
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
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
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
    expect(summaryLine()).toBe("2 permissions match “phone”. 1 matches only in its details, which are open.");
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
    expect(root.textContent).toContain("Nothing under Allowed or Blocked matches “most per payment”.");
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
    expect(summaryLine()).toBe("2 permissions match “phone”.");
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
    expect(summaryLine()).toBe("1 permission matches “phone”. 1 matches only in its details, which are open.");
  });
});

// Round two hundred and twenty-nine: the summary line is a polite live region, so a screen reader hears what a search found and
// that Details opened; and a search that finds more than a handful of lines only in their Details leaves them shut, says how many,
// and offers one press that opens them, with the keyboard on the first such row.
describe("a search that finds many lines only in their Details", () => {
  const openButton = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Open their details");
  const many = () => {
    // r2, r5, r6 and r7 were given from the phone (only their Details say so); r8 from the island; r3's action names the phone.
    lines = [
      ...lines,
      line("rule:r5", { action: "mail.send.v1", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
      line("rule:r6", { action: "files.write.v1", givenVia: "phone" }),
      line("rule:r7", { action: "calendar.add.v1", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
      line("rule:r8", { action: "music.play.v1", where: "*", whereLabel: "Anywhere", givenVia: "island" }),
    ];
  };

  // Round two hundred and thirty-two: the polite live region is now the summary line's unseen twin (`.tl-summary-said`), which says
  // the count once typing pauses; the line people see (`.tl-summary`) shows it at once and is hidden from screen readers, so the
  // words are read once. The assertions that were on `.tl-summary` moved to the twin.
  it("makes the summary line a polite live region, with nothing else in it", async () => {
    await mount();
    const s = must(root.querySelector<HTMLElement>(".tl-summary-said"));
    expect(s.getAttribute("aria-live")).toBe("polite");
    expect(s.getAttribute("aria-atomic")).toBe("true");
    expect(must(root.querySelector(".tl-summary")).getAttribute("aria-hidden")).toBe("true");
    typeSearch("phone");
    await flush(SUMMARY_SAY_MS + 50);
    // The same element carries the new words, so the region is not mounted afresh (which a screen reader would not announce).
    expect(root.querySelector(".tl-summary-said")).toBe(s);
    expect(s.textContent).toBe("2 permissions match “phone”. 1 matches only in its details, which are open.");
    expect(s.querySelector("button")).toBeNull();
  });

  it("leaves their Details shut, says how many, and opens them all on one press", async () => {
    many();
    await mount();
    typeSearch("phone");
    await flush();
    expect(rows()).toHaveLength(5);
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    expect(summaryLine()).toBe("5 permissions match “phone”. 4 match only in their details.");
    const press = must(openButton());
    // The button sits beside the live region, not in it, so its name is not read out with the count.
    expect(must(root.querySelector(".tl-summary")).contains(press)).toBe(false);
    act(() => { press.click(); });
    await flush();
    const opened = rows().filter((r) => detailsOf(r));
    expect(opened.map((r) => r.querySelector(".tl-sentence")?.textContent?.includes("phone"))).toEqual([false, false, false, false]);
    expect(opened).toHaveLength(4);
    expect(opened.every((r) => hits(r).join() === "Given")).toBe(true);
    expect(detailsOf(rowOf("phone"))).toBeNull();
    expect(openButton()).toBeUndefined();
    expect(summaryLine()).toBe("5 permissions match “phone”. 4 match only in their details, which are open.");
    // The keyboard lands on the first row whose Details opened, never on the page.
    expect(document.activeElement).toBe(opened[0]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("opens a handful alone, and shuts them again for a new search that finds many", async () => {
    many();
    await mount();
    typeSearch("island");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(detailsOf(rows()[0])).not.toBeNull();
    expect(openButton()).toBeUndefined();
    typeSearch("your phone");
    await flush();
    expect(rows()).toHaveLength(4);
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    act(() => { must(openButton()).click(); });
    await flush();
    expect(rows().every((r) => detailsOf(r))).toBe(true);
    typeSearch("phone");
    await flush();
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    expect(openButton()).toBeTruthy();
    typeSearch("");
    await flush();
    expect(rows()).toHaveLength(8);
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    expect(openButton()).toBeUndefined();
  });

  it("keeps Hide details and a row's own Details working once they are open, and the count says so", async () => {
    many();
    await mount();
    typeSearch("phone");
    await flush();
    openMenu(rowOf("mail"));
    act(() => { must(menuItem("Details")).click(); });
    await flush();
    expect(detailsOf(rowOf("mail"))).not.toBeNull();
    expect(detailsOf(rowOf("files"))).toBeNull();
    act(() => { must(openButton()).click(); });
    await flush();
    openMenu(rowOf("files"));
    act(() => { must(menuItem("Hide details")).click(); });
    await flush();
    expect(detailsOf(rowOf("files"))).toBeNull();
    expect(summaryLine()).toBe("5 permissions match “phone”. 3 match only in their details, which are open.");
  });

  it("does the same in the ledger's sheet over a pane, on the sheet's own rows", async () => {
    lines = [
      line("rule:n1", { action: "notes.create.v1", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
      line("rule:n2", { action: "notes.delete.v1", kind: "delete", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
      line("rule:n3", { action: "notes.*", kind: "edit", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
      line("rule:n4", { action: "*", kind: "edit", where: "*", whereLabel: "Anywhere", givenVia: "phone" }),
    ];
    await mount(NOTES);
    typeSearch("phone");
    await flush();
    expect(rows()).toHaveLength(4);
    expect(rows().some((r) => detailsOf(r))).toBe(false);
    expect(summaryLine()).toBe("4 permissions match “phone”. 4 match only in their details.");
    act(() => { must(openButton()).click(); });
    await flush();
    expect(rows().every((r) => detailsOf(r))).toBe(true);
    expect(document.activeElement?.id.startsWith("tl-app-")).toBe(true);
  });
});

// Round two hundred and thirty-two: what a screen reader hears from the summary line waits for a pause in typing, so a word typed
// key by key is heard once, as its own count; the line people see follows each key at once, and a press is heard at once.
describe("the summary line's live region while the person types", () => {
  const heard = () => root.querySelector(".tl-summary-said")?.textContent ?? "";
  const typeSlowly = async (word: string) => {
    for (let i = 1; i <= word.length; i++) { typeSearch(word.slice(0, i)); await flush(60); }
  };

  it("says the count once typing pauses, and never a count from the middle of the word", async () => {
    await mount();
    const before = heard();
    expect(before).toBe(summaryLine());
    const said: string[] = [];
    const watch = new MutationObserver(() => { said.push(heard()); });
    watch.observe(must(root.querySelector(".tl-summary-said")), { childList: true, characterData: true, subtree: true });
    await typeSlowly("high");
    // The line people see already reads the count for "high"; the live region still holds what it said before.
    expect(summaryLine()).toBe("1 permission matches “high”. 1 matches only in its details, which are open.");
    expect(heard()).toBe(before);
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe(summaryLine());
    watch.disconnect();
    // Only the settled count was put in the region: nothing for "h", "hi" or "hig".
    expect(said.filter((t) => t)).toEqual(["1 permission matches “high”. 1 matches only in its details, which are open."]);
  });

  it("says a change no typing made at once, the same in a pane's sheet", async () => {
    await mount(NOTES);
    typeSearch("phone");
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe("1 permission matches “phone”. 1 matches only in its details, which are open.");
    openMenu(rows()[0]);
    act(() => { must(menuItem("Hide details")).click(); });
    await flush();
    expect(heard()).toBe("1 permission matches “phone”.");
    expect(heard()).toBe(summaryLine());
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });
});
