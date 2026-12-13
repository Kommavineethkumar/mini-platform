// Stain (labs, round one hundred and ninety-four; round one hundred and ninety-one's gap "telling the Agent's own memory sheet
// at once"). A Forget, Forget all, Forget this value or an Undo of one in Mini's own What Stain kept asks this app's worker, as
// the person, to forget or bring back values it put into Mini (core/stain-notes.ts), but the memory sheet open in a view ("Values
// from web pages the agent put into Mini", ui/StainWritten.tsx) heard of it only when the view lost and got back the focus, so a
// value forgotten there stayed listed with its Opens and its Forget, and one brought back showed late.
//
// Now Mini's window tells the Agent's frames in it `command labs.stain.forgot {}` once such a forget or undo went through, with
// the Stain switch on (ui/shell/src/frame/stainForgotAgent.ts). The command carries nothing, and only its name is read. A
// command reaches an app only from Mini's own window (the SDK reads `command` only from its parent), so no other app can send
// it. The view then reads its own list again in its own workspace, as after a run's keep (the controller's `stainKeptHeard`,
// round one hundred and fifty-five): a value no longer kept leaves with round one hundred and seventy's "No longer kept" line,
// and a value brought back comes after the rows shown. Nothing is written, sent or told on, and with the lab off nothing is read.

/** The command Mini's window sends (ui/shell/src/frame/stainForgotAgent.ts `STAIN_FORGOT_COMMAND`). */
export const STAIN_SHELL_FORGOT_COMMAND = "labs.stain.forgot";

/** Hear Mini's window's `labs.stain.forgot`: `heard` is called once per command, its args unread. Returns a function that stops it. */
export function watchStainShellForgot(
  m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void },
  heard: () => void,
): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== STAIN_SHELL_FORGOT_COMMAND) return;
    try { heard(); } catch { /* a closed view */ }
  });
}
