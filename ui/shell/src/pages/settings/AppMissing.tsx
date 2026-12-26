// A setting that belongs to an app which is not here, or is switched off: nothing failed, so nothing is red. One row says which
// app it needs and the button goes to where that is put right.
import { Button } from "@mini/kit";
import { appById } from "../../state/store";
import type { PageProps } from "../common/shell";
import { Setting } from "./SettingsUi";

/** Installed, but switched off in the Library. */
export const appIsOff = (appId: string): boolean => appById.value.get(appId)?.enabled === false;

/**
 * "{name} is not installed" with Open Library, or "{name} is turned off" with a button to its page there. `to` ends both
 * sentences: "talk to Mini" reads "Install it from the Library to talk to Mini."
 */
export function AppMissing({ id, appId, name, to, primary, navigate }: {
  id: string; appId: string; name: string; to: string;
  /** The one thing to do on the page. */
  primary?: boolean;
  /** Left out where there is nowhere to go from: the row then only says it. */
  navigate?: PageProps["navigate"];
}) {
  const off = appIsOff(appId);
  return <Setting id={id} title={off ? `${name} is turned off` : `${name} is not installed`}
    sub={off ? `Turn it on in the Library to ${to}.` : `Install it from the Library to ${to}.`}
    control={navigate && <Button kind={primary ? "primary" : undefined} onClick={() => navigate("library", off ? { appId } : { tab: "apps", sub: "" })}>{off ? `Show ${name} in the Library` : "Open Library"}</Button>} />;
}
