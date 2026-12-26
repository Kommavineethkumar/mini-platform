// Another app may open Files with one folder's "Tidy this folder" sheet: `openView({ app: "dev.mini.files", view: "main", params: { tidy: "Downloads" } })`.
// It only opens the sheet; nothing moves until the person presses its button. Pure.
import { TRASH_DIR } from "../core";
import { isKeptDir } from "../keepfolder/keep";
import { requireSafePath } from "../policy";

/** The folder asked for, why it cannot be shown, or nothing when the params say nothing of a tidy. */
export function tidyAsked(params: unknown): { folder: string } | { problem: string } | undefined {
  if (typeof params !== "object" || params === null || !Object.hasOwn(params, "tidy")) return undefined;
  const asked = (params as { tidy: unknown }).tidy;
  if (asked === undefined) return undefined;
  if (typeof asked !== "string") return { problem: "Files could not tell which folder to tidy. Open the folder here instead." };
  try {
    const folder = requireSafePath(asked);
    if (folder === TRASH_DIR || folder.startsWith(`${TRASH_DIR}/`)) return { problem: "Trash is managed by Files and cannot be tidied." };
    if (isKeptDir(folder)) return { problem: "Kept versions are managed by Files and cannot be tidied." };
    return { folder };
  } catch (error) { return { problem: error instanceof Error ? error.message : "Files cannot open that folder." }; }
}
