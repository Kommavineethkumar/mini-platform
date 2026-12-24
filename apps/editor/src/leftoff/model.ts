// Where you left off in the code (Labs, `labsCodeLeftOff`): the words on the card, and the hand-off to the Agent.
// Plain data in and out; useLeftOff.ts finds it out and LeftOffCard.tsx draws it.
import { filesLabel, kindWords, reviewAsk, reviewable } from "../gitchanges/model";
import { maySecret } from "../gitchanges/secrets";
import { basename } from "../paths";
import { type LeftOff, whenWords } from "./found";

export * from "./found";

/** Files named on a line of the card; the rest are counted. */
export const NAMED = 3;
export interface FileRow { key: "git" | "drafts" | "pins"; label: string; /** Before the names. */ lead?: string; files: { path: string; name: string; opens: boolean }[]; more: number }

export function fileRows(l: LeftOff): FileRow[] {
  const row = (key: FileRow["key"], label: string, paths: readonly { path: string; opens: boolean }[], lead?: string): FileRow[] =>
    paths.length ? [{ key, label, ...(lead ? { lead } : {}), files: paths.slice(0, NAMED).map((f) => ({ ...f, name: basename(f.path.replace(/\/$/, "")) })), more: Math.max(0, paths.length - NAMED) }] : [];
  const all = (paths: readonly string[]) => paths.map((path) => ({ path, opens: true }));
  const { git } = l;
  return [
    ...(git ? row("git", "Not committed", git.files.map((f) => ({ path: f.path, opens: f.kind !== "deleted" && f.kind !== "folder" })), `${filesLabel(git.files.length)}${git.project ? ` in ${git.project}` : ""}${git.branch ? ` on ${git.branch}` : ""}`) : []),
    ...row("drafts", "Not saved", all(l.drafts)),
    ...row("pins", "Pinned", all(l.pins)),
  ];
}

// ------------------------------------------------------------------ Ask the Agent to catch me up

export const CATCH_UP = "Remind me what I was doing here and what is left.";
/** Files named in the note; their changes are in the patch as far as it fits. */
const MAX_NAMED = 60;

/** The facts as a short text. A file that may hold passwords or keys is counted and not named. */
export function whereNote(l: LeftOff, now: number): string {
  const open = (paths: readonly string[]) => paths.filter((p) => !maySecret(p)), out: string[] = [];
  if (l.git?.project) out.push(`Project: ${l.git.project}`);
  if (l.git?.branch) out.push(`Branch: ${l.git.branch}`);
  if (l.edit && !maySecret(l.edit.path)) out.push(`Last edited: ${l.edit.path}, line ${l.edit.line}${l.edit.part ? `, ${l.edit.part.word} \`${l.edit.part.name}\`` : ""} (${whenWords(l.edit.at, now)})`);
  if (l.git) {
    const files = reviewable(l.git.files), left = l.git.files.length - Math.min(files.length, MAX_NAMED);
    out.push(`Changed since the last commit: ${filesLabel(l.git.files.length)}`);
    for (const f of files.slice(0, MAX_NAMED)) out.push(`- ${f.path} (${kindWords(f).toLowerCase()}${f.added === undefined ? "" : `, ${f.added} added, ${f.removed ?? 0} removed`})`);
    if (left > 0) out.push(`- ${left} more not named here`);
  }
  const drafts = open(l.drafts);
  if (drafts.length) out.push(`Edits not saved yet: ${drafts.join(", ")}`);
  return out.join("\n");
}

/** The `ask.agent` hand-off: the question filled in, not sent, with where things stood and the changes as far as they fit. */
export function catchUpAsk(l: LeftOff, patch: string, now: number) {
  const review = l.git ? reviewAsk(patch, l.git.files, CATCH_UP) : null, text = whereNote(l, now);
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: review?.data.prompt ?? CATCH_UP,
      attachments: [...(text ? [{ kind: "file", title: "Where I left off", text }] : []), ...(review?.data.attachments ?? [])],
    },
  };
}
