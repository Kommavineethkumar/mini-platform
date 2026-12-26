// @vitest-environment happy-dom
// Settings > Running (AK11): the words, the order and the buttons; the section is reachable from Diagnostics and the URL.
import { describe, expect, it } from "vitest";
import type { RunningList, RunningRow } from "@mini/types";
import { agoText, nextText, offNote, pauseBanner, pillText, resultText, rowButtons, rowNext, sortRows, stateKind, summaryLine, turnOnOffer, usageText } from "../settings/runningModel";
import { sectionOf } from "../settings";

const NOW = new Date(2026, 10, 8, 12, 0, 0).getTime();
const base: RunningRow = {
  id: "service:dev.acme.svc", kind: "service", appId: "dev.acme.svc", name: "Svc", publisher: "Acme", firstParty: false,
  state: "enabled", stateText: "Waiting for its next trigger", enabled: true, defaultEnabled: false, blocked: false, appOff: false,
  pausedBy: null, pausedReason: null, pausedDetail: null,
  lastAt: NOW - 5 * 60_000, lastStatus: "ok", lastError: null, lastTrigger: "boot", lastMs: 40,
  nextAt: NOW + 55 * 60_000, runs: 3, skipped: 0, consecutiveFailures: 0,
  triggers: [{ id: "boot", on: "startup", type: "startup", action: "a", describe: "When Mini starts", nextAt: null, lastAt: null, lastStatus: null, lastMs: null, runs: 1, skipped: 0, dropped: 0, running: false }],
  usage: { cpuLastMs: 2, cpuAvgMs: 2, cpuMaxMs: 3, heapBytes: 4096, heapMaxBytes: 4096, timeLastMs: 40, overruns: 0, totalOverruns: 0, throttled: false, overrunReason: null, limits: { timeMs: 30000, cpuMs: 2000, memoryBytes: 33554432 } },
  review: [],
};
const row = (o: Partial<RunningRow>): RunningRow => ({ ...base, ...o });

describe("Running page words", () => {
  it("says when it last ran and when it runs next", () => {
    expect(agoText(NOW - 5 * 60_000, NOW)).toBe("5 min ago");
    expect(agoText(NOW - 10_000, NOW)).toBe("just now");
    expect(agoText(null, NOW)).toBe("Never");
    expect(nextText(NOW + 55 * 60_000, NOW)).toBe("in 55 min");
    expect(nextText(null, NOW)).toBe("Not scheduled");
    expect(nextText(NOW + 10_000, NOW)).toBe("any moment");
  });
  it("gives the result in plain words", () => {
    expect(resultText(base)).toBe("Worked");
    expect(resultText(row({ lastStatus: "error", lastError: "boom" }))).toBe("Failed: boom");
    expect(resultText(row({ lastStatus: "denied", lastError: null }))).toBe("Blocked");
    expect(resultText(row({ lastStatus: "pending" }))).toBe("Waiting for your answer");
    expect(resultText(row({ lastStatus: null, lastAt: null }))).toBe("Has not run yet");
  });
  it("shows what a run used and the limits", () => {
    const u = usageText(base);
    expect(u.last).toBe("2 ms processor, 4.0 KB memory, 40 ms");
    expect(u.limits).toBe("Each run may use 2000 ms of processor time, 32 MB of memory and 30 s.");
    expect(usageText(row({ runs: 0 })).last).toBe("No runs yet");
  });
  it("puts what needs a look first", () => {
    const rows = [row({ appId: "c", name: "C", state: "off" }), row({ appId: "b", name: "B", state: "paused" }), row({ appId: "a", name: "A", state: "enabled" }), row({ appId: "d", name: "D", state: "error" })];
    expect(sortRows(rows).map((r) => r.name)).toEqual(["D", "B", "A", "C"]);
    expect(stateKind("paused")).toBe("warn");
    expect(stateKind("enabled")).toBe("ok");
    expect(stateKind("off")).toBe("neutral");
  });
  it("summarises and explains the global pause", () => {
    const l: RunningList = { items: [row({}), row({ state: "paused" }), row({ state: "off" })], pausedUntil: null, policy: { allowThirdParty: true }, limits: { failuresPause: 5, pauseAfterOverruns: 3, throttledRefreshSec: 300 } };
    expect(summaryLine(l)).toBe("1 of 3 are on, 1 needs a look.");
    expect(summaryLine({ ...l, items: [] })).toBe("Nothing here works in the background yet.");
    expect(pauseBanner(l, NOW)).toBeUndefined();
    expect(pauseBanner({ ...l, pausedUntil: NOW + 3_600_000 }, NOW)).toMatch(/^All background work is paused until \d{1,2}:\d\d(?:\s[AP]M)?\./);
    expect(pauseBanner({ ...l, pausedUntil: NOW - 1 }, NOW)).toBeUndefined();
  });
});

describe("a row that needs a look", () => {
  it("keeps a failure's own words out of the pill, and says when it tries again", () => {
    const failing = row({ state: "error", stateText: "TypeError: cannot read properties of undefined (reading 'x')", lastStatus: "error", lastError: "TypeError" });
    expect(pillText(failing)).toBe("Failing");
    expect(rowNext(failing, false, NOW)).toBe("in 55 min");
  });
  it("says why a row is paused only when it is that row's own pause", () => {
    expect(pillText(row({ state: "paused", pausedBy: "failures", stateText: "Failed 5 times in a row" }))).toBe("Failed 5 times in a row");
    expect(pillText(row({ state: "paused", stateText: "All background work is paused" }))).toBe("Paused");
    expect(rowNext(row({ state: "paused" }), true, NOW)).toBe("When the pause ends");
    expect(rowNext(row({ state: "off" }), false, NOW)).toBe("Not scheduled");
  });
});

describe("the offer to turn on background work", () => {
  it("is made for work that is off and can be turned on, with when it runs", () => {
    expect(turnOnOffer(row({ enabled: false, state: "off" }))).toEqual({ text: "Svc works in the background, and that part is off until you turn it on.", when: "Runs: When Mini starts" });
  });
  it("is not made for an app with none, or one that is on, blocked or turned off in the Library", () => {
    expect(turnOnOffer(undefined)).toBeUndefined();
    expect(turnOnOffer(row({}))).toBeUndefined();
    expect(turnOnOffer(row({ enabled: false, blocked: true }))).toBeUndefined();
    expect(turnOnOffer(row({ enabled: false, appOff: true }))).toBeUndefined();
  });
});

describe("Running page buttons", () => {
  const ids = (r: RunningRow, paused = false) => rowButtons(r, paused).map((b) => b.id);
  it("a third-party service that is off can only be turned on", () => {
    expect(ids(row({ state: "off", enabled: false }))).toEqual(["enable"]);
    expect(offNote(row({ state: "off", enabled: false }))).toBe("Does nothing until you turn it on.");
  });
  it("an on service can run now, pause and turn off", () => {
    expect(ids(base)).toEqual(["run", "pause", "disable"]);
  });
  it("a paused one resumes, and the global pause leaves only turn off", () => {
    expect(ids(row({ state: "paused", pausedBy: "budget" }))).toEqual(["resume", "run", "disable"]);
    expect(ids(row({ state: "paused" }), true)).toEqual(["disable"]);
    expect(ids(base, true)).toEqual(["pause", "disable"]);
  });
  it("a service the organisation blocks has no buttons", () => {
    const r = row({ state: "blocked", enabled: false, blocked: true });
    expect(ids(r)).toEqual([]);
    expect(offNote(r)).toBe("Your organisation does not allow services from outside Mini.");
  });
  it("a running one cannot be run again", () => {
    expect(ids(row({ state: "running" }))).toEqual(["pause", "disable"]);
  });
});

describe("Running section", () => {
  it("is a settings section with aliases", () => {
    expect(sectionOf("running")).toBe("running");
    expect(sectionOf("Services")).toBe("running");
    expect(sectionOf("background")).toBe("running");
  });
});
