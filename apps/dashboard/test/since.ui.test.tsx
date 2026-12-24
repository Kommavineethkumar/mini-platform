// @vitest-environment happy-dom
// Since you last looked on the real App, over small stand-in rooms (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { DATES_HIDDEN_KEY, DATES_LAST_KEY, dateId } from "../src/core/dates";
import { dutyId } from "../src/core/duties";
import { goalId, stepId } from "../src/core/goals";
import { noticeId, seenId } from "../src/core/notices";
import { askId } from "../src/core/questions";
import { sinceKey, type Look } from "../src/core/sinceLooked";
import { linkId } from "../src/core/teamLinks";
import type { Instance } from "../src/core/types";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { FakeRoom, fail } from "./fakeRoom";
import { button, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, aud: {} as Record<string, unknown>, heard: new Map<string, (e: unknown) => void>() }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, on: (t: string, f: (e: unknown) => void) => { H.heard.set(t, f); return () => { H.heard.delete(t); }; }, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const FRI = new Date(2026, 0, 9, 17, 0), SAT = new Date(2026, 0, 10, 12, 0).getTime(), MON = new Date(2026, 0, 12, 9, 0), HERE = Intl.DateTimeFormat().resolvedOptions().timeZone, FRIDAY = FRI.toLocaleDateString(undefined, { weekday: "long" });
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: "Studio" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Ben" } });
const NAMES = ["notices", "questions", "goals", "dates", "duties", "team-links"] as const;
let rooms: Record<string, FakeRoom>, scope: ReturnType<typeof scopeOf>, mem: Map<string, unknown>, opened: string[], refuse: Set<string>, start: string;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/Since"), import("../src/ui/Notices"), import("../src/ui/Questions"), import("../src/ui/Goals"), import("../src/ui/TeamDates"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: FRI });
  scope = scopeOf(); mem = new Map(); opened = []; refuse = new Set(); start = "live"; H.heard.clear();
  rooms = Object.fromEntries(NAMES.map((n) => [n, new FakeRoom(scope)]));
  H.collab = {
    scope: () => scope, onScope: () => () => {},
    room: async (name: string) => {
      const old = rooms[name];
      if (!old) return new Promise(() => {});
      if (refuse.has(name)) throw fail("network_error");
      opened.push(name);
      const r = new FakeRoom(scope); r.rows = new Map(old.rows); r.seq = old.seq; r.readOnly = !scope.capabilities.canWrite; r.status = start; rooms[name] = r;
      return r;
    },
  };
});
const close = () => { render(null, root); store?.dispose(); store = undefined; };
afterEach(() => { vi.restoreAllMocks(); close(); modal.value = null; H.aud = {}; audience.value = {}; (document.activeElement as HTMLElement | null)?.blur?.(); vi.useRealTimers(); });

const LINKS = [{ id: "tl", ref: { t: "builtin", id: "team-links" }, size: "m" }] as Instance[];
const mount = async (o: { team?: boolean; items?: Instance[] } = {}) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  const m = await mountLab(root, { host: labHost([]), mem, items: o.items ?? LINKS });
  store = m.store; await settle(); return m;
};
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const room = (n: (typeof NAMES)[number]) => must(rooms[n], n);
const tick = (d: number) => now(() => { vi.setSystemTime(d); must(store).minute.value = d; });
/** Out of sight at `from`, and back at `to`; `meanwhile` is what others do. */
const away = async (from: number, to: number, meanwhile: () => void = () => {}) => {
  vi.setSystemTime(from); await now(() => must(store).setHidden("t", true));
  meanwhile();
  vi.setSystemTime(to); await now(() => must(store).setHidden("t", false)); await settle();
};
const kept = () => mem.get(sinceKey(scope.key)) as Look | undefined;
const box = () => root.querySelector<HTMLElement>('[data-testid="since"]');
const line = () => box()?.querySelector("button")?.textContent;
const lines = () => [...(box()?.querySelectorAll<HTMLElement>(".sl-line") ?? [])].map((l) => l.textContent);
const goTo = async (words: RegExp) => { await now(() => { const b = must([...(box()?.querySelectorAll<HTMLButtonElement>(".sl-line") ?? [])].find((l) => words.test(l.textContent ?? "")), String(words)); b.focus(); b.click(); }); await vi.waitFor(() => expect(box()?.contains(document.activeElement)).toBe(false)); };

const notice = (k: string, text: string, by = "asha", rev = 1, at = SAT) => room("notices").put(noticeId(k, by), { text, name: "Asha", until: MON.getTime() + 9e8, rev }, by, at);
const ask = (k: string, words: string, by = "asha", at = SAT) => room("questions").put(askId(k, by), { ask: words, answers: ["Thai", "Pizza"], many: false, name: "Asha", until: MON.getTime() + 9e8, rev: 1 }, by, at);
const goal = (k: string, title: string, by = "asha", at = SAT) => room("goals").put(goalId(k), { title, name: "Asha", born: FRI.getTime(), start: 0, target: 9000 }, by, at);
const step = (k: string, s: string, d: number, by = "asha", at = SAT) => room("goals").put(stepId(k, s), { d, name: "Asha" }, by, at);
const date = (k: string, title: string, day: string, by = "asha", at = SAT) => room("dates").put(dateId(k), { title, day, name: "Asha" }, by, at);
const duty = (k: string, title: string, ids: string[], at = FRI.getTime() - 9e8) => room("duties").put(dutyId(k), { title, people: ids.map((id) => ({ id, name: id })), every: "week", start: "2026-01-05", zone: HERE, name: "Asha" }, "asha", at);
const link = (k: string, title: string, by = "asha", at = SAT) => room("team-links").put(linkId(k), { url: "https://example.com/a", title, name: "Asha", pos: `V${k.length}` }, by, at);

it("a personal workspace shows nothing, opens nothing and remembers nothing", async () => {
  await mount({ team: false });
  expect([box(), opened, kept()]).toEqual([null, [], undefined]);
});

it("the first time ever nothing is new; after a weekend it lists what changed, what waits for the person first, without their own", async () => {
  goal("g", "Customers", "asha", FRI.getTime()); duty("d", "Support", ["asha", "me"]); date("x", "Release", "2026-01-20"); date("gone", "Party", "2026-01-21");
  await mount();
  expect(box()).toBeNull();
  await away(FRI.getTime() + 60_000, MON.getTime(), () => {
    notice("n", "Office closed on Tuesday"); notice("mine", "Mine", "me"); ask("q", "Where for lunch?");
    step("g", "s1", 1000); step("g", "s2", 2000); step("g", "s3", 1000, "me");
    date("x", "Release", "2026-01-22"); date("x", "Release", "2026-01-23"); date("new", "Offsite", "2026-02-02"); room("dates").rows.delete(dateId("gone"));
    link("l", "Handbook"); link("own", "Own", "me");
  });
  expect(line()).toBe(`7 things changed since ${FRIDAY}`);
  expect(must(store).announce.value).toBe(`7 things changed since ${FRIDAY}.`);
  expect([lines(), box()?.querySelector('[aria-expanded="false"]')?.textContent]).toEqual([[], line()]);
  // Above everything else the team has here.
  expect(must(box()).nextElementSibling?.getAttribute("data-testid")).toBe("notices");
  await press(must(line()));
  expect([...must(box()).querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Waiting for you", "Also changed"]);
  expect(lines()).toEqual([
    "Asha asks: Where for lunch?", expect.stringMatching(/^Your turn: Support until /),
    "Asha put up a notice: Office closed on Tuesday", "Goal moved: Customers from 0 to 4 of 9",
    expect.stringMatching(/^Asha added a date: Offsite /), expect.stringMatching(/^Date moved: Release from .*20.* to .*23/), "Asha added a link: Handbook",
  ]);
});

it("a press goes to it, also where its card has it folded away or further down, and gives it the keyboard", async () => {
  for (const [k, day] of [["a", "2026-01-13"], ["b", "2026-01-14"], ["c", "2026-01-15"]] as const) date(k, k, day);
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => { date("far", "Offsite", "2026-03-02"); goal("g", "Customers"); link("l", "Handbook"); ask("q", "Where for lunch?"); });
  await press(must(line()));
  await goTo(/Offsite/);
  expect(document.activeElement?.getAttribute("data-date")).toBe("far");
  expect(document.activeElement?.hasAttribute("data-found")).toBe(true);
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
  await goTo(/Customers/);
  expect(document.activeElement?.className).toBe("gl-open");
  await goTo(/Handbook/);
  expect(document.activeElement?.getAttribute("data-link")).toBe("l");
  await goTo(/lunch/);
  expect(document.activeElement?.getAttribute("data-top")).toBe(askId("q", "asha"));
  // Having gone there is not having seen all of it.
  expect(line()).toBe(`4 things changed since ${FRIDAY}`);
});

it("All seen folds it up for good, tells nobody, and the keyboard goes to the bar", async () => {
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => { notice("n", "Office closed"); date("x", "Release", "2026-01-20"); });
  await press("All seen");
  expect([box(), document.activeElement?.closest(".bar") !== null]).toEqual([null, true]);
  expect(NAMES.flatMap((n) => room(n).writes)).toEqual([]);
  expect(kept()).toMatchObject({ v: 1, me: "me", at: MON.getTime(), left: {} });
  await away(MON.getTime() + 60_000, MON.getTime() + 9e7);
  expect(box()).toBeNull();
  // Opened anew, too.
  close(); await mount();
  expect(box()).toBeNull();
});

it("what arrives while the Dashboard is on screen is not listed, nor what arrives in a moment away", async () => {
  await mount();
  await now(() => date("x", "Release", "2026-01-20", "asha", Date.now()));
  await away(FRI.getTime() + 60_000, FRI.getTime() + 600_000, () => date("y", "Party", "2026-01-21", "asha", FRI.getTime() + 300_000));
  expect(box()).toBeNull();
  await away(FRI.getTime() + 700_000, MON.getTime(), () => date("x", "Release", "2026-01-22"));
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  await now(() => date("z", "Live", "2026-01-23", "asha", MON.getTime()));
  await tick(MON.getTime() + 60_000);
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
});

it("an entry that is removed, or dealt with, leaves the list; it stays right over a restart", async () => {
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => { notice("n", "Office closed"); date("x", "Release", "2026-01-20"); ask("q", "Where for lunch?"); });
  await press(must(line()));
  await now(() => room("dates").drop(dateId("x")));
  expect(lines()).toEqual(["Asha asks: Where for lunch?", "Asha put up a notice: Office closed"]);
  await now(() => room("notices").put(seenId("n", "me"), { to: "asha", rev: 1, name: "Ben" }, "me"));
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  close(); vi.setSystemTime(MON.getTime() + 9e7); await mount();
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  await now(() => room("questions").drop(askId("q", "asha")));
  expect(box()).toBeNull();
});

it("opened offline it lists what is known; what comes with the connection was missed, too", async () => {
  await mount();
  start = "offline";
  await away(FRI.getTime(), MON.getTime());
  expect(box()).toBeNull();
  start = "live";
  await now(() => { for (const n of NAMES) { room(n).status = "live"; room(n).say("status"); } });
  await now(() => date("x", "Release", "2026-01-20"));
  await now(() => date("y", "Live", "2026-01-21", "asha", MON.getTime() + 1000));
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  expect(mem.has(DATES_LAST_KEY)).toBe(true);
});

it("a room that will not open holds up nobody else's news, and its own is listed once it opens", async () => {
  await mount();
  refuse.add("goals");
  await away(FRI.getTime(), MON.getTime(), () => { notice("n", "Office closed"); goal("g", "Customers"); });
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  refuse.clear();
  await tick(MON.getTime() + 180_000); await settle();
  expect(line()).toBe(`2 things changed since ${FRIDAY}`);
});

it("a part the person hid is not told of, and starts anew when it shows again", async () => {
  await mount();
  mem.set(DATES_HIDDEN_KEY, true); await now(() => must(store).showDates(false));
  await away(FRI.getTime(), MON.getTime(), () => { date("x", "Release", "2026-01-20"); notice("n", "Office closed"); });
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
  await now(() => must(store).showDates(true));
  expect(line()).toBe(`1 thing changed since ${FRIDAY}`);
});

it("team links count only while their widget is on this Dashboard", async () => {
  await mount({ items: [] });
  await away(FRI.getTime(), MON.getTime(), () => link("l", "Handbook"));
  expect([box(), opened.includes("team-links")]).toEqual([null, false]);
});

it("for somebody who may only view, a question is no more than news", async () => {
  scope = scopeOf("w1", false);
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => { ask("q", "Where for lunch?"); notice("n", "Office closed"); });
  await press(must(line()));
  expect([lines().length, box()?.querySelector("h3")]).toEqual([2, null]);
  await press("All seen");
  expect(box()).toBeNull();
});

it("another window's All seen counts here, and what cannot be read is not written over", async () => {
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => notice("n", "Office closed"));
  const l = must(kept());
  mem.set(sinceKey(scope.key), { ...l, at: MON.getTime(), left: {}, base: { ...l.base, notices: { [noticeId("n", "asha")]: "1" } } });
  await now(() => H.heard.get("storage.changed")?.({ appId: "dev.mini.dashboard", workspace: must(store).workspace(), key: sinceKey(scope.key) }));
  expect(box()).toBeNull();
  close();
  const before = JSON.stringify(kept()), get = Map.prototype.get;
  const m = vi.spyOn(mem, "get").mockImplementation((k) => { if (k === sinceKey(scope.key)) throw new Error("busy"); return get.call(mem, k); });
  date("x", "Release", "2026-01-20"); await mount();
  expect(box()).toBeNull();
  m.mockRestore();
  expect(JSON.stringify(kept())).toBe(before);
});

it("the echo of this window's own earlier write does not bring back what was just put away", async () => {
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => notice("n", "Office closed"));
  await now(() => { H.heard.get("storage.changed")?.({ appId: "dev.mini.dashboard", workspace: must(store).workspace(), key: sinceKey(scope.key) }); must(button("All seen")).click(); });
  expect([box(), kept()?.left]).toEqual([null, {}]);
});

it("the kept copies say when they were last right, also while nothing changes", async () => {
  date("x", "Release", "2026-01-20"); await mount();
  const at = () => (mem.get(DATES_LAST_KEY) as { at: number }).at, t = FRI.getTime();
  expect([at(), (mem.get(DATES_LAST_KEY) as { place: string }).place]).toEqual([t, "Studio"]);
  await tick(t + 5 * 60_000);
  expect(at()).toBe(t);
  await tick(t + 11 * 60_000);
  expect(at()).toBe(t + 11 * 60_000);
  await away(t + 14 * 60_000, t + 15 * 60_000);
  expect(at()).toBe(t + 14 * 60_000);
});

it("nothing of it shows while presenting", async () => {
  await mount();
  await away(FRI.getTime(), MON.getTime(), () => notice("n", "Office closed"));
  H.aud = { presenting: true }; await now(() => { audience.value = { presenting: true } as never; });
  expect(box()).toBeNull();
});

it("a long list shows the first eight until all are asked for; long words stay whole for a screen reader", async () => {
  await mount();
  const long = "x".repeat(80);
  await away(FRI.getTime(), MON.getTime(), () => { for (let i = 0; i < 12; i++) date(`d${i}`, i ? `Date ${i}` : long, `2026-02-${10 + i}`); });
  await press(must(line()));
  expect(lines()).toHaveLength(8);
  await press("Show all 12");
  expect([lines().length, document.activeElement?.className]).toEqual([12, "wu-line sl-line"]);
  expect(lines().some((l) => l?.includes(long))).toBe(true);
});
