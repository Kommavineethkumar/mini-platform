// Two things several of Focus's parts ask of the host and the page: the answer to a request, and the clipboard.
import { mini } from "@mini/sdk";

/** How long a press waits for the person's own answer when a rule of theirs asks first. */
export const ASK_MS = 10 * 60_000;

/** The person's own answer to a request, or "none" when it ran out or `waiting` says to stop. */
export async function answerTo(request: string, waiting: () => boolean): Promise<"allowed" | "denied" | "none"> {
  while (waiting()) {
    const r = await mini.cap<{ status?: unknown }>("actions.invoke", "wait", { request, timeoutMs: 25_000 }).catch(() => undefined);
    if (r?.status === "allowed" || r?.status === "denied") return r.status;
    if (r?.status !== "pending") return "none";
  }
  return "none";
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* a frame without the clipboard permission: the older way */ }
  const area = document.createElement("textarea"), had = document.activeElement;
  area.value = text;
  area.setAttribute("aria-hidden", "true");
  area.className = "sr-only";
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not copied */ }
  area.remove();
  if (had instanceof HTMLElement) had.focus();
  return ok;
}
