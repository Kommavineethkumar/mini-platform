// What an app hears of the project the person is in (Labs: `labs.projects`; docs/design/projects.md). The apps below list the
// project's things first. Each hears the project's name and colour and its OWN ids in it, never what another app has there; the
// Browser also hears its own pages' names and addresses, so a closed one can be opened from its start page, and which project it is,
// so its own lists can show one project's (apps/browser/src/projectTrail.ts). Nothing is said while
// someone else may be looking (presenting, locked, someone beside the person), and `{}` once when there is nothing to say any more.
// Beside that, the Browser hears the ids of its own tabs that are in any project (`labs.projectPages`), so what it keeps of a page that
// closes is there when the project is opened again. Ids it made itself, with no name, address or project, and nothing it shows: so
// they are said while presenting too, when a tab closes like at any other time.
// The Agent is not told: it looks names up when it needs them (frame/projectNamesFrames.ts, D158).
import { effect } from "@preact/signals";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import type { Project } from "../state/projects";
import { projectColor, teamId } from "../state/projects";
import { currentProject, onlyYou, projects } from "../state/projectsStore";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";

/** The command the apps listen for (ui/kit/src/projectHere.ts `PROJECT_COMMAND`). */
export const PROJECT_COMMAND = "labs.project";
const TOLD: ReadonlySet<string> = new Set([BROWSER_APP, "dev.mini.notes", "dev.mini.builder", "dev.mini.creative", "dev.mini.editor", "dev.mini.reader"]);

/** The project's lasting id: a team's project keeps the team's own, before and after the person puts the first thing in it. */
export const projectKey = (p: Pick<Project, "id" | "team">): string => (p.team ? teamId(p.team) : p.id);

/** What `appId` is told of `p`. An app with nothing in the project is told nothing, its name included. */
export function projectWord(p: Project | null, appId: string): Record<string, unknown> {
  const mine = p && TOLD.has(appId) ? p.items.filter((i) => i.appId === appId) : [];
  if (!p || !mine.length) return {};
  return {
    name: p.name, color: projectColor(p), ids: mine.map((i) => i.id),
    ...(appId === BROWSER_APP ? { key: projectKey(p), pages: mine.flatMap((i) => (i.url ? [{ id: i.id, title: i.title, url: i.url }] : [])) } : {}),
  };
}

/** The command only the Browser hears (ui/kit/src/projectHere.ts `PROJECT_PAGES_COMMAND`, `MAX_PROJECT_PAGES`). */
export const PROJECT_PAGES_COMMAND = "labs.projectPages";
const MAX_PAGES = 2000;
/** The Browser's tabs that are in some project, the projects opened last first; `{}` with the switch off. */
export function pagesWord(on: boolean, list: readonly Pick<Project, "items">[]): { ids?: string[] } {
  return on ? { ids: [...new Set(list.flatMap((p) => p.items.flatMap((i) => (i.appId === BROWSER_APP && i.kind === "tab" ? [i.id] : []))))].slice(0, MAX_PAGES) } : {};
}

const EMPTY = "{}";
const toldPages = new WeakMap<FrameCtx, string>();
function tellPages(ctx: FrameCtx, word: { ids?: string[] }, sig: string): void {
  if (!ctx.ready || ctx.appId !== BROWSER_APP || (toldPages.get(ctx) ?? EMPTY) === sig) return;
  toldPages.set(ctx, sig);
  post(ctx, { type: "command", name: PROJECT_PAGES_COMMAND, args: word });
}
function tellAllPages(only?: FrameCtx): void {
  const word = pagesWord(labProjects.peek(), projects.peek()), sig = JSON.stringify(word);
  for (const ctx of only ? [only] : allFrames()) tellPages(ctx, word, sig);
}

const told = new WeakMap<FrameCtx, string>();
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || !TOLD.has(ctx.appId)) return;
  const word = projectWord(onlyYou.peek() ? currentProject.peek() : null, ctx.appId);
  const sig = JSON.stringify(word);
  if ((told.get(ctx) ?? EMPTY) === sig) return;
  told.set(ctx, sig);
  post(ctx, { type: "command", name: PROJECT_COMMAND, args: word });
}

let wired = false;
/** Keep the apps told. Idempotent. */
export function wireProjectFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    void currentProject.value; void onlyYou.value; void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  effect(() => { void labProjects.value; void projects.value; void liveFrames.value; tellAllPages(); });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); toldPages.delete(ctx); tell(ctx); tellAllPages(ctx); });
}
