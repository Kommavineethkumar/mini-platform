// The person's own disk, for sharing and for saving a copy. Reading and creating go through Mini, inside the workspace folder only.
import { fileNameProblem, platformKind } from "@mini/kit";
import { mini } from "@mini/sdk";
import { nextFreeName } from "../core";
import { wrote } from "../newhere/own";
import { joinPath, requireLeafName, requireSafePath, WORKSPACE } from "../policy";
import type { Bytes } from "./jobs";
import { fromBase64, shareProblem, toBase64 } from "./shelf";
import { ShelfProblem } from "./copy";

const at = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const here = (workspace: string | undefined) => { if (workspace !== mini.context?.workspace) throw new ShelfProblem("The workspace changed, so this stopped."); };

export interface Facts { size: number; mtime: number | null }
/** What the disk says about a file, or why it can't be shared, in words. Nothing of a refused file is read. */
export async function lookAt(path: string, workspace: string | undefined): Promise<Facts | string> {
  const refused = shareProblem(path);
  if (refused) return refused;
  try {
    here(workspace);
    const found = await mini.fs.stat(at(path));
    here(workspace);
    if ((found as { exists?: unknown }).exists === false) return "This file is no longer in this place.";
    return shareProblem(path, { kind: found.kind, size: found.size }) ?? { size: found.size, mtime: found.mtime || null };
  } catch (e) {
    if (e instanceof ShelfProblem) return e.message;
    return codeOf(e) === "not_found" ? "This file is no longer in this place." : "Files can't read this file right now.";
  }
}

/** The bytes as they are on disk now, with the facts read before and after, so a file being written is not copied half way. */
export async function readOwn(path: string, workspace: string | undefined): Promise<Bytes> {
  const before = await lookAt(path, workspace);
  if (typeof before === "string") throw new ShelfProblem(before);
  let content: string;
  try { content = await mini.fs.read(at(path), { encoding: "base64" }); }
  catch { throw new ShelfProblem("Files can't read this file right now. Try again."); }
  const after = await lookAt(path, workspace);
  if (typeof after === "string") throw new ShelfProblem(after);
  const bytes = fromBase64(content);
  if (after.size !== before.size || after.mtime !== before.mtime || bytes.length !== after.size) throw new ShelfProblem("This file is being changed right now. Try again in a moment.");
  return { path, name: path.slice(path.lastIndexOf("/") + 1), bytes, mtime: after.mtime };
}

/** A name from another computer that this one can hold: "10:30.md" is fine on a Mac and not on Windows. */
export function nameHere(name: string, platform = platformKind()): string {
  if (!fileNameProblem(name, platform)) return name;
  const plain = name.replace(/[<>:"|?*]/g, "-").replace(/[. ]+$/, "");
  if (plain && !fileNameProblem(plain, platform)) return plain;
  const dot = name.lastIndexOf(".");
  return `Shared file${dot > 0 && /^\.[a-z0-9]{1,8}$/i.test(name.slice(dot)) ? name.slice(dot) : ""}`;
}

/**
 * Save bytes into `folder` under a free name. The host's create refuses a name that is in use, whoever took it a moment ago, so
 * nothing is ever replaced. Not the `files.create.v1` action: an action's input stops at 2 MB and base64 is a third larger.
 */
export async function saveCopy(name: string, bytes: Uint8Array, folder: string, workspace: string | undefined): Promise<string> {
  const wanted = requireLeafName(nameHere(name)), content = toBase64(bytes);
  const taken = new Set<string>();
  for (let turn = 0; turn < 5; turn++) {
    here(workspace);
    for (const entry of await mini.fs.list(at(folder))) taken.add(entry.name);
    here(workspace);
    const path = requireSafePath(joinPath(folder, nextFreeName(wanted, taken)));
    try { await mini.cap("host.fs", "create", { path: at(path), content, encoding: "base64" }); wrote(path); return path; }
    catch (e) {
      if (codeOf(e) !== "conflict" && !/already exists/i.test((e as { message?: string } | null)?.message ?? "")) throw e;
      taken.add(path.slice(path.lastIndexOf("/") + 1));
    }
  }
  throw new ShelfProblem("Files couldn't find a free name for this copy. Try again.");
}
