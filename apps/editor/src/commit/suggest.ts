// The first line a commit of these files could have, from their names alone: shown in the empty message field as an example,
// never written into it. What changed and why is for the person to say. Pure.
import { basename } from "../paths";
import type { Change, Kind } from "./model";

/** As long as a first line of a commit is by habit. */
const LONGEST = 72;
const VERB: Partial<Record<Kind, string>> = { new: "Add", deleted: "Remove", renamed: "Rename" };

/** "Update cart.ts and price.ts", "Add discount.ts"; empty when there is nothing to name. */
export function suggestMessage(chosen: readonly Pick<Change, "path" | "from" | "kind">[]): string {
  const one = chosen[0];
  if (!one) return "";
  const kinds = new Set(chosen.map((c) => c.kind)), verb = (kinds.size === 1 && VERB[one.kind]) || "Update";
  const names = chosen.map((c) => basename(c.path)), last = names.at(-1) ?? "";
  if (chosen.length === 1 && one.kind === "renamed" && one.from && basename(one.from) !== last) return within(`Rename ${basename(one.from)} to ${last}`, `Rename ${last}`);
  if (names.length === 1) return within(`${verb} ${last}`, "");
  const many = `${verb} ${names.length.toLocaleString("en-US")} files`;
  return names.length > 3 || new Set(names).size < names.length ? many : within(`${verb} ${names.slice(0, -1).join(", ")} and ${last}`, many);
}
const within = (words: string, shorter: string): string => (words.length <= LONGEST ? words : shorter);
