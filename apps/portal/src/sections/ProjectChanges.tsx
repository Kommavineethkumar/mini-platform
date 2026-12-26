// "What changed" on a project's Home: who did what lately in any app, and the thing itself in one press. What counts as a change
// is ../projectChanges.ts; nothing here writes, and the section is not there while there is nothing to tell.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LinkButton, Section, ago, useMakesRoom } from "@mini/kit";
import { appsAt, isForbidden, mini } from "../host";
import { appAt, appsIn, openItem, type AppHere } from "../itemDiscussions";
import { useResource } from "../kitx";
import { PackageIcon } from "../PackageIcon";
import * as api from "../portal";
import { CHANGE_LIMIT, FEED_PAGE, projectChanges, readFeed, type Change } from "../projectChanges";
import { boardContext, type ProjectRow } from "../projects";
import { useSession } from "../session";
import type { OrgTask, SnapshotMeta } from "../types";
import { bare } from "../util";
import { openBoard } from "./Projects";
import { NotChecked } from "./TeamItems";

/** The room says nothing when it changes, so what is older than this is read again when the page is next looked at. */
const STALE_MS = 60_000;

interface Props { row: ProjectRow; tasks: OrgTask[] | undefined; shared: readonly SnapshotMeta[] | null | undefined; onTab: (tab: "updates" | "milestones") => void }

export function ProjectChanges(p: Props) {
  const s = useSession();
  if (p.row.kind !== "project" || !p.row.projectId) return null;
  return <ChangeList key={JSON.stringify([s.account, s.me.user.id, s.org.id, p.row.projectId])} {...p} projectId={bare(p.row.projectId)} />;
}

function ChangeList({ row, tasks, shared, onTab, projectId }: Props & { projectId: string }) {
  const s = useSession(), org = bare(s.org.id);
  const [all, setAll] = useState(false);
  // The older ones come in under those that are there.
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${CHANGE_LIMIT + 1})`);
  const res = useResource(async () => {
    // A Portal without one of these, or a list that is not this person's to read, has nothing to add; that is no failure.
    const quiet = async <T,>(read: Promise<T>): Promise<T | null> => { try { return await api.orMissing(read); } catch (e) { if (isForbidden(e)) return null; throw e; } };
    const [room, feed, apps] = await Promise.allSettled([
      quiet(api.changedInScope(s.account, org, { kind: "project", id: projectId })),
      readFeed((since) => quiet(api.changeFeed(s.account, org, since, FEED_PAGE))),
      (async () => appsIn(await appsAt(boardContext(s.account, s.org.id, row.workspaceId, row.projectId))))(),
    ]);
    return {
      room: room.status === "fulfilled" ? room.value : null, events: feed.status === "fulfilled" ? feed.value : [],
      apps: apps.status === "fulfilled" ? apps.value : null, failed: room.status === "rejected" || feed.status === "rejected",
    };
  }, [s.account, org, projectId], false, ["tasks"]);
  const readAt = useRef(0);
  readAt.current = res.loadedAt ?? 0;
  useEffect(() => {
    try { return mini.onActive?.((active) => { if (active && readAt.current && Date.now() - readAt.current >= STALE_MS) void res.reload(); }); }
    catch { return; /* outside the shell nothing says so */ }
  }, []);

  const now = Date.now(), read = res.data;
  const changes = useMemo(() => (read ? projectChanges({
    room: read.room, events: read.events, tasks: tasks ?? [], shared: shared ?? [], projectId, me: s.me.user.id, nameOf: s.nameOf, now: Date.now(),
  }) : []), [read, tasks, shared, projectId, s.me.user.id, s.nameOf]);
  if (!read || (!changes.length && !read.failed)) return null;

  const open = (c: Change) => {
    const o = c.opens;
    if (o.to === "item") openItem(s, { appId: c.app, key: o.key, place: { kind: "project", id: projectId, workspaceId: bare(row.workspaceId) } });
    else if (o.to === "tab") onTab(o.tab);
    else if (o.to === "shared") s.go("shared", { tab: "snapshots", snapshot: o.id });
    else openBoard(s, { workspaceId: row.workspaceId, projectId: row.projectId, ...(o.to === "task" ? { task: o.id } : {}) });
  };
  return (
    <Section title="What changed">
      {changes.length > 0 && <div>
        <ul ref={list} class="portal-list" aria-label={`What changed in ${row.name}`}>
          {(all ? changes : changes.slice(0, CHANGE_LIMIT)).map((c) => <ChangeRow key={c.id} c={c} apps={read.apps} now={now} onOpen={open} />)}
        </ul>
        {changes.length > CHANGE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${changes.length})`}</LinkButton></div>}
        {notHere(all ? changes : changes.slice(0, CHANGE_LIMIT), read.apps).map((words) => <p key={words} class="muted portal-showmore" style={{ margin: 0, fontSize: "var(--fs-meta)" }}>{words}</p>)}
      </div>}
      {read.failed && <NotChecked words={changes.length ? "Some of this could not be checked." : "This could not be checked."} checking={res.loading} onRetry={() => void res.reload()} />}
    </Section>
  );
}

/** Why some of the rows do not open, once for each app: said on every row, it was longer than what changed. */
function notHere(changes: readonly Change[], apps: ReadonlyMap<string, AppHere> | null): string[] {
  const ids = new Set(changes.filter((c) => c.opens.to !== "tab" && c.opens.to !== "shared").map((c) => c.app));
  return [...ids].flatMap((id) => { const { off } = appAt(id, apps, "project"); return off ? [`${off}, so what changed in it does not open from here.`] : []; });
}

function ChangeRow({ c, apps, now, onOpen }: { c: Change; apps: ReadonlyMap<string, AppHere> | null; now: number; onOpen: (c: Change) => void }) {
  const at = appAt(c.app, apps, "project"), app = at.app;
  // What the Portal shows itself opens here, whatever the project's apps are.
  const off = c.opens.to === "tab" || c.opens.to === "shared" ? null : at.off;
  const line = [c.words, app].join(" · "), when = ago(c.at, now);
  const body = <>
    <PackageIcon id={c.app} name={app} size={26} />
    <span class="pt-team-main"><span class="ell" title={c.title}>{c.title}</span><span class="muted ell" title={line}>{line}</span></span>
    <span class="pt-team-end"><span class="muted num">{when}</span></span>
  </>;
  return (
    <li class="portal-row">
      {off ? <div class="portal-rowbtn pt-team-off">{body}</div>
        : <button type="button" class="portal-rowbtn" aria-label={`${c.title}. ${line}. ${when}`} onClick={() => onOpen(c)}>{body}</button>}
    </li>
  );
}
