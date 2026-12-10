// Pre-mended in the Browser (Labs, core setting `labs.premended`; design hub settings.html#premended, STA-02 and STA-03). The
// switch is a core setting the Browser cannot read, so the shell tells every Browser frame whether it is on: a
// `labs.premended {on}` command when the lab changes, and to a new Browser document once it is ready while the lab is on
// (ui/shell/src/frame/premendedPortal.ts, the same word the Portal hears). Until it does, a page that did not open keeps
// today's card. With it on, the card is the three-part one (ui/PageNotes.tsx, words in core/pageFailure.ts). It only changes
// words; its buttons are the ones the card already had (Try again, Open in Built-in), each only on a press.
import { signal } from "@preact/signals";

/** The command the shell sends (the same name as `PREMENDED_COMMAND` in the shell). */
export const PREMENDED_COMMAND = "labs.premended";

/** Whether the shell said Pre-mended is on. */
export const premendedOn = signal(false);

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchPremended(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== PREMENDED_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    premendedOn.value = args?.on === true;
  });
}
