// Stain (labs, round one hundred and one): after the memory sheet forgets a value the agent put into Mini (ui/StainWritten.tsx),
// the Agent's frame tells Mini's window, so the Notes and Editor relays ask the Agent again at once and the value's marks leave
// the notes and files already open (ui/shell/src/frame/stainNotes.ts). The message carries nothing: no value, no site, no
// count. The window hears it only from an Agent frame, and it can only make the relays read again.

/** The message (ui/shell/src/state/bridgeMsg.ts `stain.forgot`). */
export const STAIN_FORGOT = "stain.forgot";

export type ShellPost = (msg: { type: string }) => void;

/** Post to Mini's window, as the SDK's own messages go; nothing when there is no window above. */
export const postToShell: ShellPost = (msg) => {
  try {
    if (typeof window !== "undefined" && window.parent && window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*");
  } catch {
    // The shell is gone.
  }
};

/** Tell Mini's window a value was forgotten. */
export function tellStainForgot(post: ShellPost = postToShell): void {
  post({ type: STAIN_FORGOT });
}
