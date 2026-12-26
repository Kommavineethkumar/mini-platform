// @vitest-environment happy-dom
// "How your time with Mini went": one day, one week beside the last, saved views, export and links on the Activity page, and an
// older host that cannot tell of a day, which leaves the page as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent, ActivityTally } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { dayKey, dayStart, hourName, stepDay } from "../activity/day";
import { refreshViews } from "../activity/savedViews";
import { clock } from "../common/format";
import { invalidateLoadCache } from "../common/hooks";
import type { PageProps } from "../common/shell";

const today = dayKey(Date.now()), past = stepDay(today, -20);
const agent = { kind: "agent", runId: "r", appId: "dev.mini.agent" }, you = { kind: "user" };
const ev = (id: string, at: number, over: object = {}): ActivityEvent => ({ id, at, actor: you, kind: "action.invoke", appId: "dev.mini.notes", action: "x.v1", summary: `Did ${id}`, result: "ok", detail: { sideEffect: "local" }, ...over }) as ActivityEvent;
let pool: ActivityEvent[] = [], root: HTMLElement, reads: Record<string, unknown>[] = [], toast: ReturnType<typeof vi.fn>;

/** What the host counts, from the same events. */
function tally(since: number, until: number, byHour: boolean): ActivityTally[] {
  const m = new Map<string, ActivityTally>();
  for (const e of pool.filter((x) => x.at >= since && x.at < until)) {
    const hour = new Date(e.at).getHours(), key = `${e.actor.kind}|${e.appId}|${byHour ? hour : ""}`;
    const t = m.get(key) ?? { actor: e.actor.kind, appId: e.appId, ...(byHour ? { hour } : {}), count: 0, lookUps: 0, changes: 0, denied: 0, failed: 0, decided: 0, refused: 0, first: e.at, last: e.at };
    t.count++; t.first = Math.min(t.first, e.at); t.last = Math.max(t.last, e.at);
    if (e.result === "ok") t.changes++; else t.denied++;
    m.set(key, t);
  }
  return [...m.values()];
}

beforeEach(() => {
  invalidateLoadCache(); localStorage.clear(); refreshViews(); reads = []; toast = vi.fn();
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  const nine = dayStart(past, 9);
  pool = [
    ...Array.from({ length: 200 }, (_, i) => ev(`n${1000 - i}`, Date.now() - 1000 - i * 60_000)),
    ev("b3", nine + 3 * 3_600_000, { actor: agent, appId: "dev.mini.teamboard", result: "denied" }),
    ev("b2", nine + 3 * 3_600_000 - 60_000, { actor: agent, appId: "dev.mini.teamboard" }),
    ev("b1", nine + 60_000),
  ].sort((a, b) => b.at - a.at);
  vi.spyOn(api, "activity").mockImplementation(async (f = {}) => {
    reads.push(f);
    return structuredClone(pool.filter((e) => (f.before === undefined || e.at < f.before) && (f.since === undefined || e.at >= f.since) && (!f.result || e.result === f.result)).slice(0, f.limit ?? 60));
  });
  vi.spyOn(api, "activityStats").mockImplementation(async (_weeks, more = {}) => ({
    days: Array.from({ length: 140 }, (_, i) => ({ date: stepDay(today, i - 139), count: 1 })), totals: { actions: 203 }, ...(more.tz ? { local: true } : {}),
    ...(more.windows ? { oldest: pool.at(-1)?.at ?? null, windows: more.windows.split(",").map((w) => { const [since, until] = w.split(":").map(Number) as [number, number]; return { since, until, rows: tally(since, until, more.by === "hour") }; }) } : {}),
  }));
  vi.spyOn(api, "agents").mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); invalidateLoadCache(); });

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const until = async (done: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const lines = () => [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((r) => r.children[1]?.textContent ?? "");
const button = (name: string | RegExp): HTMLButtonElement => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const n = x.getAttribute("aria-label") ?? x.textContent ?? ""; return typeof name === "string" ? n.trim() === name : name.test(n); });
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const press = (name: string | RegExp) => act(() => { button(name).click(); });
const open = async (params: Record<string, unknown> = {}) => {
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast, params } as unknown as PageProps), root); });
  await until(() => lines().length > 0 || !!root.querySelector(".act-one"));
};

describe("one day of Activity", () => {
  it("opens from the grid, reads that day alone, and tells it in sentences that filter", async () => {
    await open();
    const cells = [...root.querySelectorAll<HTMLButtonElement>(".mini-heat-day")];
    expect(cells).toHaveLength(140);
    const cell = (day: number) => must(cells.find((c) => c.dataset.day === String(day)));
    const last = Math.max(...cells.map((c) => Number(c.dataset.day)));
    expect(cells.filter((c) => c.tabIndex === 0)).toEqual([cell(last)]);
    // The arrows go a day and a week.
    act(() => { cell(last).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect(document.activeElement).toBe(cell(last - 1));
    reads = [];
    act(() => { cell(last - 20).click(); });
    await until(() => lines().length === 3 && !!root.querySelector(".act-story"));
    expect(document.activeElement).toBe(root.querySelector(".act-one h2"));
    // What lies between the day and today is never read.
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((r) => r.since === dayStart(past) && (r.before as number) <= dayStart(past, 24))).toBe(true);
    const at = clock(dayStart(past, 9) + 60_000);
    expect([...root.querySelectorAll(".act-story button")].map((b) => b.textContent)).toEqual([`You worked in Notes at ${at}.`, "The Agent made 1 change in Board.", "1 thing the Agent tried was not allowed."]);
    press("1 thing the Agent tried was not allowed.");
    await until(() => lines().length === 1);
    expect(lines()).toEqual(["Did b3"]);
    expect(button("1 thing the Agent tried was not allowed.").getAttribute("aria-pressed")).toBe("true");
    press("1 thing the Agent tried was not allowed.");
    await until(() => lines().length === 3);
    // An hour is a button too, named in words, and only hours with something in them take part.
    expect(root.querySelectorAll("button.act-hour")).toHaveLength(3);
    press(`${hourName(12)} to ${hourName(13)}: Agents 1, 1 not allowed`);
    await until(() => lines().length === 1);
    press("Show the whole day again");
    await until(() => lines().length === 3);
    press("Overview");
    await until(() => lines().length === 60);
    expect(root.querySelector(".act-one")).toBeNull();
  });

  it("goes a day back and forth, never past today or the start of the log", async () => {
    await open({ day: "today" });
    await until(() => !!root.querySelector(".act-hour[data-hour]"));
    expect(button("Next day").disabled).toBe(true);
    press("Previous day");
    await until(() => root.querySelector<HTMLInputElement>('input[type="date"]')?.value === stepDay(today, -1));
    press("Today");
    await until(() => button("Next day").disabled);
    act(() => { render(null, root); });
    await open({ day: past });
    await until(() => button("Previous day").disabled);
  });

  it("stays away on a host that cannot tell of one", async () => {
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [{ date: today, count: 3 }], totals: {} });
    await open();
    expect(root.querySelector('[role="tablist"]')).toBeNull();
    expect(root.querySelector(".mini-heat-day")).toBeNull();
    expect([...root.querySelectorAll("option")].map((o) => o.textContent)).not.toContain("One day…");
    expect(root.textContent).toContain("Your decisions");
  });
});

describe("one week beside the last", () => {
  it("compares by who and by app, and narrows the list to a row", async () => {
    await open({ week: true });
    await until(() => !!root.querySelector(".act-lines"));
    const mine = button(/^You: /);
    expect(mine.getAttribute("aria-label")).toBe("You: 200 events in the last 7 days, 0 in the 7 days before, 200 more");
    act(() => { mine.click(); });
    await flush();
    expect(button(/^You: /).getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector<HTMLSelectElement>('select[aria-label="Who"]')?.value ?? "you").toBe("you");
  });
  it("says so when the log is too short to compare", async () => {
    pool = pool.slice(0, 200);
    await open({ week: true });
    await until(() => !!root.querySelector(".act-lines"));
    expect(root.textContent).toContain("It cannot compare two weeks until it holds two whole ones.");
    expect(button(/^You: /).getAttribute("aria-label")).toBe("You: 200 events in the last 7 days");
  });
});

describe("saved views and export", () => {
  it("keeps the filters under a name, uses it from a link, and takes it away with Undo", async () => {
    await open({ who: "mini-agent" });
    press("Save view");
    const name = must(root.querySelector<HTMLInputElement>('input[aria-label="Name of the view"]'));
    expect(name.value).toBe("Everything by Mini's agent");
    act(() => { name.value = "What the agent did"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { must(name.form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until(() => button("What the agent did").getAttribute("aria-pressed") === "true");
    press("Not allowed");
    await until(() => lines().length === 1);
    expect(reads.at(-1)).toMatchObject({ result: "denied" });
    press("What the agent did");
    press("More for What the agent did");
    await flush();
    act(() => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Remove")).click(); });
    await flush();
    expect(root.textContent).not.toContain("What the agent did");
    act(() => { must(toast.mock.calls.at(-1))[1].run(); });
    expect(button("What the agent did")).toBeTruthy();
  });
  it("saves the list as a spreadsheet or as JSON from one menu", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:x"; });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await open({ saved: "not-allowed" });
    await until(() => lines().length === 1);
    for (const row of ["Spreadsheet (CSV)", "JSON file"]) {
      press("Export list");
      await flush();
      act(() => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith(row))).click(); });
      await flush();
    }
    expect(blobs.map((b) => b.type)).toEqual(["text/csv;charset=utf-8", "application/json"]);
    expect(await must(blobs[0]).text()).toContain("Agent,Did b3,Board,Not allowed,Action");
  });
});
