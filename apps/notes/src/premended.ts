// Pre-mended in Notes (Labs, core setting `labs.premended`; design hub settings.html#premended, STA-17 storage full or write
// failed). The switch is a core setting Notes cannot read, so the shell tells every Notes frame whether it is on: a
// `labs.premended {on}` command when the lab changes, and to a new Notes document once it is ready while the lab is on
// (ui/shell/src/frame/premendedPortal.ts, the same word the Portal, the Browser and Editor hear). Until it does, a failed save
// keeps today's "Not saved" line. With it on, the line is the three-part card (saveFailure.ts). It only changes words; the
// card's one button runs on a press only.
import { useEffect, useState } from "preact/hooks";

/** The command the shell sends (the same name as `PREMENDED_COMMAND` in the shell). */
export const PREMENDED_COMMAND = "labs.premended";

let on = false;
const subs = new Set<(on: boolean) => void>();

/** Whether the shell said Pre-mended is on. */
export const premendedOn = (): boolean => on;

/** Set the state (the shell's word; tests). */
export function setPremended(next: boolean): void {
  if (next === on) return;
  on = next;
  for (const f of [...subs]) f(on);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchPremended(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== PREMENDED_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    setPremended(args?.on === true);
  });
}

/** The lab's state, kept current in a component. */
export function usePremended(): boolean {
  const [value, setValue] = useState(on);
  useEffect(() => {
    setValue(on);
    subs.add(setValue);
    return () => { subs.delete(setValue); };
  }, []);
  return value;
}
