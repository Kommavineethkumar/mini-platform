// The org at a glance (Labs, `labsFloor`; portal.html#floor): the organisation as a floor plan. Teams (workspaces) are
// rooms, members stand in the rooms of the teams they are in, agents are small figures (team bots, and the shared Agent
// runs the Agent runs lists), and shared compute pools and the AI Gateway are fixtures along the wall. Live state is drawn on
// it: who has a request waiting, which agent run is going, which room is over its AI budget.
//
// A view over data the Portal already loads for its own sections, nothing more. No I/O here: the caller hands in what it
// fetched with the same calls those sections make, and this module decides what the viewer's role may see and where each
// thing opens. It never adds an action: pressing anything only opens a Portal section the viewer may already open.
import type { AgentRequest, GatewayView, Person, TeamBot } from "./types";
import type { ComputePools } from "./compute";
import type { ControlOrder } from "./portal";
import { canOpenSection, type SectionId } from "./perms";
import { formatUsd } from "./gateway";
import { botFace } from "./bots";
import { bare, plural } from "./util";

/** The Portal app's own Labs switch (manifest setting `labsFloor`, off by default; also in Settings › Labs). */
export const FLOOR_SETTING = "labsFloor";
export const floorOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[FLOOR_SETTING] === true;

/** Where pressing a thing on the plan goes: an existing Portal section, only one the viewer may open. */
export interface FloorTarget { section: SectionId; params?: Record<string, string> }

export interface FloorPerson {
  id: string; name: string; lead: boolean; you: boolean;
  /** Agent requests from this person waiting for a decision, as far as the viewer may see them. */
  waiting: number;
  label: string; open?: FloorTarget;
}
export interface FloorAgent {
  id: string; name: string; kind: "bot" | "run";
  /** A run in flight. */
  running: boolean;
  /** A run waiting for a decision or a step. */
  waiting: boolean;
  /** What the figure is drawn from: a team bot's own face, or the run's id. */
  face: { seed: string; hue?: number; glyph?: string };
  label: string; open?: FloorTarget;
}
export interface FloorBudget { spentMicros: number; budgetMicros: number; level: "ok" | "near" | "over" }
export type RoomState = "calm" | "busy" | "waiting" | "over";
export interface FloorRoom {
  id: string; name: string;
  /** A known short name disambiguates a duplicate only in the plan and list. */
  displayName?: string;
  /** The lobby holds what belongs to no team: people in no team, bots for the whole organisation, runs with no team. */
  lobby: boolean;
  people: FloorPerson[]; agents: FloorAgent[];
  waiting: number; running: number;
  budget?: FloorBudget;
  compute?: { running: number; queued: number };
  state: RoomState;
  /** The room in one sentence, for the plan's label and the list. */
  label: string; open?: FloorTarget;
}
export interface FloorFixture {
  id: string; kind: "compute" | "gateway"; name: string; line: string;
  /** Something about it needs a look: a pool with no runner online, a month over budget. */
  alert: boolean;
  label: string; open?: FloorTarget;
}
export interface Floor {
  rooms: FloorRoom[]; fixtures: FloorFixture[];
  /** One sentence that leads: the counts, then what needs a look. */
  summary: string;
  counts: { rooms: number; people: number; agents: number; waiting: number; running: number; over: number };
}

export interface FloorInput {
  role: string; isOperator?: boolean; meId: string;
  /** The teams the viewer may see: every workspace for admins, their own for everyone else. */
  workspaces: { id: string; name: string; slug?: string | undefined }[];
  /** The directory (titles and teams); null or absent when the viewer has none (guests, or an older portal). */
  people?: Person[] | null;
  /** Pending agent requests. Those not the viewer's own are kept only when the viewer may open Approvals. */
  requests?: AgentRequest[];
  bots?: TeamBot[];
  orders?: ControlOrder[];
  pools?: ComputePools;
  /** Kept only when the viewer may open the AI Gateway section. */
  gateway?: GatewayView;
}

export const LOBBY_ID = "__lobby";
const NEAR = 0.8;

/** Use the same complete-group rule as the Mine list, and only existing, valid workspace short names. */
function roomDisplayNames(workspaces: FloorInput["workspaces"]): Map<string, string> {
  const ids = new Set(workspaces.flatMap((w) => typeof w.id === "string" ? [w.id.toLowerCase(), bare(w.id).toLowerCase()] : []));
  const groups = new Map<string, FloorInput["workspaces"]>();
  const seen = new Set<string>();
  for (const w of workspaces) {
    const id = bare(w.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (typeof w.name !== "string" || !w.name.trim()) continue;
    const same = groups.get(w.name) ?? [];
    same.push(w);
    groups.set(w.name, same);
  }
  const labels = new Map<string, string>();
  for (const [name, group] of groups) {
    if (group.length < 2) continue;
    const slugs = group.map((w) => typeof w.slug === "string" ? w.slug.trim() : "");
    // Workspace slug grammar: 1–48 lowercase letters, digits and internal dashes.
    if (slugs.some((slug) => !/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(slug) || ids.has(slug))
      || new Set(slugs.map((slug) => slug.toLowerCase())).size !== group.length) continue;
    for (const [i, w] of group.entries()) labels.set(w.id, `${name} (${slugs[i]})`);
  }
  return labels;
}

/** Build the plan. Every element is filtered by what the viewer's role may already see, and opens only where it may go. */
export function buildFloor(input: FloorInput): Floor {
  const role = input.role;
  const op = input.isOperator === true;
  const may = (section: SectionId) => canOpenSection(section, role, op);
  const to = (section: SectionId, params?: Record<string, string>): FloorTarget | undefined => (may(section) ? (params ? { section, params } : { section }) : undefined);
  const guest = role === "guest";
  const canApprove = may("approvals");

  const rooms = new Map<string, FloorRoom>();
  const order: string[] = [];
  const room = (id: string, name: string, lobby = false): FloorRoom => {
    let r = rooms.get(id);
    if (!r) {
      r = { id, name, lobby, people: [], agents: [], waiting: 0, running: 0, state: "calm", label: "", open: lobby ? undefined : to("workspaces", { workspace: id }) };
      rooms.set(id, r);
      order.push(id);
    }
    return r;
  };
  const displayNames = roomDisplayNames(input.workspaces);
  for (const w of input.workspaces) {
    const id = bare(w.id);
    if (!id || rooms.has(id)) continue;
    const r = room(id, w.name || "Untitled team");
    const display = displayNames.get(w.id);
    if (display) r.displayName = display;
  }
  const lobby = () => room(LOBBY_ID, "Not in a team", true);
  /** A thing for a team the viewer cannot see goes nowhere: it is left off rather than shown in the lobby. */
  const roomFor = (teamId: string | null | undefined): FloorRoom | null => {
    if (!teamId) return lobby();
    return rooms.get(bare(teamId)) ?? null;
  };

  // Requests: an approver sees everyone's; everyone else only their own.
  const requests = (input.requests ?? []).filter((r) => !r.status || r.status === "pending").filter((r) => canApprove || r.userId === input.meId);
  const waitingBy = new Map<string, AgentRequest[]>();
  for (const r of requests) { const list = waitingBy.get(r.userId) ?? []; list.push(r); waitingBy.set(r.userId, list); }

  // People. Guests get no directory (as in People), so their plan has rooms and agents only.
  const people = guest ? [] : (input.people ?? []);
  for (const p of people) {
    const mine = waitingBy.get(p.userId) ?? [];
    const you = p.userId === input.meId;
    const open = mine.length ? (canApprove ? to("approvals", { id: mine[0].id }) : to("requests")) : to("people");
    const teams = (p.teams ?? []).flatMap((t) => { const r = rooms.get(bare(t.workspaceId)); return r ? [{ r, lead: t.lead }] : []; });
    const here = teams.length ? teams : (p.teams?.length ? [] : [{ r: lobby(), lead: false }]);
    for (const { r, lead } of here) {
      r.people.push({ id: p.userId, name: p.name || "Someone", lead, you, waiting: mine.length, label: personLabel(p.name || "Someone", you, lead, mine.length, canApprove), open });
    }
  }
  // The viewer's own waiting requests still show when the directory is missing (a guest, an older portal).
  const meShown = [...rooms.values()].some((r) => r.people.some((p) => p.you));
  const myWaiting = waitingBy.get(input.meId) ?? [];
  if (!meShown && myWaiting.length) {
    const r = lobby();
    r.people.push({ id: input.meId, name: "You", lead: false, you: true, waiting: myWaiting.length, label: personLabel("You", true, false, myWaiting.length, canApprove), open: to("requests") });
  }
  // Each room counts each request once, however many of its people share the same requester.
  for (const r of rooms.values()) r.waiting = new Set(r.people.flatMap((p) => (waitingBy.get(p.id) ?? []).map((q) => q.id))).size;

  // Agents: team bots stand in their team's room; organisation-wide bots in the lobby.
  for (const b of input.bots ?? []) {
    const r = roomFor(b.workspaceId);
    if (!r) continue;
    r.agents.push({ id: `bot:${b.id}`, name: b.name || "Team bot", kind: "bot", running: false, waiting: false, face: botFace(b), label: `Team bot ${b.name || "without a name"}${b.role ? `, ${b.role}` : ""}.`, open: to("teambots") });
  }
  // Shared Agent runs the viewer may read (the Agent runs's own list). Only runs going or waiting are drawn.
  for (const o of input.orders ?? []) {
    for (const run of o.runs ?? []) {
      const running = run.outcome === "in_flight";
      const waiting = !running && (run.outcome === "waiting" || !!run.pendingDecision);
      if (!running && !waiting) continue;
      const r = roomFor(run.team?.id ?? o.team?.id);
      if (!r) continue;
      const title = run.title || o.title || "Agent run";
      const who = run.assignee ? ` by ${run.assignee}` : "";
      r.agents.push({ id: `run:${o.id}:${run.taskId}`, name: title, kind: "run", running, waiting, face: { seed: `${o.id}:${run.taskId}` }, label: `Agent run “${title}”${who}: ${running ? "running" : "waiting"}.`, open: to("controlroom") });
      if (running) r.running++;
    }
  }

  // Budgets: only for a viewer who may open the AI Gateway (admins), as the Gateway section shows them.
  const gateway = may("gateway") ? input.gateway : undefined;
  for (const u of gateway?.usage.byWorkspace ?? []) {
    if (!u.workspaceId || u.budgetMicros <= 0) continue;
    const r = rooms.get(bare(u.workspaceId));
    if (!r) continue;
    const share = u.spentMicros / u.budgetMicros;
    r.budget = { spentMicros: u.spentMicros, budgetMicros: u.budgetMicros, level: share >= 1 ? "over" : share >= NEAR ? "near" : "ok" };
  }

  // Compute: per-team counts from pools the viewer runs (owned), shown in the team's room.
  if (!guest) for (const p of input.pools?.owned ?? []) {
    for (const t of p.teams) {
      const r = rooms.get(bare(t.id));
      if (!r) continue;
      const c = r.compute ?? { running: 0, queued: 0 };
      c.running += t.counts.running; c.queued += t.counts.queued;
      r.compute = c;
    }
  }

  // Fixtures along the wall.
  const fixtures: FloorFixture[] = [];
  if (!guest) {
    for (const p of input.pools?.owned ?? []) {
      const online = p.runners.filter((x) => x.online).length;
      const running = p.teams.reduce((n, t) => n + t.counts.running, 0);
      const alert = p.status === "draining" || online === 0;
      const line = `${plural(online, "runner")} online · ${running} running · ${p.queued} waiting${p.status === "draining" ? " · draining" : ""}`;
      fixtures.push({ id: `pool:${p.id}`, kind: "compute", name: p.name || "Compute pool", line, alert, label: `Shared compute pool ${p.name || "without a name"}: ${line}.`, open: to("compute") });
    }
    for (const p of input.pools?.granted ?? []) {
      const online = p.runners.filter((x) => x.online).length;
      const c = p.share.counts;
      const alert = online === 0;
      const line = `your team: ${c.running} of ${p.share.maxConcurrent} running · ${c.queued} waiting`;
      fixtures.push({ id: `pool:${p.id}`, kind: "compute", name: p.name || "Compute pool", line, alert, label: `Shared compute pool ${p.name || "without a name"}${p.owner ? ` from ${p.owner}` : ""}: ${line}.`, open: to("compute") });
    }
  }
  if (gateway?.gateway.enabled) {
    const u = gateway.usage;
    const limit = gateway.gateway.monthlyBudgetMicros;
    const over = limit > 0 && u.spentMicros >= limit;
    const line = limit > 0 ? `${formatUsd(u.spentMicros)} of ${formatUsd(limit)} this month` : `${formatUsd(u.spentMicros)} this month, no monthly limit`;
    fixtures.push({ id: "gateway", kind: "gateway", name: "AI budgets", line, alert: over, label: `AI budgets: ${line}${over ? ", over the monthly budget" : ""}.`, open: to("gateway") });
  }

  // An empty lobby is not drawn.
  const list = order.flatMap((id) => rooms.get(id) ?? []).filter((r) => !r.lobby || r.people.length || r.agents.length);
  for (const r of list) {
    r.state = r.budget?.level === "over" ? "over" : r.waiting > 0 ? "waiting" : r.running > 0 ? "busy" : "calm";
    r.label = roomLabel(r);
  }
  // Rooms with something to look at come first, then by name; the lobby is always last.
  const rank: Record<RoomState, number> = { over: 0, waiting: 1, busy: 2, calm: 3 };
  list.sort((a, b) => Number(a.lobby) - Number(b.lobby) || rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));

  const uniquePeople = new Set(list.flatMap((r) => r.people.map((p) => p.id)));
  const counts = {
    rooms: list.filter((r) => !r.lobby).length,
    people: uniquePeople.size,
    agents: list.reduce((n, r) => n + r.agents.length, 0),
    waiting: new Set([...waitingBy.values()].flat().map((q) => q.id)).size,
    running: list.reduce((n, r) => n + r.running, 0),
    over: list.filter((r) => r.state === "over").length,
  };
  return { rooms: list, fixtures, counts, summary: summaryOf(list, fixtures, counts, canApprove) };
}

function personLabel(name: string, you: boolean, lead: boolean, waiting: number, canApprove: boolean): string {
  const who = you ? (name === "You" ? "You" : `${name} (you)`) : name;
  const role = lead ? ", team lead" : "";
  if (!waiting) return `${who}${role}.`;
  const what = `${plural(waiting, "agent request")} waiting for a decision`;
  return `${who}${role}: ${what}${canApprove ? "" : you ? ", in Requests" : ""}.`;
}

function roomLabel(r: FloorRoom): string {
  const parts: string[] = [];
  parts.push(r.lobby ? "Not in a team" : `Team ${r.displayName ?? r.name}`);
  const bits: string[] = [];
  if (r.people.length) bits.push(plural(r.people.length, "person", "people"));
  const bots = r.agents.filter((a) => a.kind === "bot").length;
  if (bots) bits.push(plural(bots, "team bot"));
  if (r.running) bits.push(`${plural(r.running, "agent run")} going`);
  const stuck = r.agents.filter((a) => a.waiting).length;
  if (stuck) bits.push(`${plural(stuck, "agent run")} waiting`);
  if (r.waiting) bits.push(`${plural(r.waiting, "request")} waiting for a decision`);
  if (r.compute && (r.compute.running || r.compute.queued)) bits.push(`${r.compute.running} compute ${r.compute.running === 1 ? "job" : "jobs"} running, ${r.compute.queued} queued`);
  if (r.budget) bits.push(r.budget.level === "over" ? `over its AI budget (${formatUsd(r.budget.spentMicros)} of ${formatUsd(r.budget.budgetMicros)})` : r.budget.level === "near" ? `near its AI budget (${formatUsd(r.budget.spentMicros)} of ${formatUsd(r.budget.budgetMicros)})` : `${formatUsd(r.budget.spentMicros)} of its ${formatUsd(r.budget.budgetMicros)} AI budget`);
  return `${parts[0]}: ${bits.length ? bits.join(", ") : "nobody here you can see"}.`;
}

function summaryOf(rooms: FloorRoom[], fixtures: FloorFixture[], c: Floor["counts"], canApprove: boolean): string {
  if (!rooms.length && !fixtures.length) return "Nothing to show yet: you are not in a team, and no team bots or shared runs are visible to you.";
  const head = [plural(c.rooms, "team"), ...(c.people ? [plural(c.people, "person", "people")] : []), ...(c.agents ? [plural(c.agents, "agent")] : [])].join(", ");
  const look: string[] = [];
  const over = rooms.filter((r) => r.state === "over");
  if (over.length) look.push(`${names(over)} ${over.length === 1 ? "is" : "are"} over budget`);
  if (c.waiting) {
    const where = rooms.filter((r) => r.waiting > 0 && !r.lobby);
    look.push(`${plural(c.waiting, canApprove ? "request" : "request of yours")} waiting${where.length ? ` in ${names(where)}` : ""}`);
  }
  if (c.running) look.push(`${plural(c.running, "agent run")} going`);
  const alerts = fixtures.filter((f) => f.alert);
  if (alerts.length) look.push(`${names(alerts)} ${alerts.length === 1 ? "needs" : "need"} a look`);
  return look.length ? `${head}. ${cap(look.join("; "))}.` : `${head}. All quiet: nothing waiting, nothing running, no team over budget.`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function names(xs: { name: string }[]): string {
  const n = xs.map((x) => x.name);
  if (n.length > 3) return `${n.slice(0, 2).join(", ")} and ${n.length - 2} more`;
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}
