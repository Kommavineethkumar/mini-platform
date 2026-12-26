// Moved to the kit, because the Editor reads the same output.
import { findProblems as read, type Found } from "@mini/kit/src/problems";

export * from "@mini/kit/src/problems";

type Ctx = Parameters<typeof read>[1];
/** By the lines themselves: several places ask about the same finished command (lastCommand.ts hands them the same rows). */
const known = new WeakMap<readonly string[], { command: Ctx["command"]; cwd: string; found: Found }>();
/** The errors in these lines. One answer for the same lines, so it is not to be changed. */
export function findProblems(lines: readonly string[], at: Ctx): Found {
  const was = known.get(lines);
  if (was && was.command === at.command && was.cwd === at.cwd) return was.found;
  const found = read(lines, at);
  known.set(lines, { command: at.command, cwd: at.cwd, found });
  return found;
}
