// The picture beside a workout or an exercise that says nothing else the kit knows (a run and a ride have their own).
import type { KindPicture } from "@mini/kit";
import { dumbbellGlyph } from "@mini/kit/src/parts/homeGlyphs";

export const WORKOUT: KindPicture = { glyph: dumbbellGlyph, tone: "orange" };
