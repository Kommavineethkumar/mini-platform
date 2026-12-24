// Mark up a page (Labs, `labsMarkup`): keeping a picture in Files, which alone writes to the workspace (its Pictures folder, never over a file).
import { mini } from "../mini";

export const FILES_KEEP = "files.picture.keep.v1";
export interface KeepInput { name: string; mediaType: string; data: string; source?: { url: string; title: string } }
type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: Failure };
interface Failure { code?: string; message?: string; detail?: { reason?: string } }

/** Why Files did not keep a picture, as the end of "Couldn't keep the picture in Files." Never the host's own words for a program. */
export function keepProblem(e: unknown): string {
  const { code, message = "", detail } = (e ?? {}) as Failure;
  if (code === "not_found" && /installed app|no action/i.test(message)) return "The Files app is not installed, is switched off or needs an update.";
  if (detail?.reason === "no_workspace_folder") return "This workspace has no folder on this computer. Choose one in Settings, under Workspaces.";
  if (code === "denied_by_rule") return "One of your rules blocks this. You can change it in Settings, under Trust.";
  if (code === "request_denied") return "You said no to it.";
  if (code === "request_expired" || code === "timeout") return "Nobody answered in time.";
  return "Check that the Files app is on and up to date.";
}

/**
 * Hand a picture to Files and wait for the person's OK when their own rules ask for one. It goes through the capability route: the one
 * `mini.call` uses takes 2 MB in all, and a picture of a whole page is often more.
 */
export async function keepInFiles(input: KeepInput): Promise<unknown> {
  for (;;) {
    const r = await mini.cap<Answer>("actions.invoke", "invoke", { action: FILES_KEEP, input, waitMs: 0 });
    if (r.status === "ok") return r.output;
    if (r.status === "denied") throw r.error ?? { code: "request_denied" };
    if (!r.request) throw { code: "timeout" };
    let state = "pending";
    while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw { code: state === "denied" ? "request_denied" : "request_expired" };
  }
}
