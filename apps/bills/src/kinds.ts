// The kinds of bill, and which one a name most likely is. Common words only: no brands. Pure.
import { type HomeTone, type KindPicture, pictureOf } from "@mini/kit";
import { bankGlyph, houseGlyph, receiptGlyph, repeatGlyph, shieldCheckGlyph, wifiGlyph } from "@mini/kit/src/parts/homeGlyphs";

export const KINDS = ["Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other"] as const;
export type Kind = (typeof KINDS)[number];

export const isKind = (v: unknown): v is Kind => (KINDS as readonly unknown[]).includes(v);

/** The picture and the colour of each kind, the same in every list. */
export const KIND_LOOK: Record<Kind, { glyph: string; tone: HomeTone }> = {
  Subscription: { glyph: repeatGlyph, tone: "violet" },
  Home: { glyph: houseGlyph, tone: "orange" },
  Insurance: { glyph: shieldCheckGlyph, tone: "teal" },
  "Phone and internet": { glyph: wifiGlyph, tone: "blue" },
  Loan: { glyph: bankGlyph, tone: "amber" },
  Other: { glyph: receiptGlyph, tone: "green" },
};

/** The picture of what a bill is for: by its name, and else by its kind. */
export const lookOf = (b: { name: string; kind?: string }): KindPicture => pictureOf(b.name, KIND_LOOK[isKind(b.kind) ? b.kind : "Other"]);

/** In the order they are looked through: "home insurance" is insurance, "car loan" a loan. */
const WORDS: readonly [Kind, string][] = [
  ["Insurance", "insurance assurance premium"],
  ["Loan", "loan mortgage emi credit finance instalment installment repayment lease"],
  ["Phone and internet", "phone mobile internet broadband wifi fibre fiber landline sim cell data"],
  ["Home", "rent electricity electric power energy gas water heating sewage council maintenance society housing garbage waste cleaner cleaning maid gardener security parking"],
  ["Other", "school nursery fees fee tuition charity donation tax taxes union allowance"],
  ["Subscription", "gym fitness music video film films movies streaming tv news newspaper magazine cloud storage software app games gaming podcast audiobooks books membership club subscription"],
];
const BY_WORD = WORDS.map(([kind, words]) => [kind, new Set(words.split(" "))] as const);

/** The kind a name points to. A name nothing is known about is most often a service people subscribe to. */
export function guessKind(name: string): Kind {
  const words = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/wi-fi/g, "wifi").match(/\p{L}+/gu) ?? [];
  return BY_WORD.find(([, known]) => words.some((w) => known.has(w)))?.[0] ?? "Subscription";
}
