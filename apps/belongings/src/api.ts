// What the parts of the view share: the calls to the worker, and the two ways something leaves the app, both by the person's press.
import { mini } from "@mini/sdk";
import type { Actions } from "./worker";

export const belongings = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

/** Copies text. False when this window may not. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* some windows only allow the older way */ }
  const from = document.activeElement as HTMLElement | null, box = document.createElement("textarea");
  box.value = text;
  box.className = "sr-only";
  (from?.closest('[role="dialog"]') ?? document.body).append(box);
  box.select();
  let done = false;
  try { done = document.execCommand("copy"); } catch { done = false; }
  box.remove();
  from?.focus();
  return done;
}

/** Hands the person a file to save, and answers with what to tell them: nothing else shows that it went. */
export function saveFile(name: string, data: BlobPart, type: string): string {
  const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return `Saving “${name}” to your downloads.`;
}
