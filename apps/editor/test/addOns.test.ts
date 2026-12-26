import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { extensionPointsOf } from "@mini/types/extensionPoints";
import { ANSWER_MAX_CHARS, answerOf, COMMAND_POINT, inputFor, MESSAGE_MAX, placed, rowsNow } from "../src/addOns";

const DOC = "one\ntwo\nthree";
describe("commands from add-ons", () => {
  it("are offered at the point the manifest declares", () => {
    expect(extensionPointsOf(manifest).map((p) => p.id)).toEqual([COMMAND_POINT]);
  });

  it("get the selection, or the whole file, and never the folder", () => {
    expect(inputFor(DOC, { from: 4, to: 7 }, "a.txt", "ts")).toEqual({ text: "two", scope: "selection", name: "a.txt", language: "ts" });
    expect(inputFor(DOC, { from: 4, to: 4 }, "a.txt", null)).toEqual({ text: DOC, scope: "file", name: "a.txt", language: "" });
  });

  it("put the answer where the text was", () => {
    expect(placed(DOC, { from: 4, to: 7 }, "2")).toBe("one\n2\nthree");
    expect(placed(DOC, { from: 4, to: 4 }, "all new")).toBe("all new");
  });

  it("are left out without the selection they need", () => {
    const rows = [{ id: "a", title: "A", from: "X" }, { id: "b", title: "B", from: "X", needs: "selection" as const }];
    expect(rowsNow(rows, false).map((r) => r.id)).toEqual(["a"]);
    expect(rowsNow(rows, true)).toHaveLength(2);
  });

  it("have their answer read with care", () => {
    expect(answerOf({ text: "a\r\nb\rc", message: "  two\nlines " })).toEqual({ ok: true, text: "a\nb\nc", message: "two lines" });
    expect(answerOf({ text: "" })).toEqual({ ok: true, text: "" }); // an empty text is an answer: it clears the selection
    expect(answerOf({ message: "x".repeat(500) })).toEqual({ ok: true, message: "x".repeat(MESSAGE_MAX) });
    for (const bad of [null, "text", [], {}, { text: 4 }, { message: " " }]) expect(answerOf(bad).ok).toBe(false);
    expect(answerOf({ text: "x".repeat(ANSWER_MAX_CHARS + 1) }).ok).toBe(false);
  });
});
