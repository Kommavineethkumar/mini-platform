// "Where was I" and what was written down today: which one thing is offered, and what is kept of a line that was sent.
import { describe, expect, it } from "vitest";
import { captureOpens, capturedFrom, dayKey, readCaptured } from "../src/core/captures";
import { cutShort, placesBack, whereWasI, type ResumeKind } from "../src/core/resume";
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

describe("the other places", () => {
  const at = (k: ResumeKind, title: string, min: number, o = {}) => ({ k, app: `app.${k}`, data: list(row(title, title, NOW - min * MIN, o)) });
  it("are each app's last one, what was left in the middle before what was only looked at", () => {
    const places = placesBack([at("page", "News", 1), at("note", "Lisbon trip", 20), at("listen", "Tides", 45, { subtitle: "40% heard" }), at("session", "Names", 200), at("board", "Kitchen", 300)], NOW);
    expect(places.map((p) => [p.title, p.say])).toEqual([["Tides", "40% heard"], ["Lisbon trip", undefined], ["News", undefined], ["Names", undefined], ["Kitchen", undefined]]);
  });
  it("leave out a page an agent opened", () => expect(placesBack([at("page", "Agent page", 1, { icon: "agent" })], NOW)).toEqual([]));
  it("take in a focus block that was cut short, with its words and the time left, while none is on", () => {
    const cut = cutShort({ block: { title: " Poster  text ", minutesLeft: 12, at: NOW - 30 * MIN } }, NOW);
    expect(cut).toMatchObject({ k: "cut", title: "Poster text", say: "focus cut short, 12 min left", open: { app: "dev.mini.focus", params: { again: { title: "Poster text", minutes: 12 } } } });
    expect(placesBack([at("note", "Lisbon trip", 1)], NOW, new Set(), cut).map((p) => p.k)).toEqual(["cut", "note"]);
    expect(placesBack([focus({ kind: "progress", subtitle: "12 min left" })], NOW, new Set(), cut).map((p) => p.k)).toEqual(["focus"]);
    for (const bad of [null, {}, { block: 1 }, { block: { title: "", minutesLeft: 3, at: 1 } }, { block: { title: "x", minutesLeft: 0, at: 1 } }]) expect(cutShort(bad, NOW)).toBeUndefined();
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
