// The made apps set out by the team's projects (docs/design/library-made.md, "By project"): a section for each project with apps in it, then the
// others; the window that puts apps into one; and on an app's own page, the projects it is in. A team without projects sees none of it, and
// before anything is in a project the list is as it was.
import type { ComponentChildren, VNode } from "preact";
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, LinkButton, Select } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { contextFor, switchContext } from "../../../state/store";
import { andList } from "../../../state/unsaved";
import { moveApps, projectName, useProjectApps, type ProjectApps } from "../../../state/projectApps";
import { byProject, canMove, isIn, plainId, projectsWith, type ProjectName } from "../../../state/projectAppsModel";
import { placeName } from "../../../state/teamShelf";
import { AppIcon } from "../../common/ui";
import type { MadeApp } from "./model";
import type { PartProps } from "./parts";

const openProject = (scope: CollabScope, p: ProjectName): void => { if (scope.account && scope.orgId) void switchContext(contextFor({ account: scope.account, org: scope.orgId, workspace: scope.workspaceId, project: p.id })); };

/** The apps that are ready to use, by project where some are in one. */
export function ReadyApps({ apps, scope, at, card }: { apps: readonly MadeApp[]; scope: CollabScope; at: ProjectApps; card: (a: MadeApp) => VNode }) {
  const { groups, rest } = byProject(apps, at.places, at.projects, scope.projectId);
  return <>
    {groups.map(({ project: p, apps: own }) => {
      const id = `made-in-${plainId(p.id)}-h`;
      return <Section key={p.id} id={id} title={scope.projectId ? `For ${p.name}` : p.name} act={!scope.projectId && <LinkButton size="sm" tone="muted" label={`Open the project ${p.name}`} onClick={() => openProject(scope, p)}>Open project</LinkButton>}>{own.map(card)}</Section>;
    })}
    {rest.length > 0 && <Section id="made-ready-h" title={!groups.length ? "Ready to use" : scope.projectId ? `Others in ${scope.label.workspace}` : "Not in a project"}>{rest.map(card)}</Section>}
  </>;
}
const Section = ({ id, title, act, children }: { id: string; title: string; act?: ComponentChildren; children: ComponentChildren }) => (
  <section class="made-group" aria-labelledby={id}><div class="made-group-h"><h2 id={id}>{title}</h2>{act}</div><ul class="made-grid">{children}</ul></section>
);

/** The way in, over the list: for those who may change what the team sees, once there is a project and an app to put in it. */
export function GroupButton({ apps, scope, at }: { apps: readonly MadeApp[]; scope: CollabScope; at: ProjectApps }) {
  const [open, setOpen] = useState(false), can = apps.filter(canMove), here = projectName(at.projects, scope.projectId);
  const offered = at.may && can.length > 0 && at.projects.length > 0 && (!scope.projectId || !!here);
  // An open window outlasts a lost connection, with what was ticked in it.
  if (!offered && !open) return null;
  return <>{offered && <Button icon="folder" haspopup="dialog" onClick={() => setOpen(true)}>{here ? "Choose apps" : "Group by project"}</Button>}
    {open && <ProjectForm apps={can} scope={scope} at={at} onClose={() => setOpen(false)} />}</>;
}

/** What changed under the person's hands, as moves: only what they ticked or unticked, so what a teammate did meanwhile stays. */
type Ticks = Readonly<Record<string, boolean>>;
const Tick = ({ on, onChange, app, name, about }: { on: boolean; onChange: (on: boolean) => void; app?: MadeApp; name: string; about?: string }) => (
  <li><Checkbox checked={on} onChange={onChange} label={<span class="col-pick-t">{app && <AppIcon icon={app.entry.icon} appId={app.member.app ? app.id : undefined} packId={app.id} name={app.name} category={app.entry.category} size={28} />}
    <span><b class="col-b">{name}</b>{about && <span class="muted col-sm col-cut">{about}</span>}</span></span>} /></li>
);

/** Which apps belong to a project. What is ticked for one stays while the person looks at another, and Save takes all of it. */
function ProjectForm({ apps, scope, at, onClose }: { apps: readonly MadeApp[]; scope: CollabScope; at: ProjectApps; onClose: () => void }) {
  const all = [...at.projects].sort((a, b) => a.name.localeCompare(b.name));
  const [pick, setPick] = useState(plainId(scope.projectId ?? all[0]?.id ?? "")), [ticks, setTicks] = useState<Readonly<Record<string, Ticks>>>({}), [busy, setBusy] = useState(false);
  const project = all.find((p) => plainId(p.id) === pick), { team } = at, mine = ticks[pick] ?? {};
  const save = async () => {
    if (!team || !project || busy) return;
    setBusy(true);
    const moves = Object.entries(ticks).flatMap(([to, apps]) => Object.entries(apps).map(([app, on]) => ({ project: to, app, on })));
    const ok = await moveApps(team, moves, `The apps for ${andList(all.filter((p) => ticks[plainId(p.id)]).map((p) => p.name))} are saved for everyone in ${team.label.workspace}.`);
    if (ok) onClose(); else setBusy(false);
  };
  return (
    <Dialog title={scope.projectId ? `Apps for ${project?.name ?? "this project"}` : "Group by project"} sub={`Everyone in ${scope.label.workspace} sees them together. Nothing is added or shared.`} width={520} onClose={onClose} typed={ticks}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !project || !Object.keys(ticks).length} onClick={() => void save()}>Save</Button></>}>
      {!scope.projectId && <Select label="Project" value={pick} onChange={setPick} options={all.map((p) => ({ value: plainId(p.id), label: p.name }))} />}
      <fieldset class="made-choose"><legend class="sr-only">Apps</legend><ul class="col-choose">
        {apps.map((a) => <Tick key={a.id} app={a} name={a.name} about={a.about} on={mine[a.id] ?? isIn(at.places, pick, a.id)} onChange={(on) => setTicks({ ...ticks, [pick]: { ...mine, [a.id]: on } })} />)}
      </ul></fieldset>
    </Dialog>
  );
}

/** On an app's page: the projects it is in, and the way to change that. */
export function InProjects({ app, scope }: PartProps) {
  const at = useProjectApps(scope), [open, setOpen] = useState(false);
  if (app.retired || !canMove(app)) return null;
  const inside = projectsWith(app.id, at.places, at.projects), may = at.may && at.projects.length > 0;
  if (!inside.length && !may && !open) return null;
  return (
    <section class="made-part" aria-labelledby="made-projects-h">
      <h2 id="made-projects-h">Projects</h2>
      <p class="made-sm">{inside.length ? `Used for ${andList(inside.map((p) => p.name))}.` : `Put it with the other apps of a project, so people in ${placeName({ kind: "workspace", label: scope.label })} find them together.`}</p>
      {may && <Button size="sm" haspopup="dialog" label={`Choose the projects ${app.name} is in`} onClick={() => setOpen(true)}>{inside.length ? "Change" : "Choose projects"}</Button>}
      {open && <AppForm app={app} at={at} onClose={() => setOpen(false)} />}
    </section>
  );
}

function AppForm({ app, at, onClose }: { app: MadeApp; at: ProjectApps; onClose: () => void }) {
  const [ticks, setTicks] = useState<Ticks>({}), [busy, setBusy] = useState(false), { team } = at;
  const save = async () => {
    if (!team || busy) return;
    setBusy(true);
    const ok = await moveApps(team, Object.entries(ticks).map(([project, on]) => ({ project, app: app.id, on })), `The projects of ${app.name} are saved for everyone in ${team.label.workspace}.`);
    if (ok) onClose(); else setBusy(false);
  };
  return (
    <Dialog title={`Projects for ${app.name}`} sub="An app can be in several. Nothing is added or shared." width={420} onClose={onClose} typed={ticks}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !Object.keys(ticks).length} onClick={() => void save()}>Save</Button></>}>
      <fieldset class="made-choose"><legend class="sr-only">Projects</legend><ul class="col-choose">
        {[...at.projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <Tick key={p.id} name={p.name} on={ticks[plainId(p.id)] ?? isIn(at.places, p.id, app.id)} onChange={(on) => setTicks({ ...ticks, [plainId(p.id)]: on })} />)}
      </ul></fieldset>
    </Dialog>
  );
}
