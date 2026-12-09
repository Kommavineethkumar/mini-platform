// Pre-mended, STA-04: the words for a computer with no network (offlineModel.ts).
import { describe, expect, it } from "vitest";
import { BACK_ONLINE_AFTER_MS, backOnlineText, clockTime, offlineWords, spanWords, whenWords } from "./offlineModel";

const at = (h: number, m: number, dayOffset = 0) => new Date(2026, 11, 9 + dayOffset, h, m).getTime();
const NOW = at(15, 10);

describe("offlineWords", () => {
  it("says since when, what is safe and the one thing to do, with no organisation line in a local workspace", () => {
    const w = offlineWords({ since: at(15, 2), now: NOW });
    expect(w.chip).toBe("Offline");
    expect(w.label).toBe("Offline since 15:02. Show what still works");
    expect(w.happened).toBe("This computer has had no network since 15:02, so Mini can’t reach the internet.");
    expect(w.safe).toBe("Apps that work on this computer keep working, and nothing you saved was lost.");
    expect(w.todo).toContain("Check your Wi-Fi or network cable.");
    expect(w.synced).toBeUndefined();
  });

  it("names the organisation's portal and when it was last synced", () => {
    const w = offlineWords({ since: at(15, 2), now: NOW, org: { name: "Acme", syncedAt: at(14, 58) } });
    expect(w.happened).toBe("This computer has had no network since 15:02, so Mini can’t reach the internet or Acme’s portal.");
    expect(w.synced).toBe("Acme was last synced at 14:58.");
    expect(offlineWords({ since: at(15, 2), now: NOW, org: { name: "Acme", syncedAt: at(9, 5, -1) } }).synced).toBe("Acme was last synced yesterday at 09:05.");
  });

  it("never claims a sync it does not know of", () => {
    expect(offlineWords({ since: at(15, 2), now: NOW, org: { name: "Acme", syncedAt: null } }).synced).toBe("Acme has not synced to this computer yet.");
    // A time from the future (a clock that moved) is not a sync time.
    expect(offlineWords({ since: at(15, 2), now: NOW, org: { name: "Acme", syncedAt: NOW + 60_000 } }).synced).toBe("Acme has not synced to this computer yet.");
    expect(offlineWords({ since: at(15, 2), now: NOW, org: { name: "  ", syncedAt: at(14, 58) } }).synced).toBeUndefined();
  });

  it("writes no em dash and no exclamation", () => {
    const w = offlineWords({ since: at(15, 2), now: NOW, org: { name: "Acme", syncedAt: at(14, 58) } });
    for (const s of Object.values(w)) expect(String(s)).not.toMatch(/—|!/);
  });
});

describe("times", () => {
  it("uses a 24-hour clock, and names the day when it is not today", () => {
    expect(clockTime(at(9, 5))).toBe("09:05");
    expect(whenWords(at(14, 58), NOW)).toBe("14:58");
    expect(whenWords(at(23, 40, -1), NOW)).toBe("yesterday at 23:40");
    expect(whenWords(at(8, 0, -3), NOW)).toMatch(/ at 08:00$/);
  });

  it("says how long in whole units", () => {
    expect(spanWords(12_000)).toBe("a few seconds");
    expect(spanWords(60_000)).toBe("1 minute");
    expect(spanWords(4 * 60_000 + 59_000)).toBe("4 minutes");
    expect(spanWords(3 * 3_600_000)).toBe("3 hours");
    expect(spanWords(3 * 86_400_000)).toBe("3 days");
  });
});

describe("backOnlineText", () => {
  it("says nothing after a blink, and how long it was away otherwise", () => {
    expect(backOnlineText(NOW, NOW + BACK_ONLINE_AFTER_MS - 1)).toBeNull();
    expect(backOnlineText(NOW, NOW + 5_000)).toBe("Back online. You were offline for a few seconds.");
    expect(backOnlineText(NOW, NOW + 4 * 60_000)).toBe("Back online. You were offline for 4 minutes.");
  });
});
