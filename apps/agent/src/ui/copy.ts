// Copying text out of the Agent: the Clipboard API, with a hidden-textarea fallback when the frame blocks it.
import type { Run } from "../core/types";

/** Copy text; resolves false when neither way worked (the copy button then keeps its resting icon). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fall through
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;opacity:0;left:-999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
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
