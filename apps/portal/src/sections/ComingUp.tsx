// "Coming up" on a project's Home and on a workspace's: the next dates and meetings of that place, each opened in one press.
// What counts is ../comingUp.ts; nothing here writes, and the section is not there while there is nothing ahead.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LinkButton, Section, Tile } from "@mini/kit";
import { COMING_LIMIT, EVENTS_LIST, POINTS_SHOWN, SCHEDULE, comingUp, eventsAsked, eventsIn, knowsPlace, pointsOf, whenWords, type Coming, type DatedProject } from "../comingUp";
import { SCHEDULE_ROOM } from "../../../schedule/src/model";
import { TALK_ROOM } from "../../../schedule/src/talk";
import { appsAt, mini } from "../host";
import { appsIn, type Place } from "../itemDiscussions";
import { toast, useResource } from "../kitx";
import { useOnScreen } from "../onScreen";
import * as api from "../portal";
import { boardContext, isClosed, type ProjectRow } from "../projects";
import { useSession, type Session } from "../session";
import { projectRoom, quietly } from "../teamRoom";
import type { Milestone, OrgTask } from "../types";
import { bare } from "../util";
import { projectMilestones } from "./HowItStands";
import { openBoard } from "./Projects";
import { NotChecked } from "./TeamItems";
import "./projectHome.css";

/** What is older than this is read again when the page is next looked at. */
const STALE_MS = 5 * 60_000;
/** One set for every render, so that nothing is worked out again for it. */
const NOTHING_SAID: ReadonlySet<string> = new Set();

const contextOf = (s: Pick<Session, "account" | "org">, p: Place) =>
  p.kind === "project" ? boardContext(s.account, s.org.id, p.workspaceId, p.id) : boardContext(s.account, s.org.id, p.id);

/** The events of the team's Schedule in this place. Nothing without Schedule there, or where a rule of the person's or their organisation's keeps them. */
async function readEvents(s: Session, place: Place, today: string): Promise<Coming[]> {
  if (!knowsPlace(s.org.workspaces, place)) return [];
  const context = contextOf(s, place);
  if (!appsIn(await appsAt(context))?.get(SCHEDULE)?.on) return [];
  const r = await mini.invoke(EVENTS_LIST, eventsAsked(today), { context });
  if (r.status !== "ok") return [];
  const events = eventsIn(r.output, today, Date.now());
  if (!events) throw new Error("Schedule could not be read.");
  return events;
}

/** A Portal without milestones, or a place that is not this person's to read, has nothing to add; that is no failure. */
const readMilestones = (s: Session, place: Place): Promise<Milestone[] | null> => (place.kind === "project" ? projectMilestones(s.account, place.id) : quietly(api.workspaceMilestones(place.id)));

export interface ComingRead { rows: readonly Coming[]; failed: boolean; loading: boolean; again: () => void; /** Put where the list goes until it has been on screen. */ near: ((node: HTMLElement | null) => void) | null }

/** Read once when its place on the page is nearly on screen, and again when the page is come back to later. Never on a timer. */
export function useComingUp(place: Place, projects: readonly DatedProject[], today: string, said = NOTHING_SAID, tasks?: readonly OrgTask[]): ComingRead {
  const s = useSession();
  const [near, seen] = useOnScreen();
  const res = useResource(async () => {
    const [milestones, events] = await Promise.allSettled([readMilestones(s, place), readEvents(s, place, today)]);
    return {
      milestones: milestones.status === "fulfilled" ? milestones.value : null, events: events.status === "fulfilled" ? events.value : null,
      failed: milestones.status === "rejected" || events.status === "rejected",
    };
  }, [s.account, s.org.id, place.kind, place.id], !seen, []);
  const readAt = useRef(0);
  readAt.current = res.loadedAt ?? 0;
  useEffect(() => {
    try { return mini.onActive?.((active) => { if (active && readAt.current && Date.now() - readAt.current >= STALE_MS) void res.reload(); }); }
    catch { return; /* outside the shell nothing says so */ }
  }, []);
  const read = res.data;
  const rows = useMemo(() => (read ? comingUp({ place, projects, milestones: read.milestones, events: read.events, tasks, said, today }) : []),
    [read, place.kind, place.id, projects, tasks, said, today]);
  return { rows, failed: !!read?.failed, loading: res.loading, again: () => void res.reload(), near: seen ? null : near };
}

/** What the next meeting of a project is to talk about, read once there is one. It is an extra: where it cannot be read, the meeting stands without it. */
function usePoints(place: Place, rows: readonly Coming[]): { key: string; points: readonly string[] } | null {
  const s = useSession(), next = place.kind === "project" ? rows.find((r) => r.opens.to === "event" && r.timed) : undefined;
  const at = next?.opens.to === "event" ? next.opens : null;
  const res = useResource(async () => {
    if (!next || !at) return null;
    const [events, talk] = await Promise.all([projectRoom(s, place.id, SCHEDULE, SCHEDULE_ROOM), projectRoom(s, place.id, SCHEDULE, TALK_ROOM)]);
    return { key: next.key, points: pointsOf(events, talk, at) };
  }, [s.account, s.org.id, place.id, next?.key, at?.day], !next, []);
  return res.data && res.data.key === next?.key && res.data.points.length ? res.data : null;
}

export function ComingUp({ coming, place, name, onTarget }: { coming: ComingRead; place: Place; name: string; onTarget: (project: string) => void }) {
  const s = useSession();
  const [all, setAll] = useState(false);
  const { rows, failed, near } = coming, now = Date.now(), points = usePoints(place, rows);
  if (near) return <div class="pt-team-near" aria-hidden="true"><i ref={near} /></div>;
  if (!rows.length && !failed) return null;
  const open = ({ opens: o }: Coming) => {
    if (o.to === "target") onTarget(o.project);
    else if (o.to === "task") void openBoard(s, { workspaceId: place.kind === "project" ? place.workspaceId : place.id, projectId: place.kind === "project" ? place.id : null, task: o.id });
    // `at` makes it a new visit, also when a link to that same milestone led here before.
    else if (o.to === "milestone") s.go("projects", { project: o.project, milestone: o.id, at: String(Date.now()) });
    else try { mini.ui.openView({ app: SCHEDULE, view: "main", params: { eventId: o.id, day: o.day }, context: contextOf(s, place) }); }
    catch { toast("Schedule could not be opened. Check that it is installed for this workspace.", "error"); }
  };
  return (
    <Section title="Coming up">
      {rows.length > 0 && <div>
        <ul class="portal-list" aria-label={`Coming up in ${name}`}>{(all ? rows : rows.slice(0, COMING_LIMIT)).map((c) => <ComingRow key={c.key} c={c} now={now} points={points?.key === c.key ? points.points : NO_POINTS} onOpen={open} />)}</ul>
        {rows.length > COMING_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>}
      {failed && <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={coming.loading} onRetry={coming.again} />}
    </Section>
  );
}

const NO_POINTS: readonly string[] = [];
const ICON = { event: "cal", task: "check", milestone: "flag", target: "flag" } as const;
const WHERE = { event: "Open in Schedule", task: "Open on the board", milestone: "Open the milestone", target: "Open the project" } as const;

function ComingRow({ c, now, points, onOpen }: { c: Coming; now: number; points: readonly string[]; onOpen: (c: Coming) => void }) {
  const when = whenWords(c, now), where = WHERE[c.opens.to], more = points.length - POINTS_SHOWN;
  return (
    <li class={`portal-row${points.length ? " pt-coming-next" : ""}`}>
      <button type="button" class="portal-rowbtn" aria-label={`${[c.title, c.line, when].filter(Boolean).join(". ")}. ${where}`} onClick={() => onOpen(c)}>
        <Tile icon={ICON[c.opens.to]} size={26} />
        <span class="pt-team-main"><span class="ell" title={c.title}>{c.title}</span>{c.line && <span class="muted ell" title={c.line}>{c.line}</span>}</span>
        <span class="pt-team-end"><span class="muted num">{when}</span></span>
      </button>
      {points.length > 0 && <ul class="pt-coming-points" aria-label={`To talk about in ${c.title}`}>
        {points.slice(0, POINTS_SHOWN).map((p, i) => <li key={i}>{p}</li>)}
        {more > 0 && <li class="muted">{more} more in the meeting</li>}
      </ul>}
    </li>
  );
}

interface OfOne { row: ProjectRow; today: string; /** Its tasks, without those the page lists already. */ tasks?: readonly OrgTask[] | undefined; onTarget: () => void }
/** On a project's Home. */
export function ProjectComingUp({ row, today, tasks, onTarget }: OfOne) {
  const s = useSession();
  if (!row.projectId || isClosed(row)) return null;
  return <OfProject key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.workspaceId, row.projectId])} row={row} today={today} tasks={tasks} onTarget={onTarget} />;
}
function OfProject({ row, today, tasks, onTarget }: OfOne) {
  const place: Place = { kind: "project", id: bare(row.projectId), workspaceId: bare(row.workspaceId) };
  const projects = useMemo(() => [row], [row]);
  return <ComingUp coming={useComingUp(place, projects, today, undefined, tasks)} place={place} name={row.name} onTarget={onTarget} />;
}
