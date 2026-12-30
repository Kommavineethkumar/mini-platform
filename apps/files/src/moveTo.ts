// Two things a move may do on the way, so that putting a file away by what it says is one step (docs/design/recipes-read-inside.md):
// give it another name, and make the folder it goes into. One step, because a file renamed first and moved after would for a
// moment be a new file in the folder it came to, and its undo would take two.
import type { WorkerCtx } from "@mini/sdk/worker";
import { joinPath, requireLeafName, requireSafePath } from "./policy";

const coded = (code: "invalid_input", message: string) => Object.assign(new Error(message), { code });
const MOST_NEW = 6;

/** The name a move gives, or the one it had. A file keeps its ending, so "2026-12-24 Acme 120.00 EUR" stays a PDF. */
export function nameFor(had: string, given: unknown, kind: string): string {
  if (given === undefined || given === null || given === "") return had;
  const name = requireLeafName(given), dot = kind === "dir" ? -1 : had.lastIndexOf("."), ending = dot > 0 ? had.slice(dot) : "";
  return requireLeafName(ending && !name.toLowerCase().endsWith(ending.toLowerCase()) ? name + ending : name);
}

export interface FolderDeps {
  list(ctx: WorkerCtx, path: string): Promise<{ name: string; kind: string }[]>;
  hostPath(path: string): string;
}
/** The folder `input` names, made where it is missing. One that differs only in capitals is the same folder to a person. */
export async function folderFor(ctx: WorkerCtx, input: unknown, d: FolderDeps): Promise<string> {
  const parts = requireSafePath(input).split("/").filter(Boolean);
  let at = "", made = 0;
  for (const [i, part] of parts.entries()) {
    const here = await d.list(ctx, at), low = part.normalize("NFC").toLowerCase();
    const found = here.find((e) => e.name === part) ?? here.find((e) => e.kind === "dir" && e.name.normalize("NFC").toLowerCase() === low);
    if (found && found.kind !== "dir") throw coded("invalid_input", `${joinPath(at, part)} is not a folder.`);
    at = joinPath(at, found?.name ?? requireLeafName(part));
    if (found) continue;
    // All that are still to make are looked at before the first one is made.
    if (!made++) { if (parts.length - i > MOST_NEW) throw coded("invalid_input", "That is too many folders to make at once."); parts.slice(i).forEach(requireLeafName); }
    await ctx.cap("host.fs", "mkdir", { path: d.hostPath(at), recursive: false });
  }
  return at;
}
