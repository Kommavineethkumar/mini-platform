// The project's reviews on the start screen (Labs: the Reader's `labsReviewMarks`; docs/design/review-looks.md): what waits for me
// first, and in a few words how many have looked. The room is opened only when the project has reviews.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, LinkButton, useMakesRoom } from "@mini/kit";
import { mini, type CollabScope } from "@mini/sdk";
import type { ReviewClient, ReviewRef } from "../review";
import { inOrder, readLooks, type ReviewFacts, shortWords, waitsFor } from "./model";
import { useLooksRoom, useLooksScope, useManagers, useToday } from "./useLooks";

const FEW = 5;
type Row = Awaited<ReturnType<ReviewClient["list"]>>["reviews"][number];
const usable = (r: Row): boolean => !!r && typeof r.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(r.id) && typeof r.title === "string" && Number.isSafeInteger(r.latestRevision) && r.latestRevision > 0;

export function ReviewsHere(p: { client: ReviewClient; onOpen(ref: ReviewRef): void }) {
  const { account, org, workspace, project } = mini.context ?? {};
  const scope = useLooksScope(project ?? undefined);
  return scope && project ? <InProject key={scope.key} {...p} scope={scope} project={project} org={org ?? undefined} workspace={workspace?.slice((account?.length ?? 0) + 1)} /> : null;
}

function InProject(p: { scope: CollabScope; client: ReviewClient; onOpen(ref: ReviewRef): void; project: string; workspace?: string; org?: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [all, setAll] = useState(false);
  const today = useToday(), box = useRef<HTMLUListElement>(null);
  useMakesRoom(box, all ? "all" : "", `:scope > :nth-child(n + ${FEW + 1})`);
  const latest = useRef(p.client);
  latest.current = p.client;
  useEffect(() => {
    let live = true, asked = 0;
    // A list that does not come leaves what is there: nobody asked for it, so there is nothing to report.
    const read = () => { asked = Date.now(); void latest.current.list(p.project).then((r) => { if (live && Array.isArray(r?.reviews)) setRows(r.reviews.filter(usable)); }, () => {}); };
    read();
    const offs = [mini.on("visibility", (v: boolean) => { if (v && Date.now() - asked > 30_000) read(); }), mini.on("hello", read)];
    return () => { live = false; for (const off of offs) off(); };
  }, [p.project]);
  const room = useLooksRoom(p.scope, rows.length > 0);
  const facts = (r: Row): ReviewFacts => ({ id: r.id, latest: r.latestRevision, sharers: new Set(r.createdBy?.id ? [r.createdBy.id] : []) });
  const entries = room?.entries ?? [];
  const unsure = rows.some((r) => readLooks(entries, facts(r)).unsure.length > 0);
  const managers = useManagers(p.client, { project: p.project, workspace: p.workspace, org: p.org }, unsure);
  if (!rows.length || !room) return null;
  const me = room.me.id;
  const list = inOrder(rows.map((r) => ({ r, round: readLooks(entries, facts(r), managers).round })), me);
  const waiting = list.filter((x) => waitsFor(x.round, me)).length;
  const shown = all ? list : list.slice(0, FEW);
  return (
    <section aria-label="Reviews in this project">
      <h2>Reviews in this project{waiting ? ` (${waiting} ${waiting === 1 ? "waits" : "wait"} for you)` : ""}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={box} role="list" class="recent">
        {shown.map(({ r, round }) => {
          const words = shortWords(round, me, today);
          return (
            <li key={r.id}>
              <button type="button" class="ropen" onClick={() => p.onOpen({ reviewId: r.id, revision: r.latestRevision, page: 1 })}>
                <span class="doc-badge" aria-hidden="true"><Icon name={waitsFor(round, me) ? "eye" : "note"} size={16} /></span>
                <span class="rbody"><span class="rt">{r.title}</span>
                  <span class="rm">{words && <span class="look-short" data-waits={waitsFor(round, me) || undefined}>{words} · </span>}Revision {r.latestRevision}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      {list.length > FEW && <LinkButton size="inline" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</LinkButton>}
      {room.state === "away" && <p class="look-away" role="status">You are offline. Who has looked may have changed.</p>}
    </section>
  );
}
