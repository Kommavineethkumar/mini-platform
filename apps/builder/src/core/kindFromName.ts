// The kind a new field most likely is, from the name a person gives it: "Next watering date" holds a date and "Price" a number.
// Only names that leave little doubt: a wrong kind is worse than plain text, which takes anything. So a weight or an amount is
// left as text: people write "2 kg" and "a cup". Pure: no DOM, no Preact.
import type { RowKind } from "./fieldRows";

/** What stands after the word that says it: "Price per box", "Date of birth", "Cost (INR)", "Quantity in stock". */
const AFTER = /\s*\(.*\)$|\s+(?:of|per|in|for|from)\s.*$/;

const LAST: readonly [RowKind, RegExp][] = [
  ["date", /(?:^|\s)(?:date|birthday|deadline|anniversary|expiry|due)$|^(?:due|expires|best before)(?:\s(?:by|on|back))?$|^(?:last|next) (?!step|action)\w+(?:ed|ing)$|^\w+(?:ed|t) on$/],
  ["number", /(?:^|\s)(?:price|cost|quantity|qty|total|count|age|score|budget|salary|fee|rent|hours|minutes|pages)$|^how many\s|^number of\s/],
  ["email", /(?:^|\s)e-?mail(?: address)?$/],
  ["url", /(?:^|\s)(?:website|web ?page|link|url)$/],
  ["long", /(?:^|\s)(?:notes|description|details|comments)$/],
  ["file", /(?:^|\s)(?:photo|picture|image|attachment)$/],
  ["files", /(?:^|\s)(?:photos|pictures|images|attachments|files|documents)$/],
  ["yesno", /^(?:is|has|have|was) .+|^(?:(?:un)?paid|done|finished|completed|returned|delivered|sent|signed|packed|confirmed)$/],
];

/** The kind the name says, or "text". */
export function kindFromName(label: string): RowKind {
  const said = label.replace(/\s+/g, " ").trim().toLowerCase();
  if (!said) return "text";
  if (said.endsWith("?")) return /^(?:who|what|when|where|why|how|which)\b/.test(said) ? "text" : "yesno";
  const find = (name: string) => LAST.find(([, is]) => is.test(name))?.[0];
  return find(said) ?? find(said.replace(AFTER, "")) ?? "text";
}
