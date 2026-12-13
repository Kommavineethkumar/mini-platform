// Copying text out of the Agent: the Clipboard API, with a hidden-textarea fallback when the frame blocks it.
//
// Labs (Stain, round seventy-seven): while a source is set (the controller sets one; it answers only with the lab on), a copy
// whose text holds values the chat's stain marks also puts the private clipboard flavour beside the plain text
// (../core/stain-clipboard.ts). The plain text is exactly what was copied, whichever way it goes.
import { STAIN_CLIP_TYPE, STAIN_CLIP_WEB_TYPE } from "../core/stain-clipboard";
import type { Run } from "../core/types";

/** The flavour for a copied text: undefined at once when there is none to look for (the lab is off), else its text or undefined. */
export type StainClipSource = (text: string) => Promise<string | undefined> | undefined;

let stainClip: StainClipSource | undefined;

/** Set the source of the private clipboard flavour; returns the call that takes it away again. */
export function setStainClipSource(fn: StainClipSource | undefined): () => void {
  stainClip = fn;
  return () => {
    if (stainClip === fn) stainClip = undefined;
  };
}

/** Copy text; resolves false when neither way worked (the copy button then keeps its resting icon). */
export async function copyText(text: string, isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!isCurrent()) return false;
  const looking = stainClip?.(text);
  if (looking) {
    const flavour = await looking.catch(() => undefined);
    if (!isCurrent()) return false;
    if (flavour) {
      const copied = await copyWithStain(text, flavour);
      if (!isCurrent()) return false;
      if (copied) return true;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return isCurrent();
  } catch {
    // fall through
  }
  if (!isCurrent() || typeof document === "undefined") return false;
  return copyByCommand(text);
}

/**
 * Put the text and the flavour on the clipboard. The copy event comes first: a custom type set there is what a later paste
 * event reads back, while a web custom format written by the Clipboard API is readable only through `clipboard.read()`,
 * which needs a permission the app's frame does not have. Resolves false when neither way took (the caller then copies the
 * plain text alone).
 */
async function copyWithStain(text: string, flavour: string): Promise<boolean> {
  if (typeof document !== "undefined" && typeof document.execCommand === "function" && copyByCommand(text, flavour)) return true;
  try {
    const Item = (globalThis as { ClipboardItem?: (new (items: Record<string, Blob>) => unknown) & { supports?: (type: string) => boolean } }).ClipboardItem;
    if (typeof Item !== "function" || typeof navigator.clipboard?.write !== "function" || Item.supports?.(STAIN_CLIP_WEB_TYPE) === false) return false;
    const item = new Item({ "text/plain": new Blob([text], { type: "text/plain" }), [STAIN_CLIP_WEB_TYPE]: new Blob([flavour], { type: STAIN_CLIP_TYPE }) });
    await navigator.clipboard.write([item as ClipboardItem]);
    return true;
  } catch {
    return false;
  }
}

/** The hidden-textarea copy; with a flavour, the copy event sets the plain text and the flavour itself. */
function copyByCommand(text: string, flavour?: string): boolean {
  const previousFocus = document.activeElement;
  const ta = document.createElement("textarea");
  let set = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    try {
      e.clipboardData.setData("text/plain", text);
      e.clipboardData.setData(STAIN_CLIP_TYPE, flavour ?? "");
      e.preventDefault();
      set = true;
    } catch {
      /* the plain text stays the selection's */
    }
  };
  try {
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;opacity:0;left:-999px";
    document.body.appendChild(ta);
    ta.select();
    if (flavour) document.addEventListener("copy", onCopy, true);
    const ok = document.execCommand("copy");
    return flavour ? ok && set : ok;
  } catch {
    return false;
  } finally {
    if (flavour) document.removeEventListener("copy", onCopy, true);
    const hadFocus = document.activeElement === ta;
    ta.remove();
    if (hadFocus && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  }
}

/** The private flavour a paste carries, under either of its names; "" when there is none. */
export function stainFlavourOf(data: Pick<DataTransfer, "getData"> | null | undefined): string {
  for (const type of [STAIN_CLIP_TYPE, STAIN_CLIP_WEB_TYPE]) {
    try {
      const v = data?.getData(type);
      if (v) return v;
    } catch {
      /* a type the browser will not read */
    }
  }
  return "";
}

/** A run's reply as the person reads it: its text segments, without reasoning or steps. */
export function replyText(run: Pick<Run, "segments">): string {
  return run.segments
    .filter((s): s is Extract<Run["segments"][number], { type: "text" }> => s.type === "text")
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");
}
