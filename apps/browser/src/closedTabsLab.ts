// Closed tabs in the sidebar (Labs, core setting `labs.closedtabs`, off by default; flows TAB-33 and TAB-11). Today's closed
// tabs (titles and addresses) go out as `closed:` entries on the shell.sidebar channel, which a remote shell paired through the
// relay reads too, so the Browser publishes them only while the shell says the lab is on. The switch is a core setting the
// Browser cannot read, so the shell tells every Browser frame: a `labs.closedtabs {on}` command when the lab changes, and to a
// new Browser document once it is ready while the lab is on (ui/shell/src/frame/closedTabsBrowser.ts, the same path as
// Pre-mended's word, premended.ts). Until it hears so, a Browser publishes no closed tab (sidebar.ts `currentEntries`).
// Shift+Cmd+T and the closed ring itself are not affected.
import { signal } from "@preact/signals";

/** The command the shell sends (the same name as `CLOSED_TABS_COMMAND` in the shell). */
export const CLOSED_TABS_COMMAND = "labs.closedtabs";

/** Whether the shell said closed tabs may be published to the sidebar. */
export const closedTabsOn = signal(false);

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchClosedTabs(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== CLOSED_TABS_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    closedTabsOn.value = args?.on === true;
  });
}
