// The facts on a project's Contents page (labs.projects; state/projectContents.ts): asked of Reader, Files and the team board with the
// read-only actions the palette's search asks already, as the person, in this workspace. A few calls, each with a time limit; what comes
// is drawn when it comes, and an app that is missing, slow or says no leaves its lines without a fact.
import type { ActionInfo, Context } from "@mini/types";
import type { api } from "../api/client";
import { SEARCH_SOURCE_TIMEOUT_MS } from "./crossSearch";
import { DOCUMENTS_LIST } from "./crossSources";
import { changedFrom, type Facts, pagesFrom, tasksFrom, type Wanted } from "./projectContents";

const FOLDER_LIST = "files.list.v1", TASKS_LIST = "teamboard.tasks.list.v1";
/** The most the Reader remembers, and the most the board answers with. */
const PDFS = 30, TASKS = 500;

export async function askFacts(w: Wanted, actions: readonly ActionInfo[], invoke: typeof api.invoke, context: Context | undefined, onPart: (part: Partial<Facts>) => void): Promise<void> {
  const ask = async (id: string, input: Record<string, unknown>, take: (out: unknown) => Partial<Facts>) => {
    if (actions.find((a) => a.id === id)?.sideEffect !== "none") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), SEARCH_SOURCE_TIMEOUT_MS); });
      const r = await Promise.race([invoke({ action: id, input, ...(context ? { context } : {}) }), late]);
      if (r?.status === "ok") onPart(take(r.output));
    } catch { /* no fact */ } finally { clearTimeout(timer); }
  };
  await Promise.all([
    ...(w.reader ? [ask(DOCUMENTS_LIST, { limit: PDFS }, (o) => ({ pages: pagesFrom(o) }))] : []),
    ...w.folders.map((path) => ask(FOLDER_LIST, { path }, (o) => ({ changed: changedFrom(o) }))),
    ...(w.tasks ? [ask(TASKS_LIST, { limit: TASKS }, (o) => ({ tasks: tasksFrom(o) }))] : []),
  ]);
}
