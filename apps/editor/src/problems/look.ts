// Say what is wrong in this file (Labs, `labsProblems`): one look at one file, for the lazy chunk that holds the rules.
import { detectDelim } from "../grid/csv";
import type { Problem } from "./list";
import { kindOf, problemsIn } from "./model";

/** Null for a file nothing is said about. */
export function lookAt(path: string, text: string): Problem[] | null {
  const kind = kindOf(path);
  return kind && problemsIn(kind, text, (t) => detectDelim(t, path));
}
