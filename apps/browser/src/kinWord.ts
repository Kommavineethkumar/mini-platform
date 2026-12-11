// Kin in the Browser (Labs, core setting `labs.kin`; design hub sidebar.html#kin). The switch is a core setting the Browser
// cannot read, so the shell tells every Browser frame whether it is on: a `labs.kin {on}` command when the lab changes, and
// to a new Browser document once it is ready while the lab is on (ui/shell/src/frame/kinNotes.ts, the same word Notes hears).
// Until it does, the Browser behaves as before. With it on, Shift+Cmd+T brings a closed tab back with its own id and where it
// was opened from (`reopenIdentity` in core/closed.ts), so it sits on its thread again. It only shows: the reopen is still the
// person's own press, and nothing an agent may do changes.
import { signal } from "@preact/signals";

/** The command the shell sends (the same name as `KIN_COMMAND` in the shell). */
export const KIN_COMMAND = "labs.kin";

/** Whether the shell said Kin is on. */
export const kinOn = signal(false);

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchKin(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== KIN_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    kinOn.value = args?.on === true;
  });
}
