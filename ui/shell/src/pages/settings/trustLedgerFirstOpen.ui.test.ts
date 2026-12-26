// @vitest-environment happy-dom
// Round two hundred and eighty-three: the Trust ledger's first open with many lines. Round two hundred and eighty made its search
// quick with 300 lines and left the first open, which took about 0.3 to 0.6 s to draw in happy-dom. Measured: a row's own words
// cost little; the ledger drew every row three times as it opened (the lines read, the count said, Add a line's check), each draw
// building every row's menu, and once more for every key typed in the search; and building the rows' elements is most of what is
// left. Now a row (`LedgerRow`) is drawn again only when what it shows changes, its menu's items are worked out only when it opens,
// and as the ledger first fills it draws the first `FIRST_ROWS` rows at once and the rest after the first paint, a chunk at a time,
// in reading order. Every row is then in the page, so Tab, the browser's own find, a search and a link to a line reach a line far
// down as they reach one near the top; a link to a line, and every press that moves the keyboard, draws them all at once first.
// The earned leash's dates (`state/leash.ts` `defaultFormatDay`) now come from one kept formatter too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { invalidateLoadCache } from "../common/hooks";
import { defaultFormatDay } from "../../state/leash";
import { RowMenu } from "./SettingsUi";
import { FIRST_ROWS, TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const APPS = ["notes", "mail", "files", "canvas", "photos", "calendar", "terminal", "editor", "browser", "music"];
let root: HTMLElement;
let lines: HostTrustLine[] = [];

/** Line `i`: a yes for one app's actions (every seventh a block), a task's every third, each ending a day after the one before. */
const line = (i: number): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: i % 3 ? "you" : "task", decision: i % 7 ? "allow" : "deny",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: `${APPS[i % APPS.length]}${i}.*`, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - (2 + (i % 40)) * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active",
});
const many = (n: number) => { lines = Array.from({ length: n }, (_, i) => line(i)); };
const yesCount = () => lines.filter((l) => l.decision === "allow").length;

// How often a row's menu was drawn: once per row drawn, since every row the ledger lists here has one.
let menusDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  forgetLedgerPicks();
  invalidateLoadCache();
  menusDrawn = 0;
  options.diffed = (v: VNode) => { if (v.type === RowMenu) menusDrawn++; before?.(v); };
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "revokeTrust").mockImplementation((async (id: string) => { lines = lines.map((l) => (l.id === id ? { ...l, status: "revoked", revokedAt: Date.now() } : l)); return {}; }) as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { options.diffed = before; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); invalidateLoadCache(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const ledger = (focusLine?: string) => h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, focusLine });
const rowCount = () => root.querySelectorAll("li.tl-row:not(.static)").length;
/** Every row drawn: the chunks after the first paint, a frame and a task each. */
const filled = async () => { for (let k = 0; k < 40 && rowCount() < yesCount(); k++) await flush(5); };
/**
 * A first open as a person meets it: nothing read before, the lines read, the first rows drawn (`first`, the first paint), then the
 * rest (`whole`). Returns both times.
 */
const open = async (focusLine?: string): Promise<{ first: number; whole: number }> => {
  act(() => { render(null, root); });
  invalidateLoadCache();
  forgetLedgerPicks();
  menusDrawn = 0;
  const t = performance.now();
  act(() => { render(ledger(focusLine), root); });
  await flush(); await flush();
  const first = performance.now() - t;
  await filled();
  return { first, whole: performance.now() - t };
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const row = (i: number) => must(document.getElementById(`tl-line-rule_r${i}`));
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
const type = async (text: string) => { await act(async () => { const s = search(); s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); }); };
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); await Promise.resolve(); }); await flush(); await flush(); };

describe("the Trust ledger's first open with many lines", () => {
  for (const n of [300, 500]) {
    it(`draws the first rows at once and all ${n} lines soon after, each row once, in reading order`, async () => {
      many(n);
      // The fastest of four opens, so a busy machine does not fail it. Before this round the whole list was drawn before the first
      // paint, in about 0.2 s for 300 lines and 0.3 s for 500 here at best; the bounds are far above, only to catch a ledger that
      // draws every row before it paints again, or draws its rows many times.
      const times: { first: number; whole: number }[] = [];
      let firstDrawn = 0;
      for (let k = 0; k < 4; k++) {
        times.push(await open());
        expect(rowCount()).toBe(yesCount());
      }
      // The first paint holds the first rows only, the top of the list.
      act(() => { render(null, root); });
      invalidateLoadCache();
      act(() => { render(ledger(), root); });
      await flush(); await flush();
      firstDrawn = rowCount();
      expect(firstDrawn).toBe(FIRST_ROWS);
      expect(rows()[0]?.id).toBe("tl-line-rule_r1");
      menusDrawn = 0;
      await filled();
      // The rest are drawn once each, and the ones already drawn are not drawn again.
      expect(menusDrawn).toBe(yesCount() - FIRST_ROWS);
      const first = Math.min(...times.map((x) => x.first));
      const whole = Math.min(...times.map((x) => x.whole));
      console.info(`Trust ledger, ${n} lines: first paint ${first.toFixed(0)} ms, every row ${whole.toFixed(0)} ms at best (happy-dom); ${times.map((x) => `${x.first.toFixed(0)}/${x.whole.toFixed(0)}`).join(", ")}`);
      expect(first).toBeLessThan(600);
      expect(whole).toBeLessThan(n === 300 ? 1500 : 2500);
      // In reading order, ends soonest first, the last line last.
      const ids = rows().map((r) => r.id);
      expect(ids).toHaveLength(yesCount());
      expect(ids[0]).toBe("tl-line-rule_r1");
      expect(ids.at(-1)).toBe(`tl-line-rule_r${n - 1}`);
    });
  }

  it("leaves the rows a key typed in the search keeps, and draws none again when the status line speaks", async () => {
    many(500);
    await open();
    // Let the count be said after the pause in typing, then type: the ledger draws again, the rows it keeps do not.
    menusDrawn = 0;
    await flush(10);
    expect(menusDrawn).toBe(0);
    await type("notes");
    const notes = lines.filter((l) => l.decision === "allow" && l.action.startsWith("notes"));
    expect(rows().map((r) => r.id)).toEqual(notes.map((l) => `tl-line-${l.id.replace(":", "_")}`));
    // The rows that "notes" keeps were already drawn; they are not drawn again.
    expect(menusDrawn).toBe(0);
    await type("");
    // Clearing the search draws the rows it had hidden at once (the list has been drawn whole once), and only those.
    expect(rows()).toHaveLength(yesCount());
    expect(menusDrawn).toBe(yesCount() - notes.length);
  });

  it("lands on a line a link names far down at once, with its Details open, and finds a line far down by search", async () => {
    many(500);
    act(() => { render(ledger("rule:r493"), root); });
    await flush(); await flush();
    // A link draws every row at once, so its line is there to land on.
    expect(rowCount()).toBe(yesCount());
    expect(document.activeElement).toBe(row(493));
    expect(row(493).querySelector(".tl-details")).toBeTruthy();
    expect(said()).toMatch(/^This is the permission that allowed it: /);
    await type("photos494");
    expect(rows().map((r) => r.id)).toEqual(["tl-line-rule_r494"]);
  });

  it("searches every line while the rest are still being drawn", async () => {
    many(500);
    act(() => { render(ledger(), root); });
    await flush(); await flush();
    expect(rowCount()).toBe(FIRST_ROWS);
    await type("photos494");
    expect(rows().map((r) => r.id)).toEqual(["tl-line-rule_r494"]);
    await type("");
    await filled();
    expect(rowCount()).toBe(yesCount());
  });

  it("keeps a far row's presses current: Strike lands on its Restore, and its menu opens its Details", async () => {
    many(500);
    await open();
    const strike = must(row(481).querySelector<HTMLButtonElement>(".tl-strike"));
    strike.focus();
    await press(strike);
    expect(document.activeElement).toBe(row(481).querySelector(".tl-restore"));
    expect(said()).toMatch(/^Removed: /);
    // The menu's items are worked out as it opens, from the ledger as it is now.
    await press(must(row(478).querySelector<HTMLButtonElement>('button[aria-label^="More for: "]')));
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((m) => m.textContent?.trim());
    expect(items).toEqual(["Details"]);
    await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === "Details")));
    expect(row(478).querySelector(".tl-details")).toBeTruthy();
    expect(said()).toMatch(/^Details open: /);
    expect(document.activeElement).toBe(row(478).querySelector(".tl-details"));
  });
});

describe("the earned leash's dates", () => {
  it("are written as toLocaleDateString writes them, from one kept formatter", () => {
    defaultFormatDay(Date.now());
    const make = vi.spyOn(Intl, "DateTimeFormat");
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    const days = [0, Date.UTC(2026, 11, 9, 15, 32), Date.now(), Date.now() + 40 * DAY];
    const got = days.map((ms) => defaultFormatDay(ms));
    expect(make).not.toHaveBeenCalled();
    expect(perDate).not.toHaveBeenCalled();
    perDate.mockRestore();
    expect(got).toEqual(days.map((ms) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "long" })));
    // A value that is not a time reads as it did.
    expect(defaultFormatDay(Number.NaN)).toBe(new Date(Number.NaN).toLocaleDateString([], { day: "numeric", month: "long" }));
  });
});
