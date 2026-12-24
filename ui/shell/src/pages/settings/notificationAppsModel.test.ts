import { describe, expect, it } from "vitest";
import type { AppRow } from "../../state/notificationsLogic";
import type { AppRow as AlertApp } from "../../state/proactiveModel";
import { alertsChanged, noticeApps, noticeLine, showsAnything } from "./notificationAppsModel";

const note = (id: string, enabled = true): AppRow => ({ appId: id, name: id, enabled, details: false, firstParty: true });
const alert = (id: string, over: Partial<AlertApp> = {}): AlertApp => ({ appId: id, name: id, enabled: true, firstParty: true, consent: true, muted: false, live: 0, urgent: { allowed: false, builtIn: false }, dropped: {}, activities: [{ id: "x", title: "X", priority: "normal", privacy: "public", triggers: [{ id: "t", key: "x/t", on: "e", minIntervalSec: 60, off: false }] }], ...over });
const off = alert("a").activities.map((x) => ({ ...x, triggers: x.triggers.map((t) => ({ ...t, off: true })) }));

describe("one row an app", () => {
  it("joins the two choices, and keeps an app that only shows alerts", () => {
    const rows = noticeApps([note("a"), note("b")], [alert("b"), alert("c")], () => "work");
    expect(rows.map((r) => [r.appId, !!r.note, !!r.alerts])).toEqual([["a", true, false], ["b", true, true], ["c", false, true]]);
    expect(rows[2]?.category).toBe("work");
  });
  it("counts as on while either may show", () => {
    const [both] = noticeApps([note("a", false)], [alert("a")]);
    const [none] = noticeApps([note("a", false)], [alert("a", { muted: true })]);
    const [refused] = noticeApps([], [alert("a", { consent: false })]);
    expect([both, none, refused].map((r) => r && showsAnything(r))).toEqual([true, false, false]);
  });
  it("says what the switches cannot", () => {
    const line = (n: AppRow | undefined, a: AlertApp | undefined, on = true) => noticeApps(n ? [n] : [], a ? [a] : []).map((r) => noticeLine(r, on))[0];
    expect(line(note("a"), undefined)).toBe("Shows notifications, short line only");
    expect(line(note("a"), alert("a", { live: 2 }))).toBe("Shows notifications, short line only · 2 in the top bar now");
    expect(line(note("a", false), alert("a", { activities: off }))).toBe("Off · 1 top bar alert off");
    expect(line(note("a"), alert("a", { consent: false }))).toContain("not allowed when you added it");
    expect(line(undefined, alert("a"))).toBe("Shows alerts in the top bar");
    expect(line(undefined, alert("a", { muted: true }))).toBe("Off");
  });
  it("knows an app whose alerts were changed", () => {
    expect([alert("a"), alert("a", { muted: true }), alert("a", { activities: off }), alert("a", { dropped: { dnd: 1 } })].map(alertsChanged)).toEqual([false, true, true, true]);
  });
});
