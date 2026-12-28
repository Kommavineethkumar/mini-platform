// Apps by the name they have now (sdk/types/appNames.ts). A made app can get a new name and its id keeps the first one, so an app
// that names others by their ids asks Mini what they are called: once, and again when an app comes, goes or gets a new name.
import { noteAppNames } from "@mini/types/appNames";

/** What this needs of the SDK's `mini`. */
export interface NamesHost {
  request: (method: "GET", path: string) => Promise<unknown>;
  on: (event: "apps.changed", fn: () => void) => () => void;
}

/** Starts asking; `changed` runs when a name is another one than before, to draw it again. Needs `actions.invoke` or `activity.read`. Returns the stop. */
export function followAppNames(host: NamesHost, changed: () => void = () => {}): () => void {
  let live = true, asking = false, again = false;
  const ask = async () => {
    if (asking) { again = true; return; }
    asking = true;
    // Not allowed, or Mini is gone: the names made from ids stay.
    const rows = await Promise.resolve().then(() => host.request("GET", "/api/v1/apps?context=current")).catch(() => null);
    asking = false;
    if (!live) return;
    if (rows && noteAppNames(rows)) changed();
    if (again) { again = false; void ask(); }
  };
  void ask();
  const off = host.on("apps.changed", () => { void ask(); });
  return () => { live = false; off(); };
}
