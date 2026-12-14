// Team workspaces on a portal (pure; tested in tests/teamLogic.test.ts). A person can be signed in to a portal and have nowhere
// to work: the first operator of a new portal has no organisation (the portal creates none at setup), and someone who joined by an
// invite that named no workspace is in an organisation with no workspace. `teamGaps` finds those states; `createTeamSpace` fills them.
import type { AccountNode, Context, ContextsTree, OrgNode } from "@mini/types";
import { HostError } from "../../api/client";

export type TeamGap =
  | { kind: "no-org"; account: AccountNode }
  | { kind: "no-workspace"; account: AccountNode; org: OrgNode; canCreate: boolean };

/** Organisation roles that may create a workspace (`Perm::CreateWorkspace` on the portal). */
const CAN_CREATE = new Set(["owner", "admin"]);

/** Every signed-in account that has no organisation, and every organisation of one that has no workspace. */
export function teamGaps(tree: ContextsTree | null | undefined): TeamGap[] {
  const out: TeamGap[] = [];
  for (const account of tree?.accounts ?? []) {
    if (account.status === "signed_out") continue;
    if (!account.orgs?.length) { out.push({ kind: "no-org", account }); continue; }
    for (const org of account.orgs) {
      if (!org.workspaces?.length) out.push({ kind: "no-workspace", account, org, canCreate: CAN_CREATE.has(String(org.role).toLowerCase()) });
    }
  }
  return out;
}

export const NAME_MAX = 60;
export interface TeamForm { team: string; workspace: string }
export type TeamErrors = Partial<Record<keyof TeamForm, string>>;

/** Mail providers whose name says nothing about the person's team (the first label, or the whole domain when it has a fixed form). */
const PUBLIC_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "zoho.com",
  "aol.com", "mail.com", "qq.com", "163.com", "msn.com", "fastmail.com", "hey.com",
]);
/** Providers that run on many country domains (yahoo.co.uk, gmx.de, yandex.ru): any domain whose first label is one of these. */
const PUBLIC_MAIL_LABELS = new Set(["yahoo", "gmx", "yandex"]);

/** Whether the domain is a mail provider, an IP address or a local name, none of which names a team. */
export function isGenericDomain(domain: string): boolean {
  const d = domain.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!d?.includes(".") || d === "localhost" || d.endsWith(".localhost") || d.endsWith(".local")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(d) || d.includes(":")) return true;
  return PUBLIC_MAIL.has(d) || PUBLIC_MAIL_LABELS.has(d.split(".")[0] ?? "");
}

/**
 * A suggested team name: the company part of a work email ("ada@acme.co.uk" gives "Acme"); for a public mail address, an IP address or
 * localhost, the person's display name plus " team"; and with no name either, nothing (the field shows a placeholder instead).
 */
export function defaultTeamName(account: Pick<AccountNode, "user">): string {
  const domain = (account.user?.email ?? "").split("@")[1] ?? "";
  if (domain && !isGenericDomain(domain)) {
    const label = domain.toLowerCase().split(".")[0] ?? "";
    if (label) return label.charAt(0).toUpperCase() + label.slice(1);
  }
  const name = (account.user?.name ?? "").trim();
  return name ? `${name} team`.slice(0, NAME_MAX) : "";
}
/** What the empty team field shows when nothing could be suggested. */
export const TEAM_PLACEHOLDER = "The name of your company or group";
export const DEFAULT_TEAM_WORKSPACE = "General";

/** Problems with the form, by field. The team name is only asked when there is no organisation yet. */
export function validateTeamForm(f: TeamForm, gap: TeamGap, existing: string[] = []): TeamErrors {
  const e: TeamErrors = {};
  const check = (v: string, what: string): string | undefined => {
    const n = v.trim();
    if (!n) return `Give the ${what} a name.`;
    if (n.length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
    return undefined;
  };
  if (gap.kind === "no-org") { const t = check(f.team, "team"); if (t) e.team = t; }
  const w = check(f.workspace, "workspace");
  if (w) e.workspace = w;
  else if (existing.some((x) => x.toLowerCase() === f.workspace.trim().toLowerCase())) e.workspace = "There is already a workspace with that name.";
  return e;
}

/** What the person is told when the portal says no, in the words of this step (the portal's own sentence is for the log). */
export function teamError(e: unknown, gap: TeamGap): string {
  const code = e instanceof HostError ? e.code : undefined;
  const status = e instanceof HostError ? e.status : undefined;
  if (code === "forbidden" || status === 403) {
    return gap.kind === "no-org"
      ? "Only the person who runs this portal can start the team. Ask them to add you to an organisation."
      : "Only an owner or admin of the organisation can add a workspace. Ask one of them to add you to one.";
  }
  if (code === "conflict" || status === 409) return "That name is already taken on this portal. Choose another.";
  if (code === "upstream_error" || code === "timeout") return "The portal did not answer. Check the connection and try again.";
  return e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";
}

/** What a portal create answers with: the new thing under its own name, or (older portals) at the top level. */
export interface PortalCreated { org?: { id?: unknown }; workspace?: { id?: unknown }; id?: unknown }

/** The calls the step makes, so tests can stand in for the host. */
export interface TeamApi {
  portal: (account: string, method: string, path: string, body?: unknown) => Promise<PortalCreated>;
  refreshAccount: (account: string) => Promise<unknown>;
}

const enc = encodeURIComponent;

/**
 * Creates what is missing: the organisation (if the person has none), then its first workspace. The account's cached view is refreshed
 * after every portal write so the host accepts the new workspace as a place to switch to, even when the second call fails (a retry
 * then finds the organisation and only makes the workspace). Returns the context to switch to.
 */
/** The portal answers a create with the new thing under its own name (`{ org }`, `{ workspace }`); read the id from there. */
function idOf(res: PortalCreated | null | undefined, key: "org" | "workspace"): string {
  return String(res?.[key]?.id ?? res?.id ?? "");
}

export async function createTeamSpace(api: TeamApi, gap: TeamGap, f: TeamForm, onOrgCreated?: (orgId: string) => void): Promise<Context> {
  const account = gap.account.id;
  let orgId = gap.kind === "no-workspace" ? gap.org.id : "";
  if (gap.kind === "no-org") {
    const org = await api.portal(account, "POST", "orgs", { name: f.team.trim() });
    orgId = idOf(org, "org");
    if (orgId) onOrgCreated?.(orgId);
    await api.refreshAccount(account);
  }
  if (!orgId) throw new Error("The portal did not return the new team. Try again.");
  const ws = await api.portal(account, "POST", `orgs/${enc(orgId)}/workspaces`, { name: f.workspace.trim() });
  await api.refreshAccount(account);
  const raw = idOf(ws, "workspace");
  if (!raw) throw new Error("The portal did not return the new workspace. Try again.");
  return { account, org: orgId, workspace: `${account}/${raw}` };
}
