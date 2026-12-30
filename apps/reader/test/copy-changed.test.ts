// @vitest-environment happy-dom
// A copy of a large PDF whose file was changed meanwhile is not made, and the person is told why in each dialog that makes one.
import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "ws" }, kv: { get: async () => undefined, set: async () => {} } } }));
import { copyTo } from "../src/draw/open";
import { saveTo } from "../src/fill/open";
import { CopySourceError } from "../src/accessTaken";
import type { ReaderSession } from "../src/session";

const session = (why: Error) => ({ state: { path: "a/Big.pdf", name: "Big.pdf", pages: 1 }, doc: { numPages: 1 }, inThisWorkspace: () => true, password: "", bytes: async () => { throw why; } }) as unknown as ReaderSession;
const desk = { marks: [], filled: { values: {}, items: [] }, fields: [] } as never;

it("says that the PDF was changed, and that the marks or answers are still here", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const changed = session(new CopySourceError("changed")), said = "This PDF was changed by another program. Show it as it is now, then save the copy.";
  await expect(copyTo(changed, desk).save("x.pdf")).rejects.toThrow(`${said} Your marks are still here.`);
  await expect(saveTo(changed, desk).save({ name: "x.pdf", fixed: false })).rejects.toThrow(`${said} What you filled in is still here.`);
  await expect(copyTo(session(new TypeError("undefined is not a function")), desk).save("x.pdf")).rejects.toThrow("The copy could not be made from this PDF. Your marks are still here.");
});
