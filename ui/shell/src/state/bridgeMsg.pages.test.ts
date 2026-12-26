// `pages.into` (CONTRACT § 5, "Pages dropped on a view"): one of three words, or null. Anything else is dropped.
import { expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {} as Window;
const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:1");

it("accepts a board, a note, a chat or nothing, and keeps no other field", () => {
  for (const into of ["board", "note", "chat", null]) expect(ok({ mini: 1, type: "pages.into", into, label: "Pay here" })).toEqual({ type: "pages.into", into });
});
it("keeps the rows it takes when they read, any app's or some apps', and only with something to put them in", () => {
  for (const rows of ["any", ["dev.mini.teamboard"]]) expect(ok({ mini: 1, type: "pages.into", into: "board", rows })).toEqual({ type: "pages.into", into: "board", rows });
  for (const rows of [null, "all", [], ["core"], [4], {}]) expect(ok({ mini: 1, type: "pages.into", into: "board", rows })).toEqual({ type: "pages.into", into: "board" });
  expect(ok({ mini: 1, type: "pages.into", into: null, rows: "any" })).toEqual({ type: "pages.into", into: null });
});
it("refuses anything else", () => {
  for (const into of [undefined, "", "Board", "file", 1, true, {}, ["note"]]) expect(ok({ mini: 1, type: "pages.into", into })).toBeNull();
});
