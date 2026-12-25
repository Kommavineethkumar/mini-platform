import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_KV } from "./store";
import type { Watch, WatchEvent } from "./core/types";
import { readUpdates, readUpdatesAndWatching, UPDATES_ACTION, UPDATES_ID } from "./updates";
import widgets from "../widget-worker";
import { watchActions, type Ctx } from "./worker";

const MIN = 60_000, at = (day: number, clock: string) => { const [h = 0, m = 0] = clock.split(":").map(Number); return new Date(2026, 11, day, h, m).getTime(); };
let clock = at(1, "12:00");
beforeEach(() => { clock = at(1, "12:00"); vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); });

/** The host with some watched pages in it. What the watcher finds is put straight into its events. */
function host(settings: Record<string, unknown> = {}, ...watches: [id: string, o?: Partial<Watch>][]) {
  const kv = new Map<string, unknown>(), toasts: { text: string; view: { params: unknown }; deliver: boolean }[] = [], schedule = new Map<string, { id: string; enabled: boolean; action: string; spec: { expr: string } }>();
  let dnd: { on: boolean; until: number | null } = { on: false, until: null }, seq = 0, beforeSwap: (() => void) | undefined;
  kv.set(WATCH_KV.list, { v: 1, watches: watches.map(([id, o]) => ({
    id, url: `https://${id}.example/`, title: `Page ${id}`, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "summary", allowModel: false, owner: { kind: "person" },
    status: "on", createdAt: clock - MIN, updatedAt: clock - MIN, until: clock + 90 * 1440 * MIN, nextAt: null, fails: 0, matches: 0, ...o })) });
  kv.set(WATCH_KV.events, { v: 1, next: 1, events: [] });
  const cap = async (c: string, op: string, given: Record<string, unknown> = {}): Promise<unknown> => {
    const args = given as unknown as { key: string; checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown>; id: string; action: string; cron: string } & (typeof toasts)[number];
    switch (`${c}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/compareExchangeMany": {
        beforeSwap?.();
        for (const [k, v] of Object.entries(args.checks)) if (JSON.stringify(kv.get(k)) !== JSON.stringify(v.present ? v.value : undefined)) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
        return { swapped: true };
      }
      case "schedule/list": return { schedules: [...schedule.values()] };
      case "schedule/set": schedule.set(args.id, { id: args.id, enabled: true, action: args.action, spec: { expr: args.cron } }); return {};
      case "schedule/remove": schedule.delete(args.id); return {};
      case "notify/dnd": return dnd;
      case "notify/toast": toasts.push(args); return {};
      default: throw new Error(`unexpected ${c}/${op}`);
    }
  };
  const ctx = (actor: Ctx["actor"] = { kind: "app", appId: "dev.mini.browser" }, task?: string): Ctx => ({ cap, actor, settings, ...(task ? { task } : {}) });
  const tell = () => watchActions[UPDATES_ACTION]({}, ctx());
  const change = async (id: string, added: string, gone: string) => {
    const log = kv.get(WATCH_KV.events) as { events: WatchEvent[] }, w = (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches.find((x) => x.id === id) as Watch;
    log.events.push({ seq: ++seq, kind: "match", at: clock, watch: { id, url: w.url, title: w.title, ask: w.ask, ...(w.owner.appId ? { appId: w.owner.appId } : {}) }, quote: added, added: [added], gone: [gone] });
    await tell();
  };
  return {
    kv, toasts, schedule, ctx, tell, change, texts: () => toasts.map((t) => t.text),
    dnd(v: typeof dnd) { dnd = v; }, onSwap(f: (() => void) | undefined) { beforeSwap = f; },
    /** The host's schedule, minute by minute. */
    async until(end: number) {
      for (; clock < end; clock += MIN) {
        const d = new Date(clock), e = schedule.get(UPDATES_ID);
        if (e?.spec.expr === `${d.getUTCMinutes()} ${d.getUTCHours()} * * *`) await tell();
      }
    },
  };
}
const seen = (h: ReturnType<typeof host>, input: Record<string, unknown> = {}) => watchActions["browser.watch.seen.v1"](input, h.ctx({ kind: "user" }));

describe("telling of watched pages", () => {
  it("gathers a day in one summary at nine, and opens it at all of them", async () => {
    const h = host({}, ["a"], ["b"], ["c", { tell: "notice" }]);
    await h.tell();
    await h.change("a", "New hall", "Old hall");
    clock += 60 * MIN;
    await h.change("b", "€22", "€24");
    expect(h.toasts).toEqual([]);
    await h.until(at(3, "12:00"));
    expect(h.toasts).toEqual([{ text: "2 pages you watch changed: Page b and Page a.", action: "Open", deliver: true, view: { appId: "dev.mini.browser", viewId: "main", params: { updates: true } } }]);
  });
  it("neither sums up nor wakes for a watch that tells nobody", async () => {
    const h = host({}, ["a", { tell: "off" }]);
    await h.tell();
    await h.change("a", "New hall", "Old hall");
    await h.until(at(3, "12:00"));
    expect(h.toasts).toEqual([]);
  });
  it("tells right away of a marked page, with its words and the place", async () => {
    const h = host({}, ["a"], ["c", { tell: "notice" }]);
    await h.change("c", "Tickets on sale", "Sold out");
    expect(h.toasts).toMatchObject([{ text: "Page c changed: “Tickets on sale”", view: { params: { url: "https://c.example/", quote: "Tickets on sale" } } }]);
    await h.until(at(3, "12:00"));
    expect(h.toasts).toHaveLength(1);
  });
  it("leaves out what was looked at, and tells again of what comes after", async () => {
    const h = host({}, ["a"], ["b"]);
    await h.change("a", "1", "0");
    await h.change("b", "1", "0");
    clock += MIN;
    expect(await seen(h, { ids: ["a", "nobody"] })).toEqual({ changed: 1 });
    expect((await readUpdates(h.ctx())).map((u) => u.id)).toEqual(["b"]);
    await h.until(at(2, "12:00"));
    expect(h.texts()).toEqual(["Page b changed: “1”"]);
    await h.change("a", "2", "1");
    await h.until(at(3, "12:00"));
    expect(h.texts()[1]).toBe("Page a changed: “2”");
  });
  it("keeps news that came after what the person had in front of them", async () => {
    const h = host({}, ["a"]);
    await h.change("a", "1", "0");
    const drawn = clock;
    clock += MIN;
    await h.change("a", "2", "1");
    clock += MIN;
    await seen(h, { ids: ["a"], upTo: drawn });
    expect(await readUpdates(h.ctx())).toMatchObject([{ id: "a", quote: "2", times: 1 }]);
    await seen(h, { ids: ["a"], upTo: clock + 1440 * MIN });
    expect(await readUpdates(h.ctx())).toEqual([]);
    // A time ahead is taken for now, and an older press never brings back what was looked at.
    clock += MIN;
    await seen(h, { ids: ["a"], upTo: drawn });
    expect(await readUpdates(h.ctx())).toEqual([]);
    await h.change("a", "3", "2");
    expect(await readUpdates(h.ctx())).toMatchObject([{ quote: "3" }]);
  });
  it("speaks nowhere of a site the person has since put on the list Mini never keeps pages of", async () => {
    const h = host({}, ["a"], ["clinic", { tell: "notice" }]);
    h.kv.set("browser.lookAgainNever", { v: 1, hosts: ["clinic.example"] });
    await h.change("clinic", "Your result", "Waiting");
    expect(await readUpdates(h.ctx())).toEqual([]);
    expect(h.toasts).toEqual([]);
    expect(await readUpdatesAndWatching(h.ctx())).toEqual({ updates: [], watching: 1 });
  });
  it("puts news back when asked", async () => {
    const h = host({}, ["a"]);
    await h.change("a", "1", "0");
    clock += MIN;
    await seen(h);
    expect(await readUpdates(h.ctx())).toEqual([]);
    await seen(h, { seen: false });
    expect(await readUpdates(h.ctx())).toMatchObject([{ id: "a", quote: "1", gone: ["0"], times: 1, rightAway: false }]);
  });
  it("says nothing of a page that is back to what the person last saw", async () => {
    const h = host({}, ["a"]);
    await h.change("a", "€22", "€24");
    clock += 60 * MIN;
    await h.change("a", "€24", "€22");
    expect(await readUpdates(h.ctx())).toEqual([]);
    await h.until(at(3, "12:00"));
    expect(h.toasts).toEqual([]);
  });
  it("sends nothing in quiet hours, and nothing while Do Not Disturb is on", async () => {
    const h = host({ updatesSummaryAt: "18:00" }, ["a", { tell: "notice" }]);
    await h.until(at(1, "23:00"));
    await h.change("a", "1", "0");
    await h.until(at(2, "07:59"));
    expect(h.toasts).toEqual([]);
    h.dnd({ on: true, until: at(2, "10:30") });
    await h.until(at(2, "10:29"));
    expect(h.toasts).toEqual([]);
    h.dnd({ on: false, until: null });
    await h.until(at(2, "10:32"));
    expect(h.toasts).toHaveLength(1);
  });
  it("tells once when two runs meet", async () => {
    const h = host({}, ["a", { tell: "notice" }]);
    await h.tell();
    const log = h.kv.get(WATCH_KV.events) as { events: WatchEvent[] };
    clock += MIN;
    log.events.push({ seq: 1, kind: "match", at: clock, watch: { id: "a", url: "https://a.example/", title: "Page a", ask: "" }, quote: "1", added: ["1"] });
    await Promise.all([h.tell(), h.tell(), h.tell()]);
    expect(h.toasts).toHaveLength(1);
  });
  it("says nothing of a watch that was removed or is another feature's own", async () => {
    const h = host({}, ["a"], ["q", { tell: "quiet" }]);
    await h.change("a", "1", "0");
    await h.change("q", "1", "0");
    h.kv.set(WATCH_KV.list, { v: 1, watches: (h.kv.get(WATCH_KV.list) as { watches: Watch[] }).watches.filter((w) => w.id === "q") });
    await h.tell();
    expect(await readUpdates(h.ctx())).toEqual([]);
    expect(h.schedule.has(UPDATES_ID)).toBe(false);
  });
  it("moves its time when the person changes it", async () => {
    const settings: Record<string, unknown> = {}, h = host(settings, ["a"]);
    await h.change("a", "1", "0");
    settings.updatesSummaryAt = "17:30";
    await h.tell();
    await h.until(at(1, "18:00"));
    expect(h.toasts).toHaveLength(1);
  });
});

describe("who may ask", () => {
  it("shows an app only its own, and lets only the person say that they have looked", async () => {
    const trips = { kind: "app", appId: "dev.mini.trips" }, h = host({}, ["a"], ["t", { owner: { kind: "app", appId: "dev.mini.trips" } }]);
    await h.change("a", "1", "0");
    await h.change("t", "1", "0");
    expect((await watchActions["browser.watch.updates.v1"]({}, h.ctx(trips))).updates.map((u) => u.id)).toEqual(["t"]);
    for (const who of [h.ctx(trips), h.ctx({ kind: "agent" }), h.ctx({ kind: "user" }, "run_1")]) await expect(watchActions["browser.watch.seen.v1"]({}, who)).rejects.toMatchObject({ code: "forbidden" });
    await expect(watchActions[UPDATES_ACTION]({}, h.ctx(trips))).rejects.toMatchObject({ code: "forbidden" });
    await expect(seen(h, { ids: "a" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(seen(h, { upTo: "later" })).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("takes a press on the widget from the Dashboard, but not from an agent's task there", async () => {
    const dashboard = { kind: "app", appId: "dev.mini.dashboard" }, h = host({}, ["a"]);
    await h.change("a", "1", "0");
    await expect(watchActions["browser.watch.seen.v1"]({ ids: ["a"] }, h.ctx(dashboard, "run_1"))).rejects.toMatchObject({ code: "forbidden" });
    expect(await widgets["browser.widget.updates.v1"]({}, h.ctx())).toMatchObject({ kind: "list", value: 1, items: [{ id: "a", subtitle: "“1”", open: { params: { update: "a" } } }] });
    expect(await watchActions["browser.watch.seen.v1"]({ ids: ["a"], upTo: clock }, h.ctx(dashboard))).toEqual({ changed: 1 });
    expect(await widgets["browser.widget.updates.v1"]({}, h.ctx())).toMatchObject({ kind: "empty" });
  });
});

describe("an app that tells of its own watches", () => {
  it("learns when the person's quiet hours end, and that there are none", async () => {
    const trips = { kind: "app", appId: "dev.mini.trips" }, ask = (h: ReturnType<typeof host>) => watchActions["browser.watch.plan.v1"]({}, h.ctx(trips)).then((r) => r.quietUntil);
    expect(await ask(host())).toBeNull();
    clock = at(2, "04:30");
    expect(await ask(host())).toBe(at(2, "08:00"));
    expect(await ask(host({ updatesQuiet: false }))).toBeNull();
  });
});

describe("marking a page to be told of right away", () => {
  it("changes nothing else: no new look, and one that is done stays done", async () => {
    const h = host({}, ["a", { status: "done", nextAt: null }]);
    const { watch } = await watchActions["browser.watch.edit.v1"]({ id: "a", tell: "notice" }, h.ctx({ kind: "user" }));
    expect(watch).toMatchObject({ tell: "notice", status: "done", nextAt: null });
  });
});
