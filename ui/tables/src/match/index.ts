// Two tables that share a column: what one can bring to the other, and what is different between them. Nothing is reckoned
// anywhere else, no model is asked, and a long table is worked through in small steps that can be stopped. Pure.
export { type Eased, easedAll } from "./cells";
export { type Compared, compareTables, differenceRows, differing, type Older } from "./compare";
export { alike, type Pair, sharedColumns, type Steps, type Suggested, suggestKey, suggestPairs } from "./pairs";
export { type Match, matchRows, namesFor, unmatched } from "./rows";
