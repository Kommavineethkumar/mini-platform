// @vitest-environment happy-dom
// Round two hundred and eighty: the Trust ledger with many lines. TRUST-SPEC 6.11 says the list virtualises past 50 lines so it
// stays quick; this measures it with 300 (the host returns at most 500). Every row is still drawn, so Tab, the browser's own
// find and a link to a line reach every one, and the cost that a person felt was found elsewhere: each date a row shows (its
// Given and end chips, its Details) was written with `toLocaleDateString`, which builds a new formatter on every call, on every
// draw and every key typed in the search. Now each kind of date has one formatter (`dateWords`), and the words are the same.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import { dateWords, hostLedgerLines, matchesOnlyInDetails, viewLines } from "./trustLogic";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const MANY = 300;
const APPS = ["notes", "mail", "files", "canvas", "photos", "calendar", "terminal", "editor", "browser", "music"];
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;

/** Line `i`: a yes for one app's actions (every seventh a block), a task's every third, each ending a day after the one before. */
const line = (i: number): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: i % 3 ? "you" : "task", decision: i % 7 ? "allow" : "deny",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: `${APPS[i % APPS.length]}${i}.*`, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - (2 + (i % 40)) * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active",
});
const yesCount = () => lines.filter((l) => l.decision === "allow").length;

beforeEach(() => {
  forgetLedgerPicks();
  lines = Array.from({ length: MANY }, (_, i) => line(i));
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async (id: string) => { lines = lines.map((l) => (l.id === id ? { ...l, status: "revoked", revokedAt: Date.now() } : l)); return {}; });
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (focusLine?: string): Promise<number> => {
  const t = performance.now();
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, focusLine }), root); });
  await flush(); await flush();
  // Round two hundred and eighty-three: past the first 60 rows the ledger draws the rest after the first paint, a chunk at a time;
  // wait until every row is drawn (a link to a line draws them all at once).
  for (let k = 0; k < 40 && root.querySelectorAll("li.tl-row:not(.static)").length < yesCount(); k++) await flush(5);
  return performance.now() - t;
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const row = (i: number) => must(document.getElementById(`tl-line-rule_r${i}`));
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
const type = async (text: string) => { await act(async () => { const s = search(); s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); }); };
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const longDay = (ms: number) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "long" });

describe("dates in the Trust ledger's words", () => {
  it("are written as toLocaleDateString writes them, from one formatter made on first use", () => {
    const o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
    const write = dateWords(o);
    const clock = dateWords({ hour: "2-digit", minute: "2-digit" }, true);
    const make = vi.spyOn(Intl, "DateTimeFormat");
    for (const ms of [0, Date.UTC(2026, 11, 9, 15, 32), Date.now(), Date.now() + 40 * DAY]) {
      expect(write(ms)).toBe(new Date(ms).toLocaleDateString([], o));
      expect(clock(ms)).toBe(new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    }
    expect(make).toHaveBeenCalledTimes(2);
    // A value that is not a time reads as it did, rather than stopping the row with an error.
    expect(write(Number.NaN)).toBe(new Date(Number.NaN).toLocaleDateString([], o));
  });

  it("make a search of 300 lines quick: no date is written with a new formatter, and a pass takes a few milliseconds", () => {
    const now = Date.now();
    const all = hostLedgerLines(lines, now, () => undefined);
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    const pass = (q: string) => { const shown = viewLines(all, "yes", q, "expiry", now, "all"); return [shown, shown.filter((l) => matchesOnlyInDetails(l, q, now))] as const; };
    pass("notes");
    expect(perDate).not.toHaveBeenCalled();
    // The fastest of five passes, so a busy machine does not fail it. Before this round one pass took about 100 ms here.
    const times = Array.from({ length: 5 }, () => { const t = performance.now(); pass("note"); return performance.now() - t; });
    const best = Math.min(...times);
    console.info(`Trust ledger, ${MANY} lines: one search pass ${best.toFixed(1)} ms`);
    expect(best).toBeLessThan(50);
  });
});

describe(`the Trust ledger with ${MANY} lines`, () => {
  it("draws every yes in order, ends soonest first, and says how many", async () => {
    const took = await mount();
    console.info(`Trust ledger, ${MANY} lines: drawn in ${took.toFixed(0)} ms (happy-dom)`);
    expect(rows()).toHaveLength(yesCount());
    const ids = rows().map((r) => r.id);
    expect(ids[0]).toBe("tl-line-rule_r1");
    expect(ids.at(-1)).toBe(`tl-line-rule_r${MANY - 1}`);
    expect(root.querySelector(".tl-summary")?.textContent).toMatch(new RegExp(`^${yesCount()} permissions`));
  });

  it("finds lines key by key without writing a date with a new formatter, and finds a line by its end as shown", async () => {
    await mount();
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    const t = performance.now();
    for (const q of ["n", "no", "not", "note", "notes"]) await type(q);
    console.info(`Trust ledger, ${MANY} lines: ${((performance.now() - t) / 5).toFixed(0)} ms a key (happy-dom)`);
    expect(perDate).not.toHaveBeenCalled();
    const notes = lines.filter((l) => l.decision === "allow" && l.action.startsWith("notes"));
    expect(rows().map((r) => r.id)).toEqual(notes.map((l) => `tl-line-${l.id.replace(":", "_")}`));
    perDate.mockRestore();
    // A row's end chip reads "Until 3 January (204 days)"; its date, typed, finds that row.
    const far = must(lines[250]);
    await type(`Until ${longDay(far.expiresAt ?? 0)}`);
    expect(rows().map((r) => r.id)).toContain("tl-line-rule_r250");
    expect(row(250).querySelector(".tl-chip.end")?.textContent).toContain(longDay(far.expiresAt ?? 0));
  });

  it("keeps the keyboard on a row far down the list: Strike there lands on its Restore", async () => {
    await mount();
    const strike = must(row(281).querySelector<HTMLButtonElement>(".tl-strike"));
    strike.focus();
    await act(async () => { strike.click(); });
    await flush(); await flush();
    expect(revoke).toHaveBeenCalledWith("rule:r281");
    expect(document.activeElement).toBe(row(281).querySelector(".tl-restore"));
    expect(said()).toMatch(/^Removed: /);
  });

  it("lands on a line a link names, far down the list, with its Details open", async () => {
    await mount("rule:r293");
    expect(document.activeElement).toBe(row(293));
    expect(row(293).querySelector(".tl-details")).toBeTruthy();
    expect(said()).toMatch(/^This is the permission that allowed it: /);
  });
});
