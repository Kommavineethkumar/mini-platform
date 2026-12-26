// The picture and the colour of each category, the same in every list. One of the person's own gets a picture from its name.
import { type KindPicture, pictureOf, toneOf } from "@mini/kit";
import { basketGlyph, busGlyph, filmGlyph, giftGlyph, heartGlyph, houseGlyph, planeGlyph, receiptGlyph, shirtGlyph, tagLabelGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { BUILT_IN, OTHER } from "./book";

const LOOK: Record<string, KindPicture> = {
  food: { glyph: basketGlyph, tone: "green" }, transport: { glyph: busGlyph, tone: "blue" }, home: { glyph: houseGlyph, tone: "orange" }, bills: { glyph: receiptGlyph, tone: "violet" }, health: { glyph: heartGlyph, tone: "red" },
  fun: { glyph: filmGlyph, tone: "pink" }, shopping: { glyph: shirtGlyph, tone: "amber" }, travel: { glyph: planeGlyph, tone: "teal" }, gifts: { glyph: giftGlyph, tone: "pink" },
};
const ID = new Map(BUILT_IN.map((c) => [c.name, c.id]));

/** By the category's name, as a row has it. What was bought may have a better picture, and keeps the category's colour. */
export function lookOf(category: string, what = ""): Partial<KindPicture> & { glyph: string } {
  const id = ID.get(category);
  const look = (id && LOOK[id]) || (id === OTHER || !category ? { glyph: tagLabelGlyph } : pictureOf(category, { glyph: tagLabelGlyph, tone: toneOf(category) }));
  return { ...look, glyph: pictureOf(what)?.glyph ?? look.glyph };
}

/** The colour alone, for the category's bar. */
export const toneOfCategory = (category: string): KindPicture["tone"] | undefined => lookOf(category).tone;
