// Hands Mini's Builder what a person pressed "Make an app from this…" on (Labs: Mini's switch `labs.makeapp`). Builder shows what
// came and makes nothing until they say so. What is sent: makeAppFrom.ts. Whether the row is there: `useMakeApp` in the kit.
import { makeAppRequest, mini } from "@mini/sdk";
import type { AppSeedInput } from "@mini/sdk";

export function makeAppThis(seed: AppSeedInput): void {
  const failed = () => { mini.ui.toastError(`Could not make an app from ${seed.kind === "task" ? "this task" : "this board"}. Try again.`); };
  try { mini.intents.send(makeAppRequest(seed)).catch(failed); } catch { failed(); }
}
