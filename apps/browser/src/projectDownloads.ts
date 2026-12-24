// A project's downloads go in its folder (Labs: Projects, docs/design/projects.md, "Its downloads"): the Browser's half. When a file the
// person downloaded in a project's tab is there, the line that says so offers "Move to Lisbon"; the Downloads list offers it for the
// project's files that show. The Browser only asks (`project.downloads`, by the rows of its own list): Mini's window decides, its host
// moves the file and answers where it is, and the window says so with an Undo. Whether a project takes each new one by itself is the
// person's choice, kept with the project.
//
// Never for a private tab's download, one an agent made, one the organization blocked, one whose name is not what it looks like, or one
// still under way. With the lab off nothing is asked, marked or shown.
import { signal } from "@preact/signals";
import { projectHere } from "@mini/kit";
import { DOWNLOADS_ASKED, DOWNLOADS_MAX, DOWNLOADS_TOLD, type DownloadsAsk, parseDownloadsTold } from "@mini/types/projectDownloads";
import { accessGranted } from "./access";
import { type Download, nameWarning } from "./core/downloads";
import type { Tab } from "./core/types";
import { downloads, moveDownloads, quietToast, type QuietToast, saveDownloads } from "./live";
import { mini } from "./mini";
import { projectTabIds } from "./projectTabs";

/** With no answer for this long the button is there again. */
const ANSWER_MS = 20_000;

/**
 * Whether a download that starts in `tab` is the person's own. Only said while the lab is on, so nothing new is stored
 * with it off, and not while an agent may use the person's own tabs: the file could be its doing. */
export const isPersonsDownload = (tab: Pick<Tab, "private" | "agent" | "peek">): boolean => projectTabIds.peek() !== null && !tab.private && !tab.agent && !tab.peek && !accessGranted();

/** Whether this file may go to a project now. */
export const canMove = (d: Download): boolean =>
  d.state === "completed" && !!d.path && d.mine === true && !d.filed && !d.private && !d.blocked && !nameWarning(d);

/** The rows being moved. */
export const movingDownloads = signal<ReadonlySet<string>>(new Set());
const waiting = new Map<string, () => void>();
const over = (ids: readonly string[]) => {
  movingDownloads.value = new Set([...movingDownloads.peek()].filter((id) => !ids.includes(id)));
  for (const id of ids) { waiting.get(id)?.(); waiting.delete(id); }
};

const tell = (ask: DownloadsAsk) => { if (window.parent !== window) window.parent.postMessage({ mini: 1, type: DOWNLOADS_ASKED, ...ask }, "*"); };

/** Ask Mini to move these to the project. Resolves when they are moved, or stayed. */
export async function moveToProject(project: string, rows: readonly Download[], auto = false): Promise<void> {
  const ids = rows.filter((d) => canMove(d) && !movingDownloads.peek().has(d.id)).slice(0, DOWNLOADS_MAX).map((d) => d.id);
  if (!ids.length) return;
  movingDownloads.value = new Set([...movingDownloads.peek(), ...ids]);
  const answered = Promise.all(ids.map((id) => new Promise<void>((done) => { waiting.set(id, done); })));
  // The host reads the path in the saved list, so the row has to be there first.
  if (!(await saveDownloads())) {
    over(ids);
    quietToast("Browser couldn’t save the Downloads list, so nothing was moved.");
    return;
  }
  const late = setTimeout(() => over(ids), ANSWER_MS);
  tell({ project, ids, ...(auto ? { auto: true as const } : {}) });
  await answered;
  clearTimeout(late);
}

/** The project each download was started in, for as long as it runs. */
const startedIn = new Map<string, { key: string; always: boolean }>();

/**
 * What the line about a download says beside it: a press that moves the file, "moving" when the project takes it by itself, or nothing.
 * `inProject`: the project the tab is in now, as projectTrail.ts found it. Call it for every event of a download.
 */
export function downloadForProject(d: Download, inProject: string | undefined): QuietToast["action"] | "moving" | undefined {
  const here = projectHere();
  if (inProject && here?.key === inProject && here.takes && !startedIn.has(d.id)) startedIn.set(d.id, { key: inProject, always: here.takes === "always" });
  if (d.state === "started") return undefined;
  const from = startedIn.get(d.id);
  startedIn.delete(d.id);
  if (!from || !canMove(d)) return undefined;
  const now = here?.key === from.key ? here : null;
  // It may have been turned on or off while the file was on its way.
  if (now ? now.takes === "always" : from.always) {
    void moveToProject(from.key, [d], true).then(() => { if (!downloads.peek().find((x) => x.id === d.id)?.filed) quietToast(`${d.name} downloaded`); });
    return "moving";
  }
  return now?.takes ? { label: `Move to ${now.name}`, run: () => { void moveToProject(from.key, downloads.peek().filter((x) => x.id === d.id)); } } : undefined;
}

/** The row once a move that is under way is over, so what opens the file finds it. */
export async function whereItLands(d: Download): Promise<Download> {
  await Promise.resolve(); // the event that says it finished is still being handled: a move starts at the end of it
  if (movingDownloads.peek().has(d.id)) await new Promise<void>((done) => { const other = waiting.get(d.id); waiting.set(d.id, () => { other?.(); done(); }); });
  return downloads.peek().find((x) => x.id === d.id) ?? d;
}

/** Hear where the files are now. Returns a function that stops. */
export function startProjectDownloads(): () => void {
  const stop = mini.on?.("command", (c: { name?: string; args?: unknown } | null) => {
    const told = c?.name === DOWNLOADS_TOLD ? parseDownloadsTold(c.args) : null;
    if (!told) return;
    moveDownloads(told.rows);
    over(told.done);
  });
  return () => { stop?.(); over([...movingDownloads.peek()]); startedIn.clear(); };
}
