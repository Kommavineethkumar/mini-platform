// The picture and the colour of a bill, the same in every list. Drawn in the window only: the worker reads kinds.ts, which draws nothing.
import { type KindPicture, pictureOf } from "@mini/kit";
import { bankGlyph, houseGlyph, receiptGlyph, repeatGlyph, shieldCheckGlyph, wifiGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { isKind, type Kind } from "./kinds";

export const KIND_LOOK: Record<Kind, KindPicture> = {
  Subscription: { glyph: repeatGlyph, tone: "violet" },
  Home: { glyph: houseGlyph, tone: "orange" },
  Insurance: { glyph: shieldCheckGlyph, tone: "teal" },
  "Phone and internet": { glyph: wifiGlyph, tone: "blue" },
  Loan: { glyph: bankGlyph, tone: "amber" },
  Other: { glyph: receiptGlyph, tone: "green" },
};

/** By its name, and else by its kind. */
export const lookOf = (b: { name: string; kind?: string }): KindPicture => pictureOf(b.name, KIND_LOOK[isKind(b.kind) ? b.kind : "Other"]);
