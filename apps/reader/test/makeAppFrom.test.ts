import { makeAppRequest } from "@mini/sdk";
import { expect, it } from "vitest";
import { openTarget } from "../src/policy";
import { arrivalQuote } from "../src/useArrival";
import { passageSeed, pdfSeed } from "../src/makeAppFrom";

const at = { title: "Deep-sea vents", path: "papers/vents.pdf", page: 12 };

it("a passage goes with the PDF's title and the way back to those words, which the Reader reads", () => {
  const seed = passageSeed(at, "Vents were first\nseen in 1977.");
  expect(seed).toEqual({ kind: "passage", title: "Deep-sea vents", text: "Vents were first\nseen in 1977.",
    back: { view: "main", params: { path: "papers/vents.pdf", page: 12, quote: "Vents were first seen in 1977." } } });
  const back = makeAppRequest(seed).data.back?.params;
  expect(openTarget(back)).toMatchObject({ path: "papers/vents.pdf", page: 12 });
  expect(arrivalQuote(back)).toBe("Vents were first seen in 1977.");
});
it("a PDF goes with its text, cut by the SDK, and the way back to its page", () => {
  const seed = pdfSeed(at, "word ".repeat(4000));
  expect(seed).toMatchObject({ kind: "file", back: { view: "main", params: { path: "papers/vents.pdf", page: 12 } } });
  expect(seed && makeAppRequest(seed).data.cut).toBe(true);
  expect(pdfSeed(at, " \n")).toBeNull();
});
it("a PDF picked from the computer has no way back", () => {
  expect(passageSeed({ ...at, path: "" }, "Words")).toEqual({ kind: "passage", title: "Deep-sea vents", text: "Words" });
  expect(pdfSeed({ ...at, path: "" }, "Words")).toEqual({ kind: "file", title: "Deep-sea vents", text: "Words" });
});
