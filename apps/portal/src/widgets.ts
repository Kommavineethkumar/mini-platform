// Widgets of the Portal app (CONTRACT § 3.7): "Waiting for approval" and "Organisation", and the shape all of them share
// ("Projects" is in projectsWidget.ts). Pure: the worker reads the portal and hands what it got here, so the shaping is tested
// without a host. It is bundled into worker.js, so nothing here or in what it imports may need a browser.

export const APP_ID = "dev.mini.portal";
type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
type Open = { app: string; view: string; params?: { section: string; request?: string; tab?: string; project?: string } };

export interface PortalWidget {
  kind: "list" | "empty";
  title: string; subtitle?: string; updatedAt: number;
  /** The count a card leads with; `subtitle` says what it counts. */
  value?: number;
  /** The word beside a count that is not the number of rows. */
  unit?: string;
  items?: { id: string; title: string; subtitle?: string; badge?: string; time?: number; tint?: Tint; icon: string; private?: boolean; open: Open }[];
  footer?: { text: string; open: Open };
  empty?: { text: string; icon?: string };
  glance?: { text: string; icon: string; tint?: Tint };
}

/** What a portal request row has, as far as the widget cares (`GET /orgs/{o}/agent-requests`). */
export interface RequestRow { id?: unknown; summary?: unknown; risk?: unknown; status?: unknown; createdAt?: unknown; expiresAt?: unknown; user?: { name?: unknown } | null }

export const section = (s: string, more?: { request?: string; tab?: string; project?: string }): Open => ({ app: APP_ID, view: "main", params: { section: s, ...more } });
const REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** The request a row of the widget opens the Portal on (`{ section: "approvals", request }`), or nothing for any other params. */
export function requestParam(params: unknown): string | undefined {
  const p = params && typeof params === "object" ? (params as { section?: unknown; request?: unknown }) : {};
  return p.section === "approvals" && typeof p.request === "string" && REQUEST_ID.test(p.request) ? p.request : undefined;
}
/** Where the "Waiting for approval" widget leads: Approvals on one request, or a member's own agent requests. */
export function spotParams(params: unknown): Record<string, string> | undefined {
  const id = requestParam(params);
  if (id) return { id };
  const p = params && typeof params === "object" ? (params as { section?: unknown; tab?: unknown }) : {};
  return p.section === "requests" && p.tab === "agent" ? { tab: "agent" } : undefined;
}
/** "under a minute", "12 min", "3 h", "2 days": how long something has waited, or has left. */
function span(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000), h = Math.floor(min / 60);
  return min < 1 ? "under a minute" : min < 60 ? `${min} min` : h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}
/** With this little left, a row says when the request runs out instead of how long it has waited. */
const SOON_MS = 30 * 60_000;
const MAX_ROWS = 6;
const RISK_RANK: Record<string, number> = { high: 2, medium: 1, low: 0 };

/** One line of text: control characters and runs of space go, long text ends in an ellipsis. */
export function oneLine(v: unknown, max: number): string {
  const t = (typeof v === "string" ? v : "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : t;
}
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** No signed-in portal account (a local workspace), or no organisation in the context. */
export function notConnected(title: string, reason: "account" | "org", now = Date.now()): PortalWidget {
  return {
    kind: "empty", title, updatedAt: now, empty: { text: reason === "account" ? "Open a team workspace to see this, or connect an account." : "Open a team workspace in Mini to see this.", icon: reason === "account" ? "user" : "org" },
    ...(reason === "account" ? { footer: { text: "Connect an account", open: { app: "core", view: "settings", params: { section: "accounts" } } } } : {}),
  };
}

/**
 * Requests waiting for a decision: a person's own and the ones routed to them, the most serious first, then the longest wait.
 * A row opens the Portal on that request; nothing is decided here. A member decides none, so theirs open among their own requests.
 */
export function approvalsWidget(rows: RequestRow[], orgName: string | undefined, now = Date.now(), role?: unknown): PortalWidget {
  const title = "Waiting for approval";
  const waiting = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r === "object" && r.status === "pending" && !(num(r.expiresAt) !== undefined && (r.expiresAt as number) <= now))
    .sort((a, b) => (RISK_RANK[String(b.risk)] ?? 0) - (RISK_RANK[String(a.risk)] ?? 0) || (num(a.createdAt) ?? 0) - (num(b.createdAt) ?? 0));
  const org = oneLine(orgName, 60) || undefined;
  if (!waiting.length) return { kind: "empty", title, subtitle: org, updatedAt: now, empty: { text: "Nothing is waiting for your approval.", icon: "check" }, glance: { text: "None waiting", icon: "hand", tint: "ok" } };
  const worst = waiting.some((r) => r.risk === "high") ? "danger" : waiting.some((r) => r.risk === "medium") ? "warn" : "accent";
  const decides = role !== "member" && role !== "guest";
  const mine = section("requests", { tab: "agent" });
  const items = waiting.slice(0, MAX_ROWS).map((r, i) => {
    const who = oneLine(r.user?.name, 40);
    const risk = r.risk === "high" || r.risk === "medium" || r.risk === "low" ? `${r.risk[0]?.toUpperCase()}${r.risk.slice(1)} risk` : "";
    const at = num(r.createdAt), until = num(r.expiresAt);
    const wait = until !== undefined && until - now < SOON_MS ? `runs out in ${span(until - now)}` : at ? `waiting ${span(now - at)}` : "";
    const sub = [risk, wait, who].filter(Boolean).join(" · ");
    const id = typeof r.id === "string" && REQUEST_ID.test(r.id) ? r.id : undefined;
    const tint: Tint | undefined = r.risk === "high" ? "danger" : r.risk === "medium" ? "warn" : undefined;
    return {
      id: oneLine(r.id, 100) || `r${i}`, title: oneLine(r.summary, 90) || "A request", ...(sub ? { subtitle: sub } : {}),
      ...(tint ? { tint } : {}), icon: "hand", private: true, open: !decides ? mine : section("approvals", id ? { request: id } : undefined),
    };
  });
  const more = waiting.length - items.length;
  return {
    kind: "list", title, value: waiting.length, subtitle: decides ? "waiting" : "with an admin", updatedAt: now, items,
    footer: { text: [more > 0 ? `${more} more` : decides ? "Open approvals" : "Open your requests", org].filter(Boolean).join(" · "), open: decides ? section("approvals") : mine },
    glance: { text: `${waiting.length} waiting`, icon: "hand", tint: worst },
  };
}

/** What `organisationWidget` is given: any part can be missing (a member cannot read the admin overview). */
export interface OrgFacts {
  name?: unknown; role?: unknown;
  /** The org's teams (workspaces), as the portal lists them. */
  teams?: { name?: unknown }[] | null;
  /** `GET /orgs/{o}/overview`, administrators only. */
  overview?: { members?: { active?: unknown } | number; invited?: unknown; devices?: { byStatus?: { pending?: unknown } }; pendingApprovals?: { total?: unknown } | number } | null;
}


/** The organisation in a few counts: members, invitations, devices waiting and approvals (administrators), and the teams (everyone). */
export function organisationWidget(f: OrgFacts, now = Date.now()): PortalWidget {
  const title = "Organisation";
  const name = oneLine(f.name, 60);
  if (!name) return { kind: "empty", title, updatedAt: now, empty: { text: "No organisation found on this portal.", icon: "org" } };
  const items: NonNullable<PortalWidget["items"]> = [];
  const row = (id: string, label: string, n: number | undefined, icon: string, sec: string, tint?: Tint) => {
    if (n === undefined) return;
    items.push({ id, title: label, badge: String(n), icon, ...(tint && n > 0 ? { tint } : {}), private: false, open: section(sec) });
  };
  const o = f.overview ?? null;
  const members = o ? num(typeof o.members === "object" ? o.members?.active : o.members) : undefined;
  row("members", "Members", members, "users", "people");
  row("invited", "Invitations waiting", o ? num(o.invited) : undefined, "mail", "people", "accent");
  row("devices", "Devices waiting", o ? num(o.devices?.byStatus?.pending) : undefined, "laptop", "devices", "warn");
  row("approvals", "Approvals waiting", o ? num(typeof o.pendingApprovals === "object" ? o.pendingApprovals?.total : o.pendingApprovals) : undefined, "hand", "approvals", "warn");
  const teams = Array.isArray(f.teams) ? f.teams : undefined;
  row("teams", "Teams", teams?.length, "layers", "workspaces");
  const waiting = (o ? (num(o.invited) ?? 0) + (num(o.devices?.byStatus?.pending) ?? 0) + (num(typeof o.pendingApprovals === "object" ? o.pendingApprovals?.total : o.pendingApprovals) ?? 0) : 0);
  // The figure a card leads with has its word: what waits, else how many people there are, else (a member) how many teams.
  const [value, word] = waiting > 0 ? [waiting, "to review"] : members !== undefined ? [members, members === 1 ? "member" : "members"] : [teams?.length, teams?.length === 1 ? "team" : "teams"];
  return {
    kind: "list", title, ...(value === undefined ? {} : { value, unit: word, subtitle: word }), updatedAt: now, items,
    footer: { text: `Open the Portal · ${name}`, open: { app: APP_ID, view: "main" } },
    glance: { text: oneLine(waiting > 0 ? `${waiting} to review` : name, 24), icon: "org", ...(waiting > 0 ? { tint: "warn" as Tint } : {}) },
  };
}
