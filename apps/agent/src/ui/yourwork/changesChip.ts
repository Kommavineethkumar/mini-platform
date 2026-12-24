// "Changes since your last commit" as one chip: the files by name, and the patch as far as it fits. Read at the press. A file that
// may hold passwords or keys is named and never read: git is not even asked for its lines.
import { readPatch } from "@mini/kit/src/gitPatch";
import type { ContextAttachment } from "../../core/types";
import { type ChangedFile, changedNow, filesLabel, type GitHost } from "./changed";
import { maySecret } from "./secrets";

export const CHANGES_CHIP = "work:changes";
/** What one attachment holds (`ATTACH_MAX_CHARS`), less the fence. */
const MAX_CHARS = 39_900;
/** The host takes 1,000 paths at once, and a renamed file is two. */
const MAX_FILES = 400;
const MAX_NAMED = 100;

/** A name that begins like an option or a pattern gets its folder in front. */
const specOf = (path: string): string => (/^[-:]/.test(path) ? `./${path}` : path);
const bare = (name: string): string => name.replace(/^[a-z]\//, "");
const WORDS = { changed: "changed", new: "new", deleted: "deleted", renamed: "renamed", conflict: "has two versions to settle" } as const;

/** The words of the chip. A part of the patch about a file that may hold secrets is left out here too, whatever git answered. */
export function changesText(files: readonly ChangedFile[], patch: string, cut: boolean): string {
  const named = files.slice(0, MAX_NAMED).map((f) => `- ${f.path} (${WORDS[f.kind]}${f.from ? ` from ${f.from}` : ""}${f.secret ? "; it may hold passwords or keys, so its lines are not here" : ""})`);
  if (files.length > named.length) named.push(`- and ${files.length - named.length} more`);
  const head = `What changed since the last commit, saved files only: ${filesLabel(files.length)}\n${named.join("\n")}`;
  const parts = readPatch(patch, cut).filter((p) => ![p.old, p.now].some((n) => n !== undefined && (maySecret(n) || maySecret(bare(n)))));
  const taken: string[] = [], left: string[] = [];
  let room = MAX_CHARS - head.length - 600, clipped = "";
  for (const p of parts) {
    const name = bare(p.now ?? p.old ?? "");
    if (p.text.length + 1 <= room) { taken.push(p.text); room -= p.text.length + 1; continue; }
    if (taken.length || clipped) { left.push(name); continue; }
    const some = p.text.slice(0, room), end = some.lastIndexOf("\n");
    clipped = name;
    taken.push(end > 0 ? some.slice(0, end) : some);
    room = 0;
  }
  const notes = [
    clipped && `Only the first part of ${clipped} is here.`,
    left.length > 0 && `Too long to add the lines of ${left.length <= 3 ? left.join(", ") : filesLabel(left.length)}.`,
    cut && "Git left some of the changes out, because there are too many.",
  ].filter(Boolean).join(" ");
  const longest = Math.max(2, ...(taken.join("\n").match(/`+/g) ?? []).map((r) => r.length)), fence = "`".repeat(longest + 1);
  return `${head}${taken.length ? `\n\n${fence}diff\n${taken.join("\n")}\n${fence}` : ""}${notes ? `\n\n${notes}` : ""}`;
}

export async function readChanges(c: GitHost): Promise<ContextAttachment> {
  const files = await changedNow(c);
  if (!files) throw new Error("What changed since your last commit could not be read just now. Try again.");
  if (!files.length) throw new Error("Nothing has changed since your last commit.");
  const paths = files.filter((f) => !f.secret).slice(0, MAX_FILES).flatMap((f) => (f.from ? [f.path, f.from] : [f.path])).map(specOf);
  let patch = "", cut = files.length > MAX_FILES;
  if (paths.length) {
    try {
      const d = await c.mini.git?.diff({ base: "HEAD", includeUntracked: true, paths });
      patch = d?.patch ?? "";
      cut ||= d?.truncated === true;
    } catch { throw new Error("What changed since your last commit could not be read just now. Try again."); }
  }
  return { kind: "file", refId: CHANGES_CHIP, label: `Changes since last commit, ${filesLabel(files.length)}`, text: changesText(files, patch, cut) };
}
