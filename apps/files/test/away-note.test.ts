// What Files tells Mini about a long job that ended while the person was elsewhere, and the cards the manifest has for it.
import { topbarActivities as ta } from "@mini/types";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { AWAY_MIN_MS, awayNote } from "../src/awayNote";

const LONG = AWAY_MIN_MS;

describe("a long job that ended elsewhere", () => {
  it("says what was done, and how many were left when some were", () => {
    expect(awayNote({ kind: "copy", done: 12, total: 12 }, true, LONG)).toEqual({ name: "job.done", data: { said: "Copied 12 items" }, fallback: { title: "Copied 12 items", priority: "normal" } });
    expect(awayNote({ kind: "add", done: 28, total: 30 }, true, LONG)).toMatchObject({ name: "job.left", data: { said: "Added 28 of 30 items" }, fallback: { priority: "high" } });
    expect(awayNote({ kind: "trash", done: 1, total: 1 }, true, LONG)?.data.said).toBe("Moved to Trash: 1 item");
    expect(awayNote({ kind: "move", done: 4, total: 4, undo: true }, true, LONG)?.data.said).toBe("Put back 4 items");
    expect(awayNote({ kind: "copy", done: 4, total: 4, undo: true }, true, LONG)?.data.said).toBe("Moved to Trash: 4 items");
  });

  it("is quiet on screen, for a quick one, and for one the person stopped", () => {
    expect(awayNote({ kind: "copy", done: 12, total: 12 }, false, LONG)).toBeNull();
    expect(awayNote({ kind: "copy", done: 12, total: 12 }, true, LONG - 1)).toBeNull();
    expect(awayNote({ kind: "copy", done: 3, total: 12, stopped: true }, true, LONG)).toBeNull();
  });

  it("each has one valid card, with nothing but the count in it", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    const acts = ta.activitiesOf(manifest);
    for (const done of [3, 5]) {
      const note = awayNote({ kind: "move", done, total: 5 }, true, LONG);
      if (!note) throw new Error("no note");
      const hit = acts.flatMap((a) => a.triggers.filter((t) => ta.matches(t, { source: "app", name: note.name, data: note.data })).map((t) => ta.render(a, t, note.data, 10_000, a.priority)));
      expect(hit).toHaveLength(1);
      expect(hit[0]).toMatchObject({ title: note.data.said, proactive: { privacy: "public" } });
    }
  });
});
