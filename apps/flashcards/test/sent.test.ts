import { expect, it } from "vitest";
import { readSent } from "../src/sent";

const words = (text: unknown) => readSent({ intent: "share.text", data: { text, title: "A page" } });

it("puts ordinary words on the back of a card", () => {
  expect(words("  The mitochondrion makes energy for the cell.\n")).toEqual({ back: "The mitochondrion makes energy for the cell." });
  expect(words("> A quote\n> in two lines")).toEqual({ back: "A quote\nin two lines" });
  for (const prose of ["One sentence - with a dash.", "It was late: nobody spoke.\nThen, at last, the door opened and they all went in.\nIt rained.", "A long and winding sentence that goes on and on well past the length of any question - and then stops\nAnother of the same kind that is far too long to be the front of any card you would want - also stops"]) expect(words(prose), prose).toHaveProperty("back");
});
it("reads several lines with two sides each as a list", () => {
  expect(words("das Brot - bread\nder Käse - cheese")).toEqual({ list: "das Brot - bread\nder Käse - cheese" });
  expect(words("Osmosis: water moves through a membrane\nDiffusion: particles spread out\nMitosis: a cell splits in two")).toHaveProperty("list");
  expect(words("a\tb\nc\td")).toHaveProperty("list");
});
it("cuts what is too long, and takes nothing that is not text", () => {
  expect(words("x".repeat(50_000))).toEqual({ back: "x".repeat(5000) });
  for (const v of ["", "  > ", 5, null, undefined, {}]) expect(words(v)).toBeNull();
  for (const p of [{}, { intent: "share.text" }, { intent: "share.url", data: { text: "x" } }, { data: { text: "x" } }]) expect(readSent(p)).toBeNull();
});
