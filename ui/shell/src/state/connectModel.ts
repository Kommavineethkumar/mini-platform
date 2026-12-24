// "Connect a model" as a sheet over what the person is doing. An app asks for it by opening Settings › Models with
// `connect` in the params (`settings {section: "models", connect: "found" | "key"}`): a shell that knows the sheet puts it up,
// an older one opens Settings › Models as it always has. The app learns nothing from it: what was found, the keys and the
// presses stay here, and the app hears `models.changed` like after any change in Settings.
import { signal } from "@preact/signals";

/** Which way the sheet leads with: what Mini finds on this computer, or an API key. */
export type ConnectFirst = "found" | "key";
export const connectModelAsk = signal<{ first: ConnectFirst } | null>(null);

/** Put the sheet up when these Settings params ask for it. False: open Settings as usual. */
export function openConnectModel(params: unknown): boolean {
  const p = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  if (p.section !== "models" || (p.connect !== "found" && p.connect !== "key")) return false;
  connectModelAsk.value = { first: p.connect };
  return true;
}
