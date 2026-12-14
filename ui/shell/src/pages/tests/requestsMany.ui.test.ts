// @vitest-environment happy-dom
// Round two hundred and ninety-two: the Requests page stays quick with many decided requests. Measured first, in happy-dom with the
// real page, with 200 decided requests (the host's cap for the page's read) and 500, and three waiting: the Decided tab drew every
// row before its first paint (about 330 to 390 ms for 200, 760 to 920 ms for 500), the countdown's tick drew every row again each
// second while anything waited, a decision arriving drew every row three times, and a chip drew every row it kept. Now a row is
// drawn again only when what it shows changes, its time comes from a kept formatter (`clock`), and a list fills after its first
// paint as the Trust ledger does (`useRowFill`): the first 60 rows at once, the rest a chunk a frame, every row at once for the
// keyboard, the browser's find and printing. The words, the order and the controls are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { RequestsPage } from "../requests";
import { decidedGroups } from "../requests/logic";
import { FIRST_ROWS } from "../common/rowFill";
import { pendingRequests } from "../../state";
import type { PageProps } from "../common/shell";

const DAY = 86_400_000;
const APPS = ["dev.mini.notes", "dev.mini.files", "dev.mini.terminal", "dev.mini.browser"];
const STATUS = ["allowed", "denied", "expired", "allowed"] as const;
/** Decided request `i`: four apps, the Agent or an outside agent, every status and risk, spread over the last 30 days. */
const req = (i: number, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: `req_${i}`, kind: (["action", "capability", "credential", "action"] as const)[i % 4], action: "notes.create.v1",
  actor: i % 5 === 0 ? { kind: "external", agentId: `ag_${i % 3}`, name: `Agent ${i % 3}` } : { kind: "agent", runId: `run_${i}`, appId: "dev.mini.agent" },
  appId: APPS[i % APPS.length], summary: `Request ${i} with card 4242 4242 4242 4242`, detail: { site: "shop.example", taskTitle: `Task ${i % 7}` },
  risk: (["low", "medium", "high"] as const)[i % 3], status: STATUS[i % 4], decision: i % 4 === 0 ? "allow_once" : i % 4 === 3 ? "allow_task" : i % 4 === 1 ? "deny" : undefined,
  limits: {}, createdAt: Date.now() - (i % 30) * DAY - i * 1000, decidedAt: Date.now() - (i % 30) * DAY - i * 1000 + 5000, expiresAt: Date.now() - 1,
  routedTo: "user", decidedBy: "you", ...o,
}) as ApprovalRequest;
/** A waiting request, expiring `secs` seconds from now. */
const waitingReq = (i: number, secs: number) => req(10_000 + i, { status: "pending", decision: undefined, decidedAt: undefined, decidedBy: undefined, expiresAt: Date.now() + secs * 1000, createdAt: Date.now() - i * 1000 });

let data: ApprovalRequest[] = [];
let root: HTMLElement;
let rowsDrawn = 0;
let pagesDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  vi.spyOn(api, "requests").mockImplementation(async () => structuredClone(data));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
  rowsDrawn = 0; pagesDrawn = 0;
  options.diffed = (v: VNode) => {
    if (v.type === "button" && (v.props as Record<string, unknown>).class === "row") rowsDrawn++;
    if (v.type === RequestsPage) pagesDrawn++;
    before?.(v);
  };
});
afterEach(() => { options.diffed = before; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); pendingRequests.value = []; });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row")];
/** Each row's summary, the second line of its words. */
const titles = () => rows().map((b) => b.children[1]?.children[1]?.textContent ?? "");
const tab = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name);
const chip = (start: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Filter requests"] button')].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(start));
const page = (params: Record<string, unknown> = {}) => h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params } as unknown as PageProps);
/** The page opened on Waiting with its three waiting rows drawn. */
const open = async (params: Record<string, unknown> = {}) => {
  act(() => { render(null, root); });
  act(() => { render(page(params), root); });
  await until(() => rows().length > 0);
};
/** The decided summaries in the order the page lists them, as the page's own grouping orders them. */
const decidedOrder = () => decidedGroups(data).flatMap((g) => g.items).map((r) => `Request ${r.id.slice(4)} with card •••• 4242`);
const keydown = (target: EventTarget, init: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); act(() => { target.dispatchEvent(e); }); return e; };

for (const n of [200, 500]) {
  describe(`the Decided tab with ${n} decided requests`, () => {
    beforeEach(() => { data = [...Array.from({ length: n }, (_, i) => req(i)), waitingReq(1, 600), waitingReq(2, 900), waitingReq(3, 1200)]; });

    it("paints its first 60 rows at once and the rest soon after, each row once, in reading order", async () => {
      // The fastest of four, so a busy machine does not fail it. Before this round the first paint came only with every row (about
      // 330 to 390 ms for 200 here, 760 to 920 ms for 500); the bounds are far above, to catch only a list many times slower.
      const firsts: number[] = [], wholes: number[] = [];
      for (let k = 0; k < 4; k++) {
        await open();
        rowsDrawn = 0;
        const t = performance.now();
        act(() => { tab("Decided")?.click(); });
        firsts.push(performance.now() - t);
        expect(rows()).toHaveLength(FIRST_ROWS);
        expect(titles()).toEqual(decidedOrder().slice(0, FIRST_ROWS));
        await until(() => rows().length === n);
        wholes.push(performance.now() - t);
        expect(rowsDrawn).toBe(n);
      }
      expect(titles()).toEqual(decidedOrder());
      const first = Math.min(...firsts), whole = Math.min(...wholes);
      console.info(`Requests, ${n} decided: first paint ${first.toFixed(0)} ms, every row ${whole.toFixed(0)} ms at best (happy-dom); ${firsts.map((x) => x.toFixed(0)).join(", ")} / ${wholes.map((x) => x.toFixed(0)).join(", ")}`);
      expect(first).toBeLessThan(1500);
      expect(whole).toBeLessThan(n === 200 ? 4000 : 8000);
    }, 60_000);

    it("draws no row again for the countdown's tick, and one row for a decision arriving", async () => {
      await open();
      act(() => { tab("Decided")?.click(); });
      await until(() => rows().length === n);
      // Something waits, so the clock ticks every second while the page is open: the page is drawn again, no row with it.
      rowsDrawn = 0; pagesDrawn = 0;
      await until(() => pagesDrawn > 0, 3000);
      expect(rowsDrawn).toBe(0);
      // A decision arriving: the page reads the requests again; only the newly decided row is drawn.
      const times: number[] = [];
      for (let k = 1; k <= 3; k++) {
        // Decided an hour ago (the host's time), so it lands among today's rows and the row shown on the right stays the newest.
        data = data.map((r) => (r.id === `req_${10_000 + k}` ? { ...r, status: "allowed", decision: "allow_once", decidedAt: Date.now() - 3_600_000 } as ApprovalRequest : r));
        rowsDrawn = 0;
        const t = performance.now();
        act(() => { pendingRequests.value = data.filter((r) => r.status === "pending"); });
        await until(() => rows().length === n + k);
        times.push(performance.now() - t);
        expect(rowsDrawn).toBe(1);
      }
      expect(titles()).toEqual(decidedOrder());
      console.info(`Requests, ${n} decided: a decision arriving ${Math.min(...times).toFixed(0)} ms at best, one row drawn (happy-dom)`);
      expect(Math.min(...times)).toBeLessThan(1000);
    }, 30_000);

    it("a chip that narrows the list draws no row it keeps, and letting it go fills again from the rows already there", async () => {
      await open();
      act(() => { tab("Decided")?.click(); });
      await until(() => rows().length === n);
      const denied = n / 4;
      rowsDrawn = 0;
      act(() => { chip("Status: Denied")?.click(); });
      expect(rows()).toHaveLength(denied);
      // The first row kept is now the one shown on the right, so it alone is drawn again.
      expect(rowsDrawn).toBeLessThanOrEqual(1);
      act(() => { chip("Status: Denied")?.click(); });
      expect(rows()).toHaveLength(Math.max(FIRST_ROWS, denied));
      expect(titles()).toEqual(decidedOrder().slice(0, Math.max(FIRST_ROWS, denied)));
      await until(() => rows().length === n);
      expect(titles()).toEqual(decidedOrder());
    }, 30_000);
  });
}

describe("the Requests list's rows", () => {
  beforeEach(() => { data = [...Array.from({ length: 200 }, (_, i) => req(i)), waitingReq(1, 30), waitingReq(2, 900), waitingReq(3, 1200)]; });

  it("say the same words as before, the time from a kept formatter, and redraw only a countdown that changed", async () => {
    await open();
    expect(rows()).toHaveLength(3);
    // The one expiring under a minute counts down by the second; the two others say "expires in 15 min" and "20 min" all along.
    expect(rows()[0]?.textContent).toMatch(/expires in \d+ s/);
    rowsDrawn = 0;
    await until(() => rowsDrawn > 0, 3000);
    expect(rowsDrawn).toBe(1);
    act(() => { tab("Decided")?.click(); });
    await until(() => rows().length === 200);
    const first = decidedGroups(data)[0]?.items[0];
    expect(first).toBeDefined();
    if (!first) return;
    const hhmm = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    const decided = hhmm(first.decidedAt ?? first.createdAt), asked = hhmm(first.createdAt);
    // Drawn again, the list and the detail write their times from kept formatters: no new one, no toLocaleTimeString.
    const make = vi.spyOn(Intl, "DateTimeFormat");
    const perTime = vi.spyOn(Date.prototype, "toLocaleTimeString");
    act(() => { render(page({ again: 1 }), root); });
    expect(make).not.toHaveBeenCalled();
    expect(perTime).not.toHaveBeenCalled();
    expect(rows()[0]?.textContent).toContain(decided);
    expect(rows()[0]?.textContent).toContain(`Request ${first.id.slice(4)} with card •••• 4242`);
    expect(rows()[0]?.textContent).toContain("Allowed once");
    expect(rows()[0]?.textContent).toContain("Low risk");
    // The detail on the right says when it was asked in the same words as before.
    expect(root.textContent).toContain(`asked ${asked}`);
  }, 30_000);

  it("a link to a request far down draws every row at once", async () => {
    const far = decidedGroups(data).flatMap((g) => g.items)[190];
    expect(far).toBeDefined();
    act(() => { render(page({ id: far?.id }), root); });
    // The page turns to Decided once the requests are read, with every row drawn in that same draw.
    await until(() => tab("Decided")?.getAttribute("aria-selected") === "true");
    expect(rows()).toHaveLength(200);
    expect(rows().find((b) => b.getAttribute("aria-current") === "true")?.textContent).toContain(`Request ${far?.id.slice(4)} with`);
  }, 30_000);
});

describe("while the Decided list is still filling", () => {
  beforeEach(() => { data = [...Array.from({ length: 200 }, (_, i) => req(i)), waitingReq(1, 600)]; });
  /** Decided picked with every row after the first paint held back, so the list stays half drawn until a test lets it go. */
  const halfDrawn = async () => {
    await open();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    act(() => { tab("Decided")?.click(); });
    await flush();
    expect(rows()).toHaveLength(FIRST_ROWS);
  };

  it("the browser's find keys and printing draw every row at once, taking nothing from the key", async () => {
    await halfDrawn();
    const e = keydown(window, { key: "f", ctrlKey: true });
    expect(rows()).toHaveLength(200);
    expect(e.defaultPrevented).toBe(false);
    await halfDrawn();
    act(() => { window.dispatchEvent(new Event("beforeprint")); });
    expect(rows()).toHaveLength(200);
    expect(titles()).toEqual(decidedOrder());
  });

  it("the keyboard entering the list draws every row on Preact's next turn, and Tab in it at once", async () => {
    await halfDrawn();
    const list = rows()[0]?.parentElement?.parentElement;
    expect(list).toBeTruthy();
    act(() => { rows()[0]?.focus(); });
    await flush();
    expect(rows()).toHaveLength(200);
    await halfDrawn();
    const last = rows()[FIRST_ROWS - 1];
    expect(last).toBeTruthy();
    if (!last) return;
    last.focus();
    keydown(last, { key: "Tab" });
    expect(rows()).toHaveLength(200);
    expect(document.activeElement).toBe(last);
  });

  it("listens to the window only while filling, and not once it is whole or closed", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const mine = (s: typeof add) => s.mock.calls.filter(([t]) => t === "keydown" || t === "beforeprint").map(([t, f]) => [t, f]);
    await halfDrawn();
    expect(mine(add).map(([t]) => t).sort()).toEqual(["beforeprint", "keydown"]);
    // Closing the page while it fills takes both away.
    act(() => { render(null, root); });
    expect(mine(remove)).toEqual(expect.arrayContaining(mine(add)));
    // Once every row is drawn, the window is listened to no more.
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    add.mockClear(); remove.mockClear();
    await open();
    act(() => { tab("Decided")?.click(); });
    await until(() => rows().length === 200);
    await flush();
    expect(mine(remove)).toEqual(expect.arrayContaining(mine(add)));
    expect(mine(add)).toHaveLength(2);
  });
});
