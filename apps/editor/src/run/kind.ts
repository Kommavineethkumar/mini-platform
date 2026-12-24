// Run and fix (Labs, `labsRun`): the kinds of file that can hold something to run by itself. On its own, so the Editor can tell
// without loading the rest (marks.ts).
import { basename } from "../paths";

export type RunKind = "js" | "rust" | "python" | "go" | "npm" | "make" | "just";
export function runKind(path: string): RunKind | null {
  const name = basename(path);
  if (name === "package.json") return "npm";
  if (/^(?:GNUm|[Mm])akefile$/.test(name) || /\.mk$/.test(name)) return "make";
  if (/^\.?justfile$/i.test(name) || /\.just$/.test(name)) return "just";
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(name) && !/\.d\.[cm]?ts$/.test(name)) return "js";
  if (name.endsWith(".rs")) return "rust";
  if (/^(?:test_.*|.*_test)\.py$/.test(name)) return "python";
  if (name.endsWith("_test.go")) return "go";
  return null;
}
