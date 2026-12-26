// The picture beside a habit, from the words of its name. One that says nothing the kit knows is a plain tick.
import { type KindPicture, pictureOf } from "@mini/kit";
import { circleCheckGlyph } from "@mini/kit/src/parts/homeGlyphs";

export const habitPicture = (name: string): KindPicture => pictureOf(name, { glyph: circleCheckGlyph, tone: "green" });
