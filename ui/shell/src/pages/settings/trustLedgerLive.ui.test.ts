// @vitest-environment happy-dom
// Round two hundred and ninety-eight: the Trust ledger keeps every line it showed when `trust.changed` arrives. Round two hundred
// and ninety-five found Activity dropping rows it showed when a live read put only the newest page in place of what was loaded;
// this checks the ledger for the same. The ledger does not page: each read is every line the host keeps (at most 500, struck ones
// for 30 days), and `trust.changed` reads them all again, so a line a read leaves out is one the host no longer lists (forgotten,
// disconnected, ended more than 30 days ago). With 300 lines, filled a chunk at a time after the first paint, a line added, one
// struck elsewhere and one renewed elsewhere keep every row shown, each once, and draw again only the rows whose words changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { invalidateLoadCache } from "../common/hooks";
import { rulesTick } from "../../state";
import { RowMenu } from "./SettingsUi";
import { FIRST_ROWS, TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import { keepHeld, sameData } from "../common/keepHeld";

const DAY = 86_400_000;
const N = 300;
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let reads = 0;

/** Line `i`: a yes for one action, each ending a day after the one before. */
const line = (i: number, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: "you", decision: "allow",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: `notes${i}.*`, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - 2 * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

let menusDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  forgetLedgerPicks();
  invalidateLoadCache();
  lines = Array.from({ length: N }, (_, i) => line(i));
  reads = 0; menusDrawn = 0;
  options.diffed = (v: VNode) => { if (v.type === RowMenu) menusDrawn++; before?.(v); };
  vi.spyOn(api, "trust").mockImplementation((async () => { reads++; return { lines: structuredClone(lines) }; }) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { options.diffed = before; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const ids = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.id);
/** `trust.changed` as the shell hears it, then the ledger's read of the lines and its draw. */
const changed = async () => {
  const n = reads;
  act(() => { rulesTick.value++; });
  await until(() => reads > n);
  await flush(); await flush();
};
/** Every row once, and every row of `was` still there. */
const keptAll = (was: string[]) => {
  const now = ids();
  expect(new Set(now).size).toBe(now.length);
  expect(was.filter((id) => !now.includes(id))).toEqual([]);
};
const restoreOf = (i: number) => document.getElementById(`tl-line-rule_r${i}`)?.querySelector<HTMLButtonElement>("button.tl-restore, button[aria-label^='Restore']");

describe("keeping the objects a list held", () => {
  it("compares read data all through", () => {
    expect(sameData({ a: 1, b: [1, { c: "x" }], d: null }, { b: [1, { c: "x" }], a: 1, d: null })).toBe(true);
    expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameData([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(sameData({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(sameData(Number.NaN, Number.NaN)).toBe(true);
  });

  it("keeps the held object for an item read the same, takes the read's for one changed, and never keeps an item the read lacks", () => {
    const held = [line(1), line(2), line(3)];
    const next = [structuredClone(held[2]), { ...structuredClone(held[0]), uses: 2 }, line(4)];
    const out = keepHeld(held, next);
    expect(out.map((l) => l.id)).toEqual(["rule:r3", "rule:r1", "rule:r4"]);
    expect(out[0]).toBe(held[2]);
    const same = keepHeld(held, held.map((l) => structuredClone(l)));
    same.forEach((l, k) => { expect(l).toBe(held[k]); });
    expect(out[1]).toBe(next[1]);
    expect(keepHeld(undefined, next)).toBe(next);
  });
});

describe("the Trust ledger, with a live change after every row is drawn", () => {
  it("keeps every line it showed, each once, as lines are added, struck and renewed elsewhere", async () => {
    act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false }), root); });
    await until(() => ids().length > 0);
    // It fills after its first paint, a chunk at a time, as round two hundred and eighty-three made it.
    expect(ids().length).toBeLessThanOrEqual(N);
    expect(ids().length).toBeGreaterThanOrEqual(Math.min(FIRST_ROWS, N));
    await until(() => ids().length === N);
    const shown = ids();

    // A line added elsewhere: one more row, every row before kept, only the new one drawn.
    lines = [...lines, line(1000, { expiresAt: Date.now() + 30.5 * DAY })];
    menusDrawn = 0;
    await changed();
    await until(() => ids().length === N + 1);
    keptAll(shown);
    expect(ids()).toContain("tl-line-rule_r1000");
    expect(menusDrawn).toBe(1);

    // A line far down struck elsewhere: it stays, struck, with Restore; every other row kept and not drawn again.
    lines = lines.map((l) => (l.id === "rule:r280" ? { ...l, status: "revoked", revokedAt: Date.now() } : l));
    menusDrawn = 0;
    await changed();
    await until(() => restoreOf(280) != null);
    expect(ids()).toHaveLength(N + 1);
    keptAll(shown);
    expect(menusDrawn).toBeLessThanOrEqual(1);

    // A line renewed elsewhere, its end moved: it moves in the list, and nothing is lost or doubled.
    lines = lines.map((l) => (l.id === "rule:r3" ? { ...l, expiresAt: Date.now() + 200 * DAY } : l));
    await changed();
    expect(ids()).toHaveLength(N + 1);
    keptAll(shown);

    // Many changes in one read: still every row once.
    lines = [...lines.map((l, k) => (k % 10 === 0 ? { ...l, uses: 3, lastUsedAt: Date.now() } : l)), line(1001), line(1002)];
    const touched = lines.filter((l) => l.uses === 3).length + 2;
    menusDrawn = 0;
    await changed();
    await until(() => ids().length === N + 3);
    keptAll(shown);
    // Only the rows whose lines changed, and the two new ones, are drawn again.
    expect(menusDrawn).toBeLessThanOrEqual(touched);
  });

  it("takes away only a line the host no longer lists", async () => {
    act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false }), root); });
    await until(() => ids().length === N);
    const shown = ids();
    lines = lines.filter((l) => l.id !== "rule:r150");
    await changed();
    await until(() => ids().length === N - 1);
    keptAll(shown.filter((id) => id !== "tl-line-rule_r150"));
    expect(ids()).not.toContain("tl-line-rule_r150");
  });
});
