import { expect, it, vi } from "vitest";
import { BROUGHT_BYTES, BROUGHT_MAX, broughtFile, broughtFiles, onBroughtFile, parseBrought } from "../src/broughtFile";

const file = new File(["x"], "a.csv");
it("takes a file once however often the shell asks, and a new one again", () => {
  const take = vi.fn();
  const answer = broughtFile(take);
  expect([answer({ id: "1", file }), answer({ id: "1", file }), answer({ id: "2", file })]).toEqual([{ taken: true }, { taken: true }, { taken: true }]);
  expect(take).toHaveBeenCalledTimes(2);
});
it("says not yet, or why not, and may then be asked again", () => {
  const take = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce("View only.").mockReturnValue(undefined);
  const answer = broughtFile(take);
  expect(answer({ id: "1", file })).toEqual({ taken: false, later: true });
  expect(answer({ id: "1", file })).toEqual({ taken: false, why: "View only." });
  expect(answer({ id: "1", file })).toEqual({ taken: true });
});
it("turns away anything that is not a file, and does nothing outside Mini", () => {
  const take = vi.fn();
  for (const x of [undefined, {}, { file: "a.csv" }, { file: { name: "a" } }]) expect(broughtFile(take)(x).taken).toBe(false);
  expect(take).not.toHaveBeenCalled();
  expect(() => onBroughtFile({ handle: () => { throw new Error("not ready"); } }, take)()).not.toThrow();
  expect(() => onBroughtFile({}, take)()).not.toThrow();
});

it("reads several files with a plain path, and one file as a list of one", () => {
  const take = vi.fn(), answer = broughtFiles(take), other = new File(["y"], "b.md");
  expect(answer({ id: "1", file, files: [{ file, path: "Trip/a.csv", app: "x" }, { file: other, path: "Trip/b.md" }] })).toEqual({ taken: true });
  expect(answer({ id: "2", file })).toEqual({ taken: true });
  expect(take.mock.calls).toEqual([[[{ file, path: "Trip/a.csv" }, { file: other, path: "Trip/b.md" }]], [[{ file, path: "a.csv" }]]]);
});
it("puts the file's name in place of a path that climbs out or is not plain", () => {
  for (const path of ["../a", "x/../../a", "/etc/passwd", "a\\b", "a\u0000", "a\u202eb", "", "p".repeat(1001), 7, undefined]) expect(parseBrought({ files: [{ file, path }] })).toEqual([{ file, path: "a.csv" }]);
});
it("refuses a list that is not files, holds too many of them, or too much", () => {
  for (const files of [null, [], "x", [null], [{ path: "a" }], [{ file: { name: "a", size: 1 }, path: "a" }], Array(BROUGHT_MAX + 1).fill({ file, path: "a" })]) expect(parseBrought({ file, files }), String(files).slice(0, 20)).toBeNull();
  const big = new File(["x"], "big");
  Object.defineProperty(big, "size", { value: BROUGHT_BYTES });
  expect(parseBrought({ files: [{ file: big, path: "a" }] })).toHaveLength(1);
  expect(parseBrought({ files: [{ file: big, path: "a" }, { file, path: "b" }] })).toBeNull();
  // An app that takes one file only gets the first, and never the list.
  const one = vi.fn();
  broughtFile(one)({ id: "1", file, files: [{ file: big, path: "x" }] });
  expect(one).toHaveBeenCalledWith(file);
});
