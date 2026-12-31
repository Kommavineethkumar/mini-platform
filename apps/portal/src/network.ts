// The people network: who reports to whom, which bots each person owns, and which bots hand work to which.
// Data from `GET /orgs/{org}/network` (docs/superpowers/specs/2026-11-19-people-network-design.md), the pure helpers the
// canvas and the detail panel share, and a small deterministic layout. No dependencies.
import { mini, toPortalError } from "./host";
import { getAccount, orMissing } from "./portal";

// ---------------------------------------------------------------- types

export type NetTier = "strong" | "good" | "weak" | "cold";
export type NetRole = "owner" | "admin" | "member" | "guest";
export type NetAccepts = "owner" | "team" | "org";
export type NetTaskState = "running" | "queued" | "waiting" | "done" | "failed";
export type NetLinkState = "running" | "queued" | "waiting" | "idle";

export interface NetTeam { id: string; name: string }

export interface NetPerson {
  userId: string;
  name: string;
  email: string;
  title: string | null;
  role: NetRole;
  managerUserId: string | null;
  teams: NetTeam[];
  joinedAt: number | null;
}

export interface NetWork {
  running: number; queued: number; waiting: number;
  done7: number; done30: number; done90: number; failed90: number;
  lastActiveAt: number | null;
}

export interface NetScorePart { label: string; points: number }

export interface NetScore {
  value: number;
  trust: number;
  tier: NetTier;
  level: number;
  rank: string;
  nextLevelAt: number | null;
  parts: NetScorePart[];
  explain: string;
}

export interface NetWorksOn { kind: string; id: string; name: string; count: number }
export interface NetBadge { id: string; label: string; earned: boolean }
export interface NetTask { taskId: string; title: string; state: NetTaskState; at: number | null }

export interface NetBot {
  address: string;
  name: string;
  role: string;
  ownerUserId: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  acceptsFrom: NetAccepts;
  createdAt: number | null;
  work: NetWork;
  score: NetScore;
  worksOn: NetWorksOn[];
  badges: NetBadge[];
  recent: NetTask[];
}

export interface NetLink {
  id: string;
  from: string;
  to: string;
  kind: "delegates";
  count90: number;
  lastAt: number | null;
  live: boolean;
  state: NetLinkState;
  /** `null` when there is none, or the caller cannot read it. */
  latest: NetTask | null;
}

export interface NetworkData {
  generatedAt: number;
  canManage: boolean;
  viewerUserId: string | null;
  people: NetPerson[];
  bots: NetBot[];
  links: NetLink[];
}

export type Selection = { kind: "person"; id: string } | { kind: "bot"; id: string } | null;

/** A world position. Layout maps are keyed by `userId` for people and `address` for bots (the two never collide). */
export interface Pt { x: number; y: number }

// ---------------------------------------------------------------- fetch and normalise

/** The network for an organisation; `null` from a portal without the route. */
export async function fetchNetwork(org: string): Promise<NetworkData | null> {
  const r = await orMissing(netReq("GET", `/orgs/${encodeURIComponent(org)}/network`));
  return r === null ? null : normNetwork(r);
}

// portal.ts keeps its request wrapper private; this is the same three lines, so errors read the same everywhere.
async function netReq<T = unknown>(method: string, path: string): Promise<T> {
  const account = getAccount();
  if (!account) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  try {
    return (await mini.portal.request<T>(account, method, path)) as T;
  } catch (e) {
    throw toPortalError(e);
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const count = (v: unknown): number => Math.max(0, Math.floor(num(v)));
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

const TIERS = ["strong", "good", "weak", "cold"] as const;
const ROLES = ["owner", "admin", "member", "guest"] as const;
const ACCEPTS = ["owner", "team", "org"] as const;
const TASK_STATES = ["running", "queued", "waiting", "done", "failed"] as const;
const LINK_STATES = ["running", "queued", "waiting", "idle"] as const;

function normTask(r: any): NetTask | null {
  const taskId = str(r?.taskId);
  if (!taskId) return null;
  return { taskId, title: text(r?.title), state: oneOf(r?.state, TASK_STATES, "queued"), at: time(r?.at) };
}

function normPersonRow(r: any): NetPerson | null {
  const userId = str(r?.userId);
  if (!userId) return null;
  const email = text(r?.email);
  return {
    userId,
    name: str(r?.name) ?? (email || "Someone"),
    email,
    title: str(r?.title),
    role: oneOf(r?.role, ROLES, "member"),
    managerUserId: str(r?.managerUserId),
    teams: arr(r?.teams).map((t) => ({ id: text(t?.id), name: text(t?.name) })).filter((t) => t.id || t.name),
    joinedAt: time(r?.joinedAt),
  };
}

function normScore(r: any): NetScore {
  const next = r?.nextLevelAt;
  return {
    value: Math.max(0, Math.round(num(r?.value) * 10) / 10),
    trust: Math.max(0, Math.min(100, Math.round(num(r?.trust)))),
    tier: oneOf(r?.tier, TIERS, "cold"),
    level: Math.max(1, Math.floor(num(r?.level, 1))),
    rank: text(r?.rank, "Intern") || "Intern",
    nextLevelAt: typeof next === "number" && Number.isFinite(next) ? next : null,
    parts: arr(r?.parts).map((p) => ({ label: text(p?.label), points: num(p?.points) })).filter((p) => p.label),
    explain: text(r?.explain),
  };
}

function normBotRow(r: any): NetBot | null {
  const address = str(r?.address);
  if (!address) return null;
  const w = r?.work ?? {};
  return {
    address,
    name: str(r?.name) ?? address,
    role: text(r?.role),
    ownerUserId: str(r?.ownerUserId),
    workspaceId: str(r?.workspaceId),
    workspaceName: str(r?.workspaceName),
    acceptsFrom: oneOf(r?.acceptsFrom, ACCEPTS, "owner"),
    createdAt: time(r?.createdAt),
    work: {
      running: count(w.running), queued: count(w.queued), waiting: count(w.waiting),
      done7: count(w.done7), done30: count(w.done30), done90: count(w.done90), failed90: count(w.failed90),
      lastActiveAt: time(w.lastActiveAt),
    },
    score: normScore(r?.score),
    worksOn: arr(r?.worksOn).map((x) => ({ kind: text(x?.kind, "project"), id: text(x?.id), name: text(x?.name), count: count(x?.count) })).filter((x) => x.id || x.name),
    badges: arr(r?.badges).map((b) => ({ id: text(b?.id), label: text(b?.label), earned: b?.earned === true })).filter((b) => b.id && b.label),
    recent: arr(r?.recent).map(normTask).filter((t): t is NetTask => t !== null),
  };
}

function normLinkRow(r: any): NetLink | null {
  const from = str(r?.from), to = str(r?.to);
  if (!from || !to || from === to) return null;
  return {
    id: str(r?.id) ?? `${from}→${to}`,
    from,
    to,
    kind: "delegates",
    count90: count(r?.count90),
    lastAt: time(r?.lastAt),
    live: r?.live === true,
    state: oneOf(r?.state, LINK_STATES, "idle"),
    latest: r?.latest ? normTask(r.latest) : null,
  };
}

/** Accept whatever the portal sends: rows without an id are dropped, duplicates keep the first, links need both bots. */
export function normNetwork(raw: unknown): NetworkData {
  const r: any = raw && typeof raw === "object" && (raw as any).network && typeof (raw as any).network === "object" ? (raw as any).network : raw;
  const dedupe = <T>(rows: (T | null)[], key: (t: T) => string): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const t of rows) if (t && !seen.has(key(t))) { seen.add(key(t)); out.push(t); }
    return out;
  };
  const people = dedupe(arr(r?.people).map(normPersonRow), (p) => p.userId);
  const bots = dedupe(arr(r?.bots).map(normBotRow), (b) => b.address);
  const botIds = new Set(bots.map((b) => b.address));
  const links = dedupe(arr(r?.links).map(normLinkRow), (l) => l.id).filter((l) => botIds.has(l.from) && botIds.has(l.to));
  return {
    generatedAt: time(r?.generatedAt) ?? 0,
    canManage: r?.canManage === true,
    viewerUserId: str(r?.viewerUserId),
    people,
    bots,
    links,
  };
}

// ---------------------------------------------------------------- small pure helpers

/** 32-bit FNV-1a: a stable number for an id. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The orb palette (design doc): peach→coral, pink→violet, sky→blue, mint→teal, lemon→orange. */
export const ORB_PALETTE: readonly (readonly [string, string])[] = [
  ["#ffd2b3", "#ff7a66"],
  ["#ffc2e2", "#9b6cf6"],
  ["#b8e6ff", "#3f7cf2"],
  ["#bff3da", "#17aa9a"],
  ["#fff0a8", "#fb8c3c"],
];

/** A soft radial orb for a person or bot, the same for the same id everywhere. */
export function orbGradient(id: string): string {
  const h = hashId(id);
  const [a, b] = ORB_PALETTE[h % ORB_PALETTE.length];
  // a little variation in where the light sits, so neighbours with the same pair don't look stamped
  const cx = 26 + ((h >>> 8) % 4) * 4, cy = 24 + ((h >>> 12) % 4) * 4;
  return `radial-gradient(circle at ${cx}% ${cy}%, #ffffff 0%, ${a} 22%, ${b} 100%)`;
}

/** The ring colour for a bot's tier. */
export function tierColorVar(t: NetTier): string {
  switch (t) {
    case "strong": return "var(--ok)";
    case "good": return "var(--link)";
    case "weak": return "var(--warn-ink)";
    default: return "var(--muted)";
  }
}

export const TIER_LABEL: Record<NetTier, string> = { strong: "Strong", good: "Good", weak: "Weak", cold: "Cold" };

const DAY = 86_400_000;
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "12s ago", "5 min ago", "today", "yesterday", "4 days ago", "3 months ago". `null` reads "never". */
export function relTime(ms: number | null, now: number = Date.now()): string {
  if (ms === null || !Number.isFinite(ms)) return "never";
  const d = now - ms;
  if (d < 1000) return "just now";
  if (d < 60_000) return `${Math.floor(d / 1000)}s ago`;
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "a month ago" : `${months} months ago`;
  const years = Math.floor(days / 365);
  return years <= 1 ? "a year ago" : `${years} years ago`;
}

/** How many sit directly below a person: their direct reports and the bots they own. A hub has at least one. */
export function hubCount(data: NetworkData, userId: string): number {
  let n = 0;
  for (const p of data.people) if (p.managerUserId === userId && p.userId !== userId) n++;
  for (const b of data.bots) if (b.ownerUserId === userId) n++;
  return n;
}

/** The viewer's reporting chain ("Your team"): the viewer, everyone above them, and everyone below them. */
export function chainOf(data: NetworkData, viewerUserId: string | null): Set<string> {
  const out = new Set<string>();
  const byId = new Map(data.people.map((p) => [p.userId, p]));
  if (!viewerUserId || !byId.has(viewerUserId)) return out;
  out.add(viewerUserId);
  // up: managers until the top (a loop in bad data stops at the first repeat)
  for (let m = byId.get(viewerUserId)?.managerUserId ?? null; m && byId.has(m) && !out.has(m); m = byId.get(m)?.managerUserId ?? null) out.add(m);
  // down: every report, breadth first
  const reports = new Map<string, string[]>();
  for (const p of data.people) if (p.managerUserId) reports.set(p.managerUserId, [...(reports.get(p.managerUserId) ?? []), p.userId]);
  const queue = [viewerUserId];
  const down = new Set<string>([viewerUserId]);
  while (queue.length) {
    for (const r of reports.get(queue.shift()!) ?? []) if (!down.has(r)) { down.add(r); out.add(r); queue.push(r); }
  }
  return out;
}

/** First name for a hub pill: "Lena Fischer" → "Lena"; an email reads up to the @. */
export function firstName(name: string): string {
  const n = name.trim();
  const at = n.indexOf("@");
  return (at > 0 ? n.slice(0, at) : n).split(/\s+/)[0] || n;
}

/** Bots that are doing something now. */
export function isWorking(b: NetBot): boolean { return b.work.running > 0; }

// ---------------------------------------------------------------- layout

// The reporting tree, as drawn in the mock: people in rows by level (the top manager first), each person centred over
// their reports; every bot sits in a band below the people, under its owner. Deterministic, so the same data always
// draws the same picture, and a change of manager moves the person to their new row. Cycles in old data are broken at
// the node that closes them, and a bot whose owner is not in the list goes to the end of the band.
// Where nobody has said who they report to, everyone is a top of their own: more than a row's worth of them stand in rows below the
// tree, so that a large organisation is a block of names and not one line too long to read.
const COL = 150, ROW = 150, BOT_GAP = 118, ROW_HOLDS = 12;

export function layoutNetwork(data: NetworkData, _prev?: Map<string, Pt>): Map<string, Pt> {
  const out = new Map<string, Pt>();
  if (!data.people.length && !data.bots.length) return out;
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.userId.localeCompare(b.userId));
  const ids = new Set(people.map((p) => p.userId));
  const up = new Map<string, string>();
  for (const p of people) if (p.managerUserId && p.managerUserId !== p.userId && ids.has(p.managerUserId)) up.set(p.userId, p.managerUserId);

  // break cycles: walk up from each node; the first node seen twice loses its manager link
  const state = new Map<string, 1 | 2>();
  for (const p of people) {
    const path: string[] = [];
    let at: string | undefined = p.userId;
    while (at !== undefined && !state.has(at)) {
      state.set(at, 1); path.push(at); at = up.get(at);
    }
    if (at !== undefined && state.get(at) === 1) up.delete(at);
    for (const id of path) state.set(id, 2);
  }

  const kids = new Map<string, string[]>();
  const roots: string[] = [];
  for (const p of people) {
    const m = up.get(p.userId);
    if (m) kids.set(m, [...(kids.get(m) ?? []), p.userId]);
    else roots.push(p.userId);
  }
  const depth = new Map<string, number>();
  const x = new Map<string, number>();
  let cursor = 0;
  const place = (id: string, d: number): void => {
    depth.set(id, d);
    const children = kids.get(id) ?? [];
    if (!children.length) { x.set(id, cursor * COL); cursor++; return; }
    const start = cursor;
    for (const c of children) place(c, d + 1);
    x.set(id, ((start + cursor - 1) / 2) * COL);
  };
  const alone = roots.filter((r) => !kids.has(r)), many = alone.length > ROW_HOLDS;
  for (const r of roots) if (!many || kids.has(r)) { place(r, 0); cursor++; }
  if (many) {
    const below = Math.max(-1, ...depth.values()) + 1, wide = Math.ceil(Math.sqrt(alone.length * 1.5)), from = Math.max(0, (cursor - wide) / 2);
    alone.forEach((id, i) => { x.set(id, (from + (i % wide)) * COL); depth.set(id, below + Math.floor(i / wide)); });
    cursor = Math.max(cursor, Math.ceil(from + wide));
  }
  for (const p of people) if (!x.has(p.userId)) { place(p.userId, 0); cursor++; } // a cycle left without a root

  let maxDepth = 0;
  for (const d of depth.values()) maxDepth = Math.max(maxDepth, d);
  for (const p of people) out.set(p.userId, { x: x.get(p.userId) ?? 0, y: (depth.get(p.userId) ?? 0) * ROW });

  // bots: under their owner, in name order, pushed right when they would touch
  const bandY = (maxDepth + 1) * ROW + 40;
  const bots = [...data.bots].sort((a, b) => {
    const xa = x.get(a.ownerUserId ?? "") ?? Infinity, xb = x.get(b.ownerUserId ?? "") ?? Infinity;
    return xa - xb || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.address.localeCompare(b.address);
  });
  let next = -Infinity;
  for (const b of bots) {
    const known = x.has(b.ownerUserId ?? "");
    const ownerX = known ? x.get(b.ownerUserId ?? "")! : cursor * COL;
    if (!known) cursor++;
    const bx = Math.max(ownerX, next + BOT_GAP);
    out.set(b.address, { x: bx, y: bandY });
    next = bx;
  }

  // centre the whole picture on the origin
  let minX = Infinity, maxX = -Infinity;
  for (const p of out.values()) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
  const mid = (minX + maxX) / 2;
  for (const [id, p] of out) out.set(id, { x: Math.round((p.x - mid) * 10) / 10, y: p.y });
  return out;
}

/** The world box around a set of positions, `null` when empty. */
export function boundsOf(pos: Iterable<Pt>): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pos) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

// ---------------------------------------------------------------- filters

export type NetFilter = "all" | "people" | "bots" | "leads" | "live";

/** A lead is a hub: a person with reports or bots. */
/** A lead has people reporting to them (bots they own do not make them a lead). */
export function isLead(data: NetworkData, userId: string): boolean { return data.people.some((p) => p.managerUserId === userId); }

/** Bots counted as live: working now, or at either end of a live delegation. */
export function liveBots(data: NetworkData): Set<string> {
  const out = new Set<string>();
  for (const b of data.bots) if (isWorking(b)) out.add(b.address);
  for (const l of data.links) if (l.live) { out.add(l.from); out.add(l.to); }
  return out;
}

/** Counts for the toolbar tabs. */
export function filterCounts(data: NetworkData): Record<NetFilter, number> {
  const leads = data.people.filter((p) => isLead(data, p.userId)).length;
  return { all: data.people.length + data.bots.length, people: data.people.length, bots: data.bots.length, leads, live: liveBots(data).size };
}

/**
 * The node ids that match a filter and a search (case-insensitive over name, title, email, role and team).
 * `null` means everything matches, so nothing needs dimming.
 */
export function matchingIds(data: NetworkData, filter: NetFilter, query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (filter === "all" && !q) return null;
  const live = filter === "live" ? liveBots(data) : null;
  const hit = (...fields: (string | null | undefined)[]) => !q || fields.some((f) => !!f && f.toLowerCase().includes(q));
  const out = new Set<string>();
  for (const p of data.people) {
    const kindOk = filter === "all" || filter === "people" || (filter === "leads" && isLead(data, p.userId));
    if (kindOk && hit(p.name, p.title, p.email, p.role, ...p.teams.map((t) => t.name))) out.add(p.userId);
  }
  for (const b of data.bots) {
    const kindOk = filter === "all" || filter === "bots" || (filter === "live" && live!.has(b.address));
    if (kindOk && hit(b.name, b.role, b.workspaceName, b.score.rank)) out.add(b.address);
  }
  return out;
}
