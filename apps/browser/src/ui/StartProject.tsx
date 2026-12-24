// The project's pages, on the new tab page (Labs: Projects). While the sidebar is a project, its pages are here, each one press away:
// one that is open is shown, a closed one opens in this tab. Only the Browser's own pages, only what the shell said for this window, and
// never in a private or an agent's tab.
import { Chip, ChipGroup, inProjectLabel, useProjectHere } from "@mini/kit";
import { hostOf } from "../core/url";
import { navigate } from "../pages";
import { tabs } from "../state";
import { activate } from "../tabActions";
import { mini } from "../mini";
import { SiteBadge } from "./common";
import "./StartClosed.css";

export const START_PROJECT_MAX = 8;

export function StartProject({ privateTab }: { privateTab: boolean }) {
  const project = useProjectHere();
  if (privateTab || !project?.pages.length) return null;
  const pages = project.pages.slice(0, START_PROJECT_MAX);
  const open = async (p: { id: string; url: string }) => {
    try {
      const all = tabs.peek().tabs;
      const tab = all.find((t) => t.id === p.id) ?? all.find((t) => t.url === p.url && !t.private);
      if (tab) { await activate(tab.id); return; }
      const mine = tabs.peek().activeId;
      if (mine) await navigate(mine, p.url);
    } catch {
      mini.ui.toastError("Couldn't open that page. Try again.");
    }
  };
  return (
    <section class="start-picks start-project" aria-labelledby="start-project-title">
      <div class="start-picks-head">
        <span id="start-project-title" class="start-closed-title start-project-title"><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" />{inProjectLabel(project)}</span>
      </div>
      <ChipGroup labelledBy="start-project-title" class="start-closed-row">
        {pages.map((p) => (
          <Chip key={p.id} class="start-closed-chip" lead={<SiteBadge url={p.url} title={p.title} />} label={`Open ${p.title}`} title={`${p.title}\n${hostOf(p.url) || p.url}`} onClick={() => { void open(p); }}>
            <span class="start-closed-name">{p.title}</span>
          </Chip>
        ))}
      </ChipGroup>
    </section>
  );
}
