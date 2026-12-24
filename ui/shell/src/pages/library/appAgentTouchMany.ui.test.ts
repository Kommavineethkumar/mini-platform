// @vitest-environment happy-dom
// Round two hundred and eighty-nine: an app's Trust area stays quick with many lines. Rounds two hundred and eighty to two hundred
// and eighty-six made the Settings Trust ledger quick with 300 to 500 lines; this round measured the other places that list them.
// The pane's Trust ledger sheet is that same ledger, and the decided card's lookup is one pass over the lines, so both were already
// quick. An app's own page was not: its Agents in this app list (AppAgentTouch.tsx) wrote up to four dates for each yes with a new
// formatter each (`clock` and `dayHeading`), a press there (Revoke, its Undo, Ask me first) drew every row again at least twice, and
// the Granted table wrote each grant's end with a new formatter too (`grantUntil`). Now those dates come from kept formatters
// (`dateWords`), in the same words, and a row (`AgentYesRow`) is drawn again only when what it shows changes, its presses reaching
// the list's current state through one ref. Every row is still drawn, in order; no words or controls change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { Grant, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { invalidateLoadCache } from "../common/hooks";
import { clock, dayHeading } from "../common/format";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { AppAgentTouch } from "./AppAgentTouch";
import { AppSettings } from "./AppSettings";
import { grantUntil } from "./logic";
import { appAgentYeses } from "./appAgentYeses";
import { hostLedgerLines } from "../settings/trustLogic";

const DAY = 86_400_000;
const APP = "dev.mini.notes";
const ACTIONS = Array.from({ length: 12 }, (_, i) => ({ id: `notes.a${i}.v1`, title: `Action ${i}`, sideEffect: ["none", "local", "external", "destructive"][i % 4] }));
const CAPS = ["host.fs", "net.fetch", "host.pty", "vault", "clipboard.read", "clipboard.write", "media.mic", "media.camera"];
let root: HTMLElement;
let lines: HostTrustLine[] = [];

/** Yes `i` for one of Notes' actions, given by the person or a task, used or not, each ending a day after the one before. */
const line = (i: number): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: i % 3 ? "you" : "task", decision: "allow",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: ACTIONS[i % ACTIONS.length].id, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - (2 + (i % 40)) * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active", uses: i % 4, lastUsedAt: Date.now() - (2 + (i % 9)) * DAY,
}) as HostTrustLine;
const grant = (i: number): Grant => ({
  id: `g${i}`, appId: APP, capability: CAPS[i % CAPS.length], constraints: {}, scope: { kind: "user" }, decision: "allow",
  grantedBy: i % 2 ? "request" : "install", createdAt: Date.now() - i * DAY, expiresAt: Date.now() + (i + 1) * 3_600_000,
}) as unknown as Grant;

const client = {
  trust: vi.fn(async () => ({ lines })),
  revokeTrust: vi.fn(async (id: string) => { lines = lines.map((l) => (l.id === id ? { ...l, status: "revoked", revokedAt: Date.now() } : l)); return {}; }),
  restoreTrust: vi.fn(async () => ({})),
};

// How often a yes's row was drawn: its `li` is diffed once each time the row is drawn.
let rowsDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  resetLabsForTest();
  invalidateLoadCache();
  lines = Array.from({ length: 300 }, (_, i) => line(i));
  rowsDrawn = 0;
  for (const f of Object.values(client)) f.mockClear();
  options.diffed = (v: VNode) => { if (v.type === "li" && (v.props as Record<string, unknown>)["data-testid"] === "app-agent") rowsDrawn++; before?.(v); };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { options.diffed = before; act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and at most 50, until `done`. */
const until = async (done: () => boolean) => { for (let k = 0; k < 50 && !done(); k++) await flush(); expect(done()).toBe(true); };
const rows = () => [...root.querySelectorAll<HTMLElement>('[data-testid="app-agent"]')];
const list = (extra: Record<string, unknown> = {}) =>
  h(AppAgentTouch, { appId: APP, appName: "Notes", actions: ACTIONS, api: client as never, notify: vi.fn(), onYeses: () => {}, ...extra });
/** A first open of the list: nothing on screen, the ledger read, every row drawn. Returns how long it took. */
const open = async (): Promise<number> => {
  act(() => render(null, root));
  const t = performance.now();
  act(() => render(list(), root));
  await until(() => rows().length === 300);
  return performance.now() - t;
};

describe("the dates an app's Trust area writes", () => {
  it("are the words toLocaleTimeString and toLocaleDateString wrote, from one kept formatter each", () => {
    const at = [Date.UTC(2026, 0, 5, 7, 3), Date.UTC(2026, 6, 30, 23, 59), Date.now() + 9 * DAY];
    for (const t of at) {
      expect(clock(t)).toBe(new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }));
      expect(dayHeading(t, t + 5 * DAY)).toBe(new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
      expect(grantUntil(t, t - 1)).toBe(`Until ${new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`);
    }
    expect(dayHeading(Date.now())).toBe("Today");
    expect(grantUntil(undefined)).toBe("Always");
    expect(grantUntil(Date.now() - 1)).toBe("Expired");
    expect(clock(Number.NaN)).toBe("Invalid Date");
    // A grant kept "forever" may end past the last day a Date can hold: written as toLocaleTimeString wrote it, never a throw.
    expect(grantUntil(9e15, 0)).toBe(`Until ${new Date(9e15).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`);
    expect(dayHeading(-9e15)).toBe(new Date(-9e15).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
    // Once made, writing more makes no formatter and calls no toLocale…String.
    const make = vi.spyOn(Intl, "DateTimeFormat");
    const perTime = vi.spyOn(Date.prototype, "toLocaleTimeString");
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    for (let i = 0; i < 300; i++) { clock(at[0] + i * 60_000); dayHeading(at[1] + i * DAY); grantUntil(Date.now() + i * 3_600_000); }
    expect(make).not.toHaveBeenCalled();
    expect(perTime).not.toHaveBeenCalled();
    expect(perDate).not.toHaveBeenCalled();
  });
});

describe("Agents in this app with 300 permissions", () => {
  it("draws every row once as it opens, in order, quickly, and writes no date with a new formatter", async () => {
    // The fastest of five opens, so a busy machine does not fail it. Before this round an open took about 100 to 115 ms here at best
    // and a draw of the list with nothing changed about 40 to 50 ms; the bounds are far above, only to catch a list that is many
    // times slower. What guards this round is the counts: no new formatter, and no row drawn again when nothing on it changed.
    const times: number[] = [];
    for (let k = 0; k < 5; k++) times.push(await open());
    expect(rows().map((r) => r.getAttribute("data-line"))).toEqual(appAgentYeses(hostLedgerLines(lines, Date.now()), APP, ACTIONS).map((y) => y.hold.line.id));
    expect(new Set(rows().map((r) => r.getAttribute("data-line")))).toEqual(new Set(lines.map((l) => l.id)));
    // Each row's words are as the list wrote them before: what it lets the agent do, its end and its use.
    const row = (i: number) => rows().find((r) => r.getAttribute("data-line") === `rule:r${i}`);
    expect(row(0)?.textContent).toContain("Covers Action 0.");
    expect(row(0)?.textContent).toContain(`Ends ${dayHeading(lines[0].expiresAt ?? 0).replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}, ${clock(lines[0].expiresAt ?? 0)}.`);
    expect(row(1)?.textContent).toContain("Used 1 time, last ");
    const make = vi.spyOn(Intl, "DateTimeFormat");
    const perTime = vi.spyOn(Date.prototype, "toLocaleTimeString");
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    rowsDrawn = 0;
    times.push(await open());
    expect(rowsDrawn).toBe(300);
    expect(make).not.toHaveBeenCalled();
    expect(perTime).not.toHaveBeenCalled();
    expect(perDate).not.toHaveBeenCalled();
    // The list drawn again with nothing on its rows changed (here, a new `onYeses` from the page) draws no row again.
    const redraws: number[] = [];
    rowsDrawn = 0;
    for (let k = 0; k < 5; k++) {
      const t = performance.now();
      act(() => render(list({ onYeses: () => {} }), root));
      redraws.push(performance.now() - t);
    }
    expect(rowsDrawn).toBe(0);
    const first = Math.min(...times);
    const redraw = Math.min(...redraws);
    console.info(`Agents in this app, 300 permissions: open ${first.toFixed(0)} ms, a draw with nothing changed ${redraw.toFixed(1)} ms at best (happy-dom); ${times.map((x) => x.toFixed(0)).join(", ")}`);
    expect(first).toBeLessThan(1000);
    expect(redraw).toBeLessThan(200);
  });

  it("Revoke on a row far down strikes that line, draws only what changed, and is quick", async () => {
    // Before this round a press drew all 300 rows twice (600), in about 110 ms here at best, from the press to the list settled.
    const times: number[] = [];
    for (const i of [281, 263, 245, 227]) {
      lines = Array.from({ length: 300 }, (_, k) => line(k));
      client.revokeTrust.mockClear();
      await open();
      // A draw that left the row alone first, so its press goes through the list's current state.
      act(() => render(list({ onYeses: () => {} }), root));
      const button = rows().find((r) => r.getAttribute("data-line") === `rule:r${i}`)?.querySelector("button");
      expect(button?.getAttribute("aria-label")).toBe(`Revoke Agent's permission for Action ${i % 12}`);
      rowsDrawn = 0;
      const t = performance.now();
      await act(async () => { button?.click(); });
      await until(() => !rows().some((r) => r.getAttribute("data-line") === `rule:r${i}`) && rows().every((r) => !r.querySelector("button")?.disabled));
      times.push(performance.now() - t);
      expect(client.revokeTrust).toHaveBeenCalledTimes(1);
      expect(client.revokeTrust).toHaveBeenCalledWith(`rule:r${i}`);
      expect(root.querySelector('[data-testid="app-agent-revoked"]')?.getAttribute("data-line")).toBe(`rule:r${i}`);
      expect(rows()).toHaveLength(299);
      // Only the struck line's row, now under Revoked with its Undo, was drawn: none of the 299 left.
      expect(rowsDrawn).toBe(0);
    }
    const best = Math.min(...times);
    console.info(`Agents in this app, 300 permissions: a Revoke ${best.toFixed(0)} ms at best (happy-dom); ${times.map((x) => x.toFixed(0)).join(", ")}`);
    expect(best).toBeLessThan(500);
  });

  it("Open on a yes it can't revoke here calls the page's opener with that line, after draws that left the row alone", async () => {
    lines = lines.map((l, i) => (i === 290 ? { ...l, source: "org", locked: { orgId: "o1" }, revocable: "admin-only" } as HostTrustLine : l));
    const onOpenLine = vi.fn();
    act(() => render(list({ onOpenLine }), root));
    await until(() => rows().length === 300);
    const later = vi.fn();
    act(() => render(list({ onOpenLine: later }), root));
    const row = rows().find((r) => r.getAttribute("data-line") === "rule:r290");
    await act(async () => { row?.querySelector("button")?.click(); });
    expect(onOpenLine).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledWith("rule:r290");
  });
});

describe("an app's page with 300 grants and 300 permissions", () => {
  it("opens quickly with each yes's row drawn once, and a key typed in its settings stays quick", async () => {
    labTouch.value = true;
    const app = {
      id: APP, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: {
        id: APP, name: "Notes", version: "1.0.0", publisher: { name: "Mini" }, views: [], actions: ACTIONS, capabilities: CAPS.map((id) => ({ id })),
        settings: [{ key: "folder", title: "Folder", type: "string" }],
      },
      grants: Array.from({ length: 300 }, (_, i) => grant(i)), settings: { folder: "" },
    };
    vi.spyOn(api, "app").mockResolvedValue(app as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
    const revoke = vi.spyOn(api, "revokeTrust");
    const save = vi.spyOn(api, "saveSettings");
    const times: number[] = [];
    const keys: number[] = [];
    const drawn: number[] = [];
    let typed = 0;
    for (let k = 0; k < 4; k++) {
      act(() => render(null, root));
      invalidateLoadCache();
      rowsDrawn = 0;
      const t = performance.now();
      act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
      await until(() => rows().length === 300 && !!root.querySelector('[data-testid="action-agent-free"]'));
      times.push(performance.now() - t);
      drawn.push(rowsDrawn);
      // Typing in the app's own settings draws the page again on every key; the list, its props unchanged, is left alone.
      const field = root.querySelector<HTMLInputElement>('[data-app-setting="folder"] input');
      if (!field) throw new Error("No setting field");
      rowsDrawn = 0;
      for (const text of ["N", "No", "Not", "Note", "Notes"]) {
        const t2 = performance.now();
        act(() => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
        keys.push(performance.now() - t2);
        typed++;
      }
      expect(rowsDrawn).toBe(0);
    }
    // Before this round the page opened in about 215 to 275 ms here at best, and a key typed there took about 5 to 7 ms, as now (the
    // page's own draws already left the list alone); the bounds are far above, only to catch a page many times slower.
    expect(drawn).toEqual([300, 300, 300, 300]);
    expect(typed).toBe(20);
    expect(rows().map((r) => r.getAttribute("data-line"))).toEqual(appAgentYeses(hostLedgerLines(lines, Date.now()), APP, ACTIONS).map((y) => y.hold.line.id));
    expect(root.textContent).toContain(`Until ${clock(app.grants[0].expiresAt ?? 0)}`);
    expect(revoke).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    const best = Math.min(...times);
    const key = Math.min(...keys);
    console.info(`An app's page, 300 grants and 300 permissions: open ${best.toFixed(0)} ms, a key typed in its settings ${key.toFixed(1)} ms at best (happy-dom); ${times.map((x) => x.toFixed(0)).join(", ")}; keys ${keys.map((x) => x.toFixed(0)).join(", ")}`);
    expect(best).toBeLessThan(2000);
    expect(key).toBeLessThan(200);
  });
});
