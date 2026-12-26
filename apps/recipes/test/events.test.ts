import { expect, it } from "vitest";
import { KNOWN_EVENTS, describeWhen, eventChoice, eventGroups, hostOn, nextRuns, scheduleArgs, validateSchedule } from "../src/core";
import { answersFromEvent, burstWords, eventWhen, fillFor, isRetired, needsEvent, startsItself, suggestedFill, thingsFor } from "../src/events";
import { eventStarts } from "../src/eventStart";
import { planWeek } from "../src/week";

const input = (name: string, type: "text" | "url" | "note" | "folder", required = true) => ({ name, label: name, type, required });
const PAGE = "browser.bookmarked";

it("offers only events an app really sends, and still says in words what an old routine waits for", () => {
  expect([...KNOWN_EVENTS].sort()).toEqual(["bills.bill.added", "bills.bill.due", "browser.bookmarked", "browser.page.changed", "focus.session.ended", "keepintouch.birthday.soon", "platform.item.handed", "schedule.event.starting", "spending.limit.passed", "teamboard.task.assigned", "teamboard.task.done", "teamboard.task.moved", "trips.trip.ended", "trips.trip.soon"]);
  for (const old of ["notes.updated", "portal.bot.published"]) {
    expect(KNOWN_EVENTS).not.toContain(old);
    expect(isRetired(old)).toBe(true);
  }
  expect(eventChoice("notes.updated").label).toBe("A note changes");
  expect(eventWhen("notes.updated")).toBe("a note changes");
  expect(eventGroups(KNOWN_EVENTS).every((g) => g.items.every((i) => i.label !== i.event))).toBe(true);
});

it("takes an answer of the right kind from what happened", () => {
  const asks = [input("page", "url"), input("name", "text"), input("where", "folder"), input("extra", "text", false)];
  expect(suggestedFill(PAGE, asks, {})).toEqual({ page: "url", name: "title" });
  expect(suggestedFill(PAGE, asks, { name: "mine" })).toEqual({ page: "url" }); // the person's own words stay
  expect(thingsFor(PAGE, { type: "note" })).toEqual([]);
  const fill = fillFor(PAGE, asks, { page: "url", name: "title", where: "url", gone: "url", extra: "constructor" });
  expect(fill).toEqual({ page: "url", name: "title" }); // the wrong kind, an input that is gone and an unknown key are left out
  expect(answersFromEvent(PAGE, { url: "https://a.example", title: `One\n two\u202e ${"x".repeat(300)}` }, asks, { page: "old", where: "docs" }, fill))
    .toEqual({ page: "https://a.example", name: (`One two ${"x".repeat(300)}`).slice(0, 200), where: "docs" });
  expect(answersFromEvent("focus.session.ended", { minutes: 25 }, [input("min", "text")], {}, { min: "minutes" })).toEqual({ min: "25" });
});

it("gives a recipe that asks for a thing by its name just that, and a link whole or not at all", () => {
  const HANDED = "platform.item.handed", asks = [input("title", "text"), input("from", "text"), input("link", "text", false), input("extra", "text", false)];
  const fill = suggestedFill(HANDED, asks, {});
  expect(fill).toEqual({ title: "title", from: "from", link: "link" });
  expect(suggestedFill(HANDED, asks, { link: "mine", from: " " })).toEqual({ title: "title", from: "from" });
  const link = `mini://open?app=dev.mini.canvas&item=${"k".repeat(300)}`;
  expect(answersFromEvent(HANDED, { title: "Launch plan", from: "Ann", link }, asks, {}, fill)).toEqual({ title: "Launch plan", from: "Ann", link });
  expect(answersFromEvent(HANDED, { title: "Launch plan", from: "Ann", link: `${link}${"k".repeat(2000)}` }, asks, {}, fill).link).toBe("");
  expect(eventStarts(HANDED, { kind: "app", appId: "dev.mini.canvas" })).toBe(false);
  expect(startsItself(HANDED, (a) => a === "platform.team.item.handover.v1")).toMatch(/keep starting itself/);
});

it("says plainly what was missing", () => {
  const asks = [input("Page address", "url")];
  for (const payload of [undefined, null, {}, { url: {} }, { url: "" }]) {
    expect(() => answersFromEvent(PAGE, payload, asks, {}, { "Page address": "url" })).toThrow("“Page address” uses the page that was bookmarked, and Browser did not say. Nothing was run.");
  }
  expect(answersFromEvent(PAGE, {}, [input("name", "text", false)], { name: "x" }, { name: "title" })).toEqual({ name: "" });
  expect(needsEvent(PAGE, asks, {}, { "Page address": "url" })).toBe("“Page address” uses the page that was bookmarked, so this runs only when a page is bookmarked.");
  expect(needsEvent(PAGE, asks, { "Page address": "https://a.example" }, { "Page address": "url" })).toBeNull();
});

it("has no times of its own, and says when it runs", () => {
  const r = { schedule: { kind: "event" as const }, triggerOnEvent: PAGE, enabled: true };
  expect(describeWhen(r)).toBe("Runs when a page is bookmarked");
  expect(describeWhen({ ...r, schedule: { kind: "daily", at: "09:00" } })).toBe("Daily 09:00, and when a page is bookmarked");
  expect(validateSchedule(r.schedule)).toBeNull();
  expect(nextRuns(r.schedule, 0, Date.now())).toEqual([]);
  expect(hostOn(r)).toBe(false);
  expect(scheduleArgs(r.schedule)).toEqual({ daily: "00:00" });
  const week = planWeek([{ ...r, id: "a", label: "A", tzOffsetMinutes: 0 }], { tz: 0 }, Date.UTC(2026, 11, 24, 12));
  expect(week.events).toEqual([{ id: "a", label: "A", what: "Browser: a page is bookmarked" }]);
  expect(week.days.flatMap((d) => d.entries)).toEqual([]);
  expect(burstWords(60)).toMatch(/^Runs at most once every minute\./);
  expect([burstWords(120), burstWords(5), burstWords(0)].map((w) => w.split(".")[0])).toEqual(["Runs at most once every 2 minutes", "Runs at most once every 5 seconds", ""]);
  expect([burstWords(60, undefined, 20), burstWords(0, undefined, 5)]).toEqual(["Runs at most once every minute. Anything in between is left out, and so is more than 20 a day; change that in More options.", "Runs for each one, at most 5 times a day. Change that in More options."]);
});

it("counts an event only from the app it is about, and never from a recipe", () => {
  const app = (appId: string) => ({ kind: "app", appId });
  expect(eventStarts(PAGE, app("dev.mini.browser"))).toBe(true);
  expect(eventStarts(PAGE, app("dev.acme.other"))).toBe(false);
  expect(eventStarts("acme.thing", app("dev.acme.other"))).toBe(true);
  expect(eventStarts("acme.thing", app("dev.mini.recipes"))).toBe(false);
  expect(eventStarts(PAGE, { kind: "user" })).toBe(true);
  expect(startsItself("schedule.event.starting", (a) => a === "schedule.event.create.v1")).toMatch(/keep starting itself/);
  expect(startsItself(PAGE, () => true)).toBeNull();
});
