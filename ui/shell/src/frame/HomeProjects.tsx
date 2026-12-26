// "Your projects" on the home page: the projects of this workspace with something for the person since they were last in each, one
// row a project, and nothing at all when none has. What is news is state/homeProjectsNews.ts, the marks state/homeProjectsNewsStore.ts.
// Pressing a row goes into the project, as its row in the sidebar does. Inside a project the others are one line (`ElsewhereLine`).
import { useRef, useState } from "preact/hooks";
import { Button, MenuItem, Popover, ago } from "@mini/kit";
import { useMoreRows } from "../pages/common/hooks";
import { elsewhere, PROJECTS_SHOWN, type ProjectNews } from "../state/homeProjectsNews";
import { markProjectSeen } from "../state/homeProjectsNewsStore";
import { enterProject } from "../state/projectsStore";
import { now } from "../state/sidebar";
import { useHomeRows } from "./homeMoves";
import { HomeSection, menuAt } from "./HomeSection";
import { Layers, openProject, ProjectTile } from "./sidebar/Projects";
import "./homeProjects.css";

export function YourProjects({ news }: { news: readonly ProjectNews[] }) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useHomeRows("projects", news.map((n) => n.project.id));
  useMoreRows(list, all, PROJECTS_SHOWN);
  if (!news.length) return null;
  const more = news.length - PROJECTS_SHOWN, of = menu && news.find((n) => n.project.id === menu.id), close = () => setMenu(null);
  return (
    <HomeSection title="Your projects" name="projects" more={more > 0 && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}>
      <ul ref={list} class="home-list">
        {(all ? news : news.slice(0, PROJECTS_SHOWN)).map(({ project: p, words, at, apps, waits }) => (
          <li key={p.id} data-flip-key={p.id}>
            <button type="button" class="home-row home-news" data-project={p.id} data-waits={waits ? "" : undefined} title={`${p.name}\n${words}`} onClick={(ev) => openProject(p, ev.currentTarget)} {...menuAt((x, y) => setMenu({ id: p.id, x, y }))}>
              <ProjectTile p={p} size={20} />
              <span class="home-row-text">
                <span class="home-row-title">{p.name}</span>
                <Layers parts={apps} />
                <span class="home-row-sub">{words}</span>
              </span>
              {at > 0 && <span class="home-news-at">{ago(at, now.value)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {menu && of && (
        <Popover x={menu.x} y={menu.y} width={200} onClose={close} label={of.project.name}>
          <MenuItem icon="popout" onClick={() => { close(); openProject(of.project); }}>Open</MenuItem>
          {/* What waits stays until it is answered, so a row that says only that has nothing to put away. */}
          {of.clears && <MenuItem icon="check" onClick={() => { close(); markProjectSeen(of.project); }}>Mark as seen</MenuItem>}
        </Popover>
      )}
    </HomeSection>
  );
}

/** Inside a project: that others have something new, and the way to the newest. */
export function ElsewhereLine({ news, here }: { news: readonly ProjectNews[]; here: string }) {
  const at = elsewhere(news, here);
  return at && <Button size="sm" kind="ghost" class="home-elsewhere" onClick={() => enterProject(at.id)}>{at.words}</Button>;
}
