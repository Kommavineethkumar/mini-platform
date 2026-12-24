// "Where was I" and what was written down today: which one thing is offered, and what is kept of a line that was sent.
import { describe, expect, it } from "vitest";
import { captureOpens, capturedFrom, dayKey, readCaptured } from "../src/core/captures";
import editor from "../../editor/manifest.json";
import { RESUME_SOURCES, whereWasI } from "../src/core/resume";
import type { WidgetData } from "../src/core/types";

const NOW = new Date(2026, 11, 24, 14, 0).getTime(), MIN = 60_000, DAY = 86_400_000;
const row = (id: string, title: string, time: number | undefined, o = {}) => ({ id, title, time, open: { app: "a", view: "main", params: { id } }, ...o });
const list = (...items: WidgetData["items"] & {}): WidgetData => ({ kind: "list", items });
const notes = (d: WidgetData | null) => ({ k: "note" as const, app: "dev.mini.notes", data: d }), pdf = (d: WidgetData | null) => ({ k: "pdf" as const, app: "dev.mini.reader", data: d }), focus = (d: WidgetData | null) => ({ k: "focus" as const, app: "dev.mini.focus", data: d });

describe("where was I", () => {
  it("is what was touched last, and only one thing", () => {
    const n = notes(list(row("n1", "Lisbon trip", NOW - 40 * MIN))), p = pdf(list(row("p", "Attention", NOW - 5 * MIN, { subtitle: "Page 6 of 15 · 36%" })));
    expect(whereWasI([n, p], NOW)).toMatchObject({ k: "pdf", title: "Attention", say: "page 6 of 15" });
    expect(whereWasI([n, pdf(null)], NOW)).toMatchObject({ k: "note", title: "Lisbon trip", open: { params: { id: "n1" } } });
  });
  it("is the focus block while one is on, whatever else there is", () => {
    const n = notes(list(row("n1", "Lisbon trip", NOW)));
    expect(whereWasI([n, focus({ kind: "progress", subtitle: "Paused, 12 min left" })], NOW)).toMatchObject({ k: "focus", say: "paused, 12 min left" });
    expect(whereWasI([n, focus({ kind: "metric", value: 40 })], NOW)?.k).toBe("note");
  });
  it("offers nothing that is old, finished, or only just written down in the box", () => {
    expect(whereWasI([notes(list(row("n1", "Old", NOW - 8 * DAY))), pdf(list(row("p", "Read", undefined)))], NOW)).toBeUndefined();
    expect(whereWasI([notes(list(row("n2", "Tram pass", NOW), row("n1", "Lisbon trip", NOW - MIN)))], NOW, new Set(["n2"]))).toMatchObject({ title: "Lisbon trip" });
    expect(whereWasI([], NOW)).toBeUndefined();
  });
});

describe("where was I in a file", () => {
  it("is one the person opened, never one that something else only wrote", () => {
    const from = RESUME_SOURCES.find((s) => s.k === "file");
    expect(editor.widgets.find((w) => w.id === from?.widget)).toMatchObject({ id: "recent", action: "editor.widget.recent.v1" });
  });
});

describe("written down today", () => {
  it("keeps where a note or a task went and the way to it, never a question or an event", () => {
    const n = capturedFrom("note", "# Tram pass\nask Ines", { handler: "dev.mini.notes/action:notes.create.v1", output: { id: "n9" } });
    expect(n).toEqual({ to: "note", title: "Tram pass", app: "dev.mini.notes", id: "n9" });
    expect(n && captureOpens(n)).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n9" } });
    const t = capturedFrom("task", "Order proofs", { handler: "dev.mini.teamboard/x", output: { task: { id: "tsk_1" } } });
    expect(t && captureOpens(t)).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
    const other = capturedFrom("note", "x", { handler: "com.other.app/x", output: { id: "n9" } });
    expect(other && captureOpens(other)).toEqual({ app: "com.other.app", view: "main" });
    for (const to of ["ask", "event"] as const) expect(capturedFrom(to, "x", { handler: "dev.mini.agent/x" })).toBeNull();
    expect(capturedFrom("note", "x", {})).toBeNull();
  });
  it("is empty on another day, and of anything it cannot read", () => {
    const items = [{ to: "note", title: "A", app: "dev.mini.notes", id: "n1" }, { to: "event", title: "B", app: "x" }, { to: "task", title: 3, app: "x" }, null];
    expect(readCaptured({ day: dayKey(NOW), items }, NOW)).toEqual([{ to: "note", title: "A", app: "dev.mini.notes", id: "n1" }]);
    expect(readCaptured({ day: dayKey(NOW - DAY), items }, NOW)).toEqual([]);
    for (const bad of [null, 3, {}, { day: dayKey(NOW) }]) expect(readCaptured(bad, NOW)).toEqual([]);
  });
});
