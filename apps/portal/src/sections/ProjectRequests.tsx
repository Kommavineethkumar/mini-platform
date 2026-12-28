// "Requests waiting" on a project's Home (../projectRequests.ts): each opens its task on the board, where somebody takes it. The
// section is there only while a request waits.
import { useState } from "preact/hooks";
import { LinkButton, Section, Tile } from "@mini/kit";
import { List } from "../moves";
import { BOARD_APP, REQUESTS_LIMIT, REQUESTS_ROOM, anyFree, columnsIn, requestRows, requestsIn } from "../projectRequests";
import { isClosed, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { projectBoardRaw, projectRoom, useLook } from "../teamRoom";
import type { OrgTask } from "../types";
import { bare } from "../util";
import { NotChecked } from "./TeamItems";

interface Props { row: ProjectRow; tasks: OrgTask[] | undefined; onOpen: (t: OrgTask) => void }
export function ProjectRequests(p: Props) {
  const s = useSession();
  // A project with no open task has no request that waits.
  if (!p.row.projectId || isClosed(p.row) || !p.tasks?.some((t) => !t.done)) return null;
  return <Waiting key={JSON.stringify([s.account, s.me.user.id, s.org.id, p.row.projectId])} {...p} project={bare(p.row.projectId)} />;
}

function Waiting({ row, tasks, onOpen, project }: Props & { project: string }) {
  const s = useSession(), [all, setAll] = useState(false);
  const look = useLook(() => projectRoom(s, project, BOARD_APP, REQUESTS_ROOM).then(requestsIn), [s.account, s.org.id, project]);
  const wanted = !!look.data && anyFree(look.data, tasks ?? [], project);
  return <>
    {look.near && <div class="pt-team-near" aria-hidden="true"><i ref={look.near} /></div>}
    {look.failed && !look.data && <Section title="Requests waiting"><NotChecked words="This could not be checked." checking={look.loading} onRetry={look.again} /></Section>}
    {wanted && look.data && <Rows row={row} tasks={tasks ?? []} project={project} requests={look.data} all={all} onAll={() => setAll(!all)} onOpen={onOpen} />}
  </>;
}

function Rows({ row, tasks, project, requests, all, onAll, onOpen }: { row: ProjectRow; tasks: OrgTask[]; project: string; requests: ReturnType<typeof requestsIn>; all: boolean; onAll: () => void; onOpen: (t: OrgTask) => void }) {
  const s = useSession();
  const board = useLook(() => projectBoardRaw(s, project).then(columnsIn), [s.account, project]);
  if (board.near) return <div class="pt-team-near" aria-hidden="true"><i ref={board.near} /></div>;
  if (!board.data) return board.failed ? <Section title="Requests waiting"><NotChecked words="This could not be checked." checking={board.loading} onRetry={board.again} /></Section> : null;
  const rows = requestRows(requests, tasks, board.data, project, Date.now());
  if (!rows.length) return null;
  return (
    <Section title="Requests waiting" sub={String(rows.length)}>
      <div>
        <List class="portal-list" aria-label={`Requests waiting in ${row.name}`}>
          {(all ? rows : rows.slice(0, REQUESTS_LIMIT)).map((r) => (
            <li key={r.task.id} class="portal-row">
              <button type="button" class="portal-rowbtn" onClick={() => onOpen(r.task)} aria-label={`${r.title}. ${r.line}. Waiting ${r.waited}. Open on the board`}>
                <Tile icon="mail" size={26} />
                <span class="pt-team-main"><span class="ell" title={r.title}>{r.title}</span><span class="muted ell" title={r.line}>{r.line}</span></span>
                <span class="pt-team-end"><span class="muted num">{r.waited}</span></span>
              </button>
            </li>
          ))}
        </List>
        {rows.length > REQUESTS_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={onAll}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>
    </Section>
  );
}
