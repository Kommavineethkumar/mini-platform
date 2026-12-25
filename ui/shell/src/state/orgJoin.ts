// Joining an organisation, the parts that are on by default (flows ACC-03, ACC-04, ACC-06): the invite card before Accept,
// the line that says what joining did, the organisation's suggested apps with Add or Skip, and the "Sidebar updated" count.
//
// Pure. Everything here reads what Mini already holds: the invite text the person pasted (a portal address and a token,
// nothing more), the contexts tree after joining, the host's `catalog.changed` event (`{workspace, installed, suggested}`,
// sent when it applies the organisation's template on opening one of its workspaces) and the catalog's `suggested` mark.
// Nothing is fetched for the card; a suggested app is added only through the existing install flow on the person's press.
// The organisation's name, the role and the inviter are not in an invite link: The door (Labs, state/door.ts) reads them
// from the portal before Accept; by default they are shown once Mini has joined.
import * as MINI from "@mini/types/appIds";
import type { CatalogEntry } from "@mini/types";
import { ROLE_LABEL, isOrgRole } from "../../../../apps/portal/src/perms";

// ---------------------------------------------------------------- before Accept: the invite card

export interface InviteCardRow { label: string; value: string }
export interface InviteCard {
  /** The rows the invite itself carries. A field it does not carry has no row. */
  rows: InviteCardRow[];
  /** What the card cannot show before joining, said plainly. */
  note: string;
}

const hostOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try { return new URL(url).host || undefined; } catch { return undefined; }
};

/**
 * The card above Join for an invite. `invite` is the parsed invite (accountsLogic.parseInvite); `portal` is the portal address
 * the join will use (already normalised). Without a usable invite there is no card.
 */
export function inviteCard(invite: { portalUrl?: string; token: string } | undefined, portal: string | undefined): InviteCard | undefined {
  if (!invite?.token) return undefined;
  const linkHost = hostOf(invite.portalUrl);
  const host = linkHost ?? hostOf(portal);
  const rows: InviteCardRow[] = [];
  if (host) rows.push({ label: "Portal", value: linkHost ? `${host} (from the invite link)` : host });
  return {
    rows,
    note: host
      ? "An invite link carries the portal and a one-time code, not the organisation, your role or who invited you. Mini shows those once you join; nothing changes on this computer before you press Join."
      : "Enter the portal address from your invite. Mini shows the organisation and your role once you join.",
  };
}

// ---------------------------------------------------------------- after Accept: what joining did

/** "You joined Acme as Member." from the contexts tree; the role is left out when Mini does not know it. */
export function joinedLine(org: string | undefined, role: string | undefined): string | undefined {
  if (!org) return undefined;
  const label = isOrgRole(role) ? ROLE_LABEL[role] : undefined;
  return label ? `You joined ${org} as ${label}.` : `You joined ${org}.`;
}

/** What the host did when it applied the organisation's template to a workspace (`catalog.changed`). */
export interface TemplateResult { workspace: string; installed: string[]; suggested: string[]; at: number }

const ids = (v: unknown): string[] | undefined => Array.isArray(v)
  ? [...new Set(v.flatMap((x) => typeof x === "string" ? [x] : typeof (x as { packageId?: unknown })?.packageId === "string" ? [(x as { packageId: string }).packageId] : []))]
  : undefined;

/**
 * Read a `catalog.changed` event. Only the template's event counts: it names a workspace and carries both lists (the
 * portal's own catalog event sends an empty workspace, and any other shape is not about a template).
 */
export function parseTemplateEvent(ev: { type?: unknown; workspace?: unknown; installed?: unknown; suggested?: unknown }, at: number): TemplateResult | undefined {
  if (ev.type !== "catalog.changed" || typeof ev.workspace !== "string" || !ev.workspace) return undefined;
  const installed = ids(ev.installed), suggested = ids(ev.suggested);
  if (!installed || !suggested) return undefined;
  return { workspace: ev.workspace, installed, suggested, at };
}

/** Workspace ids are sometimes written with their account in front (`acct/ws`): the same workspace either way. */
export const sameWorkspace = (a: string | undefined, b: string | undefined): boolean =>
  !!a && !!b && (a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`));

export function resultFor(results: Record<string, TemplateResult>, workspace: string | undefined): TemplateResult | undefined {
  if (!workspace) return undefined;
  return results[workspace] ?? Object.values(results).find((r) => sameWorkspace(r.workspace, workspace));
}

/** A readable name for an app whose real one has not been read yet: "dev.mini.teamboard" is Board, "dev.acme.time-sheet" is Time sheet. */
export function appIdName(id: string): string {
  if (id === MINI.teamboard) return "Board";
  const last = (id.split(".").pop() || id).replace(/[-_]/g, " ");
  return last.charAt(0).toUpperCase() + last.slice(1);
}

const listWords = (xs: string[]): string => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/**
 * The result line for the template. Neither silence nor an empty installed list confirms required apps were present.
 */
export function templateLine(r: TemplateResult | undefined, nameOf: (id: string) => string, waiting: boolean): string {
  if (!r) return waiting ? "Applying your organisation's template…" : "Mini has not received the template's install report.";
  if (!r.installed.length) return "The template reported no new app installs.";
  return `Your organisation's template installed ${listWords(r.installed.map(nameOf))}.`;
}

// ---------------------------------------------------------------- suggested apps

/** A catalog entry as the host sends it: decorated with `suggested` when the workspace's template suggests it. */
export type SuggestableEntry = CatalogEntry & { suggested?: boolean };

/**
 * The organisation's suggested apps that are not on this Mac yet, by name. From the catalog's `suggested` mark, or from the
 * template event's list when the catalog has the entry without the mark. One row per app.
 */
export function suggestedApps(catalog: readonly SuggestableEntry[], installed: ReadonlySet<string>, fromEvent: readonly string[] = []): SuggestableEntry[] {
  const want = new Set(fromEvent);
  const seen = new Set<string>();
  const out: SuggestableEntry[] = [];
  for (const e of catalog) {
    if (!(e.suggested === true || want.has(e.packageId))) continue;
    if (e.installed || installed.has(e.packageId) || seen.has(e.packageId)) continue;
    seen.add(e.packageId);
    out.push(e);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Add or Skip for one suggested app. Skip is the default: nothing is added unless the person presses Add. */
export type SuggestChoice = "skip" | "adding" | "added";
export const choiceOf = (choices: Readonly<Record<string, SuggestChoice>>, id: string): SuggestChoice => choices[id] ?? "skip";

/** "Sidebar updated: 3 apps added (Agent, Team board and Notes)." The template's installs and the ones the person added. */
export function sidebarSummary(templateInstalled: readonly string[], added: readonly string[], nameOf: (id: string) => string): string {
  const all = [...new Set([...templateInstalled, ...added])];
  if (!all.length) return "Sidebar: no additions reported.";
  return `Sidebar updated: ${all.length} ${all.length === 1 ? "app" : "apps"} added (${listWords(all.map(nameOf))}).`;
}

// ---------------------------------------------------------------- offered once per workspace

export const OFFERED_KEY = "mini.joinApps.offered.v1";
const MAX_OFFERED = 200;

/** Workspaces whose template result was already shown, so opening one again does not repeat it. */
export function readOffered(raw: string | null): string[] {
  try { const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-MAX_OFFERED) : []; } catch { return []; }
}
export const withOffered = (list: readonly string[], workspace: string): string[] =>
  [...list.filter((w) => w !== workspace), workspace].slice(-MAX_OFFERED);
