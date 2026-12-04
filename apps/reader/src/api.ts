import { mini } from "@mini/sdk";
import type { Rotation } from "./core";
import type { ReaderActions } from "./worker";

const reader = mini.typed<ReaderActions>();
export const api = {
  library: (limit = 20) => reader.call("reader.library.list.v1", { limit }),
  saveProgress: (path: string, page: number, pages: number, title?: string, rotation?: Rotation) => reader.call("reader.progress.save.v1", { path, page, pages, ...(title ? { title } : {}), ...(rotation === undefined ? {} : { rotation }) }),
  forget: (path: string) => reader.call("reader.forget.v1", { path }),
  prefs: () => reader.call("reader.prefs.get.v1", undefined),
  savePrefs: (prefs: ReaderActions["reader.prefs.save.v1"]["input"]) => reader.call("reader.prefs.save.v1", prefs),
};

export function explain(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  const message = (error as { message?: string })?.message ?? String(error);
  if (/capability_not_granted|capability_not_declared/.test(code)) return "Reader needs permission to read files in your workspace. Review its access in app settings.";
  // The host's own wording names an absolute path on this computer; the person only needs to know what happened.
  if (code === "not_found" || /no such file|not found|ENOENT/i.test(message)) return "That PDF is not in the workspace any more. It may have been moved or deleted.";
  if (code === "no_workspace_folder") return "This workspace has no folder yet. Open a folder first, or choose a PDF from your computer.";
  if (/larger than 10 MB/.test(message)) return "This PDF is larger than 10 MB, which is the most a workspace file can be read at once. Use “Open file…” to choose it from your computer instead.";
  return message;
}
