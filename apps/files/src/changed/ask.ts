// "Ask the Agent what changed here" (Labs, `labsGitMarks`): the changes in the folder on screen, for the Agent's message field.
// The person reads it there and sends it. A file that may hold passwords or keys (policy.ts) is named, never handed over.
import { type FilePatch, readPatch } from "@mini/kit/src/gitPatch";
import { fenced, MAX_ASK_TEXT, type Sent } from "../handoff/sends";
import { pathSafety } from "../policy";
import { specOf, type Change } from "./model";

/** The host takes 1,000 paths at once, and a renamed file is two. */
const MAX_FILES = 400;
/** Names said in the message before the rest is counted. */
const NAMED = 5;
const secret = (c: Change): boolean => [c.path, c.from].some((p) => p !== undefined && pathSafety(p).blocked);
const mayGo = (changes: readonly Change[]): Change[] => changes.filter((c) => !c.folder && !secret(c)).slice(0, MAX_FILES);

/** What to ask git for; empty when nothing may be handed over. */
export const askPaths = (changes: readonly Change[]): string[] => [...new Set(mayGo(changes).flatMap((c) => (c.from ? [c.path, c.from] : [c.path])))].map(specOf);

/** The names of one part of a patch, with and without the letter git puts in front. */
const namesOf = (p: FilePatch): string[] => [p.now, p.old].flatMap((n) => (n === undefined ? [] : n[1] === "/" ? [n, n.slice(2)] : [n]));
const list = (paths: string[]) => paths.length > NAMED ? `${paths.slice(0, NAMED).map((p) => `\`${p}\``).join(", ")} and ${paths.length - NAMED} more` : paths.map((p) => `\`${p}\``).join(", ");

/** Null when nothing is left to hand over. */
export function askChanges(patch: string, changes: readonly Change[], folder: string, unsaved = false): Sent | null {
  const parts = readPatch(patch).filter((p) => !namesOf(p).some((n) => pathSafety(n).blocked));
  const taken: string[] = [], named = new Set<string>();
  let room = MAX_ASK_TEXT - 200, clipped = "";
  for (const p of parts) {
    let text = p.text;
    if (text.length + 1 > room) {
      // The first alone may be too long: then its start goes. A later one that does not fit is left out whole.
      if (taken.length) continue;
      const end = text.lastIndexOf("\n", room);
      text = text.slice(0, end > 0 ? end : room);
      clipped = namesOf(p).at(1) ?? namesOf(p)[0] ?? "";
      room = 0;
    } else room -= text.length + 1;
    taken.push(text);
    for (const n of namesOf(p)) named.add(n);
  }
  if (!taken.length) return null;
  const kept = changes.filter(secret).map((c) => c.path), left = changes.filter((c) => !secret(c) && !named.has(c.path)).length;
  const notes = [
    clipped && `Only the first part of \`${clipped}\` is attached.`,
    left > 0 && `${left === 1 ? "1 more changed file is" : `${left} more changed files are`} not attached: too long, or not text.`,
    kept.length > 0 && `Not attached, because ${kept.length === 1 ? "it" : "they"} may hold passwords or keys: ${list(kept)}.`,
    unsaved && "Edits that are not saved yet are not attached.",
  ].filter(Boolean);
  return {
    intent: "ask.agent",
    data: {
      prompt: [`Tell me what changed ${folder ? `in \`${folder}\`` : "in this folder"} since my last commit, and what stands out.`, ...notes].join(" "),
      attachments: [{ kind: "file", title: "Changes since the last commit", text: fenced(taken.join("\n"), "diff") }],
    },
  };
}
