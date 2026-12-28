// "People" on a project's Home (../projectPeople.ts). A row opens that person; a guest is told nothing more of others, so for a guest
// the rows only say who is here. Who is on the project is changed in Overview.
import { useState } from "preact/hooks";
import { Avatar, LinkButton, Section } from "@mini/kit";
import { CORE_APP } from "@mini/types/coreRoom";
import * as api from "../portal";
import { PEOPLE_LIMIT, peopleRows, peopleSub, topicsIn, type PersonRow } from "../projectPeople";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import { projectRoom, quietly, useLook } from "../teamRoom";
import { useStatuses } from "../useStatuses";
import { useTimeAway } from "../useTimeAway";
import { bare } from "../util";
import { NotChecked } from "./TeamItems";
import "./projectHome.css";

export function ProjectPeople({ row }: { row: ProjectRow }) {
  const s = useSession();
  if (!row.projectId) return null;
  return <PeopleHere key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.projectId])} row={row} project={bare(row.projectId)} />;
}

function PeopleHere({ row, project }: { row: ProjectRow; project: string }) {
  const s = useSession(), guest = s.role === "guest";
  const [all, setAll] = useState(false);
  const look = useLook(async () => {
    const [members, asks] = await Promise.allSettled([quietly(api.scopeMembers("project", project)), projectRoom(s, project, CORE_APP, "starters")]);
    return {
      members: members.status === "fulfilled" ? members.value : null, topics: asks.status === "fulfilled" ? topicsIn(asks.value) : [],
      failed: members.status === "rejected" || asks.status === "rejected",
    };
  }, [s.account, s.org.id, project]);
  const read = look.data, on = !look.near;
  const away = useTimeAway(s, on), ids = [row.leadUserId ?? "", ...(read?.members ?? []).map((m) => m.userId), ...(read?.topics ?? []).map((t) => t.who.id)];
  const { said } = useStatuses(s, ids, on);
  if (look.near) return <div class="pt-team-near" aria-hidden="true"><i ref={look.near} /></div>;
  if (!read) return null;
  const rows = peopleRows({
    members: read.members, lead: row.leadUserId ? { id: row.leadUserId, name: row.leadName ?? "" } : null, topics: read.topics, said, away: away.data?.away ?? [],
    people: s.people, me: s.me.user.id, workspace: row.workspaceId, now: away.now,
  });
  if (!rows.length && !read.failed) return null;
  // `at` makes it a new visit, also when the last one led to the same person.
  const open = (id: string) => s.go("people", { person: id, at: String(Date.now()) });
  return (
    <Section title="People" sub={rows.length > 0 ? peopleSub(rows) : undefined}>
      {rows.length > 0 && <div>
        <ul class="portal-list" aria-label={`People in ${row.name}`}>{(all ? rows : rows.slice(0, PEOPLE_LIMIT)).map((r) => <Person key={r.id} r={r} onOpen={guest ? undefined : () => open(r.id)} />)}</ul>
        {rows.length > PEOPLE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>}
      {read.failed && <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={look.loading} onRetry={look.again} />}
    </Section>
  );
}

function Person({ r, onOpen }: { r: PersonRow; onOpen: (() => void) | undefined }) {
  const name = r.me ? `${r.name} (you)` : r.name;
  const body = <>
    <Avatar name={r.name} size={26} />
    <span class="pt-people-main">
      <span class="ell" title={name}>{name}</span>
      {r.about && <span class="muted ell" title={r.about}>{r.about}</span>}
      {r.now && <span class={r.away ? "pt-people-away" : "muted"}>{r.now}</span>}
    </span>
  </>;
  return (
    <li class="portal-row">
      {onOpen ? <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${[name, r.about, r.now.replace(/\.$/, "")].filter(Boolean).join(". ")}. Open their page`}>{body}</button>
        : <div class="portal-rowbtn pt-team-off">{body}</div>}
    </li>
  );
}
