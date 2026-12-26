// "Open it where it lives": what a view reads of `show.note`, `show.task` and `show.event` (CONTRACT § 3.8).
import { expect, it } from "vitest";
import { SHOW_EVENT, SHOW_NOTE, SHOW_TASK, SHOWN_ID_MAX, shownId } from "../src/showItem";

it("reads the id of the thing asked for, and nothing else that was sent", () => {
  const sent = { intent: "show.note", data: { id: "n_1", noteId: "n_2", trash: true }, from: "com.example.app" };
  expect(shownId(sent, SHOW_NOTE)).toBe("n_1");
  // A later hand-off comes with the params spread beside them.
  expect(shownId({ ...sent, params: sent }, SHOW_NOTE)).toBe("n_1");
  expect(shownId(sent, SHOW_TASK)).toBeNull();
  expect(shownId({ intent: "show.event", data: { id: "e1@2026-12-28" } }, SHOW_EVENT)).toBe("e1@2026-12-28");
});

it("takes nothing that is no plain id, and never throws", () => {
  for (const id of [undefined, null, "", 7, {}, ["n_1"], "a\nb", "a".repeat(SHOWN_ID_MAX + 1)]) expect(shownId({ intent: "show.note", data: { id } }, SHOW_NOTE)).toBeNull();
  for (const params of [undefined, null, "show.note", 1, {}, { intent: "show.note" }, { intent: "show.note", data: null }, { noteId: "n_1" }]) expect(shownId(params, SHOW_NOTE)).toBeNull();
});
