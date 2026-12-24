// The one place where a team's watch meets the page watcher (docs/design/page-watch.md): a look at a page signed in nowhere, in the form
// the round and the dialog use. Nothing else here knows how a page is fetched or compared.
import type { Look, RunCtx } from "./teamWatchRun";

/** NOT CONNECTED: waits for the page watcher on main. This branch is not merged before it is. */
export const teamLook = (_ctx: RunCtx): Look => () => Promise.reject(new Error("The page watcher is not here yet."));
