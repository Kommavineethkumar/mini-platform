import { Bars, Button, Card, LinkButton, ListRow, Pill, Section, SegBar, Segmented, Stat, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, Avatar, EmptyState, LoadingRows, Note, Page, RiskPill, StatusPill, useResource, PageHead } from "../kitx";
import { Fold, ShowMore, useFold } from "../fold";
import { isAdminRole } from "../perms";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { dayOfBar, eventsPerDayLabel } from "../chartWords";
import { homeWeek } from "@mini/types/region";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { OrgAtAGlance, useFloorSwitch, useGlanceView, type GlanceView } from "./Floor";
import { healthRow, waitingRow, type HealthRow } from "../overviewRows";
import { readWaiting, waitingTotal } from "../waitingApprovals";
import { looksNew, settingUp, showsSteps, stepsDone, type FirstStep, type SetupFacts } from "../firstSteps";
import "./admin.css";
import { Panel } from "../moves";

function StatCard({ onClick, children }: { onClick?: () => void; children?: ComponentChildren }) {
  const card = <Card style={{ padding: "var(--sp-25) var(--sp-3)", borderRadius: "var(--r-lg)", boxShadow: "inset 0 0 0 var(--bw) var(--hair)", height: "100%", boxSizing: "border-box" }}>{children}</Card>;
  // A count that opens nothing is a figure, not a button that does nothing.
  return onClick ? <button type="button" class="adm-stat" onClick={onClick}>{card}</button> : <div class="adm-stat">{card}</div>;
}

const RAMP = ["var(--fill2)", "rgba(219,102,15,.22)", "rgba(219,102,15,.42)", "rgba(219,102,15,.66)", "rgba(219,102,15,.92)"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Calendar heat cells: one row per week, from the day the person's weeks begin on, the day it is now is the last cell. `days` is oldest first. */
export function CalendarHeat({ days, now = Date.now() }: { days: number[]; now?: number }) {
  const max = Math.max(1, ...days);
  const dayAt = (i: number) => dayOfBar(days.length - 1 - i, now);
  const first = homeWeek().first % 7, lead = (dayAt(0).getDay() - first + 7) % 7;
  const cells: (number | null)[] = [...new Array<null>(lead).fill(null), ...days];
  const rows: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  const bucket = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const dateOf = (i: number) => dayAt(i - lead).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <div role="img" aria-label={eventsPerDayLabel(days, now)} style={{ display: "inline-flex", flexDirection: "column", gap: 5 }}>
      <div style={{ display: "flex", gap: 5 }}>{WEEKDAYS.map((_, i) => WEEKDAYS[(first + i) % 7]).map((d) => <span key={d} class="muted" style={{ width: 34, fontSize: "var(--fs-micro)", textAlign: "center" }}>{d}</span>)}</div>
      {rows.map((r, ri) => (
        <div key={ri} style={{ display: "flex", gap: 5 }}>
          {Array.from({ length: 7 }, (_, ci) => {
            const v = r[ci];
            return v === null || v === undefined
              ? <span key={ci} style={{ width: 34, height: 26 }} />
              : <span key={ci} title={`${dateOf(ri * 7 + ci)}: ${v} ${v === 1 ? "event" : "events"}`} style={{ width: 34, height: 26, borderRadius: 5, background: RAMP[bucket(v)], display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "var(--fs-micro)", color: bucket(v) >= 3 ? "#fff" : "var(--muted)" }}>{v || ""}</span>;
          })}
        </div>
      ))}
    </div>
  );
}

export function Overview() {
  const floor = useFloorSwitch();
  const [view, choose] = useGlanceView();
  const shown: GlanceView = floor ? view : "numbers";
  const s = useSession();
  // Put away by hand, for this organisation: the way back is in More actions for as long as a step is left.
  const [away, toggleAway] = useFold(`overview-steps-away.${s.account}.${bare(s.org.id)}`);
  const [stepsLeft, setStepsLeft] = useState(false);
  return (
    <Page>
      <PageHead title="Overview" more={away && stepsLeft && shown === "numbers" ? [{ label: "Show first steps", icon: "check", onClick: toggleAway }] : undefined} sub={`${s.org.name}${s.portalHost ? ` · ${s.portalHost}` : ""}`}
        right={floor || isAdminRole(s.role) ? <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
          {floor && <Segmented<GlanceView> label="Show as" value={shown} onChange={choose} items={[{ value: "plan", label: "Floor plan" }, { value: "list", label: "List" }, { value: "numbers", label: "Numbers" }]} />}
          {isAdminRole(s.role) && <Button kind="primary" icon="plus" onClick={() => s.go("members", { invite: "1" })}>Invite people</Button>}
        </div> : undefined} />
      <Panel shows={shown}>{shown === "numbers" ? <OverviewNumbers stepsAway={away} onStepsAway={toggleAway} onStepsLeft={setStepsLeft} /> : <OrgAtAGlance view={shown} />}</Panel>
    </Page>
  );
}
/** The Overview in numbers: counts that are not zero, what waits for an admin, and (folded) recent activity. */
function OverviewNumbers({ stepsAway, onStepsAway, onStepsLeft }: { stepsAway: boolean; onStepsAway: () => void; onStepsLeft: (left: boolean) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const ov = useResource(() => api.overview(org), [org]);
  const waits = useResource(() => readWaiting(org, s.account, s.role), [org, s.account, s.role], false, ["catalog", "members"]);

  // The server's own health report: only a server operator may read it, so no one else makes the call or sees the row.
  const health = useResource(() => api.adminHealth(), [], !s.isOperator);

  const week = (ov.data?.activity ?? []).slice(-7).reduce((a, b) => a + b, 0);
  // The same count as the side nav, Home and Approvals. Without the two main kinds it would be too low, so it is not said.
  const w = waits.loading && !waits.data ? undefined : waits.data;
  const missing = !!w && (w.failed.includes("agent") || w.failed.includes("listings"));
  const waitingNow = w ? (missing ? "Unknown" : waitingTotal(w)) : "…";
  const oldest = w ? waitingRow([...w.agent, ...w.devices, ...w.project], w.listings, Date.now())?.oldest : undefined;
  const hRow = s.isOperator && health.data ? healthRow(health.data) : null;
  // A new organisation has one person, no invitation and no app: three first steps say more than a row of zeros.
  const facts = ov.data && isAdminRole(s.role) ? {
    members: ov.data.members, invited: ov.data.invited, workspaces: (s.org.workspaces ?? []).length, listings: Object.values(ov.data.listings).reduce((a, n) => a + n, 0), createdAt: s.orgInfo?.createdAt,
  } : undefined;
  const setting = !!facts && settingUp({ ...facts, agentPolicy: undefined }, Date.now());
  const rules = useResource(() => api.policies(org), [org, setting], !setting);
  const setup = facts && { ...facts, agentPolicy: rules.data?.some((p) => p.area === "agent" && !p.isDraft) };
  const isNew = !!setup && looksNew(setup);
  const stepsLeft = !!setup && showsSteps(setup, Date.now());
  useEffect(() => { onStepsLeft(stepsLeft); }, [stepsLeft]);
  const steps = setup && stepsLeft && !stepsAway ? <FirstSteps facts={setup} onAway={onStepsAway} /> : null;

  /** The kinds that are decided on a page of their own: one row each, which opens that page. */
  const others = w ? [
    w.listings.length > 0 && <ListRow key="catalog" icon="box" title={plural(w.listings.length, "catalog request")} trail={<Pill kind="progress">Catalog</Pill>} onClick={() => s.go("catalog", { tab: "review" })} />,
    w.devices.length > 0 && <ListRow key="devices" icon="laptop" title={`${plural(w.devices.length, "device")} waiting to sign in`} onClick={() => s.go("devices")} />,
    w.project.length > 0 && <ListRow key="project" icon="folder" title={plural(w.project.length, "request to rejoin a project", "requests to rejoin a project")} onClick={() => s.go("approvals")} />,
    w.joint.length > 0 && <ListRow key="joint" icon="layers" title={plural(w.joint.length, "run with partners", "runs with partners")} onClick={() => s.go("jointruns")} />,
  ].filter(Boolean) : [];

  if (isNew && !w) return <LoadingRows rows={3} />;
  if (isNew && steps && waitingNow === 0) return <>{steps}{hRow && <HealthCard row={hRow} />}</>;

  return (
    <>
      {steps}
      <Async res={ov} rows={2}>
        {(d) => {
          // A count of nothing says nothing: only the cards with something in them show.
          const cards = [
            d.members > 0 && <StatCard key="members" onClick={() => s.go("members")}><Stat size={20} n={d.members} label={`${d.members === 1 ? "member" : "members"}${d.invited > 0 ? ` · ${d.invited} invited` : ""}`} /></StatCard>,
            d.devices > 0 && (
              <StatCard key="devices" onClick={() => s.go("devices")}>
                <Stat size={20} n={d.devices} label={`${d.devices === 1 ? "device" : "devices"}${d.devicesWaiting > 0 ? ` · ${d.devicesWaiting} waiting` : ""}`} />
                {d.devicesWaiting > 0 && <div style={{ marginTop: "var(--sp-25)" }}><SegBar parts={[[Math.max(0, d.devices - d.devicesWaiting), "var(--ok)"], [d.devicesWaiting, "var(--agent)"]]} height={5} /></div>}
              </StatCard>
            ),
            week > 0 && <StatCard key="week" onClick={() => s.go("audit", { range: "7d" })}><Stat size={20} n={week} label={`${week === 1 ? "event" : "events"} in the last 7 days`} /></StatCard>,
            waitingNow !== 0 && <StatCard key="approvals" onClick={() => s.go("approvals")}><Stat size={20} n={waitingNow} label={waitingNow === 1 ? "approval waiting" : "approvals waiting"} /></StatCard>,
            (d.listings.approved ?? 0) > 0 && (
              <StatCard key="catalog" onClick={() => s.go("catalog", { tab: "listings", status: "approved" })}>
                <Stat size={20} n={d.listings.approved ?? 0} label={(d.listings.approved ?? 0) === 1 ? "app in the catalog" : "apps in the catalog"} />
              </StatCard>
            ),
          ].filter(Boolean);
          return cards.length ? <div class="adm-stats">{cards}</div> : null;
        }}
      </Async>

      {hRow && <HealthCard row={hRow} />}

      <Section title="Waiting for an admin" sub={oldest ?? undefined} right={<Button size="sm" kind="ghost" onClick={() => s.go("approvals")}>Approvals</Button>}>
        {w?.failed.includes("agent") && <Note icon="warn" action={<Button size="sm" disabled={waits.loading} onClick={() => void waits.reload()}>Retry agent requests</Button>}>Could not check agent requests.</Note>}
        {w?.failed.includes("listings") && <Note icon="warn" action={<Button size="sm" disabled={waits.loading} onClick={() => void waits.reload()}>Retry catalog approvals</Button>}>Could not check catalog approvals.</Note>}
        <Async res={{ ...waits, data: w }} rows={2}>
          {(now) => now.agent.length + others.length === 0
            ? (missing ? null : <EmptyState icon="check" title="Nothing waiting" sub="Agent requests, apps, devices and people who want back into a project show up here." />) : (
            <div class="portal-list" data-testid="overview-waiting">
              <ShowMore items={[
                ...now.agent.map((r) => {
                  const who = r.user?.name ?? s.nameOf(r.userId);
                  return <ListRow key={r.id} lead={<Avatar name={who} size={26} />} title={r.summary} sub={`${who}'s agent · ${ago(r.createdAt)}`}
                    trail={<RiskPill risk={r.risk} />} onClick={() => s.go("approvals", { id: r.id })} />;
                }),
                ...others,
              ]} />
            </div>
          )}
        </Async>
      </Section>

      {ov.data && byStatus(ov.data.listings).length > 0 && <Section title="Catalog by status">
        <div class="portal-list">
          {byStatus(ov.data.listings).map(([k, n]) => <ListRow key={k} title={<StatusPill status={k} />} tip={`Show ${k === "rejected" ? "sent back" : k} apps`} meta={<span class="num">{n}</span>} onClick={() => s.go("catalog", { tab: "listings", status: k })} />)}
        </div>
      </Section>}

      <Fold id="overview-activity" title="Recent activity">
        <div class="portal-fold-stack">
          <Section title={`Activity across ${s.org.name}`} sub="audit events per day, last 14 days">
            <Async res={ov} rows={2}>
              {(d) => d.activity.some((n) => n > 0)
                ? <Card style={{ padding: "var(--sp-4)", overflow: "auto" }}><CalendarHeat days={d.activity} /></Card>
                : <Card><EmptyState icon="chart" title="No activity yet" sub="Audit events from members, agents and admins are counted here, one cell per day." /></Card>}
            </Async>
          </Section>
          <Section title="Events per day" sub="today highlighted">
            <Async res={ov} rows={1}>
              {(d) => <Card style={{ padding: "var(--sp-4)" }}><Bars label={eventsPerDayLabel(d.activity)} values={d.activity} width={560} height={72} highlight={d.activity.length - 1} /></Card>}
            </Async>
          </Section>
        </div>
      </Fold>
    </>
  );
}

const byStatus = (listings: Record<string, number>) => Object.entries(listings).filter(([, n]) => typeof n === "number" && n > 0);

function HealthCard({ row }: { row: HealthRow }) {
  const s = useSession();
  return (
    <Card style={{ padding: "var(--sp-1) var(--sp-3)" }}>
      <ul class="portal-list" aria-label="How the server is" data-testid="overview-rows">
        <li class="portal-row">
          <button type="button" class="portal-rowbtn" onClick={() => s.go("server")} aria-label={`${row.title}: ${row.line}. ${row.pill}. Open server health`}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{row.title}</span>
              <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{row.line}</span>
            </span>
            <Pill kind={row.healthy ? "ok" : "warn"}>{row.pill}</Pill>
          </button>
        </li>
      </ul>
    </Card>
  );
}

/** What a new organisation needs first, in order, each ticked once it is there. Invite people is the page's own button above, so the steps are rows and not more buttons. */
function FirstSteps({ facts, onAway }: { facts: SetupFacts; onAway: () => void }) {
  const s = useSession();
  const done = stepsDone(facts), left = Object.values(done).filter((d) => !d).length;
  const step = (id: FirstStep, icon: string, title: string, sub: string, there: string, onClick: () => void) =>
    <ListRow key={id} icon={done[id] ? "check" : icon} wrap title={title} sub={done[id] ? there : sub} trail={done[id] ? <Pill kind="ok">Done</Pill> : undefined} onClick={onClick} />;
  return (
    <Section title="Three first steps" sub={left < 3 ? `${3 - left} of 3 done` : `${s.org.name} is new. Counts appear here as your team starts to work.`}
      right={<LinkButton tone="muted" onClick={onAway}>Hide steps</LinkButton>}>
      <div class="portal-list" data-testid="overview-first-steps">
        {step("invite", "users", "Invite your team", "They get a link by email and join from their own Mini.",
          facts.members > 1 ? `${facts.members} people are here.` : `${plural(facts.invited, "person", "people")} invited.`, () => s.go("members", done.invite ? {} : { invite: "1" }))}
        {step("workspace", "folder", "Make a workspace", "A place for one team, with its own projects and people.", `${plural(facts.workspaces, "workspace")} so far.`, () => s.go("adminws"))}
        {step("agents", "shield", "Choose what agents may do", "Say which actions need an approver before an agent does them.", "Your rules for agents are published.", () => s.go("policies", { area: "agent" }))}
      </div>
    </Section>
  );
}
