// A file copied into another project's folder (./useTwins, ./setupFiles): always a new one, never over a file that is there.
import { mini } from "@mini/sdk";
import { toHostPath } from "../paths";
import { noteSaved } from "../saved";

/**
 * Makes `path` with this text. "there": a file has that name, whenever it came to be there, and stays as it is. "open": it is deleted on
 * disk, but its text is still in a tab, which is not taken over. Any other failure is thrown.
 */
export async function copyNew(path: string, text: string, open: boolean): Promise<"made" | "there" | "open"> {
  if (open) return "open";
  try {
    // The host's `create` makes the folders that are missing and refuses a name that is there.
    await mini.cap("host.fs", "create", { path: toHostPath(path), content: text, createDirs: true });
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "conflict") return "there";
    throw e;
  }
  noteSaved(path);
  return "made";
}
