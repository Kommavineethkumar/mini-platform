import { describe, expect, it } from "vitest";
import { auditAbout, auditWords, healthWords, monthWords, osName, plainCount, plainSize, whenWords } from "./adminWords";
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
