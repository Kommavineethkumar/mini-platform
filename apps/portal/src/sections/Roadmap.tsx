// Roadmap view of the Projects section: each project on a calendar by target date, with its milestones by due date,
// coloured by health and always labelled in words. A timeline in wide panes, a dated agenda under 640 px (roadmap.ts).
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Pill } from "@mini/kit";
import * as api from "../portal";
import { LoadingRows, Note, useResource, useWidth } from "../kitx";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_LABEL, type ProjectRow } from "../projects";
import { agenda, buildRoadmap, dayNum, markWords, moveFocus, pctAt, type RoadmapMark, type Tone } from "../roadmap";
import type { Milestone } from "../types";

/** Fill and ink per tone; tokens only. */
const TONE_FILL: Record<Tone, string> = { ok: "var(--ok)", warn: "var(--warn-ink)", danger: "var(--danger)", progress: "var(--progress)", neutral: "var(--muted)" };
const TONE_WASH: Record<Tone, string> = { ok: "var(--ok-wash)", warn: "var(--warn-wash)", danger: "var(--danger-wash)", progress: "var(--progress-wash)", neutral: "var(--fill)" };
const NARROW = 640;

/** Milestones of every project row shown, a few requests at a time. */
async function loadMilestones(rows: ProjectRow[]) {
  const ids = rows.filter((r) => r.kind === "project" && r.projectId).map((r) => r.projectId!);
  const out = new Map<string, Milestone[]>();
  let incomplete = false;
  for (let i = 0; i < ids.length; i += 6) {
    const batch = ids.slice(i, i + 6);
    await Promise.all(batch.map(async (id) => {
      // A project-local missing response cannot tell us whether others have milestones.
      try { out.set(id, await api.milestones(id)); } catch { incomplete = true; }
    }));
  }
  return { milestones: out, incomplete };
}

type OpenRoadmapProject = (key: string, tab?: "overview" | "milestones", milestone?: string) => void;
const openMark = (open: OpenRoadmapProject, m: RoadmapMark) =>
  m.kind === "milestone" ? open(m.key, "milestones", m.id) : open(m.key, "overview");

/** Show a workspace for a shared project title only when every displayed copy has a distinct known place. */
function roadmapPlaces(rows: readonly ProjectRow[]): Map<string, string> {
  const groups = new Map<string, ProjectRow[]>();
  const keyOf = (name: string) => name.trim().toLowerCase();
  for (const row of rows) {
    if (row.kind !== "project") continue;
    const key = keyOf(row.name);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const places = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2 || group.some(row => !row.workspaceId || !row.workspaceName.trim() || keyOf(row.workspaceName) === "workspace")) continue;
    if (new Set(group.map(row => row.workspaceId)).size !== group.length ||
        new Set(group.map(row => keyOf(row.workspaceName))).size !== group.length) continue;
    for (const row of group) places.set(row.key, row.workspaceName.trim());
  }
  return places;
}

const named = (project: string, workspace?: string) => workspace ? `${project} · ${workspace}` : project;
const roadmapWords = (mark: RoadmapMark, today: string, workspace?: string) =>
  markWords(workspace ? { ...mark, project: named(mark.project, workspace) } : mark, today);

export function Roadmap({ rows, today, onOpen }: { rows: ProjectRow[]; today: string; onOpen: OpenRoadmapProject }) {
  const idsKey = rows.filter((r) => r.kind === "project").map((r) => r.key).join("|");
  const res = useResource(() => loadMilestones(rows), [idsKey], false, ["tasks", "tree"]);
  const retryScope = useRef<{ idsKey: string; pending: boolean }>();
  useLayoutEffect(() => {
    retryScope.current = { idsKey, pending: false };
    return () => { retryScope.current = undefined; };
  }, [idsKey]);
  const retry = async () => {
    const visit = retryScope.current;
    if (!visit || visit.idsKey !== idsKey || visit.pending || res.loading) return;
    visit.pending = true;
    try { await res.reload(); } finally { visit.pending = false; }
  };
  const map = useMemo(() => buildRoadmap(rows, res.data?.milestones ?? new Map(), today), [rows, res.data, today]);
  const places = useMemo(() => roadmapPlaces(map.lanes.map(lane => lane.row)), [map]);
  // An absent milestone result is not a confirmed undated project.
  const checkingMilestones = !res.error && (res.loading || res.data === undefined);
  const targetsOnly = checkingMilestones && res.data === undefined && map.lanes.length > 0;
  const confirmedUnplaced = res.loading || res.error ? []
    : map.unplaced.filter(row => row.projectId && res.data?.milestones.has(row.projectId));
  const unplacedPlaces = roadmapPlaces(confirmedUnplaced);
  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < NARROW;

  return (
    <div ref={ref} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>
      {map.lanes.length > 0 && <Legend />}
      {(res.data?.incomplete || res.error) && <Note icon="warn">
        Could not load every project’s milestones. The roadmap may be incomplete.{" "}
        <Button size="sm" disabled={res.loading} onClick={retry}>{res.loading ? "Checking milestones…" : "Retry milestones"}</Button>
      </Note>}
      {targetsOnly && <span class="muted" role="status">Showing project target dates while milestones load.</span>}
      {map.lanes.length === 0 && checkingMilestones ? <LoadingRows rows={4} />
        : map.lanes.length === 0 ? (res.data?.incomplete || res.error ? null : <Note icon="cal">No project here has a target date or a dated milestone yet. Set one under Details › Edit project or Milestones.</Note>)
        : narrow ? <Agenda map={map} today={today} places={places} onOpen={onOpen} /> : <Timeline map={map} today={today} places={places} onOpen={onOpen} />}
      {confirmedUnplaced.length > 0 && (
        <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", gap: "var(--sp-15)", flexWrap: "wrap", alignItems: "center" }}>
          <span>Not on the roadmap yet:</span>
          {confirmedUnplaced.map((r) => {
            const place = unplacedPlaces.get(r.key);
            return <Button key={r.key} size="sm" kind="ghost" style={place ? { maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" } : undefined} onClick={() => onOpen(r.key)}>{named(r.name, place)}</Button>;
          })}
        </div>
      )}
    </div>
  );
}

function Legend() {
  const items: [Tone, string][] = [["ok", "On track or done"], ["warn", "At risk"], ["danger", "Off track or overdue"], ["progress", "Open milestone"]];
  return (
    <ul class="portal-roadmap-legend" aria-label="Legend">
      {items.map(([t, label]) => <li key={t}><span class="portal-roadmap-swatch" style={{ background: TONE_FILL[t] }} aria-hidden="true" />{label}</li>)}
      <li><span class="portal-roadmap-diamond" style={{ background: "var(--muted)" }} aria-hidden="true" />Milestone</li>
      <li><span class="portal-roadmap-flag" aria-hidden="true"><Icon name="flag" size={11} /></span>Target date</li>
    </ul>
  );
}

function Timeline({ map, today, places, onOpen }: { map: ReturnType<typeof buildRoadmap>; today: string; places: ReadonlyMap<string, string>; onOpen: OpenRoadmapProject }) {
  const [focus, setFocus] = useState<{ project: string; kind: RoadmapMark["kind"]; id: string }>();
  const lane = map.lanes.findIndex(row => row.row.key === focus?.project);
  const mark = map.lanes[lane]?.marks.findIndex(m => m.kind === focus?.kind && m.id === focus.id) ?? -1;
  const tabStop = mark < 0 ? { lane: 0, mark: 0 } : { lane, mark };
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent, at: { lane: number; mark: number }) => {
    const next = moveFocus(map, at, e.key);
    if (!next) return;
    e.preventDefault();
    box.current?.querySelector<HTMLButtonElement>(`[data-at="${next.lane}:${next.mark}"]`)?.focus();
  };
  const todayAt = pctAt(map, dayNum(today));
  const minWidth = Math.max(480, map.months.length * 72);

  return (
    <div class="portal-roadmap" ref={box}>
      <div class="portal-roadmap-inner" style={{ minWidth: minWidth + 180 }}>
        <div class="portal-roadmap-head" aria-hidden="true">
          <span />
          <div class="portal-roadmap-track">
            {map.months.map((m) => <span key={m.day} class="portal-roadmap-month" style={{ left: `${pctAt(map, m.at)}%` }}>{m.label}</span>)}
            <span class="portal-roadmap-todaylabel" style={{ left: `${todayAt}%` }}>Today</span>
          </div>
        </div>
        <ul class="portal-list" aria-label="Roadmap. Use the arrow keys to move between dates.">
          {map.lanes.map((lane, li) => (
            <li key={lane.row.key} class="portal-roadmap-lane">
              <button type="button" class="portal-rowbtn" onClick={() => onOpen(lane.row.key)} style={{ flexDirection: "column", alignItems: "flex-start", gap: "var(--sp-05)" }}
                aria-label={`${named(lane.row.name, places.get(lane.row.key))}, ${HEALTH_LABEL[lane.row.health]}${lane.row.status ? `, ${STATUS_LABEL[lane.row.status]}` : ""}. Open details`}>
                <span class="ell" style={{ fontWeight: "var(--fw-semibold)", maxWidth: "100%" }}>{lane.row.name}</span>
                {places.has(lane.row.key) && <span class="muted" style={{ maxWidth: "100%", overflowWrap: "anywhere", fontSize: "var(--fs-meta)" }}>{places.get(lane.row.key)}</span>}
                <span style={{ display: "flex", gap: "var(--sp-1)", alignItems: "center", maxWidth: "100%" }}>
                  <Pill kind={HEALTH_KIND[lane.row.health]} dot>{HEALTH_LABEL[lane.row.health]}</Pill>
                  {lane.undated.length > 0 && <span class="muted num ell" style={{ fontSize: "var(--fs-meta)" }}>+{lane.undated.length} undated</span>}
                </span>
              </button>
              <div class="portal-roadmap-track">
                {map.months.map((m) => <span key={m.day} class="portal-roadmap-grid" style={{ left: `${pctAt(map, m.at)}%` }} aria-hidden="true" />)}
                <span class="portal-roadmap-today" style={{ left: `${todayAt}%` }} aria-hidden="true" />
                {lane.bar && (
                  <span class="portal-roadmap-bar" aria-hidden="true" style={{
                    left: `${pctAt(map, Math.min(lane.bar.from, lane.bar.to))}%`, width: `${Math.max(0.6, pctAt(map, Math.max(lane.bar.from, lane.bar.to)) - pctAt(map, Math.min(lane.bar.from, lane.bar.to)))}%`,
                    background: TONE_WASH[lane.tone], boxShadow: `inset 0 0 0 1px ${TONE_FILL[lane.tone]}`,
                  }} />
                )}
                {lane.marks.map((m, mi) => (
                  <MarkButton key={m.id} m={m} workspace={places.get(m.key)} at={pctAt(map, dayNum(m.day))} today={today} focusable={tabStop.lane === li && tabStop.mark === mi} dataAt={`${li}:${mi}`}
                    onFocus={() => setFocus({ project: lane.row.key, kind: m.kind, id: m.id })}
                    onKeyDown={e => onKey(e, { lane: li, mark: mi })} onClick={() => openMark(onOpen, m)} />
                ))}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MarkButton({ m, workspace, at, today, focusable, dataAt, onFocus, onKeyDown, onClick }: { m: RoadmapMark; workspace?: string; at: number; today: string; focusable: boolean; dataAt: string; onFocus: () => void; onKeyDown: (event: KeyboardEvent) => void; onClick: () => void }) {
  const words = roadmapWords(m, today, workspace);
  return (
    <button type="button" class={`portal-roadmap-mark ${m.kind}${m.overdue ? " overdue" : ""}${m.closed ? " closed" : ""}`} data-at={dataAt} tabIndex={focusable ? 0 : -1}
      style={{ left: `${at}%`, ["--mark-fill" as any]: TONE_FILL[m.tone] }} aria-label={words} title={words} onFocus={onFocus} onKeyDown={onKeyDown} onClick={onClick}>
      {m.kind === "target" ? <Icon name="flag" size={11} /> : <span class="portal-roadmap-diamond" aria-hidden="true" />}
      {m.overdue && <span class="portal-roadmap-late" aria-hidden="true" />}
    </button>
  );
}

function Agenda({ map, today, places, onOpen }: { map: ReturnType<typeof buildRoadmap>; today: string; places: ReadonlyMap<string, string>; onOpen: OpenRoadmapProject }) {
  const months = useMemo(() => agenda(map), [map]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      {months.map((g) => (
        <section key={g.month} aria-label={g.label}>
          <h3 class="cap" style={{ margin: "0 0 var(--sp-1)" }}>{g.label}</h3>
          <ul class="portal-list">
            {g.marks.map((m) => (
              <li key={m.id} class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => openMark(onOpen, m)} aria-label={roadmapWords(m, today, places.get(m.key))}>
                  <span class="num" style={{ width: 28, textAlign: "right", fontWeight: "var(--fw-semibold)", flex: "none" }} aria-hidden="true">{Number(m.day.slice(8))}</span>
                  <span class="portal-roadmap-dot" style={{ background: TONE_FILL[m.tone] }} aria-hidden="true" />
                  <span style={{ flex: 1, minWidth: 0 }} aria-hidden="true">
                    <span class="ell" style={{ display: "block" }}>{m.kind === "target" ? `${m.project} target` : m.title}</span>
                    <span class={places.has(m.key) ? "muted" : "muted ell"} style={{ display: "block", fontSize: "var(--fs-meta)", overflowWrap: "anywhere" }}>{named(m.kind === "target" ? "Target date" : m.project, places.get(m.key))}{m.kind === "milestone" && m.total ? ` · ${m.done} of ${m.total} done` : ""}</span>
                  </span>
                  {m.overdue ? <Pill kind="danger">Overdue</Pill> : m.closed ? <Pill kind="ok" icon="check">{m.kind === "target" ? "Done" : "Closed"}</Pill> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
