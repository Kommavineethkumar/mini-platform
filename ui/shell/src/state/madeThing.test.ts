import { describe, expect, it } from "vitest";
import { madeParams } from "./madeThing";

describe("where a made thing opens", () => {
  it("a task, a note and an event, each as its own app reads it", () => {
    expect(madeParams("dev.mini.teamboard", { task: { id: "tsk_1", title: "T" } })).toEqual({ task: "tsk_1", taskId: "tsk_1" });
    expect(madeParams("dev.mini.notes", { id: "n_1", note: { id: "n_1" } })).toEqual({ noteId: "n_1" });
    expect(madeParams("dev.mini.schedule", { created: true, id: "e_1", start: "2026-12-25T13:00" })).toEqual({ eventId: "e_1", day: "2026-12-25" });
  });
  it("nothing for an answer that does not name one", () => {
    for (const out of [null, "x", {}, { task: {} }, { id: 4 }, { id: "e_1" }, { id: "e_1", start: "soon" }]) for (const app of ["dev.mini.teamboard", "dev.mini.schedule"]) expect(madeParams(app, out)).toBeNull();
    expect(madeParams("com.other", { id: "x" })).toBeNull();
  });
});
