// Settings › Models quota meters: what one window reads as, which reading a registration has, and when it is
// refreshed unasked.
import { describe, expect, it } from "vitest";
import type { AcpRegistration, AcpStatus, ProviderQuotaWindow } from "../../api/client";
import {
  QUOTA_BACKOFF_MS, QUOTA_KEEP_MS, QUOTA_RETRY_MS, QUOTA_STALE_MS, ageText, formatCountdown, meterView, needsQuotaRefresh, quotaExpired, quotaReading, quotaText,
} from "./quotaMeter";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = 1_700_000_000_000;
/** Epoch seconds `ms` from NOW, as the host sends reset times. */
const secondsFromNow = (ms: number) => (NOW + ms) / 1000;

const win = (over: Partial<ProviderQuotaWindow> = {}): ProviderQuotaWindow => ({ label: "Weekly", usedPercent: 38, durationMinutes: 10_080, resetsAt: null, ...over });
const row = (status: Partial<AcpStatus> | null, over: Partial<AcpRegistration> = {}): AcpRegistration => ({
  id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false, history: [],
  status: status && { authMethodsOffered: false, models: ["sonnet"], usage: null, checkedAt: NOW, ...status },
  ...over,
});

describe("formatCountdown", () => {
  it("names the two largest units", () => {
    expect(formatCountdown(30_000)).toBe("under a minute");
    expect(formatCountdown(59 * MIN)).toBe("59m");
    expect(formatCountdown(4 * HOUR + 12 * MIN)).toBe("4h 12m");
    expect(formatCountdown(2 * DAY + 3 * HOUR)).toBe("2d 3h");
  });
  it("drops minutes once there are days, and a unit that is zero", () => {
    expect(formatCountdown(2 * DAY + 3 * HOUR + 59 * MIN)).toBe("2d 3h");
    expect(formatCountdown(3 * DAY + 20 * MIN)).toBe("3d");
    expect(formatCountdown(5 * HOUR + 30_000)).toBe("5h");
    expect(formatCountdown(MIN)).toBe("1m");
    expect(formatCountdown(MIN - 1)).toBe("under a minute");
  });
  it("never prints a number it cannot stand behind", () => {
    expect(formatCountdown(0)).toBe("under a minute");
    expect(formatCountdown(-5 * HOUR)).toBe("under a minute");
    expect(formatCountdown(Number.NaN)).toBe("under a minute");
  });
});

describe("meterView", () => {
  it("turns warn at 70 used and danger at 90", () => {
    const tone = (usedPercent: number) => meterView(win({ usedPercent }), NOW).tone;
    expect([0, 69.9, 70, 89.9, 90, 100].map(tone)).toEqual(["ok", "ok", "warn", "warn", "danger", "danger"]);
  });
  it("clamps what the provider reports to 0..100", () => {
    expect(meterView(win({ usedPercent: 140 }), NOW)).toMatchObject({ usedPercent: 100, leftPercent: 0, tone: "danger" });
    expect(meterView(win({ usedPercent: -3 }), NOW)).toMatchObject({ usedPercent: 0, leftPercent: 100, tone: "ok" });
    expect(meterView(win({ usedPercent: Number.NaN }), NOW)).toMatchObject({ usedPercent: 0, leftPercent: 100 });
    expect(meterView(win({ usedPercent: 38 }), NOW)).toMatchObject({ usedPercent: 38, leftPercent: 62 });
  });
  it("labels a window by its name, else its length, else plainly", () => {
    expect(meterView(win(), NOW).label).toBe("Weekly");
    expect(meterView(win({ label: null, durationMinutes: 300 }), NOW).label).toBe("300 min window");
    expect(meterView(win({ label: undefined, durationMinutes: null }), NOW).label).toBe("Quota window");
  });
  it("counts down to a reset ahead", () => {
    expect(meterView(win({ resetsAt: secondsFromNow(4 * HOUR + 12 * MIN) }), NOW)).toMatchObject({ countdown: "resets in 4h 12m", resetPassed: false });
    expect(meterView(win({ resetsAt: secondsFromNow(20_000) }), NOW)).toMatchObject({ countdown: "resets in under a minute", resetPassed: false });
  });
  it("shows no countdown without a reset time", () => {
    expect(meterView(win({ resetsAt: null }), NOW)).toMatchObject({ countdown: null, resetPassed: false, pace: null });
  });
  it("says a reset has passed instead of counting below zero", () => {
    expect(meterView(win({ resetsAt: secondsFromNow(-MIN) }), NOW)).toMatchObject({ countdown: null, resetPassed: true, pace: null });
    expect(meterView(win({ resetsAt: secondsFromNow(0) }), NOW)).toMatchObject({ countdown: null, resetPassed: true });
  });
  it("compares use with an even spend over the window", () => {
    // Half of a 300 minute window is left: an even spend would have used 50.
    const half = { durationMinutes: 300, resetsAt: secondsFromNow(150 * MIN) };
    expect(meterView(win({ ...half, usedPercent: 51 }), NOW).pace).toBe("ahead");
    expect(meterView(win({ ...half, usedPercent: 50 }), NOW).pace).toBe("within");
    expect(meterView(win({ ...half, durationMinutes: null }), NOW).pace).toBeNull();
    // A reset further off than the window is long: nothing of it should be used yet.
    expect(meterView(win({ durationMinutes: 300, resetsAt: secondsFromNow(10 * HOUR), usedPercent: 1 }), NOW).pace).toBe("ahead");
  });
});

describe("quotaReading", () => {
  const usage = [win()];
  it("is the status usage, read when usageAt says", () => {
    expect(quotaReading(row({ usage, usageAt: NOW - 2 * MIN, checkedAt: NOW - MIN }), NOW)).toEqual({ windows: usage, at: NOW - 2 * MIN, stale: false });
  });
  it("falls back to the check time for a row written before usageAt", () => {
    expect(quotaReading(row({ usage, checkedAt: NOW - 3 * MIN }), NOW)).toEqual({ windows: usage, at: NOW - 3 * MIN, stale: false });
  });
  it("has none without status usage, even when history holds a quota sample", () => {
    const history: AcpRegistration["history"] = [{ at: NOW - MIN, kind: "quota", windows: usage }];
    expect(quotaReading(row({ usage: null }, { history }), NOW)).toBeNull();
    expect(quotaReading(row({ usage: [] }, { history }), NOW)).toBeNull();
    expect(quotaReading(row(null, { history }), NOW)).toBeNull();
  });
  it("has none once the reading is more than a day old", () => {
    expect(quotaReading(row({ usage, usageAt: NOW - QUOTA_KEEP_MS }), NOW)).toMatchObject({ stale: true });
    expect(quotaReading(row({ usage, usageAt: NOW - QUOTA_KEEP_MS - 1 }), NOW)).toBeNull();
  });
  it("goes stale after 15 minutes", () => {
    expect(quotaReading(row({ usage, usageAt: NOW - QUOTA_STALE_MS }), NOW)?.stale).toBe(false);
    expect(quotaReading(row({ usage, usageAt: NOW - QUOTA_STALE_MS - 1 }), NOW)?.stale).toBe(true);
  });
});

describe("needsQuotaRefresh", () => {
  const usage = [win()];
  /** A row whose reading and last check are both `age` old. */
  const read = (age: number, windows = usage) => row({ usage: windows, usageAt: NOW - age, checkedAt: NOW - age });

  it("never starts a runtime that has no reading", () => {
    expect(needsQuotaRefresh(row(null), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(row({ usage: null, checkedAt: NOW - DAY }), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(row({ usage: [], checkedAt: NOW - DAY }), NOW, undefined)).toBe(false);
  });
  it("refreshes a reading too old to show, with the same spacing as any other", () => {
    // Nothing has checked this provider for more than a day: without this the page shows no meters until a click.
    const old = read(QUOTA_KEEP_MS + 1);
    expect(quotaReading(old, NOW)).toBeNull();
    expect(quotaExpired(old, NOW)).toBe(true);
    expect(needsQuotaRefresh(old, NOW, undefined)).toBe(true);
    expect(needsQuotaRefresh(read(3 * DAY), NOW, undefined)).toBe(true);
    // An attempt that brought nothing back holds the next one off for the long wait.
    expect(needsQuotaRefresh(old, NOW, NOW - QUOTA_BACKOFF_MS + 1)).toBe(false);
    expect(needsQuotaRefresh(old, NOW, NOW - QUOTA_BACKOFF_MS)).toBe(true);
    // A check since then that cleared nothing and read nothing does the same from the row.
    const checked = row({ usage, usageAt: NOW - 2 * DAY, checkedAt: NOW - MIN });
    expect(needsQuotaRefresh(checked, NOW, undefined)).toBe(false);
  });
  it("calls a reading expired only when the row still holds one past the day", () => {
    expect(quotaExpired(row(null), NOW)).toBe(false);
    expect(quotaExpired(row({ usage: null, checkedAt: NOW - 2 * DAY }), NOW)).toBe(false);
    expect(quotaExpired(row({ usage: [], checkedAt: NOW - 2 * DAY }), NOW)).toBe(false);
    expect(quotaExpired(read(QUOTA_KEEP_MS), NOW)).toBe(false);
    expect(quotaExpired(read(QUOTA_KEEP_MS + 1), NOW)).toBe(true);
  });
  it("leaves a current reading alone", () => {
    expect(needsQuotaRefresh(read(QUOTA_STALE_MS), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(read(10 * MIN, [win({ resetsAt: secondsFromNow(HOUR) })]), NOW, undefined)).toBe(false);
  });
  it("refreshes a stale reading", () => {
    expect(needsQuotaRefresh(read(QUOTA_STALE_MS + 1), NOW, undefined)).toBe(true);
  });
  it("refreshes when a window has reset since the reading", () => {
    expect(needsQuotaRefresh(read(10 * MIN, [win(), win({ resetsAt: secondsFromNow(-MIN) })]), NOW, undefined)).toBe(true);
    expect(needsQuotaRefresh(read(10 * MIN, [win({ resetsAt: secondsFromNow(0) })]), NOW, undefined)).toBe(true);
  });
  it("does not chase a reset that had already passed when the reading was taken", () => {
    expect(needsQuotaRefresh(read(10 * MIN, [win({ resetsAt: secondsFromNow(-11 * MIN) })]), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(read(10 * MIN, [win({ resetsAt: secondsFromNow(-10 * MIN) })]), NOW, undefined)).toBe(false);
  });
  it("waits 5 minutes after the row's last check, whoever ran it", () => {
    const reset = [win({ resetsAt: secondsFromNow(-MIN) })];
    expect(needsQuotaRefresh(read(QUOTA_RETRY_MS - 1, reset), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(read(QUOTA_RETRY_MS, reset), NOW, undefined)).toBe(true);
  });
  it("waits 30 minutes after a check that left no fresh reading", () => {
    const carried = (checkedAge: number) => row({ usage, usageAt: NOW - 2 * HOUR, checkedAt: NOW - checkedAge });
    expect(needsQuotaRefresh(carried(QUOTA_RETRY_MS), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(carried(QUOTA_BACKOFF_MS - 1), NOW, undefined)).toBe(false);
    expect(needsQuotaRefresh(carried(QUOTA_BACKOFF_MS), NOW, undefined)).toBe(true);
  });
  it("waits after its own attempt: 5 minutes at the least, 30 when it brought no reading back", () => {
    // A quiet attempt that fails writes nothing to the row, so only the remembered time holds it back.
    const stale = read(HOUR);
    expect(needsQuotaRefresh(stale, NOW, NOW - MIN)).toBe(false);
    expect(needsQuotaRefresh(stale, NOW, NOW - QUOTA_RETRY_MS)).toBe(false);
    expect(needsQuotaRefresh(stale, NOW, NOW - QUOTA_BACKOFF_MS + 1)).toBe(false);
    expect(needsQuotaRefresh(stale, NOW, NOW - QUOTA_BACKOFF_MS)).toBe(true);
  });
  it("counts from the reading once an attempt has brought one back", () => {
    // The attempt came before the reading it produced, so it no longer says anything came back empty.
    const reset = read(QUOTA_RETRY_MS, [win({ resetsAt: secondsFromNow(-MIN) })]);
    expect(needsQuotaRefresh(reset, NOW, NOW - QUOTA_RETRY_MS - 2_000)).toBe(true);
  });
});

describe("quotaText", () => {
  it("is the label and what is left when the reset time is unknown", () => {
    expect(quotaText(win({ resetsAt: null }), NOW)).toBe("Weekly · 62.0% left");
    expect(quotaText(win({ label: null, durationMinutes: 300, usedPercent: 12.34 }), NOW)).toBe("300 min window · 87.7% left");
    expect(quotaText(win({ label: null, durationMinutes: null }), NOW)).toBe("Quota window · 62.0% left");
  });
  it("says so when the reset has passed", () => {
    expect(quotaText(win({ resetsAt: secondsFromNow(-MIN) }), NOW)).toBe("Weekly · 62.0% left · reset passed, refresh quota");
  });
  it("gives the reset date and the pace for a reset ahead", () => {
    // The date is written in this machine's locale and time zone, so it is built the same way here.
    const resetsAt = secondsFromNow(150 * MIN);
    const date = new Date(resetsAt * 1000).toLocaleString();
    expect(quotaText(win({ durationMinutes: 300, resetsAt, usedPercent: 38 }), NOW)).toBe(`Weekly · 62.0% left · resets ${date} · Within even pace`);
    expect(quotaText(win({ durationMinutes: 300, resetsAt, usedPercent: 62 }), NOW)).toBe(`Weekly · 38.0% left · resets ${date} · Ahead of even pace`);
    expect(quotaText(win({ durationMinutes: null, resetsAt }), NOW)).toBe(`Weekly · 62.0% left · resets ${date}`);
  });
});

describe("ageText", () => {
  it("counts minutes, then hours, then gives the date", () => {
    expect(ageText(NOW - 59_000, NOW)).toBe("just now");
    expect(ageText(NOW + MIN, NOW)).toBe("just now");
    expect(ageText(NOW - 12 * MIN, NOW)).toBe("12 min ago");
    expect(ageText(NOW - 3 * HOUR - 59 * MIN, NOW)).toBe("3 h ago");
    expect(ageText(NOW - DAY, NOW)).toBe(new Date(NOW - DAY).toLocaleString());
  });
});
