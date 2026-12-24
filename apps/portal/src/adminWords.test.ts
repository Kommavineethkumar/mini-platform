import { describe, expect, it } from "vitest";
import { auditAbout, auditWords, byDay, dayWords, healthWords, monthWords, osName, plainCount, plainSize, timeWords, whenWords } from "./adminWords";
import type { AuditRow } from "./types";

const row = (o: Partial<AuditRow>): AuditRow => ({ id: "a1", actorKind: "user", action: "task.create", targetKind: "task", targetId: "tsk_01a2", detail: {}, at: 0, ...o });

describe("activity words", () => {
  it("says an action as a sentence and keeps an unknown one readable", () => {
    expect(auditWords("task.create")).toBe("Created a task");
    expect(auditWords("board.template.apply")).toBe("Applied a board template");
    expect(auditWords("listing.reject")).toBe("Sent back an app listing");
    expect(auditWords("member.role")).toBe("Changed a role");
    expect(auditWords("compute.job.lease_expired")).toBe("Compute job lease expired");
    expect(auditWords("task.review.complete")).toBe("Task review complete");
  });
  it("names what it was about without an id", () => {
    expect(auditAbout(row({ detail: { title: "Board" } }))).toBe("Board");
    expect(auditAbout(row({ targetKind: "listing", detail: { packageId: "dev.a.b", version: "0.1.0" } }))).toBe("dev.a.b 0.1.0");
    expect(auditAbout(row({ targetKind: "listing", detail: { packageId: "dev.a.b", version: "0.1.0" } }), () => "Standup")).toBe("Standup 0.1.0");
    expect(auditAbout(row({ targetKind: "agent_request" }))).toBe("Agent request");
  });
  it("names the person, workspace or project recorded by id alone", () => {
    const names: Record<string, string> = { "user:usr_1": "Sara Okafor", "workspace:ws_1": "Design" };
    const known = (kind: string, id: string) => names[`${kind}:${id}`] ?? "";
    const about = (o: Partial<AuditRow>) => auditAbout(row(o), undefined, known);
    expect(about({ action: "member.remove", targetKind: "user", targetId: "usr_1", detail: { tokensRevoked: 2 } })).toBe("Sara Okafor");
    expect(about({ action: "workspace.members", targetKind: "workspace", targetId: "ws_1", detail: { userId: "usr_1", role: "admin" } })).toBe("Sara Okafor · Design");
    expect(about({ action: "workspace.update", targetKind: "workspace", targetId: "ws_1" })).toBe("Design");
    expect(about({ action: "device.approve", targetKind: "device", targetId: "dev_1", detail: { userId: "usr_1" } })).toBe("Sara Okafor’s device");
    // Nobody the session knows: the kind of thing, never the id.
    expect(about({ action: "member.remove", targetKind: "user", targetId: "usr_9" })).toBe("User");
    expect(about({ action: "device.approve", targetKind: "device", targetId: "dev_1", detail: { userId: "usr_9" } })).toBe("Device");
    // A recorded name wins: it is what the thing was called then.
    expect(about({ targetKind: "workspace", targetId: "ws_1", detail: { name: "Old design" } })).toBe("Old design");
  });
  it("is relative for a day, then dated", () => {
    const now = Date.UTC(2026, 11, 24, 12);
    expect(whenWords(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(whenWords(now - 3 * 86_400_000, now)).toContain("21");
  });
});

it("writes systems, months, health and sizes the way people do", () => {
  expect(osName("linux")).toBe("Linux");
  expect(osName("macos")).toBe("macOS");
  expect(osName("Haiku")).toBe("Haiku");
  expect(monthWords("2026-12")).toBe("December 2026");
  expect(monthWords(undefined)).toBe("");
  expect(healthWords("unknown")).toBe("Not checked yet");
  expect(plainCount("4 stream(s) open and delivering.")).toBe("4 streams open and delivering.");
  expect(plainCount("1 stream(s) open; one fell behind.")).toBe("1 stream open; one fell behind.");
  expect(plainSize("3 files, 1049 bytes unpacked")).toBe("3 files, 1.0 KB unpacked");
  expect(plainSize("1 file, 80 bytes unpacked")).toBe("1 file, 80 bytes unpacked");
});

describe("the days of the activity log", () => {
  const now = new Date(2026, 11, 24, 10, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).getTime();
  it("names a day the way a person would", () => {
    expect(dayWords(at(24, 0), now, "en-US")).toBe("Today");
    expect(dayWords(at(23, 23), now, "en-US")).toBe("Yesterday");
    expect(dayWords(at(21, 9), now, "en-US")).toBe("Monday, December 21");
    expect(dayWords(new Date(2025, 11, 24).getTime(), now, "en-US")).toBe("Wednesday, December 24, 2025");
  });
  it("groups events by the day on this clock, not by 24 hours, in their order", () => {
    const rows = [{ id: "a", at: at(24, 8) }, { id: "b", at: at(24, 0) }, { id: "c", at: at(23, 23) }, { id: "d", at: at(21, 9) }];
    expect(byDay(rows).map((d) => d.rows.map((r) => r.id))).toEqual([["a", "b"], ["c"], ["d"]]);
  });
  it("says how long ago for today and the time of day under any other heading", () => {
    expect(timeWords(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(timeWords(at(23, 23), now)).toMatch(/11:05|23:05/);
  });
});
