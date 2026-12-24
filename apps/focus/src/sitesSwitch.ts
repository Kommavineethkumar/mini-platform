// Whether Sites that wait (Labs) is on. The switch is Mini's own setting, which an app cannot read, so the shell says so right after
// the handshake and at every change (ui/shell/src/frame/sitesWait.ts). Until it does, it is off.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { SITES_WAIT_COMMAND } from "./waitingSites";

let on = false;
const heard = new Set<(on: boolean) => void>();

/** Listen for the shell's word. Called before the handshake, so none is missed. */
export function watchSitesSwitch(): () => void {
  on = false;
  return mini.on("command", (cmd: { name?: unknown; args?: unknown }) => {
    if (cmd?.name !== SITES_WAIT_COMMAND) return;
    on = (cmd.args as { on?: unknown } | undefined)?.on === true;
    for (const fn of [...heard]) fn(on);
  });
}
export function useSitesSwitch(): boolean {
  const [now, setNow] = useState(on);
  useEffect(() => { setNow(on); heard.add(setNow); return () => { heard.delete(setNow); }; }, []);
  return now;
}
