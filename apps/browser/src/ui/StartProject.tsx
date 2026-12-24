// The project's pages, on the new tab page (Labs: Projects). While the sidebar is a project, its pages are here, each one press away:
// one that is open is shown, a closed one comes back as it was (projectReopen.ts), or opens in this tab when nothing is kept of it. With two
// or more closed, "Open all" brings them all back. Only the Browser's own pages, and only what the shell said for this window.
// Pages.tsx leaves it out of a private or an agent's tab.
import { Icon, type ProjectHere, type ProjectPage } from "@mini/kit";
import { PAGES_AT_ONCE } from "../core/projectTabs";
import { hostOf } from "../core/url";
import { navigate } from "../pages";
import { tabs } from "../state";
import { activate, closeTab } from "../tabActions";
import { mini } from "../mini";
import { StartRow } from "./StartRow";

export const START_PROJECT_MAX = 8;

const tabOf = (p: { id: string; url: string }) => {
  const all = tabs.value.tabs;
  return all.find((t) => t.id === p.id) ?? all.find((t) => t.url === p.url && !t.private);
};
const bring = async (list: readonly ProjectPage[], front?: string) => {
  const { openPages } = await import("../projectReopen");
  return openPages({ workspace: mini.context?.workspace ?? "", pages: list.slice(0, PAGES_AT_ONCE), ...(front ? { front } : {}) }, { keptOnly: !!front, left: Math.max(0, list.length - PAGES_AT_ONCE) });
};
const run = (step: () => Promise<unknown>) => { void step().catch(() => mini.ui.toastError("Couldn't open that page. Try again.")); };
const open = async (p: ProjectPage) => {
  const tab = tabOf(p);
  if (tab) return activate(tab.id);
  const mine = tabs.peek().activeId;
  // As it was, in a tab of its own: this empty one has done its work.
  if ((await bring([p], p.id)).tabs[p.id]) return mine && closeTab(mine);
  if (mine) await navigate(mine, p.url);
};

/** The project's name on its tab: the dot in its colour, and its name cut short. */
export const projectTabLabel = (project: Pick<ProjectHere, "name" | "color">) => <><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" /><span class="start-project-name" dir="auto">{project.name}</span></>;

export function StartProjectAll({ project }: { project: ProjectHere }) {
  const closed = project.pages.filter((p) => !tabOf(p));
  if (closed.length < 2) return null;
  return (
    <button type="button" class="start-link" aria-label={`Open all ${closed.length} closed pages of ${project.name}`} onClick={() => run(() => bring(closed))}>
      Open all<Icon name="right" size={12} />
    </button>
  );
}

export function StartProject({ project }: { project: ProjectHere }) {
  return (
    <ul class="start-rows two">
      {project.pages.slice(0, START_PROJECT_MAX).map((p) => (
        <li key={p.id}><StartRow class="start-project-row" url={p.url} title={p.title} aria-label={`Open ${p.title}`} detail={hostOf(p.url)} onClick={() => run(() => open(p))} /></li>
      ))}
    </ul>
  );
}
