// `pages.into` (CONTRACT § 5, "Pages dropped on a view"): one of three words, or null. Anything else is dropped.
import { expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {} as Window;
const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:1");

it("accepts a board, a note, a chat or nothing, and keeps no other field", () => {
  for (const into of ["board", "note", "chat", null]) expect(ok({ mini: 1, type: "pages.into", into, label: "Pay here" })).toEqual({ type: "pages.into", into });
});
it("refuses anything else", () => {
  for (const into of [undefined, "", "Board", "file", 1, true, {}, ["note"]]) expect(ok({ mini: 1, type: "pages.into", into })).toBeNull();
});
