// Gravity in the Browser (Labs, core setting `labs.gravity`; design hub sidebar.html#gravity and #places). The switch is a core
// setting the Browser cannot read, so the shell tells every Browser frame whether it is on: a `labs.gravity {on}` command when
// the lab changes, and to a new Browser document once it is ready while the lab is on (ui/shell/src/frame/gravityBrowser.ts,
// the same path as Pre-mended's word, premended.ts). Until it does, the page's menu has no place steps. With it on, the page's
// right-click menu offers Pin this place and the other place steps (core/pagePlace.ts, pagePlaceRun.ts), each on a press.
import { signal } from "@preact/signals";

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in the shell). */
export const GRAVITY_COMMAND = "labs.gravity";

/** Whether the shell said Gravity is on. */
export const gravityOn = signal(false);

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchGravity(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== GRAVITY_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    gravityOn.value = args?.on === true;
  });
}
