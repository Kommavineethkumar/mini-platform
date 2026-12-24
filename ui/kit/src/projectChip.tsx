// The project whose tabs an app shows (projectDesk.ts), at the front of its tab strip: a tile in the project's colour and its name. A press
// lists the workspace's projects with what the app has open in each, and goes to the one picked. Nothing is drawn with the switch off, or
// while the workspace has no project.
import { useState } from "preact/hooks";
import { Icon, MenuSep, Popover } from "./components";
import { deskName, goToProject, type ProjectDesk } from "./projectDesk";

/** Projects in sight in the menu; "More" opens the rest in place. */
const SHOWN = 8;

/** A project's colour as a small tile; an outline for everything outside projects. */
export const ProjectSwatch = ({ color }: { color?: string }) => <i class="mini-project-tile" data-none={color ? undefined : ""} style={color ? { background: color } : undefined} aria-hidden="true" />;

/** `openIn` says what the app has open there ("3 files"), or "" for nothing. */
export function ProjectChip({ desk, openIn, onGo = goToProject }: { desk: ProjectDesk | null; openIn: (project: string | null) => string; onGo?: (project: string | null) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; all: boolean } | null>(null);
  if (!desk?.projects.length) return null;
  const { here } = desk, name = deskName(here);
  const list = menu?.all ? desk.projects : desk.projects.slice(0, SHOWN);
  const row = (id: string | null, label: string, color?: string) => {
    const open = openIn(id), on = (here?.id ?? null) === id;
    return (
      <button key={id ?? ""} type="button" role="menuitem" class="mi" aria-current={on ? "true" : undefined} onClick={() => { setMenu(null); if (!on) onGo(id); }}>
        <span class="mi-ic"><ProjectSwatch color={color} /></span>
        <span class="t">{label}{open && <span class="mi-sub"><span class="sr-only">, </span>{open}</span>}</span>
        {on && <span class="mi-ic"><Icon name="check" size={13} /></span>}
      </button>
    );
  };
  return (<>
    <button type="button" class="mini-project-chip" data-here={here ? "" : undefined} aria-haspopup="menu" aria-expanded={!!menu} aria-label={`Project: ${name}`} title={here ? `The tabs of ${name}` : "Go to a project"}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.left), y: r.bottom + 4, all: false }); }}>
      <ProjectSwatch color={here?.color} />
      {here && <span class="mini-project-chip-n">{name}</span>}
      <Icon name="down" size={10} />
    </button>
    {menu && (
      <Popover x={menu.x} y={menu.y} width={268} label="Projects" onClose={() => setMenu(null)}>
        {list.map((p) => row(p.id, deskName(p), p.color || "var(--muted)"))}
        {list.length < desk.projects.length && <button type="button" role="menuitem" class="mi" onClick={() => setMenu({ ...menu, all: true })}><span class="mi-ic" /><span class="t">More…</span></button>}
        <MenuSep />
        {row(null, "Everything")}
      </Popover>
    )}
  </>);
}
