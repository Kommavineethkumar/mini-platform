// A pane from another workspace or project (D103, state/otherWorkspace.ts): one line that says whose pane it is, then the app, drawn
// by the frame layer like any other. The line is there as long as the window is somewhere else, so nobody writes in the team's notes
// thinking they are their own.
// With no app chosen yet it lists that workspace's apps; with no workspace (a shared layout) it asks which one.
import { useEffect, useState } from "preact/hooks";
import { AppIcon, Button, Empty, ErrorNote, Icon, ListRow, MenuItem, Popover, Spinner } from "@mini/kit";
import { api, type ShellApp } from "../api/client";
import { resolveContext } from "../state/contextSwitch";
import type { ViewItem } from "../state/layout";
import { isHere, loadOtherApps, otherApps, otherWorkspaces, placeNameOf, showInOther } from "../state/otherWorkspace";
import { innerItem, parseOther } from "../state/otherWorkspaceModel";
import { contexts, openView } from "../state/store";
import { isTeamFrameReader } from "../state/teamFrameRoute";
import { FrameSlot } from "./layer/FrameLayer";
import "./otherWorkspace.css";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";

const shows = (a: ShellApp) => a.enabled && !!a.manifest.entry?.ui && a.manifest.views.some((v) => !isTeamFrameReader(a.id, v.id));
const firstView = (a: ShellApp) => a.manifest.views.find((v) => !isTeamFrameReader(a.id, v.id))?.id;
const byName = (a: ShellApp, b: ShellApp) => a.manifest.name.localeCompare(b.manifest.name);

function PickWorkspace({ id, gone }: { id: string; gone: boolean }) {
  const list = otherWorkspaces.value;
  if (!list.length) return <Empty level={2} icon="layers" title="No other workspace yet" sub="Make one in the workspace menu, then show it here beside this one." />;
  return (
    <div class="ow-pick">
      <h2>{gone ? "That workspace is not one of yours any more" : "Which workspace?"}</h2>
      <p>Its app shows here. This window stays in the workspace you are in.</p>
      {list.map((w) => <ListRow key={w.context.workspace} lead={<WorkspaceMosaic seed={w.context.workspace} />} title={w.label} sub={w.context.org ? "Team workspace" : "Your workspace"} onClick={() => { showInOther(id, { context: w.context }); }} />)}
    </div>
  );
}

export function OtherWorkspacePane({ item }: { item: ViewItem }) {
  const other = parseOther(item.params);
  const context = other && resolveContext(contexts.value, other.context);
  const at = context ? JSON.stringify(context) : "";
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (context) void loadOtherApps(context); }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!contexts.value) return <div class="ow-wait"><Spinner size={16} /></div>;
  if (!other || !context) return <PickWorkspace id={item.id} gone={!!other} />;

  const place = placeNameOf(context);
  const name = place?.name ?? "Workspace";
  const inv = otherApps(context);
  const apps = inv.state === "ready" ? inv.apps.filter(shows).sort(byName) : [];
  const app = apps.find((a) => a.id === other.app);
  const inner = app && innerItem(item, other);
  const pick = (a: ShellApp) => { setMenu(null); showInOther(item.id, { app: a.id, view: firstView(a) }); };
  const go = () => { if (app) openView({ appId: app.id, viewId: other.view, params: other.params, context }); };
  return (
    <section class="ow" aria-label={app ? `${app.manifest.name} in ${name}` : name}>
      {app && !isHere(context) && (
        <div class="ow-bar">
          <WorkspaceMosaic seed={context.workspace} />
          <span class="ow-name" title={place?.full ?? name}>{name}</span>
          <button type="button" class="ow-app" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${app.manifest.name}. Show another app of ${name}`}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 4 }); }}>
            <span class="ow-app-t">{app.manifest.name}</span><Icon name="down" size={10} />
          </button>
          <span class="grow" />
          <Button size="sm" kind="ghost" onClick={go} title={`Switch this window to ${name}`}>{place?.kind === "project" ? "Go to project" : "Go to workspace"}</Button>
        </div>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`Apps in ${name}`}>
          {apps.map((a) => <MenuItem key={a.id} check={a.id === other.app} onClick={() => pick(a)}>{a.manifest.name}</MenuItem>)}
        </Popover>
      )}
      <div class="ow-body">
        {inner ? <FrameSlot item={inner} />
          : inv.state === "loading" ? <div class="ow-wait"><Spinner size={16} /></div>
          : inv.state === "failed" ? <div class="ow-pick"><ErrorNote error={`Mini could not read the apps in ${name}.`} /><Button size="sm" onClick={() => void loadOtherApps(context)}>Try again</Button></div>
          : apps.length ? (
            <div class="ow-pick">
              <h2>{other.app ? `That app is not in ${name}` : `Open from ${name}`}</h2>
              {apps.map((a) => <ListRow key={a.id} lead={<AppIcon src={api.iconUrl(a.id)} size={18} />} title={a.manifest.name} onClick={() => pick(a)} />)}
            </div>
          ) : <Empty icon="grid" title={`No apps in ${name} yet`} sub={`Go to that ${place?.kind ?? "workspace"} to add some.`} />}
      </div>
    </section>
  );
}
