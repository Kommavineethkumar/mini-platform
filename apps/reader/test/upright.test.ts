// The words of pages that are set another way than most (reading/upright.ts), out of real PDFs through the real pdf.js.
import { describe, expect, it } from "vitest";
import { bytesModel } from "./pdf-node";
import { synthPdf, type SynthPage } from "./synth-pdf";

const LINES = ["Rainfall by month", "The first half of the year was dry in the north and", "wet along the coast, where the river ran high until May.", "Total for 2019", "Every station was read by hand at noon."];
/** `LINES` from the top left of a page `w` by `h` that is set turned by `by` in the file. */
const set = (by: 0 | 90 | 180 | 270, w: number, h: number, lines = LINES): string => {
  const at = { 0: `1 0 0 1 0 0`, 90: `0 1 -1 0 ${h} 0`, 180: `-1 0 0 -1 ${w} ${h}`, 270: `0 -1 1 0 0 ${w}` }[by];
  return `q ${at} cm BT /F1 12 Tf 72 ${h - 60} Td ${lines.map((l, i) => `${i ? "0 -15 Td " : ""}(${l}) Tj`).join(" ")} ET Q`;
};
const said = async (page: SynthPage) => (await bytesModel(synthPdf([page]))).model?.pages[0]?.text.replace(/\s+/g, " ").trim();
const all = LINES.join(" ");

describe("a page's words", () => {
  it("are read in order from a wide table set up the side of a page that is turned to show it", async () => {
    expect(await said({ size: [612, 792], rotate: 90, draws: set(90, 792, 612) })).toBe(all);
    expect(await said({ size: [612, 792], rotate: 270, draws: set(270, 792, 612) })).toBe(all);
    expect(await said({ size: [612, 792], rotate: 180, draws: set(180, 612, 792) })).toBe(all);
  });
  it("are all there on a page that lies on its side, or that nobody turned", async () => {
    expect(await said({ size: [612, 792], rotate: 90, draws: set(0, 612, 792) })).toBe(all);
    expect(await said({ size: [612, 792], draws: set(90, 792, 612) })).toBe(all);
  });
  it("are all there where only a part of the paper shows", async () => {
    expect(await said({ size: [612, 792], crop: [50, 500, 562, 792], draws: set(0, 612, 700) })).toBe(all);
  });
  it("are not broken into by a stamp up the margin or a mark across the page", async () => {
    const extra = "BT /F1 20 Tf 0 1 -1 0 30 500 Tm (arXiv:1901.00001) Tj ET BT /F1 60 Tf 0.707 0.707 -0.707 0.707 150 610 Tm (DRAFT) Tj ET";
    const text = await said({ size: [612, 792], draws: `${set(0, 612, 792)} ${extra}` });
    expect(text?.startsWith(all)).toBe(true);
    expect(text).toContain("arXiv:1901.00001"); expect(text).toContain("DRAFT");
  });
});
