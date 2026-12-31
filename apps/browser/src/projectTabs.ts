// Which of the Browser's tabs are in a project, and what is kept of one that closes (core/projectTabs.ts has the rules). The shell says
// the ids of every project's pages with a `labs.projectPages` command: ids alone, never which project or its name (`labs.project`
// says that of the one the person is in). Until it does, or with the Labs switch off, nothing is kept and nothing is written.
import { signal } from "@preact/signals";
import { parseProjectPages, PROJECT_PAGES_COMMAND, type LabCommandSource } from "@mini/kit";
import { dropProjectTabs, keepProjectTabs, readProjectTabs, savedProjectTabs, type ProjectTab } from "./core/projectTabs";
import { TAB_WRITE_ATTEMPTS, tabWriter } from "./core/tabStore";
import { KV } from "./core/types";
import { mini } from "./mini";

/** The tabs that are in some project, or null while the shell has not said (the switch is off). */
export const projectTabIds = signal<ReadonlySet<string> | null>(null);

/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectTabs = (m: LabCommandSource): (() => void) =>
  m.on("command", (cmd) => { if (cmd?.name === PROJECT_PAGES_COMMAND) projectTabIds.value = parseProjectPages(cmd.args); });

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

/** The kept pages of this workspace. Behind every write this view has begun. */
export async function keptProjectTabs(): Promise<ProjectTab[]> {
  const workspace = mini.context?.workspace;
  return serial(async () => readProjectTabs(await mini.kv.get<unknown>(KV.projectTabs, workspace)).list);
}

/** Change the kept pages, against what another view may have written meanwhile. */
async function change(fn: (list: ProjectTab[]) => ProjectTab[]): Promise<void> {
  const workspace = mini.context?.workspace;
  return serial(async () => {
    const write = tabWriter((cap, op, args) => mini.cap(cap, op, { ...args, expectedWorkspace: workspace }), (key, value) => mini.kv.set(key, value, workspace));
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      const raw = await mini.kv.get<unknown>(KV.projectTabs, workspace);
      const { list, keep } = readProjectTabs(raw);
      if (keep) return;
      const next = fn(list);
      if (next === list || await write(KV.projectTabs, raw, savedProjectTabs(next))) return;
    }
    throw new Error("The project's pages kept changing while saving.");
  });
}

/** Keep these. A close never waits on a failure here: the page then opens by its address, as before. */
export const rememberProjectTabs = (recs: readonly ProjectTab[]): Promise<void> => (recs.length ? change((list) => keepProjectTabs(list, recs)).catch(() => {}) : Promise.resolve());

/** Forget what `gone` picks: opened again, or cleared with history, site data or a profile. The answer puts them back, but for a tab closed again since. */
export async function forgetProjectTabs(gone: (r: ProjectTab) => boolean): Promise<() => Promise<void>> {
  let taken: ProjectTab[] = [];
  await change((list) => { taken = list.filter(gone); return dropProjectTabs(list, gone); }).catch(() => { taken = []; });
  return () => (taken.length ? change((list) => {
    const there = new Set(list.map((r) => r.tabId));
    return keepProjectTabs(list, taken.filter((r) => !there.has(r.tabId)));
  }) : Promise.resolve());
}
