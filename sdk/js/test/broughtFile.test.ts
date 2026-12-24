import { expect, it, vi } from "vitest";
import { broughtFile, onBroughtFile } from "../src/broughtFile";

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
