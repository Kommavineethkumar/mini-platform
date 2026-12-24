// "Run a recipe on this…" for the open file or folder. Files cannot open another app's view itself, so it hands the thing over
// the way a PDF goes to the Reader: an intent (CONTRACT § 3.8), here `recipe.run`, which Recipes takes. Mini shows the person
// which app it goes to and what goes; only where it is and what it is called travels, never what is in it. Nothing runs from here.
import { several } from "@mini/sdk/run-on-several";
import type { SendResult } from "./core";
import { pathSafety, WORKSPACE } from "./policy";
import type { MoreRow } from "./MoreMenu";

export const RUN_ON_INTENT = "recipe.run";
export const RUN_ON_LABEL = { file: "Run a recipe on this…", folder: "Run a recipe on this folder…" } as const;

/** What is handed over: the workspace path in the form a recipe's File box takes, and a name to show. */
export interface RunOn { [key: string]: unknown; kind: "file" | "folder"; path: string; title: string }
export const runOn = (kind: RunOn["kind"], path: string): RunOn => ({ kind, path: path ? `${WORKSPACE}/${path}` : WORKSPACE, title: (path.slice(path.lastIndexOf("/") + 1) || "Workspace").slice(0, 200) });

/** The row for several picked files and folders: the same hand-over, one for each, without the ones Files keeps closed. */
export function runOnPicked(rows: readonly { path: string; kind: string }[], host: RunOnHost): MoreRow[] {
  const may = rows.filter((row) => row.kind === "dir" || row.kind === "file"), open = may.filter((row) => !pathSafety(row.path).blocked);
  const some = several(open.map((row) => runOn(row.kind === "dir" ? "folder" : "file", row.path)), { closed: may.length - open.length, elsewhere: rows.length - may.length });
  if (!some) return [];
  const folders = some.data.things.filter((t) => t.kind === "folder").length, files = some.data.things.length - folders;
  const title = [files ? `${files} ${files === 1 ? "file" : "files"}` : "", folders ? `${folders} ${folders === 1 ? "folder" : "folders"}` : ""].filter(Boolean).join(" and ");
  return [{ key: "run-on-picked", label: some.label, icon: "play", onSelect: () => hand(host, { kind: "several", title, ...some.data }) }];
}

interface RunOnHost { send(req: { intent: string; data: Record<string, unknown> }): Promise<SendResult | null>; failed(text: string): void }
// Mini itself says when no app takes it, when it was not delivered, or when it waits for the person: only a send that broke is said here.
const hand = (host: RunOnHost, data: Record<string, unknown>) => { void host.send({ intent: RUN_ON_INTENT, data }).catch(() => host.failed("Files could not hand this over. Try again.")); };

/** The menu row, or none for a file whose contents Files keeps closed (keys and other credentials). */
export function runOnRows(kind: RunOn["kind"], path: string, host: RunOnHost): MoreRow[] {
  if (path && pathSafety(path).blocked) return [];
  return [{ key: `run-on-${kind}`, label: RUN_ON_LABEL[kind], icon: "play", onSelect: () => hand(host, runOn(kind, path)) }];
}
