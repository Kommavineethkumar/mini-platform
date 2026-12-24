// The org at a glance (Labs, `labsFloor`, off by default). The organisation as a floor plan over data the Portal already
// loads for its own sections (../floor.ts decides what the viewer may see and where each thing opens). Two views of one
// model: the plan, and a list that says the same things as text. Pressing anything only opens a Portal section the viewer
// may already open; nothing here changes, sends or decides anything.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { BotAvatar, Icon, Pill, Section, SegBar, Segmented } from "@mini/kit";
import * as api from "../portal";
import { mini } from "../host";
import { Avatar, ErrorState, LoadingRows, useResource } from "../kitx";
import { SECTIONS, can, canOpenSection } from "../perms";
import { useSession, type Session } from "../session";
import { bare } from "../util";
import { buildFloor, floorOn, type Floor, type FloorAgent, type FloorPerson, type FloorRoom, type FloorTarget } from "../floor";
import type { ComputePools } from "../compute";
import type { TeamDryRun, TeamDryRunEvaluator } from "../floorDryRun";
import { DROP_ATTR, DraftRuleTray, RoomDryRun } from "./FloorTray";
import { Panel } from "../moves";
import "./floor.css";

interface MiniLike {
  settings?: Record<string, unknown>;
  on(event: "settings", fn: (s: Record<string, unknown>) => void): () => void;
}

/** The Portal app's Labs switch for the floor plan, as its settings say now and whenever they change. No host reads as off. */
export function useFloorSwitch(m: MiniLike | undefined = mini as unknown as MiniLike): boolean {
  const read = () => { try { return floorOn(m?.settings); } catch { return false; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (!m) return;
    setOn(read());
    try { return m.on("settings", (s) => setOn(floorOn(s))); } catch { return; }
  }, [m]);
  return on;
}

export type FloorView = "plan" | "list";
/** Overview adds Numbers, the page as it was. */
export type GlanceView = FloorView | "numbers";
/** The view last chosen, kept while the app is open so going back to Overview or Home keeps it. */
let lastView: GlanceView = "plan";
export function useGlanceView(): [GlanceView, (v: GlanceView) => void] {
  const [v, setV] = useState<GlanceView>(lastView);
  return [v, (next) => { lastView = next; setV(next); }];
}
/** Back to the plan, as when the app opens (tests). */
export function forgetGlanceView(): void { lastView = "plan"; }

/**
 * Load what the plan draws with the same calls the Portal's own sections make, each only where the viewer's role may make it:
 * every workspace for admins (their own otherwise), the directory unless a guest, pending requests (an approver's queue, or
 * the viewer's own), team bots, the Agent runs's runs, compute pools unless a guest, and the AI Gateway only for admins. A
 * part that fails to load is left off the plan; only the teams themselves are required.
 */
export function useFloorData(s: Session): { floor?: Floor; error: ReturnType<typeof useResource>["error"]; reload: () => void } {
  const org = bare(s.org.id);
  const role = s.role;
  const op = s.isOperator;
  const allWs = canOpenSection("adminws", role, op);
  const guest = role === "guest";
  const canApprove = canOpenSection("approvals", role, op);
  const canGateway = canOpenSection("gateway", role, op);
  const mine = s.org.workspaces.map((w) => ({ id: w.id, name: w.name, slug: w.slug }));
  const mineKey = JSON.stringify(mine);
  const me = s.me.user.id;

  const ws = useResource(() => (allWs ? api.workspaces(org) : Promise.resolve(mine)), [org, allWs, mineKey], false, ["tree"]);
  const people = useResource(() => (guest ? Promise.resolve(null) : api.people(org).catch(() => null)), [org, guest], false, ["members", "tree"]);
  const requests = useResource(async () => {
    const rows = await api.agentRequests(org, "pending").catch(() => []);
    return canApprove ? rows : rows.filter((r) => r.userId === me);
  }, [org, canApprove, me], false, ["catalog"]);
  const bots = useResource(() => api.teamBots(org).then((r) => r.bots, () => []), [org], false, ["tree"]);
  const orders = useResource(() => api.controlRoom(org).catch(() => []), [org], false, ["tasks"]);
  const pools = useResource<ComputePools | undefined>(() => (guest ? Promise.resolve(undefined) : api.computePools(s.account, org).catch(() => undefined)), [org, guest, s.account]);
  const gateway = useResource(() => (canGateway ? api.gateway(org, s.account).catch(() => undefined) : Promise.resolve(undefined)), [org, canGateway, s.account], false, ["policy"]);

  const ready = ws.data !== undefined && !people.loading && !requests.loading && !bots.loading && !orders.loading && !pools.loading && !gateway.loading;
  const floor = useMemo(() => ready ? buildFloor({
    role, isOperator: op, meId: me, workspaces: ws.data ?? [], people: people.data, requests: requests.data, bots: bots.data,
    orders: orders.data, pools: pools.data, gateway: gateway.data,
  }) : undefined, [ready, role, op, me, ws.data, people.data, requests.data, bots.data, orders.data, pools.data, gateway.data]);
  const reload = () => { for (const r of [ws, people, requests, bots, orders, pools, gateway]) void r.reload(); };
  return { floor, error: ws.data === undefined ? ws.error : null, reload };
}

const sectionLabel = (t: FloorTarget) => SECTIONS.find((x) => x.id === t.section)?.label ?? "Portal";
const openWords = (t: FloorTarget | undefined) => (t ? ` Opens ${sectionLabel(t)}.` : "");

/** One thing on the plan: a button when it opens somewhere the viewer may go, otherwise a labelled picture. */
function Spot({ target, label, class: cls, onOpen, children }: { target?: FloorTarget; label: string; class: string; onOpen: (t: FloorTarget) => void; children: ComponentChildren }) {
  const full = `${label}${openWords(target)}`;
  if (target) return <button type="button" class={cls} aria-label={full} title={full} onClick={() => onOpen(target)}>{children}</button>;
  return <span class={cls} role="img" aria-label={label} title={label}>{children}</span>;
}

const agentState = (a: FloorAgent) => (a.running ? "working" : a.waiting ? "needs-you" : "idle");
const MAX_FIGURES = 24;

function Person({ p, onOpen }: { p: FloorPerson; onOpen: (t: FloorTarget) => void }) {
  return (
    <Spot target={p.open} label={p.label} class="floor-person" onOpen={onOpen}>
      <span class="floor-figure" data-lead={p.lead || undefined} data-you={p.you || undefined}><Avatar name={p.name} size={28} /></span>
      {p.waiting > 0 && <span class="floor-waiting" aria-hidden="true">{p.waiting}</span>}
    </Spot>
  );
}

function Agent({ a, onOpen }: { a: FloorAgent; onOpen: (t: FloorTarget) => void }) {
  return (
    <Spot target={a.open} label={a.label} class="floor-agent" onOpen={onOpen}>
      <BotAvatar {...a.face} state={agentState(a)} size="sm" />
    </Spot>
  );
}

function RoomBadges({ r }: { r: FloorRoom }) {
  return (
    <span class="floor-badges" aria-hidden="true">
      {r.budget?.level === "over" && <Pill kind="danger" icon="warn">Over budget</Pill>}
      {r.budget?.level === "near" && <Pill kind="warn">Near budget</Pill>}
      {r.waiting > 0 && <Pill kind="warn" dot>{r.waiting} waiting</Pill>}
      {r.running > 0 && <Pill kind="progress" dot>{r.running} running</Pill>}
    </span>
  );
}

function Room({ r, onOpen, dryRun }: { r: FloorRoom; onOpen: (t: FloorTarget) => void; dryRun?: TeamDryRun | null }) {
  const figures = [...r.people.map((p) => ({ key: `p:${p.id}`, node: <Person p={p} onOpen={onOpen} /> })), ...r.agents.map((a) => ({ key: a.id, node: <Agent a={a} onOpen={onOpen} /> }))];
  const shown = figures.slice(0, MAX_FIGURES);
  const more = figures.length - shown.length;
  return (
    <li class="floor-room" data-state={r.state} data-lobby={r.lobby || undefined} {...(r.lobby ? {} : { [DROP_ATTR]: r.id })}>
      <div class="floor-roomhead">
        <Spot target={r.open} label={r.label} class="floor-door" onOpen={onOpen}><span class="ell">{r.displayName ?? r.name}</span></Spot>
        <RoomBadges r={r} />
      </div>
      <RoomDryRun roomId={r.id} result={dryRun} />
      {r.budget && (
        <div class="floor-budget" aria-hidden="true" title={r.label}>
          <SegBar height={4} parts={[[Math.min(r.budget.spentMicros, r.budget.budgetMicros), r.budget.level === "over" ? "var(--danger)" : r.budget.level === "near" ? "var(--warn)" : "var(--ok)"], [Math.max(0, r.budget.budgetMicros - r.budget.spentMicros), "var(--hair)"]]} />
        </div>
      )}
      {shown.length ? (
        <ul class="floor-occupants" aria-label={`In ${r.displayName ?? r.name}`}>
          {shown.map((f) => <li key={f.key}>{f.node}</li>)}
          {more > 0 && <li class="floor-more muted">+{more} more, in the list</li>}
        </ul>
      ) : <div class="floor-empty muted">Nobody here you can see</div>}
      {r.compute && (r.compute.running > 0 || r.compute.queued > 0) && <div class="floor-roomline muted"><Icon name="cpu" size={12} /> {r.compute.running} running · {r.compute.queued} queued on shared compute</div>}
    </li>
  );
}

/** The plan: rooms on a floor, shared fixtures along the wall. */
export function FloorPlan({ floor, orgName, onOpen, dryRun }: { floor: Floor; orgName: string; onOpen: (t: FloorTarget) => void; dryRun?: TeamDryRun | null }) {
  return (
    <section class="floor" aria-label={`Floor plan of ${orgName}`}>
      <ul class="floor-rooms" aria-label="Teams">
        {floor.rooms.map((r) => <Room key={r.id} r={r} onOpen={onOpen} dryRun={dryRun} />)}
      </ul>
      {floor.fixtures.length > 0 && (
        <ul class="floor-wall" aria-label="Shared fixtures">
          {floor.fixtures.map((f) => (
            <li key={f.id}>
              <Spot target={f.open} label={f.label} class="floor-fixture" onOpen={onOpen}>
                <span class="floor-fixicon" data-alert={f.alert || undefined}><Icon name={f.kind === "gateway" ? "cloud" : "cpu"} size={14} /></span>
                <span class="floor-fixtext"><b>{f.name}</b><span class="muted">{f.line}</span></span>
                {f.alert && <Pill kind="warn" icon="warn">Look</Pill>}
              </Spot>
            </li>
          ))}
        </ul>
      )}
      <div class="floor-legend muted" aria-hidden="true">
        <span><span class="floor-key floor-key-wait">1</span> requests waiting</span>
        <span><span class="floor-key floor-key-lead" /> team lead</span>
        <span><BotAvatar seed="legend" state="working" size="xs" /> agent running</span>
        <span><BotAvatar seed="legend" state="needs-you" size="xs" /> agent waiting</span>
      </div>
    </section>
  );
}

/** The same plan as text: every room, person, agent and fixture, each opening where the plan does. */
export function FloorList({ floor, onOpen }: { floor: Floor; onOpen: (t: FloorTarget) => void }) {
  const button = (target: FloorTarget, label: string, strong = false) => (
    <button type="button" class="link floor-listbtn" onClick={() => onOpen(target)}>{strong ? <b>{label}</b> : label}<span class="muted">{openWords(target)}</span></button>
  );
  const line = (key: string, label: string, target: FloorTarget | undefined) => <li key={key}>{target ? button(target, label) : <span>{label}</span>}</li>;
  return (
    <div class="floor-list">
      <ul aria-label="Teams">
        {floor.rooms.map((r) => (
          <li key={r.id} class="floor-listroom" {...(r.lobby ? {} : { [DROP_ATTR]: r.id })}>
            {r.open ? button(r.open, r.label, true) : <b>{r.label}</b>}
            {(r.people.length > 0 || r.agents.length > 0) && (
              <ul aria-label={`In ${r.displayName ?? r.name}`}>
                {r.people.map((p) => line(`p:${p.id}`, p.label, p.open))}
                {r.agents.map((a) => line(a.id, a.label, a.open))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {floor.fixtures.length > 0 && (
        <>
          <h3 class="floor-listhead">Shared fixtures</h3>
          <ul aria-label="Shared fixtures">{floor.fixtures.map((f) => line(f.id, f.label, f.open))}</ul>
        </>
      )}
    </div>
  );
}

/**
 * The org at a glance for the signed-in viewer: a leading sentence, then the plan or the list. An admin who may already
 * dry-run policy drafts (`policies.edit`, the same check as Policies › Preview impact) also gets the draft-rule tray beside
 * it; `evaluate` is the dry-run evaluator it uses (tests hand in their own).
 */
export function OrgAtAGlance({ view, evaluate }: { view: FloorView; evaluate?: TeamDryRunEvaluator }) {
  const s = useSession();
  const scope = JSON.stringify([s.account, s.me.user.id, bare(s.org.id), s.role, s.isOperator]);
  return <ScopedGlance key={scope} session={s} view={view} evaluate={evaluate} />;
}

function ScopedGlance({ session: s, view, evaluate }: { session: Session; view: FloorView; evaluate?: TeamDryRunEvaluator }) {
  const { floor, error, reload } = useFloorData(s);
  const [dryRun, setDryRun] = useState<TeamDryRun | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!floor) return <LoadingRows rows={4} />;
  const onOpen = (t: FloorTarget) => s.go(t.section, t.params);
  const tray = can(s.role, "policies.edit");
  const body = view === "plan" ? <FloorPlan floor={floor} orgName={s.org.name} onOpen={onOpen} dryRun={tray ? dryRun : null} /> : <FloorList floor={floor} onOpen={onOpen} />;
  return (
    <div class="floor-wrap">
      <p class="floor-summary" aria-live="polite">{floor.summary}</p>
      {tray ? (
        <div class="floor-withtray">
          <div class="floor-main">{body}</div>
          <DraftRuleTray floor={floor} result={dryRun} onResult={setDryRun} evaluate={evaluate} />
        </div>
      ) : body}
      <p class="floor-note muted">Only what your role already sees in Portal is drawn here. Press anything to open it.</p>
    </div>
  );
}

/**
 * Home, for a viewer who cannot open Overview (members, developers, guests): the same plan, drawn from only what their role
 * already sees. Admins and approvers get it on Overview instead.
 */
export function FloorOnHome() {
  const s = useSession();
  const on = useFloorSwitch();
  const [chosen, setView] = useGlanceView();
  if (!on || canOpenSection("overview", s.role, s.isOperator)) return null;
  const view: FloorView = chosen === "list" ? "list" : "plan";
  return (
    <Section title={`${s.org.name} at a glance`} right={<Segmented<FloorView> label="Show as" value={view} onChange={setView} items={[{ value: "plan", label: "Floor plan" }, { value: "list", label: "List" }]} />}>
      <Panel shows={view}><OrgAtAGlance view={view} /></Panel>
    </Section>
  );
}
