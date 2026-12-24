import { describe, expect, it } from "vitest";
import { apartWords, clocked, hasClocks } from "./widgetClock";
import { countedDown, ticksOf } from "./widgetCountdown";

const T0 = Date.UTC(2026, 2, 1, 12, 0);
const at = (zone: string, now = T0) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);
const DATA = { kind: "list", title: "World clock", value: "old", unit: "old", glance: { text: "old", icon: "globe" }, items: [{ title: "Tokyo", clock: "Asia/Tokyo", badge: "old" }, { title: "Plain", badge: "3" }] };

describe("a row that is a clock", () => {
  it("shows the time there now, and the first one as the figure and the glance", () => {
    const d = countedDown(DATA, T0);
    expect(d.items[0]).toMatchObject({ title: "Tokyo", badge: at("Asia/Tokyo"), icon: "moon" });
    expect(d.items[1]).toEqual({ title: "Plain", badge: "3" });
    expect(d).toMatchObject({ value: at("Asia/Tokyo"), unit: "Tokyo", glance: { text: `Tokyo ${at("Asia/Tokyo")}`, icon: "globe" } });
    expect(clocked(DATA, T0 + 60_000).items[0]!.badge).toBe(at("Asia/Tokyo", T0 + 60_000));
  });

  it("says how far it is from the reader, and the day where that differs", () => {
    const noon = 10 * 1440 + 720;
    expect(apartWords(noon, noon)).toBe("Same time");
    expect(apartWords(noon + 330, noon)).toBe("5 h 30 min ahead");
    expect(apartWords(noon - 45, noon)).toBe("45 min behind");
    expect(apartWords(noon + 780, noon)).toBe("13 h ahead, tomorrow");
    expect(apartWords(noon - 780, noon)).toBe("13 h behind, yesterday");
  });

  it("draws again every minute, and only when there is a clock", () => {
    expect(ticksOf(DATA)).toHaveLength(1);
    expect(ticksOf(DATA)[0]! % 60_000).toBe(0);
    expect(ticksOf({ kind: "list", items: [{ title: "Plain" }] })).toEqual([]);
    expect(hasClocks(null)).toBe(false);
  });

  it("keeps what the app wrote for a zone nobody knows", () => {
    const d = clocked({ items: [{ title: "Mars", clock: "Mars/Base", badge: "–" }], value: 1 }, T0);
    expect(d).toEqual({ items: [{ title: "Mars", clock: "Mars/Base", badge: "–" }], value: 1 });
  });
});
