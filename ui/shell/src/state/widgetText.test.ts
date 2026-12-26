import { describe, expect, it } from "vitest";
import type { WidgetData } from "@mini/types";
import { widgetText } from "./widgetText";

const NOW = new Date(2026, 11, 24, 10, 0).getTime();
const text = (data: WidgetData, status: "ok" | "stale" | "paused" | "error" | "off" = "ok", updatedAt = NOW) => widgetText({ status, updatedAt, data }, "My widget", NOW).split("\n");

describe("widgetText", () => {
  it("says a list's figure with its words, each row with its detail, ticked ones marked, and how many more there are", () => {
    expect(text({ kind: "list", value: 5, subtitle: "open, 2 overdue", items: [
      { title: "Pay rent", subtitle: "Due today", badge: "High", action: { id: "done", label: "Mark done", icon: "check" } },
      { title: "Call\n Priya", subtitle: "3 in a row", badge: "Done" },
      { title: "Packing", icon: "check", subtitle: "2 of 9" },
      { title: "Call back", time: NOW - 5 * 60_000 },
    ], footer: { text: "Open Tasks" }, actions: [{ id: "x", label: "Pause" }] })).toEqual([
      "My widget", "5 open, 2 overdue", "- Pay rent · High · Due today", "✓ Call Priya · 3 in a row", "- Packing · 2 of 9", "- Call back · 5 min ago", "+1 more",
    ]);
  });

  it("says a figure with its unit, its change and its caption", () => {
    expect(text({ kind: "metric", value: 372, unit: "MB", delta: { value: -4 }, caption: "in use" })).toEqual(["My widget", "372 MB · down 4 · in use"]);
    expect(text({ kind: "progress", progress: { value: 2, max: 8, label: "glasses" } })).toEqual(["My widget", "2 of 8 · glasses"]);
    expect(text({ kind: "chart", series: [{ name: "Steps", points: [[1, 4], [2, 9]] }] })).toEqual(["My widget", "9 · Steps"]);
  });

  it("says a strip of days by weekday, and only its sentence past a week or where rows have their own", () => {
    const days = { text: "8 min this week", from: "2026-12-21", bars: [3, 5, 0], values: ["3", "5", ""] };
    expect(text({ kind: "metric", value: 8, unit: "min", days })).toEqual(["My widget", "8 min", "8 min this week", "Mon 3, Tue 5"]);
    expect(text({ kind: "metric", value: 8, days: { ...days, values: undefined, bars: [1, 2, 3, 4, 5, 6, 7, 8] } })).toEqual(["My widget", "8", "8 min this week"]);
    expect(text({ kind: "list", days, items: [{ title: "Read", days: { text: "1 of 2 days", from: "2026-12-23", marks: ["done", "missed"] } }] })).toEqual(["My widget", "- Read · 1 of 2 days"]);
  });

  it("keeps a time left right, says a timeline's times, and copies tables and text plainly", () => {
    expect(text({ kind: "progress", progress: { value: 1, max: 25, label: "24 min left" }, endsAt: NOW + 12 * 60_000 })[1]).toBe("13 of 25 · 12 min left");
    expect(text({ kind: "timeline", items: [{ title: "Standup", subtitle: "Room 2", time: NOW }] })[1]).toMatch(/^- Standup · 10:00.* · Room 2$/);
    expect(text({ kind: "table", columns: ["Name", "Left"], rows: [["Milk", 2]] })).toEqual(["My widget", "Name · Left", "Milk · 2"]);
    expect(text({ kind: "markdown", markdown: "## Plan\n- **One**" })).toEqual(["My widget", "Plan", "One"]);
  });

  it("says how old it is when it is not of now", () => {
    expect(text({ kind: "metric", value: 3 }, "stale", NOW - 3 * 3_600_000)).toEqual(["My widget", "3", "Updated 3 h ago"]);
  });

  it("is empty with nothing to show, or when the widget failed or is off", () => {
    for (const d of [{ kind: "empty", empty: { text: "Nothing due." } }, { kind: "list", value: 0, subtitle: "open", items: [] }, { kind: "metric" }, { kind: "table", columns: ["A"], rows: [] }] as WidgetData[]) expect(text(d)).toEqual([""]);
    expect(text({ kind: "metric", value: 3 }, "error")).toEqual([""]);
    expect(text({ kind: "metric", value: 3 }, "off")).toEqual([""]);
    expect(widgetText({ status: "ok", updatedAt: NOW }, "My widget")).toBe("");
  });
});
