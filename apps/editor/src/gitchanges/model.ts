// Changes since your last commit (Labs, `labsGitChanges`): ./files.ts, and the hand-off to the Agent, which reads a whole patch and
// so loads with the press. Plain data in and out.
import { fenced } from "../ask";
import { type ChangedFile, MAX_REVIEW_CHARS, reviewable } from "./files";
import { readPatch } from "./patch";
import { maySecret } from "./secrets";

export * from "./files";

const bare = (name: string): string[] => (name[1] === "/" ? [name, name.slice(2)] : [name]);
/**
 * The `ask.agent` hand-off: the question filled in, not sent, and the patch attached as far as it fits. A part about a file
 * that may hold secrets is left out here too, whatever the host answered. Null when nothing is left to look at.
 */
export function reviewAsk(patch: string, files: readonly ChangedFile[], question = "Review these changes before I commit.") {
  const parts = readPatch(patch).filter((p) => ![p.old, p.now].some((n) => n !== undefined && bare(n).some(maySecret)));
  const taken: string[] = [], named = new Set<string>();
  let room = MAX_REVIEW_CHARS, clipped = "";
  for (const p of parts) {
    const names = () => { for (const n of [p.now, p.old]) if (n !== undefined) for (const b of bare(n)) named.add(b); };
    if (p.text.length + 1 <= room) { taken.push(p.text); room -= p.text.length + 1; names(); }
    else if (!taken.length && !clipped) {
      const cut = p.text.slice(0, room), end = cut.lastIndexOf("\n");
      clipped = (p.now ?? p.old ?? "").replace(/^[a-z]\//, "");
      taken.push(end > 0 ? cut.slice(0, end) : cut);
      room = 0;
      names();
    }
  }
  if (!taken.length) return null;
  const secret = files.filter((f) => f.secret).length, left = reviewable(files).filter((f) => !named.has(f.path)).length;
  const notes = [
    clipped && `Only the first part of ${clipped} is attached.`,
    left > 0 && `${left === 1 ? "1 more changed file is" : `${left} more changed files are`} not attached: too long, or not text.`,
    secret > 0 && `${secret === 1 ? "1 changed file is" : `${secret} changed files are`} not attached, because ${secret === 1 ? "it" : "they"} may hold passwords or keys.`,
  ].filter(Boolean);
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: [question, ...notes].join(" "),
      attachments: [{ kind: "file", title: "Changes since the last commit", text: fenced(taken.join("\n"), "diff") }],
    },
  };
}
