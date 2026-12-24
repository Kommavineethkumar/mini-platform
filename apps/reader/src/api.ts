import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import type { DocRecord, Rotation } from "./core";
import type { ReaderActions } from "./worker";

const reader = mini.typed<ReaderActions>();
/** A call that names its workspace runs there, wherever the person is by then (the host refuses one it no longer has); one that names none runs in the active workspace. */
const callIn = <K extends keyof ReaderActions & string>(context: Context | undefined, action: K, input: ReaderActions[K]["input"]) => (context ? reader.call(action, input, { context }) : reader.call(action, input));

/** The workspace this view is in now, copied; undefined when the SDK has none to name (not ready yet, or a test harness without one). */
export function activeContext(): Context | undefined {
  try {
    const context: Context | undefined = mini.context;
    return context?.workspace ? { ...context } : undefined;
  } catch { return undefined; }
}
/** Did the person stay in one workspace (and project) between two readings of `activeContext`? */
export const sameWorkspace = (a: Context | undefined, b: Context | undefined) =>
  a?.workspace === b?.workspace && a?.project === b?.project && a?.account === b?.account && a?.org === b?.org;

export const api = {
  library: (limit = 20, context?: Context) => callIn(context, "reader.library.list.v1", { limit }),
  saveProgress: (path: string, page: number, pages: number, title?: string, rotation?: Rotation, context?: Context) => callIn(context, "reader.progress.save.v1", { path, page, pages, ...(title ? { title } : {}), ...(rotation === undefined ? {} : { rotation }) }),
  forget: (path: string, context?: Context) => callIn(context, "reader.forget.v1", { path }),
  /** Undo a forget: the line as it was, back at its place in the list. */
  putBack: ({ path, title, page, pages, rotation, updatedAt }: DocRecord, index: number, context?: Context) =>
    callIn(context, "reader.progress.save.v1", { path, title, page, pages, ...(rotation === undefined ? {} : { rotation }), back: { index, updatedAt } }),
  prefs: () => reader.call("reader.prefs.get.v1", undefined),
  savePrefs: (prefs: ReaderActions["reader.prefs.save.v1"]["input"]) => reader.call("reader.prefs.save.v1", prefs),
};

export function explain(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  const message = (error as { message?: string })?.message ?? String(error);
  if (/capability_not_granted|capability_not_declared/.test(code)) return "Reader needs permission to read files in your workspace. Review its access in app settings.";
  const detail = (error as { detail?: { reason?: unknown; detail?: { reason?: unknown } } })?.detail;
  if (code === "no_workspace_folder" || (code === "forbidden" && (detail?.reason === "no_workspace_folder"
    || detail?.detail?.reason === "no_workspace_folder" || /^no folder is available for this app\b/i.test(message)))) {
    return "No folder is available for this workspace. Open a folder first, or choose a PDF from your computer.";
  }
  // The host's own wording names an absolute path on this computer; the person only needs to know what happened.
  if (code === "not_found" || /no such file|not found|ENOENT/i.test(message)) return "That PDF is not in the workspace any more. It may have been moved or deleted.";
  if (/larger than 10 MB/.test(message)) return "This PDF is larger than 10 MB, which is the most a workspace file can be read at once. Use “Open file…” to choose it from your computer instead.";
  return message;
}
