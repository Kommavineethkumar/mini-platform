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
it("takes a quote without the line that says where it is from, as one card with a way back", () => {
  const quote = (text: string, title = "How memory is kept, p. 1") => ({ intent: "share.text", from: "dev.mini.reader", data: { text, title, back: { view: "main", params: { path: "papers/memory.pdf", page: 1 } } } });
  expect(readSent(quote("> The bar holds the number, the zoom and the contents\n\n[How memory is kept, p. 1]"))).toEqual({
    back: "The bar holds the number, the zoom and the contents",
    from: { kind: "document", path: "papers/memory.pdf", page: 1, title: "How memory is kept, p. 1", quote: "The bar holds the number, the zoom and the contents" },
  });
  // Two paragraphs with one comma each are not two cards, and a line in brackets of the person's own stays.
  expect(readSent(quote("> First, read it.\n>\n> Then, ask yourself.\n\n[How memory is kept, p. 1]"))).toMatchObject({ back: "First, read it.\n\nThen, ask yourself." });
  expect(readSent(quote("> A quote\n\n[my own words]"))).toMatchObject({ back: "A quote\n\n[my own words]" });
  expect(words("rojo, red\nazul, blue")).toHaveProperty("list");
});
it("knows the note or the page the words are from, and no place that a card cannot keep", () => {
  const sent = (from: string, data: object) => readSent({ intent: "share.text", from, data: { text: "Cells divide.", title: "Biology", ...data } });
  expect(sent("dev.mini.notes", { back: { view: "main", params: { noteId: "n1" } } })).toMatchObject({ from: { kind: "note", id: "n1", quote: "Cells divide." } });
  expect(sent("dev.mini.articles", { url: "https://example.org/cells#two" })).toMatchObject({ from: { kind: "page", url: "https://example.org/cells", title: "Biology", quote: "Cells divide." } });
  for (const data of [{}, { back: { view: "main", params: { conversationId: "c1" } } }]) expect(sent("dev.mini.agent", data)).not.toHaveProperty("from");
});
