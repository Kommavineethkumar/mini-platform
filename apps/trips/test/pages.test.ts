import { describe, expect, it } from "vitest";
import type { Booking } from "../src/core";
import { type BookingPage, everyText, holdsCode, newTimes, paceOf, pageName, pageUrl, readPage, said, sinceText, siteOf, withChanges, withoutNews } from "../src/pages";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const flight: Booking = { id: "b1", type: "flight", title: "Flight AZ 1234", from: "2027-05-14", fromTime: "10:15", toTime: "12:40", code: "HX7K2P" };
const page: BookingPage = { v: 1, booking: "b1", url: "https://example.com/az1234", since: 1000, state: "ok" };
/** By this computer's clock, as the person has it. */
const at = (day: number, hour: number, minute = 0) => new Date(2027, 4, day, hour, minute).getTime();

describe("the address of a page", () => {
  it("takes one with or without https, and names its site", () => {
    expect(pageUrl(" flights.example.com/status/AZ1234?day=14 ")).toBe("https://flights.example.com/status/AZ1234?day=14");
    expect(pageUrl("http://example.com")).toBe("http://example.com/");
    expect(pageUrl("example.com:8443/a")).toBe("https://example.com:8443/a");
    expect(siteOf("https://www.example.com/a")).toBe("example.com");
  });
  it("refuses what is no page, what is not public, and one that lets someone in", () => {
    for (const no of ["", undefined, "my flight", "mailto:a@example.com", "javascript:alert(1)", "file:///etc/passwd"]) expect(() => pageUrl(no), String(no)).toThrow();
    for (const no of ["localhost:3000", "http://127.0.0.1/a", "http://0x7f.1/", "http://[::1]/", "http://nas.local", "http://router/", "192.168.1.1"]) expect(() => pageUrl(no), no).toThrow("everyone can open");
    expect(() => pageUrl("https://ann:secret@example.com/")).toThrow("name or password");
  });
  it("knows the booking code in an address or a title, however it is written", () => {
    expect(holdsCode("https://example.com/find?ref=hx7-k2p", flight)).toBe(true);
    expect(holdsCode("https://example.com/find?ref=HX7%20K2P", flight)).toBe(true);
    expect(holdsCode("https://example.com/az1234", flight)).toBe(false);
    expect(holdsCode("https://example.com/a", { code: "A" })).toBe(false);
    expect(pageName(flight)).toBe("Flight AZ 1234");
    expect(pageName({ ...flight, title: "Pisa HX7K2P" })).toBe("Flight");
  });
});

describe("how often a page is looked at", () => {
  const every = (b: Booking, now: number) => paceOf(b, now)?.every;
  it("comes closer together as a flight comes near, and ends after it", () => {
    expect([at(1, 9) - 20 * DAY, at(5, 9), at(12, 9), at(13, 9), at(14, 7), at(14, 11)].map((t) => every(flight, t))).toEqual([1440, 720, 180, 60, 15, 15]);
    expect(paceOf(flight, at(17, 9))).toBeNull();
  });
  it("keeps to three hours for what does not leave, and once a day during a stay", () => {
    const hotel: Booking = { id: "b2", type: "stay", title: "Hotel", from: "2027-05-14", fromTime: "15:00", to: "2027-05-21" };
    expect([at(13, 12), at(14, 12), at(18, 12), at(21, 12)].map((t) => every(hotel, t))).toEqual([180, 180, 1440, 1440]);
    expect(paceOf(hotel, at(23, 12))).toBeNull();
  });
  it("says when it changes next, and every step is reached by going there", () => {
    const seen: number[] = [];
    for (let now = at(1, 9) - 30 * DAY, p = paceOf(flight, now); p; now = p.next, p = paceOf(flight, now)) { expect(p.next).toBeGreaterThan(now); expect(p.stop).toBeGreaterThanOrEqual(p.next); seen.push(p.every); }
    expect([...new Set(seen)]).toEqual([1440, 720, 180, 60, 15]);
    expect(seen.length).toBeLessThan(10);
  });
  it("is still looking when the place is at the far end of the clocks, and never sooner than 15 minutes", () => {
    const stop = paceOf(flight, at(14, 7))?.stop ?? 0;
    // 12:40 on the last clock on Earth is 00:40 UTC on the day after.
    expect(stop).toBeGreaterThan(Date.UTC(2027, 4, 15, 0, 40));
    expect(stop).toBeLessThan(Date.UTC(2027, 4, 15, 12));
    // It lands before it leaves, by the clocks of both places.
    expect(paceOf({ ...flight, fromTime: "23:30", toTime: "22:10" }, Date.UTC(2027, 4, 15, 11))).not.toBeNull();
    for (let t = at(1, 0); t < at(16, 0); t += HOUR) expect(every(flight, t) ?? 15).toBeGreaterThanOrEqual(15);
  });
  it("does not look without a day", () => { expect(paceOf({ type: "flight" }, at(1, 9))).toBeNull(); });
  it("says it in words", () => {
    expect([15, 60, 180, 720, 1440, 45, 120].map(everyText)).toEqual(["every 15 minutes", "every hour", "every 3 hours", "twice a day", "once a day", "every 45 minutes", "every 2 hours"]);
    expect([0, 60_000 * 12, HOUR, 2 * DAY].map((ago) => sinceText(10 * DAY - ago, 10 * DAY))).toEqual(["just now", "12 minutes ago", "1 hour ago", "2 days ago"]);
  });
});

describe("what a page says", () => {
  const gate = (n: number, was: string, now: string) => ({ at: n, lines: [{ was, now }] });
  it("makes one piece of news of several changes on a day", () => {
    const p = withChanges(page, [gate(3000, "Gate B14", "Gate C2"), gate(2000, "Gate B12", "Gate B14")]);
    expect(p.news).toEqual({ lines: [{ was: "Gate B12", now: "Gate C2" }], at: 3000, times: 2 });
    expect(withChanges(p, [gate(2000, "Gate B12", "Gate B14"), gate(3000, "Gate B14", "Gate C2")])).toEqual(p);
    expect(withChanges(p, [gate(4000, "Gate C2", "Gate C9")]).news).toMatchObject({ lines: [{ was: "Gate B12", now: "Gate C9" }], times: 3 });
  });
  it("has no news when the page is back to what the person knew", () => {
    const p = withChanges(page, [gate(2000, "On time", "Delayed"), gate(3000, "Delayed", "On time")]);
    expect(p.news).toBeUndefined();
    expect(p.heard).toBe(3000);
  });
  it("starts again from what was seen, and leaves out what came before the page was linked", () => {
    const seen = withoutNews(withChanges(page, [gate(2000, "B12", "B14")]));
    expect(withChanges(seen, [gate(2000, "B12", "B14")]).news).toBeUndefined();
    expect(withChanges(seen, [gate(3000, "B14", "C2")]).news).toMatchObject({ lines: [{ was: "B14", now: "C2" }], times: 1 });
    expect(withChanges(page, [gate(500, "a", "b")]).news).toBeUndefined();
  });
  it("keeps each detail apart, and drops only the one that is back", () => {
    const p = withChanges(page, [{ at: 2000, lines: [{ was: "Gate B12", now: "Gate C2" }, { was: "Departs 10:15", now: "Departs 11:05" }] }, { at: 3000, lines: [{ was: "Gate C2", now: "Gate B12" }, { was: "", now: "Delayed" }] }]);
    expect(p.news?.lines).toEqual([{ was: "Departs 10:15", now: "Departs 11:05" }, { was: "", now: "Delayed" }]);
    expect(withChanges(p, [{ at: 4000, lines: [{ was: "Delayed", now: "" }] }]).news?.lines).toHaveLength(1);
  });
  it("is one short line without hidden characters", () => {
    expect(said(" Gate\u202e\n B12\u200b ")).toBe("Gate B12");
    expect(said("x".repeat(500))).toHaveLength(200);
    expect(said({ html: "<b>" })).toBe("");
  });
  it("suggests a time only when it plainly stands in place of the booking's", () => {
    const to = (was: string, now: string) => newTimes({ lines: [{ was, now }] }, flight);
    expect(to("Departs 10:15", "Departs 11:05")).toEqual({ fromTime: "11:05" });
    expect(to("Departs 10:15 AM, arrives 12:40 PM", "Departs 10:15 AM, arrives 1:20 PM")).toEqual({ toTime: "13:20" });
    expect(to("Departs 10:15, arrives 12:40", "Departs 11:05, arrives 13:30")).toEqual({ fromTime: "11:05", toTime: "13:30" });
    expect(newTimes({ lines: [{ was: "Departs 10:15", now: "Departs 11:05" }, { was: "Gate opens 10:15", now: "Gate opens 10:20" }] }, flight)).toEqual({});
    expect(to("Gate B12", "Gate B12 closes 09:55")).toEqual({});
    expect(to("Departs 10:15", "Departs 10:15, boarding 09:40")).toEqual({});
    expect(to("Departs 10:15", "Cancelled")).toEqual({});
    expect(to("Opens 08:00", "Opens 09:00")).toEqual({});
  });
});

describe("a stored page", () => {
  it("reads back the same, and leaves out what makes no sense", () => {
    const p = withChanges({ ...page, checked: 5000 }, [{ at: 2000, lines: [{ was: "a", now: "b" }] }]);
    expect(readPage(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(readPage({ ...p, state: "odd", news: { at: "x" }, gone: "soon", checked: -1 })).toEqual({ ...page, state: "waiting", heard: 2000 });
    for (const no of [null, "x", {}, { ...p, url: "javascript:1" }, { ...p, booking: "" }]) expect(readPage(no)).toBeNull();
  });
});
