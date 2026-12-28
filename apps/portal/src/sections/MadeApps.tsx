// "Apps shared here" on a project's Home (../madeApps.ts): each opens where it can be tried, an app that is still being made in Builder
// and a finished one as an app, or in the Library while nobody has added it here.
import { useState } from "preact/hooks";
import { LinkButton, Section, ago } from "@mini/kit";
import { mini } from "../host";
import { appAt, openItem, type Place } from "../itemDiscussions";
import { toast } from "../kitx";
import { BUILDER, MADE_LIMIT, MADE_ROOM, madeApps, type MadeApp } from "../madeApps";
import { PackageIcon } from "../PackageIcon";
import * as api from "../portal";
import { boardContext, isClosed, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { projectRoom, quietly, useLook } from "../teamRoom";
import { bare } from "../util";
import { NotChecked, useAppsHere } from "./TeamItems";

export function MadeApps({ row }: { row: ProjectRow }) {
  const s = useSession();
  if (!row.projectId || isClosed(row)) return null;
  return <Made key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.projectId])} row={row} project={bare(row.projectId)} />;
}

function Made({ row, project }: { row: ProjectRow; project: string }) {
  const s = useSession(), place: Place = { kind: "project", id: project, workspaceId: bare(row.workspaceId) };
  const [all, setAll] = useState(false);
  const here = useAppsHere(place);
  const look = useLook(async () => {
    const [entries, catalog] = await Promise.allSettled([projectRoom(s, project, BUILDER, MADE_ROOM), quietly(api.catalog({ org: bare(s.org.id), workspace: bare(row.workspaceId), project }))]);
    return { entries: entries.status === "fulfilled" ? entries.value : [], catalog: catalog.status === "fulfilled" ? catalog.value : null, failed: entries.status === "rejected" || catalog.status === "rejected" };
  }, [s.account, s.org.id, project]);
  if (look.near) return <div class="pt-team-near" aria-hidden="true"><i ref={look.near} /></div>;
  if (!look.data) return null;
  const rows = madeApps({ ...look.data, project, me: s.me.user.id, listed: new Set((here?.items ?? []).filter((i) => i.app === BUILDER).map((i) => i.key)) });
  // A shelf that did not answer is no news by itself: most projects have none.
  if (!rows.length) return null;
  const builder = appAt(BUILDER, here?.apps, "project"), context = boardContext(s.account, s.org.id, row.workspaceId, project);
  const open = (a: MadeApp) => {
    if (a.opens.to === "builder") { openItem(s, { appId: BUILDER, key: a.opens.key, place }); return; }
    const app = here?.apps.get(a.opens.app);
    try { mini.ui.openView(app?.on ? { app: a.opens.app, view: app.view ?? "main", context } : { app: "core", view: "library", params: { tab: "apps", show: a.opens.app }, context }); }
    catch { toast(`${a.name} could not be opened. Check that it is installed for this workspace.`, "error"); }
  };
  const now = Date.now();
  return (
    <Section title="Apps shared here">
      <div>
        <ul class="portal-list" aria-label={`Apps shared in ${row.name}`}>
          {(all ? rows : rows.slice(0, MADE_LIMIT)).map((a) => {
            const off = a.opens.to === "builder" ? builder.off : null, line = off ?? a.line, when = a.at ? ago(a.at, now) : "";
            const body = <>
              <PackageIcon id={a.opens.to === "builder" ? BUILDER : a.opens.app} name={a.name} size={26} />
              <span class="pt-team-main"><span class="ell" title={a.name}>{a.name}</span><span class="muted ell" title={line}>{line}</span></span>
              {when && <span class="pt-team-end"><span class="muted num">{when}</span></span>}
            </>;
            return (
              <li key={a.id} class="portal-row">
                {off ? <div class="portal-rowbtn pt-team-off">{body}</div>
                  : <button type="button" class="portal-rowbtn" onClick={() => open(a)} aria-label={`${[a.name, line, when].filter(Boolean).join(". ")}. ${a.opens.to === "builder" ? "Try it in Builder" : "Open"}`}>{body}</button>}
              </li>
            );
          })}
        </ul>
        {rows.length > MADE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>
      {look.data.failed && <NotChecked words="Some of this could not be checked." checking={look.loading} onRetry={look.again} />}
    </Section>
  );
}
