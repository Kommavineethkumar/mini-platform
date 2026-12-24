// "Send to…": hand words to any app that takes text (CONTRACT § 3.8, `share.text`). Mini's own chooser asks which; nothing leaves before
// the person picks there. Voice is never told what else is installed.
import { mini } from "@mini/sdk";

/** The host's limit on a title, in bytes, with room to spare. */
const TITLE_MAX = 120;

/** Send `text`. True when an app took it, false when the person changed their mind or it did not work (which is said here). */
export async function sendTo(title: string, text: string, back?: { view: string; params: Record<string, unknown> }): Promise<boolean> {
  const t = title.replace(/\s+/g, " ").trim();
  if (!text.trim()) return false;
  try {
    const r = await mini.intents.send({ intent: "share.text", data: { text, ...(t ? { title: t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t } : {}), ...(back ? { back } : {}) }, choose: true });
    // The shell itself says when no app takes it or the one picked refused it.
    return r.ok;
  } catch {
    try { mini.ui.toastError("That could not be sent from here."); } catch { /* not hosted */ }
    return false;
  }
}
