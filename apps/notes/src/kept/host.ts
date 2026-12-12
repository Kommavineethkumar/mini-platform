// The `kept.items` client as Notes' views use it: the action catalogue and calls through Mini's dispatcher, as Notes.
// Calls need `actions.invoke` (manifest.json), narrowed to the two kept actions; each runs under the provider's rules
// with Notes as the actor, and never waits for a person (`waitMs: 0`).
import { mini } from "@mini/sdk";
import { APP_ID } from "../core";
import { createKeptClient, type KeptClient } from "./client";

let client: KeptClient | null = null;

/** One client per view: its memory (answers for a few seconds, apps that asked the person) lives as long as the view. */
export function keptClient(): KeptClient {
  client ??= createKeptClient({
    self: APP_ID,
    catalog: () => mini.cap("actions.invoke", "list", {}),
    invoke: (action, input) => mini.invoke(action, input, { waitMs: 0 }),
  });
  return client;
}
