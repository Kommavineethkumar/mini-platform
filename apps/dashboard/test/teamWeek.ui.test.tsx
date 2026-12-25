// @vitest-environment happy-dom
// Team today turned to the team's week, on the real App over small stand-in rooms (test/two-people.integration.test.tsx has real people).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BRIEFING_SOURCES, SCHEDULE_APP } from "../src/core/briefing";
import { dateId } from "../src/core/dates";
import { dutyId } from "../src/core/duties";
import { dayEnd } from "../src/core/teamToday";
import { WEEK_KEY } from "../src/core/teamWeek";
import { Store } from "../src/store";
import { goTo } from "../src/ui/goto";
import { audience } from "../src/ui/Redacted";
import { FakeRoom } from "./fakeRoom";
import { button, decl, labHost, mountLab, press, settle, type LabHost } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, aud: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30), HERE = Intl.DateTimeFormat().resolvedOptions().timeZone, READ = "schedule.events.list.v1"; // a Wednesday
const scopeOf = (canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:w1`, workspaceId: "w1", account: "acc", orgId: "org", label: { workspace: "Studio" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Asha" } });
class Room extends FakeRoom { setPresence() {} arrangement() { return {}; } }
let rooms: Record<string, Room>, host: LabHost, scope: ReturnType<typeof scopeOf>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/Notices"), import("../src/ui/TeamToday"), import("../src/ui/TeamDates")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  sessionStorage.clear();
  scope = scopeOf(); rooms = Object.fromEntries(["team-today", "duties", "dates"].map((n) => [n, new Room(scope)]));
  host = labHost([decl(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget)]);
  host.answers[READ] = { events: [{ id: "e", title: "Planning", start: "2026-01-15T09:00" }, { id: "f", title: "Review", start: "2026-01-15T11:00" }], away: [{ person: "Rico", from: "2026-01-13", to: "2026-01-16" }] };
  H.collab = { scope: () => scope, onScope: () => () => {}, room: async (name: string) => { const r = rooms[name]; if (!r) return new Promise(() => {}); r.readOnly = !scope.capabilities.canWrite; r.closed = false; r.status = "live"; return r; } };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; H.aud = {}; audience.value = {}; vi.useRealTimers(); });

const mount = async (mem?: Map<string, unknown>) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(scope.kind !== "personal");
  const m = await mountLab(root, { host, ...(mem ? { mem } : {}) });
  store = m.store; await settle(); return m;
};
const put = () => {
  rooms["team-today"]?.put("ben", { text: "Invoices", name: "Ben", until: dayEnd(Date.now()) }, "ben");
  rooms.duties?.put(dutyId("a"), { title: "Support", people: [{ id: "ben", name: "Ben" }, { id: "me", name: "Asha" }], every: "week", start: "2026-01-12", zone: HERE, name: "Ben" });
  rooms.dates?.put(dateId("d"), { title: "Launch", day: "2026-01-16", name: "Ben" });
};
const card = () => root.querySelector<HTMLElement>('[data-testid="team-today"]');
const title = () => card()?.querySelector("h2")?.textContent;
const days = () => [...(card()?.querySelectorAll(".wk-day") ?? [])].map((d) => `${d.querySelector("time > span")?.textContent}: ${d.querySelector(".wk-what")?.textContent}`);
const turner = () => [...(card()?.querySelectorAll<HTMLElement>(".tt-turn button") ?? [])];
const names = () => turner().map((b) => b.textContent);
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
const item = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name)?.click(); }); await settle(); };

it("one press turns the card to the week, one more to the next, and the keyboard stays where it was", async () => {
  put(); await mount();
  expect([title(), names()]).toEqual(["Team today", ["This week"]]);
  await press("This week");
  expect([title(), names()]).toEqual(["Team this week", ["Today", "Next week"]]);
  expect(days()).toEqual(["Mon 12: Nothing to show", "Tue 13: Away: Rico until Monday", "Today: Away: Rico", "Thu 15: Away: Rico · 2 shared events", "Fri 16: Launch · Away: Rico"]);
  expect(card()?.querySelector('[aria-current="date"] time')?.getAttribute("datetime")).toBe("2026-01-14");
  expect(card()?.querySelector(".tt-own, .tt-line, .du-line")).toBeNull();
  expect(document.activeElement).toBe(turner()[0]);
  expect(store?.announce.value).toBe("Team this week");
  await press("Next week");
  expect([title(), names()]).toEqual(["Team next week", ["Today", "This week"]]);
  expect(days()[0]).toBe("Mon 19: Support: you");
  expect(document.activeElement).toBe(turner()[1]);
  await press("Today");
  expect([title(), document.activeElement]).toEqual(["Team today", turner()[0]]);
  expect(card()?.textContent).toContain("Invoices");
});

it("asks Schedule once for both weeks, and only once a week shows; the events open Schedule", async () => {
  put(); await mount();
  const asked = () => host.reads.filter((r) => r.action === READ).map((r) => r.input);
  const before = asked().length;
  await press("This week");
  expect(asked().slice(before)).toEqual([{ from: "2026-01-12", to: "2026-01-25", limit: 100 }]);
  await press("Next week"); await tick(new Date(2026, 0, 14, 10, 32));
  expect(asked()).toHaveLength(before + 1);
  await press("This week"); await press("2 shared events");
  expect(host.opened.at(-1)).toMatchObject({ app: SCHEDULE_APP, view: "main" });
});

it("stays turned for the session, is kept nowhere else, and next week becomes this week on Monday", async () => {
  put(); const { mem } = await mount();
  await press("This week"); await press("Next week");
  expect([...mem.keys()].some((k) => /week/i.test(k))).toBe(false);
  render(null, root); store?.dispose();
  await mount(mem);
  expect(title()).toBe("Team next week");
  await tick(new Date(2026, 0, 19, 8));
  expect([title(), days()[0]]).toEqual(["Team this week", "Today: Support: you"]);
  await press("Today");
  expect(sessionStorage.getItem(WEEK_KEY)).toBeNull();
});

it("on Friday after noon next week is one press from today, and nothing turns by itself", async () => {
  vi.setSystemTime(new Date(2026, 0, 16, 11, 59)); put(); await mount();
  expect(names()).toEqual(["This week"]);
  await tick(new Date(2026, 0, 16, 12));
  expect([title(), names()]).toEqual(["Team today", ["This week", "Next week"]]);
  await press("Next week");
  expect([title(), document.activeElement]).toEqual(["Team next week", turner()[1]]);
});

it("with nothing on today the menu has the week, and the keyboard follows there and back", async () => {
  host.answers[READ] = { events: [] };
  await mount();
  expect(turner()).toEqual([]);
  await press("More for Team today"); await item("This week");
  expect([title(), document.activeElement]).toEqual(["Team this week", turner()[0]]);
  expect(card()?.textContent).toContain("Nothing to show for this week yet.");
  await press("Today");
  expect(document.activeElement?.className).toContain("tt-in");
});

it("words that are typed wait on today", async () => {
  put(); await mount();
  await act(async () => { const i = card()?.querySelector<HTMLInputElement>(".tt-in"); if (i) { i.value = "Half a thou"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("This week"); await press("Today");
  expect(card()?.querySelector<HTMLInputElement>(".tt-in")?.value).toBe("Half a thou");
});

it("a Schedule that refuses is said, and the rest stays; one that is not installed is not", async () => {
  put(); host.answers[READ] = new Error("no"); const { mem } = await mount();
  await press("This week");
  expect(days()[4]).toBe("Fri 16: Launch");
  expect(card()?.querySelector(".cu-note")?.textContent).toBe("Who is away and what is shared could not be read from Schedule.");
  render(null, root); store?.dispose(); host = labHost([]);
  await mount(mem);
  expect([title(), card()?.querySelector(".cu-note")]).toEqual(["Team this week", null]);
});

it("offline it says that it is as last seen", async () => {
  put(); await mount(); await press("This week");
  await act(async () => { const d = rooms.duties; if (d) { d.status = "offline"; d.say("status"); } }); await settle();
  expect(card()?.querySelector(".cu-note")?.textContent).toBe("Offline. This is as you last saw it.");
});

it("a viewer reads the same week and can change nothing in it", async () => {
  scope = scopeOf(false); put(); await mount();
  await press("This week");
  expect(days()).toHaveLength(5);
  expect([...(card()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Today", "Next week", "More for Team today", "2 shared events"]);
  expect(Object.values(rooms).flatMap((r) => r.writes)).toEqual([]);
});

it("a personal workspace shows nothing of it, and neither does a presentation", async () => {
  sessionStorage.setItem(WEEK_KEY, "20465");
  put(); await mount();
  expect(title()).toBe("Team this week");
  await act(async () => { H.aud = { presenting: true }; audience.value = H.aud; }); await settle();
  expect(card()).toBeNull();
  render(null, root); store?.dispose(); H.aud = {}; audience.value = {}; scope = scopeOf(true, "personal");
  await mount();
  expect([card(), button("This week")]).toEqual([null, undefined]);
});

it("a duty that is asked for turns the card back to its line", async () => {
  put(); await mount(); await press("This week");
  const going = goTo("duties", "a");
  await settle();
  expect([await going, title()]).toEqual([true, "Team today"]);
  expect((document.activeElement as HTMLElement).dataset.duty).toBe("a");
});

it("long names and words from others are cut or wrapped, and what is no entry of ours is left out", async () => {
  put();
  rooms.dates?.put(dateId("l"), { title: "x".repeat(900), day: "2026-01-15", name: "Ben" }); rooms.dates?.put("date.bad", { title: 4, day: "x" });
  await mount(); await press("This week");
  expect(days()[3]).toBe(`Thu 15: ${"x".repeat(80)} · Away: Rico · 2 shared events`);
});

it("leads to who has room, in Board, and only where Board is", async () => {
  put(); await mount(); await press("This week");
  expect(card()?.querySelector(".wk-foot")).toBeNull();
  render(null, root); store?.dispose();
  host = labHost([decl(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget), decl("dev.mini.teamboard", BRIEFING_SOURCES.due.widget)]);
  await mount(); if (title() === "Team today") await press("This week");
  await press("See who has room");
  expect(host.opened.at(-1)).toMatchObject({ app: "dev.mini.teamboard", view: "main", params: { show: "room" } });
});
