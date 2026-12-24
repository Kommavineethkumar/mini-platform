// "Run a recipe on this…" for the open file or folder. Files cannot open another app's view itself, so it hands the thing over
// the way a PDF goes to the Reader: an intent (CONTRACT § 3.8), here `recipe.run`, which Recipes takes. Mini shows the person
// which app it goes to and what goes; only where it is and what it is called travels, never what is in it. Nothing runs from here.
import type { SendResult } from "./core";
import { pathSafety, WORKSPACE } from "./policy";
import type { MoreRow } from "./MoreMenu";

export const RUN_ON_INTENT = "recipe.run";
export const RUN_ON_LABEL = { file: "Run a recipe on this…", folder: "Run a recipe on this folder…" } as const;

/** What is handed over: the workspace path in the form a recipe's File box takes, and a name to show. */
export interface RunOn { [key: string]: unknown; kind: "file" | "folder"; path: string; title: string }
export const runOn = (kind: RunOn["kind"], path: string): RunOn => ({ kind, path: path ? `${WORKSPACE}/${path}` : WORKSPACE, title: (path.slice(path.lastIndexOf("/") + 1) || "Workspace").slice(0, 200) });

/** The menu row, or none for a file whose contents Files keeps closed (keys and other credentials). */
export function runOnRows(kind: RunOn["kind"], path: string, host: { send(req: { intent: string; data: RunOn }): Promise<SendResult | null>; failed(text: string): void }): MoreRow[] {
  if (path && pathSafety(path).blocked) return [];
  // Mini itself says when no app takes it, when it was not delivered, or when it waits for the person: only a send that broke is said here.
  const send = () => { void host.send({ intent: RUN_ON_INTENT, data: runOn(kind, path) }).catch(() => host.failed("Files could not hand this over. Try again.")); };
  return [{ key: `run-on-${kind}`, label: RUN_ON_LABEL[kind], icon: "wand", onSelect: send }];
}
