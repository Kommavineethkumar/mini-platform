// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when text, a link or a
// picture taken from another pane lands in a chat's message box (pasted or dropped), by kind only, never the words or the
// file. Nothing outside the message box is reported (Bot Studio, settings, search fields), and a file the box refuses is
// not a crossing. The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another
// program is not one.
import { mini, type SeamUi } from "@mini/sdk";
import { imageFiles } from "./ui/images";

/** The message box: every composer (the chat's, the panel's, the hero one) marks itself as this region. */
export const CHAT_BOX = '[data-mini-region="composer"]';

/** Whether a paste or drop at `e` is one the Agent leaves out: outside a message box, or files of which it takes none. */
export function outsideChat(e: Event): boolean {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function" || !target.closest(CHAT_BOX)) return true;
  if (e.type !== "drop") return false;
  const dt = (e as DragEvent).dataTransfer;
  const hasFiles = !!dt && (Array.from(dt.types ?? []).includes("Files") || (dt.files?.length ?? 0) > 0);
  return hasFiles && imageFiles(dt).length === 0;
}

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.watch?.(undefined, { skip: outsideChat }) ?? (() => {});
}
