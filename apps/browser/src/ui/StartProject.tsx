// The project's pages, on the new tab page (Labs: Projects). While the sidebar is a project, its pages are here, each one press away:
// one that is open is shown, a closed one comes back as it was (projectReopen.ts), or opens in this tab when nothing is kept of it. With two
// or more closed, "Open all" brings them all back. Only the Browser's own pages, only what the shell said for this window, and
// never in a private or an agent's tab.
import { Chip, ChipGroup, Icon, inProjectLabel, type ProjectPage, useProjectHere } from "@mini/kit";
import { PAGES_AT_ONCE } from "../core/projectTabs";
import { hostOf } from "../core/url";
import { navigate } from "../pages";
import { tabs } from "../state";
import { activate, closeTab } from "../tabActions";
import { mini } from "../mini";
import { SiteBadge } from "./common";
import "./StartClosed.css";

export const START_PROJECT_MAX = 8;

export function StartProject({ privateTab }: { privateTab: boolean }) {
  const project = useProjectHere();
  if (privateTab || !project?.pages.length) return null;
  const pages = project.pages.slice(0, START_PROJECT_MAX);
  const all = tabs.value.tabs;
  const tabOf = (p: { id: string; url: string }) => all.find((t) => t.id === p.id) ?? all.find((t) => t.url === p.url && !t.private);
  const closed = project.pages.filter((p) => !tabOf(p));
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
  return (
    <section class="start-picks start-project" aria-labelledby="start-project-title">
      <div class="start-picks-head">
        <span id="start-project-title" class="start-closed-title start-project-title"><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" />{inProjectLabel(project)}</span>
        {closed.length > 1 && (
          <button type="button" class="start-link" aria-label={`Open all ${closed.length} closed pages of ${project.name}`} onClick={() => run(() => bring(closed))}>
            Open all <Icon name="right" size={12} />
          </button>
        )}
      </div>
      <ChipGroup labelledBy="start-project-title" class="start-closed-row">
        {pages.map((p) => (
          <Chip key={p.id} class="start-closed-chip" lead={<SiteBadge url={p.url} title={p.title} />} label={`Open ${p.title}`} title={`${p.title}\n${hostOf(p.url) || p.url}`} onClick={() => run(() => open(p))}>
            <span class="start-closed-name">{p.title}</span>
          </Chip>
        ))}
      </ChipGroup>
    </section>
  );
}
