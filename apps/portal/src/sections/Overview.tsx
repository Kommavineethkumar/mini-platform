import { Bars, Button, Card, ListRow, Pill, Section, SegBar, Segmented, Stat, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, Avatar, EmptyState, Note, Page, RiskPill, StatusPill, useResource, PageHead } from "../kitx";
import { Fold, ShowMore } from "../fold";
import { isAdminRole } from "../perms";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { eventsPerDayLabel } from "../chartWords";
import type { ComponentChildren } from "preact";
import { OrgAtAGlance, useFloorSwitch, useGlanceView, type GlanceView } from "./Floor";
import { healthRow, waitingRow } from "../overviewRows";
import "./admin.css";
import { Panel } from "../moves";

function StatCard({ onClick, label, children }: { onClick?: () => void; label: string; children?: ComponentChildren }) {
  const card = <Card style={{ padding: "var(--sp-25) var(--sp-3)", borderRadius: "var(--r-lg)", boxShadow: "inset 0 0 0 var(--bw) var(--hair)", height: "100%", boxSizing: "border-box" }}>{children}</Card>;
  // A count that opens nothing is a figure, not a button that does nothing.
  return onClick ? <button type="button" class="adm-stat" onClick={onClick} aria-label={label}>{card}</button> : <div class="adm-stat">{card}</div>;
}

const RAMP = ["var(--fill2)", "rgba(219,102,15,.22)", "rgba(219,102,15,.42)", "rgba(219,102,15,.66)", "rgba(219,102,15,.92)"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Calendar heat cells: one row per week, Monday first, today is the last cell. `days` is oldest first. */
function CalendarHeat({ days, now = Date.now() }: { days: number[]; now?: number }) {
  const max = Math.max(1, ...days);
  const dayMs = 86_400_000;
  const startMs = now - (days.length - 1) * dayMs;
  const lead = (new Date(startMs).getDay() + 6) % 7; // Monday = 0
  const cells: (number | null)[] = [...new Array<null>(lead).fill(null), ...days];
  const rows: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  const bucket = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const dateOf = (i: number) => new Date(startMs + (i - lead) * dayMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <div role="img" aria-label={eventsPerDayLabel(days, now)} style={{ display: "inline-flex", flexDirection: "column", gap: 5 }}>
      <div style={{ display: "flex", gap: 5 }}>{WEEKDAYS.map((d) => <span key={d} class="muted" style={{ width: 34, fontSize: "var(--fs-micro)", textAlign: "center" }}>{d}</span>)}</div>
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
  return (
    <Page>
      <PageHead title="Overview" sub={`${s.org.name}${s.portalHost ? ` · ${s.portalHost}` : ""}`}
        right={floor || isAdminRole(s.role) ? <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
          {floor && <Segmented<GlanceView> label="Show as" value={shown} onChange={choose} items={[{ value: "plan", label: "Floor plan" }, { value: "list", label: "List" }, { value: "numbers", label: "Numbers" }]} />}
          {isAdminRole(s.role) && <Button kind="primary" icon="plus" onClick={() => s.go("members", { invite: "1" })}>Invite people</Button>}
        </div> : undefined} />
      <Panel shows={shown}>{shown === "numbers" ? <OverviewNumbers /> : <OrgAtAGlance view={shown} />}</Panel>
    </Page>
  );
}
/** The Overview in numbers: counts that are not zero, what waits for an admin, and (folded) recent activity. */
function OverviewNumbers() {
  const s = useSession();
  const org = bare(s.org.id);
  const ov = useResource(() => api.overview(org), [org]);
  const agent = useResource(() => api.agentRequests(org, "pending"), [org]);
  const listings = useResource(() => api.pendingListings(org), [org]);

  // The server's own health report: only a server operator may read it, so no one else makes the call or sees the row.
  const health = useResource(() => api.adminHealth(), [], !s.isOperator);

  const week = (ov.data?.activity ?? []).slice(-7).reduce((a, b) => a + b, 0);
  const known = !agent.error && !listings.error && !agent.loading && !listings.loading && agent.data !== undefined && listings.data !== undefined;
  const catalogWaiting = !listings.loading && !listings.error ? listings.data?.length ?? 0 : 0;
  const waitingTotal = known ? agent.data!.length + listings.data!.length : agent.error || listings.error ? "Unknown" : "…";
  const waitRow = known ? waitingRow(agent.data!, listings.data!, Date.now()) : null;
  const hRow = s.isOperator && health.data ? healthRow(health.data) : null;

  const catalogRow = catalogWaiting > 0
    ? <ListRow key="catalog" icon="box" title={plural(catalogWaiting, "catalog request")} trail={<Pill kind="progress">Catalog</Pill>} onClick={() => s.go("catalog", { tab: "review" })} />
    : null;

  return (
    <>
      <Async res={ov} rows={2}>
        {(d) => {
          // A count of nothing says nothing: only the cards with something in them show.
          const cards = [
            d.members > 0 && <StatCard key="members" label="Members" onClick={() => s.go("members")}><Stat size={20} n={d.members} label={`${d.members === 1 ? "member" : "members"}${d.invited > 0 ? ` · ${d.invited} invited` : ""}`} /></StatCard>,
            d.devices > 0 && (
              <StatCard key="devices" label="Devices" onClick={() => s.go("devices")}>
                <Stat size={20} n={d.devices} label={`${d.devices === 1 ? "device" : "devices"}${d.devicesWaiting > 0 ? ` · ${d.devicesWaiting} waiting` : ""}`} />
                {d.devicesWaiting > 0 && <div style={{ marginTop: "var(--sp-25)" }}><SegBar parts={[[Math.max(0, d.devices - d.devicesWaiting), "var(--ok)"], [d.devicesWaiting, "var(--agent)"]]} height={5} /></div>}
              </StatCard>
            ),
            week > 0 && <StatCard key="week" label="Activity this week" onClick={() => s.go("audit", { range: "7d" })}><Stat size={20} n={week} label="events this week" /></StatCard>,
            waitingTotal !== 0 && <StatCard key="approvals" label="Approvals waiting" onClick={() => s.go("approvals")}><Stat size={20} n={waitingTotal} label={waitingTotal === 1 ? "approval waiting" : "approvals waiting"} /></StatCard>,
            ((d.listings.approved ?? 0) > 0 || (d.listings.pending ?? 0) > 0) && (
              <StatCard key="catalog" label="Catalog" onClick={() => s.go("catalog")}>
                <Stat size={20} n={d.listings.approved ?? 0} label={(d.listings.approved ?? 0) === 1 ? "app in the catalog" : "apps in the catalog"} />
              </StatCard>
            ),
          ].filter(Boolean);
          return cards.length ? <div class="adm-stats">{cards}</div> : null;
        }}
      </Async>

      {(waitRow || hRow) && (
        <Card style={{ padding: "var(--sp-1) var(--sp-3)" }}>
          <ul class="portal-list" aria-label="What waits and how the server is" data-testid="overview-rows">
            {waitRow && (
              <li class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => s.go("approvals")} aria-label={`${waitRow.line} waiting. ${waitRow.oldest ?? ""}. Open approvals`}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{waitRow.line}</span>
                    {waitRow.oldest && <span class="muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{waitRow.oldest}</span>}
                  </span>
                  <Pill kind="warn">Needs approvers</Pill>
                </button>
              </li>
            )}
            {hRow && (
              <li class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => s.go("server")} aria-label={`${hRow.title}: ${hRow.line}. ${hRow.pill}. Open server health`}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{hRow.title}</span>
                    <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{hRow.line}</span>
                  </span>
                  <Pill kind={hRow.healthy ? "ok" : "warn"}>{hRow.pill}</Pill>
                </button>
              </li>
            )}
          </ul>
        </Card>
      )}

      <Section title="Waiting for an admin" right={<Button size="sm" kind="ghost" onClick={() => s.go("approvals")}>Approvals</Button>}>
        {listings.error && <Note icon="warn">Could not check catalog approvals.{" "}
          <Button size="sm" disabled={listings.loading} onClick={listings.reload}>Retry catalog approvals</Button>
        </Note>}
        <Async res={agent} rows={2} isEmpty={(d) => known && d.length === 0 && listings.data!.length === 0} empty={<EmptyState icon="check" title="Nothing waiting" sub="Agent requests routed to admins and catalog reviews show up here." />}>
          {(rows) => (
            <div class="portal-list" data-testid="overview-waiting">
              <ShowMore items={[
                ...rows.map((r) => {
                  const who = r.user?.name ?? s.nameOf(r.userId);
                  return <ListRow key={r.id} lead={<Avatar name={who} size={26} />} title={r.summary} sub={`${who}'s agent · ${ago(r.createdAt)}`}
                    trail={<RiskPill risk={r.risk} />} onClick={() => s.go("approvals", { id: r.id })} />;
                }),
                ...(catalogRow ? [catalogRow] : []),
              ]} />
            </div>
          )}
        </Async>
        {/* When agent requests cannot be read, the catalog requests that could still show. */}
        {agent.error && catalogRow && <div class="portal-list">{catalogRow}</div>}
      </Section>

      <Section title="Catalog by status">
        <Async res={ov} rows={2}>
          {(d) => {
            const entries = Object.entries(d.listings).filter(([, n]) => typeof n === "number" && n > 0);
            return entries.length ? (
              <div style={{ display: "flex", flexDirection: "column" }}>
                {entries.map(([k, n]) => <div key={k} style={{ display: "flex", alignItems: "center", padding: "var(--sp-2) 0", borderTop: "1px solid var(--hair)", fontSize: "var(--fs-body)" }}><span style={{ flex: 1 }}><StatusPill status={k} /></span><span class="num">{n}</span></div>)}
              </div>
            ) : <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No listings yet.</div>;
          }}
        </Async>
      </Section>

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
              {(d) => <Card style={{ padding: "var(--sp-4)" }}><Bars values={d.activity} width={560} height={72} highlight={d.activity.length - 1} /></Card>}
            </Async>
          </Section>
        </div>
      </Fold>
    </>
  );
}
