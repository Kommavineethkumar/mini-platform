// A PDF the Reader made (a form filled in, a copy with details covered) kept beside the one it was made from. Files alone writes to
// the workspace, so it is asked to, and the person's own rules hold.
import { mini } from "@mini/sdk";

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: Failure };
interface Failure { code?: string; message?: string; detail?: { reason?: string; detail?: { reason?: string } } }
export const FILES_KEEP = "files.pdf.keep.v1";
/** The most Files takes in one go. */
export const MOST = 10 * 1024 * 1024;

/** Why Files did not keep the copy. Never the host's own words for a program. */
export function keepProblem(e: unknown): string {
  const { code, message = "", detail } = (e ?? {}) as Failure, start = "The copy could not be saved beside the original.";
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${start} Reader needs permission to hand it to Files. Review its access in app settings.`;
  if (code === "not_found") return /installed app|no action/i.test(message) ? `${start} The Files app is not installed, is switched off or needs an update.` : `${start} The original is not there any more.`;
  if ((detail?.reason ?? detail?.detail?.reason) === "no_workspace_folder") return `${start} This workspace has no folder on this computer.`;
  if (code === "denied_by_rule") return `${start} One of your rules blocks it. You can change it in Settings, under Trust.`;
  if (code === "request_denied") return `${start} You said no to it.`;
  if (code === "request_expired" || code === "timeout") return `${start} Nobody answered in time.`;
  return start;
}
/** Asks Files, which alone writes to the workspace, and waits for the person's OK where their own rules ask for one. */
export async function keepBeside(input: { beside: string; name: string; data: string }): Promise<{ path: string; name: string }> {
  const r = await mini.cap<Answer>("actions.invoke", "invoke", { action: FILES_KEEP, input, waitMs: 0 });
  if (r.status === "ok") return r.output as { path: string; name: string };
  if (r.status === "denied") throw r.error ?? { code: "request_denied" };
  if (!r.request) throw { code: "timeout" };
  let state = "pending";
  while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
  if (state !== "allowed") throw { code: state === "denied" ? "request_denied" : "request_expired" };
  return keepBeside(input);
}
export function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
