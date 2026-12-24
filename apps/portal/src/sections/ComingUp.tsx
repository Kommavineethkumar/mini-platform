// "Coming up" on a project's Home and on a workspace's: the next dates and meetings of that place, each opened in one press.
// What counts is ../comingUp.ts; nothing here writes, and the section is not there while there is nothing ahead.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LinkButton, Section, Tile } from "@mini/kit";
import { COMING_LIMIT, EVENTS_LIST, SCHEDULE, comingUp, eventsAsked, eventsIn, knowsPlace, whenWords, type Coming, type DatedProject } from "../comingUp";
import { appsAt, isForbidden, mini } from "../host";
import { appsIn, type Place } from "../itemDiscussions";
import { toast, useResource } from "../kitx";
import { useOnScreen } from "../onScreen";
import * as api from "../portal";
import { boardContext, isClosed, type ProjectRow } from "../projects";
import { useSession, type Session } from "../session";
import type { Milestone } from "../types";
import { bare } from "../util";
import { NotChecked } from "./TeamItems";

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

async function readMilestones(place: Place): Promise<Milestone[] | null> {
  // A Portal without milestones, or a place that is not this person's to read, has nothing to add; that is no failure.
  try { return await api.orMissing(place.kind === "project" ? api.milestones(place.id) : api.workspaceMilestones(place.id)); }
  catch (e) { if (isForbidden(e)) return null; throw e; }
}

export interface ComingRead { rows: readonly Coming[]; failed: boolean; loading: boolean; again: () => void; /** Put where the list goes until it has been on screen. */ near: ((node: HTMLElement | null) => void) | null }

/** Read once when its place on the page is nearly on screen, and again when the page is come back to later. Never on a timer. */
export function useComingUp(place: Place, projects: readonly DatedProject[], today: string, said = NOTHING_SAID): ComingRead {
  const s = useSession();
  const [near, seen] = useOnScreen();
  const res = useResource(async () => {
    const [milestones, events] = await Promise.allSettled([readMilestones(place), readEvents(s, place, today)]);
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
  const rows = useMemo(() => (read ? comingUp({ place, projects, milestones: read.milestones, events: read.events, said, today }) : []),
    [read, place.kind, place.id, projects, said, today]);
  return { rows, failed: !!read?.failed, loading: res.loading, again: () => void res.reload(), near: seen ? null : near };
}

export function ComingUp({ coming, place, name, onTarget }: { coming: ComingRead; place: Place; name: string; onTarget: (project: string) => void }) {
  const s = useSession();
  const [all, setAll] = useState(false);
  const { rows, failed, near } = coming, now = Date.now();
  if (near) return <div class="pt-team-near" aria-hidden="true"><i ref={near} /></div>;
  if (!rows.length && !failed) return null;
  const open = ({ opens: o }: Coming) => {
    if (o.to === "target") onTarget(o.project);
    // `at` makes it a new visit, also when a link to that same milestone led here before.
    else if (o.to === "milestone") s.go("projects", { project: o.project, milestone: o.id, at: String(Date.now()) });
    else try { mini.ui.openView({ app: SCHEDULE, view: "main", params: { eventId: o.id, day: o.day }, context: contextOf(s, place) }); }
    catch { toast("Schedule could not be opened. Check that it is installed for this workspace.", "error"); }
  };
  return (
    <Section title="Coming up">
      {rows.length > 0 && <div>
        <ul class="portal-list" aria-label={`Coming up in ${name}`}>{(all ? rows : rows.slice(0, COMING_LIMIT)).map((c) => <ComingRow key={c.key} c={c} now={now} onOpen={open} />)}</ul>
        {rows.length > COMING_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>}
      {failed && <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={coming.loading} onRetry={coming.again} />}
    </Section>
  );
}

function ComingRow({ c, now, onOpen }: { c: Coming; now: number; onOpen: (c: Coming) => void }) {
  const when = whenWords(c, now), where = c.opens.to === "event" ? "Open in Schedule" : c.opens.to === "milestone" ? "Open the milestone" : "Open the project";
  return (
    <li class="portal-row">
      <button type="button" class="portal-rowbtn" aria-label={`${[c.title, c.line, when].filter(Boolean).join(". ")}. ${where}`} onClick={() => onOpen(c)}>
        <Tile icon={c.opens.to === "event" ? "cal" : "flag"} size={26} />
        <span class="pt-team-main"><span class="ell" title={c.title}>{c.title}</span>{c.line && <span class="muted ell" title={c.line}>{c.line}</span>}</span>
        <span class="pt-team-end"><span class="muted num">{when}</span></span>
      </button>
    </li>
  );
}

/** On a project's Home. */
export function ProjectComingUp({ row, today, onTarget }: { row: ProjectRow; today: string; onTarget: () => void }) {
  const s = useSession();
  if (!row.projectId || isClosed(row)) return null;
  return <OfProject key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.workspaceId, row.projectId])} row={row} today={today} onTarget={onTarget} />;
}
function OfProject({ row, today, onTarget }: { row: ProjectRow; today: string; onTarget: () => void }) {
  const place: Place = { kind: "project", id: bare(row.projectId), workspaceId: bare(row.workspaceId) };
  const projects = useMemo(() => [row], [row]);
  return <ComingUp coming={useComingUp(place, projects, today)} place={place} name={row.name} onTarget={onTarget} />;
}
