// Text from another app is one short plain line, whatever it holds (src/neighbours/client.ts).
import { expect, it } from "vitest";
import { line } from "../src/neighbours/client";

it("folds spaces and control characters, drops the marks that turn text round, and cuts", () => {
  expect(line(" To\u0007 do\n\tnow ")).toBe("To do now");
  expect(line("abc\u202egnp.exe\u2066x")).toBe("abcgnp.exex");
  expect(line("👩‍💻 done")).toBe("👩‍💻 done");
  expect(line("x".repeat(300))).toHaveLength(200);
  for (const v of [null, undefined, 4, {}, ["a"]]) expect(line(v)).toBe("");
});
