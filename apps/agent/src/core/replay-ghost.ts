// Replay (labs, app setting `labsReplay`): ghost a rewind onto the real app in a split. The hub (agent.html#replay, "Open
// app & split panes") says the world panel "can sit next to the real app and ghost the changes onto it". For one file the
// chat changed, at the point the person is looking at, this works out what a rewind there would do to the file as it is
// on disk now: a fresh read (reads only, through `readOnDisk`, which can run nothing but a read or get action) against
// the file as it was then (the kept copy). The Editor shows that beside the chat as a read-only review (`editor.open.v1`
// with a `review` of kind "rewind"; the shell opens the Editor in a pane next to the Agent). Nothing is applied there,
// and rewinding stays on Replay's own two-press buttons with Undo.
//
// Pure apart from that one read: it never writes, and it hands back the review for the caller to send.
import { computeUnifiedDiff } from "./diff";
import { replayTurns } from "./replay";
import { readOnDisk, type DiskReader, type WorldAt, type WorldCache, type WorldFile } from "./replay-world";
import { contentHash } from "./snapshots";
import type { Conversation } from "./types";

/** Diffs bigger than this are cut (the Editor takes up to 200 000 characters of diff). */
export const GHOST_DIFF_MAX = 150_000;

/** The review the Editor shows: the `review` input of `editor.open.v1`, kind "rewind". */
export interface GhostReview {
  id: string;
  runId: string;
  path: string;
  diff: string;
  kind: "rewind";
  /** The point the rewind goes back to, as the world view names it ("after turn 2"). */
  where: string;
  project?: string;
  workspace?: string;
}

/** What the ghost was drawn from: the file read on disk now, not on disk now, or (unreadable) how the chat left it. */
export type GhostBase = "disk" | "missing" | "left";

export type Ghost =
  | { ok: true; review: GhostReview; base: GhostBase; additions: number; deletions: number; complete: boolean }
  /** `same`: a rewind would change nothing in this file, so there is nothing to show. */
  | { ok: false; reason: string; same?: boolean };

/** What the person is told after a press: shown (with a sentence), or why not (`same` when a rewind changes nothing there). */
export type GhostSent = { ok: true; text: string } | { ok: false; error: string; same?: boolean };

/** The file can be ghosted at all: kept by path, with a copy from then (or it was not there then), and not absent both times. */
export function canGhost(f: Pick<WorldFile, "path" | "state" | "existedThen" | "then">): boolean {
  if (!f.path || f.state === "absent" || f.state === "unknown") return false;
  return !f.existedThen || f.then !== undefined;
}

/** How the world view names the point it shows ("after “Rewrote it” in turn 2", "after turn 2"). */
export const whereOf = (at: Pick<WorldAt, "turn" | "step">): string => (at.step ? `after “${at.step.title}” in turn ${at.turn}` : `after turn ${at.turn}`);

/**
 * What a rewind to the world view's point would do to file `f`, from the file as it is on disk now, as a review for the
 * Editor. Reads the file once, through a reader that refuses anything but a read; writes nothing.
 */
export async function ghostRewind(
  p: DiskReader,
  conv: Conversation,
  at: Pick<WorldAt, "turn" | "step" | "steps">,
  f: WorldFile,
  opts: { cache?: WorldCache; context?: { workspace?: string; project?: string } } = {},
): Promise<Ghost> {
  if (!f.path) return { ok: false, reason: "Only workspace files open in the Editor; this one is kept by another app." };
  if (!canGhost(f)) return { ok: false, reason: "No copy of it from then was kept, so there is nothing to show." };
  const target = f.existedThen ? f.then! : undefined;

  const disk = await readOnDisk(p, conv, f.label, opts.cache ? { cache: opts.cache } : {});
  let base: GhostBase;
  let now: string | undefined;
  if (disk.text !== undefined) { base = "disk"; now = disk.text; }
  else if (disk.state === "missing" || (disk.state === "same" && !f.existsNow)) base = "missing";
  else if (f.existsNow && f.now !== undefined) { base = "left"; now = f.now; }
  else if (!f.existsNow) base = "left";
  else return { ok: false, reason: "Mini could not read it now and kept no copy of how the chat left it, so there is nothing to show." };

  if (now === undefined && target === undefined) return { ok: false, same: true, reason: "It is not there now and was not there then, so a rewind changes nothing here." };
  if (now !== undefined && target !== undefined && now === target) {
    return { ok: false, same: true, reason: base === "disk" ? "On disk it is already as it was then, so a rewind changes nothing here." : "It is already as it was then, so a rewind changes nothing here." };
  }

  const d = computeUnifiedDiff(f.path, now ?? "", target ?? "", { contextLines: 3, maxChars: GHOST_DIFF_MAX, ...(now === undefined ? { isNew: true } : {}) });
  // The run the point belongs to: the picked step's, else the last run of the turn looked at.
  const runId = at.step?.runId ?? replayTurns(conv)[at.turn - 1]?.runIds.at(-1) ?? at.steps[at.steps.length - 1]?.runId ?? "replay";
  const hash = (await contentHash(`${f.path}\n${d.unified}`)).replace(/^fnv1a:/, "").slice(0, 16);
  const project = conv.projectId ?? opts.context?.project;
  const workspace = conv.projectWorkspace ?? opts.context?.workspace;
  return {
    ok: true,
    base,
    additions: d.additions,
    deletions: d.deletions,
    complete: d.complete !== false,
    review: {
      // The Editor shows an id once and refuses a different review under it: the id follows the diff.
      id: `rewind:${conv.id}:${hash}`,
      runId, path: f.path, diff: d.unified, kind: "rewind", where: whereOf(at),
      ...(project ? { project } : {}), ...(workspace ? { workspace } : {}),
    },
  };
}

const lines = (n: number, what: string) => `${n} ${n === 1 ? "line" : "lines"} ${what}`;

/** One plain sentence for the person once the Editor showed it. */
export function ghostShownText(g: Extract<Ghost, { ok: true }>, duplicate: boolean): string {
  const how = [g.additions ? lines(g.additions, "added") : "", g.deletions ? lines(g.deletions, "removed") : ""].filter(Boolean).join(", ");
  const from = g.base === "disk" ? "the file on disk now" : g.base === "missing" ? "nothing on disk now" : "how the chat left it, because Mini could not read it now";
  return `${duplicate ? "Already shown" : "Shown"} beside in the Editor: back to how it was ${g.review.where}${how ? `, ${how}` : ""}, from ${from}. Nothing was changed.${g.complete ? "" : " Only part of the change is shown."}`;
}
