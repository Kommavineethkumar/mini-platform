// git would not change the branch, because changes that are not committed would be lost. The line after a failed command
// (afterFailBar.tsx) says so in words, and offers the command that sets the changes aside first and then changes the branch. It is
// put at the prompt, for the person to start. The Editor shows what was set aside (apps/editor/src/setaside). Pure.

export interface Refused { words: string; command: string }

/** The command that changes the branch, by itself on its line. */
const SWITCH = /^git\s+(?:switch|checkout)\s+(?:[\w./@+=-]+|'[^']+'|"[^"$`\\]+")(?:\s+--?[\w-]+)*\s*$/;
const HEAD = /^error: (?:Your local changes to the following files|The following untracked working tree files) would be overwritten by checkout:$/;

/** What to say and do about it; null when it ended for another reason. `both`: the shell takes `&&`. */
export function switchRefused(command: string | null, lines: readonly string[], both: boolean): Refused | null {
  if (!command || !/\bgit\s+(?:switch|checkout)\s/.test(command)) return null;
  const files = new Set<string>();
  let said = false, inList = false;
  for (const l of lines) {
    if (HEAD.test(l.trim())) { said = inList = true; continue; }
    // git indents each name with a tab, which the terminal keeps as spaces.
    if (inList && /^\s+\S/.test(l)) files.add(l.trim()); else inList = false;
  }
  if (!said) return null;
  const n = files.size, set = "git stash push --include-untracked";
  return {
    words: `Your changes to ${n === 1 ? "1 file" : n ? `${n} files` : "some files"} would be lost, so git did not switch`,
    command: both && SWITCH.test(command) ? `${set} && ${command.trim()}` : set,
  };
}
