// @vitest-environment happy-dom
// What sits beside the Agent (docs/CONTRACT.md § 5, `beside.note`): Notes tells the shell which note this pane has open, its id
// and its title only, so the Agent can offer it as a chip. Never the note's words, and none when no note is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { BESIDE_NOTE, besideTeller, useBesideNote, type BesideNoteInfo } from "../src/besideNote";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("telling the shell the open note", () => {
  it("tells only a change, starting from none", () => {
    const got: unknown[] = [];
    const tell = besideTeller((m) => got.push(m));
    tell(null);
    tell({ id: "n_1", title: "Plan" });
    tell({ id: "n_1", title: "Plan" });
    tell({ id: "n_1", title: "Plan v2" });
    tell(null);
    expect(got).toEqual([
      { type: BESIDE_NOTE, note: { id: "n_1", title: "Plan" } },
      { type: BESIDE_NOTE, note: { id: "n_1", title: "Plan v2" } },
      { type: BESIDE_NOTE, note: null },
    ]);
  });

  it("carries only the id and the title, whatever else the caller holds", () => {
    const got: { note: Record<string, unknown> | null }[] = [];
    const tell = besideTeller((m) => got.push(m as never));
    tell({ id: "n_1", title: "Plan", text: "secret words" } as BesideNoteInfo);
    expect(Object.keys(got[0]?.note ?? {}).sort()).toEqual(["id", "title"]);
  });

  it("tells a newly opened note at once, a new title after a pause in typing, and none when the view goes", () => {
    const got: unknown[] = [];
    const root = document.createElement("div");
    const Pane = ({ note }: { note: BesideNoteInfo | null }) => { useBesideNote(note, (m) => got.push(m)); return null; };
    act(() => { render(h(Pane, { note: { id: "n_1", title: "P" } }), root); });
    act(() => { render(h(Pane, { note: { id: "n_1", title: "Pl" } }), root); });
    act(() => { render(h(Pane, { note: { id: "n_1", title: "Plan" } }), root); });
    expect(got).toEqual([{ type: BESIDE_NOTE, note: { id: "n_1", title: "P" } }]);
    act(() => { vi.advanceTimersByTime(600); });
    expect(got).toEqual([{ type: BESIDE_NOTE, note: { id: "n_1", title: "P" } }, { type: BESIDE_NOTE, note: { id: "n_1", title: "Plan" } }]);
    act(() => { render(h(Pane, { note: { id: "n_2", title: "Other" } }), root); });
    act(() => { vi.advanceTimersByTime(600); });
    act(() => { render(h(Pane, { note: null }), root); });
    expect(got.at(-1)).toEqual({ type: BESIDE_NOTE, note: null });
    act(() => { render(h(Pane, { note: { id: "n_3", title: "Third" } }), root); });
    act(() => { vi.advanceTimersByTime(600); });
    act(() => { render(null, root); });
    expect(got.at(-1)).toEqual({ type: BESIDE_NOTE, note: null });
    expect(got.map((m) => (m as { note: { id: string } | null }).note?.id ?? null)).toEqual(["n_1", "n_1", "n_2", null, "n_3", null]);
  });
});
