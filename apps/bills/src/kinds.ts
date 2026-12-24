// The kinds of bill, and which one a name most likely is. Common words only: no brands. Pure.

export const KINDS = ["Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other"] as const;
export type Kind = (typeof KINDS)[number];

export const isKind = (v: unknown): v is Kind => (KINDS as readonly unknown[]).includes(v);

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
