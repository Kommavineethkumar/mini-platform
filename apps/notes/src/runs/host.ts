// The runs client as Notes' view uses it: the action catalogue and calls through Mini's dispatcher, as Notes. The calls
// need `actions.invoke` (manifest.json), narrowed to the exact run, stop and runs actions of Recipes and Moldable; each
// runs under the engine app's rules with Notes as the actor.
import { mini } from "@mini/sdk";
import { createRunsClient, type RunsClient } from "./client";

let client: RunsClient | null = null;

export function runsClient(): RunsClient {
  client ??= createRunsClient({
    catalog: () => mini.cap("actions.invoke", "list", {}),
    invoke: (action, input) => mini.invoke(action, input, { waitMs: 0 }),
    invokeOrWait: (action, input, signal) => mini.invokeOrWait(action, input, signal ? { signal } : {}),
  });
  return client;
}
