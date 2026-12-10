// Copying text out of the Agent: the Clipboard API, with a hidden-textarea fallback when the frame blocks it.
import type { Run } from "../core/types";

/** Copy text; resolves false when neither way worked (the copy button then keeps its resting icon). */
export async function copyText(text: string, isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!isCurrent()) return false;
  try {
    await navigator.clipboard.writeText(text);
    return isCurrent();
  } catch {
    // fall through
  }
  if (!isCurrent() || typeof document === "undefined") return false;
  const previousFocus = document.activeElement;
  const ta = document.createElement("textarea");
  try {
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;opacity:0;left:-999px";
    document.body.appendChild(ta);
    ta.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    const hadFocus = document.activeElement === ta;
    ta.remove();
    if (hadFocus && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  }
}

/** A run's reply as the person reads it: its text segments, without reasoning or steps. */
export function replyText(run: Pick<Run, "segments">): string {
  return run.segments
    .filter((s): s is Extract<Run["segments"][number], { type: "text" }> => s.type === "text")
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");
}
