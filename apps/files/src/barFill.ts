// "The bar knows the pane", filled in from the pane (CONTRACT § 5, "Filled in from the pane"; hub command.html#bar: "its
// first suggestions are verbs for that app"). With the command bar open over Files, "Rename a file", "Keep a checkpoint" and
// the other one-file actions asked for a path the person had to type, though the file is open right there. Files now answers
// the bar's ask from what its pane shows: the file open in the preview, the folder on screen, or the checkpoint the person
// opened to compare. The value only goes into the bar's form, where the person sees it with a line naming it and can change
// it; nothing is read, written or stored for it, and only the person's own press runs the action.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Checkpoint } from "./core";
import { checkpointNameShown } from "./checkpointName";

/** An ask as the SDK hands it over (`mini.bar.onFill`). */
export interface FillAsk { action: string; fields: readonly string[] }
/** What the view holds when the bar asks. */
export interface FilesFillContext {
  /** The folder on screen, workspace-relative ("" for the workspace folder). */
  folder: string;
  /** The file open in the preview, workspace-relative. */
  selection: string | null;
  /** The checkpoints the view listed. */
  checkpoints: readonly Pick<Checkpoint, "id" | "path" | "label">[];
  /** The checkpoint the person opened to compare, by id, or null. */
  inspected: string | null;
}
export type FillAnswer = Record<string, { value: string; label?: string }>;

/** Actions whose `path` is the file open in the preview. */
const FILE_ACTIONS = new Set(["files.read.v1", "files.write.v1", "files.checkpoint.create.v1", "files.checkpoint.list.v1"]);
/** Actions whose `path` is the folder on screen. A bookmark is of a folder; a search or a listing looks in one. */
const FOLDER_ACTIONS = new Set(["files.list.v1", "files.search.v1", "files.bookmark.add.v1", "files.bookmark.remove.v1"]);
/** Actions whose `id` is the checkpoint open to compare. */
const CHECKPOINT_ACTIONS = new Set(["files.checkpoint.diff.v1", "files.checkpoint.restore.v1"]);
const RENAME = "files.rename.v1";

const NAME_MAX = 40;
const LABEL_MAX = 80;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
/** A path Files can hand over: workspace-relative, one line, no hidden characters. */
const plain = (p: string | null | undefined): p is string => typeof p === "string" && !!p.trim() && !HIDDEN.test(p) && !p.startsWith("/");
const named = (p: string, what: string): string => short(`“${short(baseName(p) || p, NAME_MAX)}”, ${what}`, LABEL_MAX);

const fileFill = (ctx: FilesFillContext): FillAnswer | null =>
  plain(ctx.selection) ? { path: { value: ctx.selection, label: named(ctx.selection, "the file open in this pane") } } : null;
const folderFill = (ctx: FilesFillContext): FillAnswer | null =>
  plain(ctx.folder) ? { path: { value: ctx.folder, label: named(ctx.folder, "the folder on screen") } } : null;

/**
 * Values for `ask` from what Files' pane shows, or null: an action Files does not fill, no matching field asked, or nothing
 * on screen to fill from. The workspace folder itself is never filled (its path is empty, which the bar's form can't hold).
 */
export function filesFill(ask: FillAsk, ctx: FilesFillContext): FillAnswer | null {
  if (FILE_ACTIONS.has(ask.action)) return ask.fields.includes("path") ? fileFill(ctx) : null;
  if (FOLDER_ACTIONS.has(ask.action)) return ask.fields.includes("path") ? folderFill(ctx) : null;
  // A rename acts on the file open, as the pane's Rename file button does, else on the folder on screen (Rename folder).
  if (ask.action === RENAME) return ask.fields.includes("path") ? fileFill(ctx) ?? folderFill(ctx) : null;
  if (CHECKPOINT_ACTIONS.has(ask.action) && ask.fields.includes("id")) {
    const cp = ctx.inspected ? ctx.checkpoints.find((c) => c.id === ctx.inspected) : undefined;
    if (!cp || HIDDEN.test(cp.id) || !cp.id.trim()) return null;
    // The name is drawn with a card or routing number masked before it is cut (checkpointName.ts); the value is the id.
    const label = cp.label.trim() && !HIDDEN.test(cp.label) ? short(checkpointNameShown(cp.label.trim()), NAME_MAX) : baseName(cp.path) || "Checkpoint";
    return { id: { value: cp.id, label: short(`“${label}”, the checkpoint open to compare`, LABEL_MAX) } };
  }
  return null;
}

/** The part of `mini.bar` this uses; absent with an older SDK, and then nothing is filled. */
export interface FillBarLike { onFill?: (h: (req: FillAsk) => FillAnswer | null) => () => void }

/** Answer the bar's fills from what the view holds when it asks (`read` gives it). */
export function useBarFill(read: () => FilesFillContext, bar: FillBarLike | undefined = (mini as { bar?: FillBarLike }).bar): void {
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onFill) return;
    return bar.onFill((req) => filesFill(req, held.current()));
  }, [bar]);
}
