// "Decided" on a project's Home (../projectDecided.ts): what was settled lately, who wrote it down and when, each opened where it was
// decided. A place that did not answer is named by one line under the rest, and the section is not there while there is nothing.
import { useState } from "preact/hooks";
import { LinkButton, Section, Tile, ago } from "@mini/kit";
import { CORE_APP } from "@mini/types/coreRoom";
import { SCHEDULE_APP, SCHEDULE_ROOM, TALK_ROOM, type Opens } from "../../../schedule/src/decidedHere";
import { mini } from "../host";
import { appAt, openItem, type Place } from "../itemDiscussions";
import { toast } from "../kitx";
import { PackageIcon } from "../PackageIcon";
import { DECIDED_DAYS, DECIDED_LIMIT, boardDecides, decidedRows, type DecidedRow } from "../projectDecided";
import { boardContext, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { projectBoardRaw, projectRoom, useLook } from "../teamRoom";
import type { OrgTask } from "../types";
import { bare } from "../util";
import { openBoard } from "./Projects";
import { NotChecked, useAppsHere } from "./TeamItems";

export function ProjectDecided({ row, tasks }: { row: ProjectRow; tasks: OrgTask[] | undefined }) {
  const s = useSession();
  if (!row.projectId) return null;
  return <Decided key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.projectId])} row={row} tasks={tasks} project={bare(row.projectId)} />;
}

function Decided({ row, tasks, project }: { row: ProjectRow; tasks: OrgTask[] | undefined; project: string }) {
  const s = useSession(), place: Place = { kind: "project", id: project, workspaceId: bare(row.workspaceId) }, onBoard = boardDecides(tasks);
  const [all, setAll] = useState(false);
  const here = useAppsHere(place);
  const look = useLook(async () => {
    const [events, talk, asked, items, board] = await Promise.allSettled([
      projectRoom(s, project, SCHEDULE_APP, SCHEDULE_ROOM), projectRoom(s, project, SCHEDULE_APP, TALK_ROOM), projectRoom(s, project, CORE_APP, "asked"), projectRoom(s, project, CORE_APP, "items"),
      onBoard ? projectBoardRaw(s, project) : Promise.resolve(null),
    ]);
    const got = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
    return { events: got(events), talk: got(talk), asked: got(asked), items: got(items), board: got(board), failed: [events, talk, asked, items, board].some((r) => r.status === "rejected") };
  }, [s.account, s.org.id, project, onBoard]);
  if (look.near) return <div class="pt-team-near" aria-hidden="true"><i ref={look.near} /></div>;
  if (!look.data) return null;
  const now = Date.now(), rows = decidedRows({ ...look.data, names: new Map(s.people.flatMap((p) => (p.name ? [[bare(p.userId), p.name] as const] : []))), now }, tasks);
  if (!rows.length && !look.data.failed) return null;
  const context = boardContext(s.account, s.org.id, row.workspaceId, project);
  const open = (o: Opens) => {
    if (o.by === "item") openItem(s, { appId: o.app, key: o.key, place });
    // The board has its own words for a place where it is off.
    else if (o.by === "view" && o.params.task) void openBoard(s, { workspaceId: row.workspaceId, projectId: project, task: o.params.task });
    else try { mini.ui.openView(o.by === "poll" ? { app: "core", view: "settings", params: { section: "polls", at: o.key }, context } : { app: o.app, view: o.view, params: o.params, context }); }
    catch { toast("That could not be opened. Try again.", "error"); }
  };
  return (
    <Section title="Decided" sub={rows.length > 0 ? `Last ${DECIDED_DAYS} days` : undefined}>
      {rows.length > 0 && <div>
        <ul class="portal-list" aria-label={`Decided in ${row.name}`}>
          {(all ? rows : rows.slice(0, DECIDED_LIMIT)).map((r) => <Row key={r.id} r={r} now={now} off={r.thing.opens.by === "poll" ? null : appAt(r.thing.opens.app, here?.apps, "project").off} onOpen={() => open(r.thing.opens)} />)}
        </ul>
        {rows.length > DECIDED_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>}
      {look.data.failed && <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={look.loading} onRetry={look.again} />}
    </Section>
  );
}

function Row({ r, now, off, onOpen }: { r: DecidedRow; now: number; off: string | null; onOpen: () => void }) {
  const o = r.thing.opens, when = ago(r.at, now), line = off ? `${r.line} · ${off}` : r.line;
  const body = <>
    {o.by === "poll" ? <Tile icon="chat" size={26} /> : <PackageIcon id={o.app} name={o.app} size={26} />}
    <span class="pt-team-main"><span class="ell" title={r.text}>{r.text}</span><span class="muted ell" title={line}>{line}</span></span>
    <span class="pt-team-end"><span class="muted num">{when}</span></span>
  </>;
  return (
    <li class="portal-row">
      {off ? <div class="portal-rowbtn pt-team-off">{body}</div>
        : <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${r.text}. ${r.line}. ${when}. Open where it was decided`}>{body}</button>}
    </li>
  );
}
