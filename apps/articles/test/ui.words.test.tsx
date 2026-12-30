// The words, addresses, places and rhythm the screens are made of.
import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: {}, isMiniError: () => false }));
import type { SavedPage } from "../src/core/types";
import { asAddress } from "../src/ui/address";
import { placeOf } from "../src/ui/params";
import { hasRhythm, rhythmWords, tickHeight, weeksOf } from "../src/ui/rhythm";
import { sizeOf } from "../src/ui/useSize";
import { bytesText, editionWords, savedGroup, savedTime, shortAge, fullDate } from "../src/ui/words";
import { daysAgo } from "../src/ui/front/arrange";

const DAY = 86_400_000, now = new Date(2026, 5, 20, 12).getTime();

it("says ages and sizes shortly", () => {
  expect(["Now", "12 min", "3 h"]).toEqual([shortAge(now + 5000, now), shortAge(now - 12 * 60_000, now), shortAge(now - 3 * 3_600_000, now)]);
  expect(shortAge(now - 900 * DAY, now)).toBe("2024");
  expect([bytesText(200), bytesText(18_000), bytesText(1_240_000), bytesText(23_400_000)]).toEqual(["1 KB", "18 KB", "1.2 MB", "23 MB"]);
});
it("says the day a site wrote, when it gave a day and no time", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["America/New_York", "Pacific/Pago_Pago", "UTC", "Asia/Kolkata", "Pacific/Apia"]) {
      process.env.TZ = tz;
      const now = new Date(2026, 11, 20, 21).getTime(), at = Date.UTC(2026, 11, 18);
      expect([shortAge(at, now), fullDate(at), daysAgo(at, now)], tz).toEqual(["Fri", "Friday, December 18, 2026", 2]);
      expect(shortAge(Date.UTC(2026, 0, 1), now), tz).toBe("Jan 1");
    }
    process.env.TZ = "America/New_York";
    // A moment is told by the person's own clock, as before.
    expect(fullDate(Date.UTC(2026, 11, 18, 0, 30))).toBe("Thursday, December 17, 2026");
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
it("counts the edition down", () => {
  expect(editionWords({ total: 7, left: 7, sites: 4, minutes: 22 })).toBe("7 new from 4 sites, about 22 minutes");
  expect(editionWords({ total: 90, left: 40, sites: 9, minutes: 119 })).toBe("40 of 90 left, about 119 minutes");
  expect(editionWords({ total: 6741, left: 6741, sites: 125, minutes: 20198 })).toBe("6,741 new from 125 sites, about 337 hours");
  expect(editionWords({ total: 7, left: 1, sites: 4, minutes: 1 })).toBe("1 of 7 left, about 1 minute");
  expect(editionWords({ total: 7, left: 0, sites: 4, minutes: 0 })).toBe("All 7 read");
});
it("puts saved pages in the right group", () => {
  const p = { words: 2300 } as SavedPage;
  expect([savedGroup(p), savedGroup({ ...p, progress: 0.5 }), savedGroup({ ...p, progress: 0.5, finishedAt: 1 })]).toEqual(["unread", "left", "done"]);
  expect(savedTime({ ...p, progress: 0.5 })).toMatch(/^\d+ minutes left$/);
});
it("reads what people type as an address", () => {
  expect(asAddress(" example.org ")).toBe("https://example.org/");
  expect(asAddress("example.org:8080/a")).toBe("https://example.org:8080/a");
  expect(asAddress("feed://example.org/x.xml")).toBe("https://example.org/x.xml");
  expect(asAddress("feed:https://example.org/x.xml")).toBe("https://example.org/x.xml");
  for (const bad of ["", "example", "two words.org", "javascript:alert(1)", "file:///etc/hosts", "https://"]) expect(asAddress(bad), bad).toBeNull();
});
it("reads where a link leads, and ignores what it does not know", () => {
  expect(placeOf({ post: { siteId: "a", id: "b" } })).toEqual({ tab: "new", reading: { kind: "post", siteId: "a", id: "b" } });
  expect(placeOf({ page: "p" })).toEqual({ tab: "saved", reading: { kind: "page", id: "p" } });
  expect(placeOf({ tab: "sites", site: "a" })).toEqual({ tab: "sites", site: "a" });
  expect(placeOf({ add: true })).toEqual({ add: { url: "", page: false } });
  expect(placeOf({ intent: "share.url", data: { url: "https://a.example/" } })).toEqual({ add: { url: "https://a.example/", page: true } });
  for (const bad of [null, [], {}, { tab: "other" }, { post: { id: 1 } }, { intent: "share.url", data: {} }]) expect(placeOf(bad)).toBeNull();
});
it("draws a rhythm only from weeks it knows about", () => {
  const at = (...days: number[]) => days.map((d) => ({ at: now - d * DAY }));
  expect(weeksOf(at(1, 2, 9, 30), now)).toEqual([null, null, null, 1, 0, 0, 1, 2]);
  expect(hasRhythm(weeksOf(at(0, 1, 3), now))).toBe(false);
  expect(hasRhythm(weeksOf([], now))).toBe(false);
  expect(rhythmWords([null, 1, 0, 3])).toBe("4 posts in the last 3 weeks, 3 in the busiest");
  expect(tickHeight(0)).toBeLessThan(tickHeight(1));
  expect(tickHeight(1)).toBeLessThan(tickHeight(4));
  expect(tickHeight(500)).toBe(1);
});
it("shows the list beside the article from 860 px", () => { expect([300, 520, 859, 860, 1400].map(sizeOf)).toEqual(["s", "m", "m", "l", "xl"]); });
