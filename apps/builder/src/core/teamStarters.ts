// Team-shared Builder starters (organisation starter feed):
//   * Backed by the Portal endpoints `/orgs/{org}/builder-starters` (crates/mini-portal/src/service/builder_starters.rs).
//   * Summary rows list quickly without downloading every starter's HTML page; a page is fetched on demand when opened,
//     used, or frozen for Workshop review.
//   * Offline fallback: the last fetched list for an organisation is cached in `storage.kv` so browsing works offline.
//     What was kept goes once the Portal says a starter, or the feed, is not this person's to open.
//   * A starter goes out without its build plan, which stays with the person's own copy.
//   * Pure over the injected `request`, `where`, and optional `kv`.
import type { AppHeader } from "./app/format";
import { commit, reviveHeader, withApp } from "./app/history";
import { sanitize } from "./app/sanitize";
import { callsAsNow } from "./app/siteCalls";
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { slugify } from "./generate";
import type { KvLike } from "./persist";
import type { ReadyApp } from "./ready";
import { hasOf, MAX_ABOUT, type StarterKept } from "./starters";
import type { Draft } from "./types";

/** Prefix for an org-shared starter id in ReadyShelf, launcher, and Agent starter actions. */
const TEAM_PREFIX = "team:";
/** Group label in ReadyShelf (distinct from built-in "Team" and personal "Yours"). */
export const TEAM_STARTER_GROUP = "Shared" as const;

export interface OrgStarterWhere {
  account: string;
  org: string;
  /** Human-readable organisation or team name, for labels. */
  label?: string;
}

export interface TeamStarterRow {
  id: string;
  name: string;
  about: string;
  icon: string;
  has: readonly string[];
  version: number;
  at: number;
  appId?: string;
  by: string;
  mine: boolean;
  canEdit: boolean;
}

export interface TeamStarterFeed {
  starters: TeamStarterRow[];
  canPublish: boolean;
  canManage: boolean;
  /** True when read from the local cache because the Portal could not be reached. */
  stale?: true;
}

export interface TeamStarterHost {
  where(): OrgStarterWhere | null;
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  kv?: KvLike | null;
}

export interface TeamStarterBook {
  /** Human name of the organisation / team, for UI labels. */
  orgLabel(): string;
  /** True when Builder is currently in an organisation scope. */
  available(): boolean;
  /** Lists the organisation's shared starters (falling back to cached rows if offline). */
  feed(): Promise<TeamStarterFeed>;
  /** Reads the full starter (html, header) from the Portal, sanitised on arrival. It has no build plan. */
  read(id: string): Promise<StarterKept & { row: TeamStarterRow }>;
  /** Shares a starter with the organisation, or updates an existing one by id. */
  publish(kept: StarterKept, meta: { id?: string; name?: string; about: string; appId?: string }): Promise<TeamStarterRow>;
  /** Renames or updates the description of a shared starter. */
  say(id: string, said: { name: string; about: string }): Promise<TeamStarterRow>;
  /** Removes a starter from the organisation feed. */
  remove(id: string): Promise<void>;
}

const enc = encodeURIComponent;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const cacheKey = (at: OrgStarterWhere) => `builder:org-starters:${at.account}:${at.org}`;
const pageCacheKey = (at: OrgStarterWhere, id: string) => `builder:org-starter:${at.account}:${at.org}:${id}`;

function personName(raw: unknown): string {
  if (typeof raw === "string") return text(raw, 80);
  if (isObject(raw)) return text(raw.name, 80) || text(raw.id, 80);
  return "";
}

export function readTeamStarterRow(raw: unknown): TeamStarterRow | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !/^[\w-]{1,60}$/.test(raw.id)) return null;
  const name = text(raw.name, 80);
  if (!name) return null;
  const appId = typeof raw.appId === "string" && /^[a-z0-9][a-z0-9.-]{2,99}$/.test(raw.appId) ? raw.appId : undefined;
  return {
    id: raw.id,
    name,
    about: text(raw.about, MAX_ABOUT),
    icon: text(raw.icon, 40),
    has: Array.isArray(raw.has) ? raw.has.map((h) => text(h, 120)).filter(Boolean).slice(0, 3) : [],
    version: typeof raw.version === "number" && Number.isSafeInteger(raw.version) && raw.version > 0 ? raw.version : 1,
    at: typeof raw.at === "number" && Number.isSafeInteger(raw.at) && raw.at >= 0 ? raw.at : 0,
    ...(appId ? { appId } : {}),
    by: personName(raw.createdBy) || personName(raw.by) || "A teammate",
    mine: raw.mine === true,
    canEdit: raw.canEdit === true || raw.mine === true,
  };
}

/** A team-shared starter formatted as a ReadyShelf / launcher / Agent entry. */
export const teamEntry = (r: TeamStarterRow): Omit<ReadyApp, "group"> & { group: typeof TEAM_STARTER_GROUP } => ({
  id: `${TEAM_PREFIX}${r.id}:${r.version}`,
  name: r.name,
  group: TEAM_STARTER_GROUP,
  find: `${r.about} ${r.by}`.trim(),
  icon: r.icon || "window",
  has: r.has.length ? r.has : ["Shared starter from your organisation"],
  text: r.about || `Shared by ${r.by}`,
  next: [],
});

/** Extracts the raw org starter id from a `team:<id>:<version>` entry id, or null if not a team starter id. */
export const teamId = (id: string): string | null =>
  id.startsWith(TEAM_PREFIX) ? id.slice(TEAM_PREFIX.length).replace(/:\d+$/, "") : null;

export const isTeamStarterId = (id: string): boolean => teamId(id) !== null;

/** Suggests a valid reverse-domain app id for a starter authored in Workshop. */
export function starterAppId(row: Pick<TeamStarterRow, "id" | "name" | "appId">, orgSlug = "team"): string {
  if (row.appId && /^[a-z0-9][a-z0-9.-]{2,99}$/.test(row.appId)) return row.appId;
  const org = slugify(orgSlug).replace(/-/g, "") || "team";
  const app = slugify(row.name || row.id).slice(0, 40) || "app";
  return `org.${org}.${app}`;
}

/**
 * Turns a fetched starter (`StarterKept`) into a freezeable HTML `Draft` for the private Workshop,
 * keeping its page sanitised and its capabilities derived from the page itself.
 */
export async function draftFromStarterKept(
  kept: StarterKept,
  opts: { id: string; name?: string; description?: string; version: string; publisherId?: string; publisherName?: string },
): Promise<Draft> {
  const cleanHtml = sanitize(kept.html).html;
  const name = (opts.name?.trim() || kept.header.name).slice(0, 80);
  const description = (opts.description?.trim() || kept.header.description || `Built from ${name}`).slice(0, 120);
  const header: AppHeader = { ...kept.header, name, description };
  const app = await commit(undefined, {
    html: cleanHtml,
    header,
    plan: kept.plan,
    ask: `Build from organisation starter ${kept.header.name}`,
    say: "Built from organisation starter.",
    status: "done",
    mine: true,
  });
  const base: Draft = {
    ...draftOf(DEFAULT_BLUEPRINT),
    id: opts.id,
    name,
    description,
    version: opts.version.trim() || "1.0.0",
    publisherId: opts.publisherId ?? "team",
    publisherName: opts.publisherName ?? "Organisation",
  };
  return withApp(base, app);
}

/** The Portal answered, and the answer is no: not a lost connection, so nothing kept here stands in for it. */
const refused = (e: unknown): boolean => [401, 403, 404].includes((e as { status?: number } | null)?.status ?? 0);

const mapError = (e: unknown, fallback: string): Error => {
  if (e instanceof Error && e.message) return e;
  const err = e as { status?: number; message?: string } | null;
  if (err?.status === 401 || err?.status === 403) return new Error("You do not have permission to change your organisation's starters.");
  if (err?.status === 404) return new Error("That shared starter is no longer in your organisation's feed.");
  if (typeof err?.message === "string" && err.message) return new Error(err.message);
  return new Error(fallback);
};

export function openTeamStarters(host: TeamStarterHost): TeamStarterBook {
  const basePath = (at: OrgStarterWhere) => `/api/v1/portal/${enc(at.account)}/orgs/${enc(at.org)}/builder-starters`;
  const keptRows = async (at: OrgStarterWhere): Promise<TeamStarterRow[]> => {
    const cached = host.kv ? await host.kv.get(cacheKey(at)).catch(() => null) : null;
    return Array.isArray(cached) ? cached.flatMap((r) => readTeamStarterRow(r) ?? []) : [];
  };
  /** Keeps the list for offline, and lets go of the page of each starter that is no longer in it. */
  const keepRows = async (at: OrgStarterWhere, starters: readonly TeamStarterRow[]) => {
    if (!host.kv) return;
    const gone = (await keptRows(at)).filter((was) => !starters.some((r) => r.id === was.id));
    await Promise.all([host.kv.set(cacheKey(at), starters), ...gone.map((r) => host.kv?.set(pageCacheKey(at, r.id), null))]).catch(() => {});
  };

  return {
    orgLabel: () => host.where()?.label || "your team",
    available: () => host.where() !== null,

    async feed(): Promise<TeamStarterFeed> {
      const at = host.where();
      if (!at) return { starters: [], canPublish: false, canManage: false };
      try {
        const raw = await host.request("GET", basePath(at));
        if (!isObject(raw)) throw new Error("Unexpected starter feed response.");
        const starters = (Array.isArray(raw.starters) ? raw.starters : [])
          .flatMap((r) => readTeamStarterRow(r) ?? []);
        const result: TeamStarterFeed = {
          starters,
          canPublish: raw.canPublish === true,
          canManage: raw.canManage === true,
        };
        await keepRows(at, starters);
        return result;
      } catch (e) {
        if (refused(e)) {
          await keepRows(at, []);
          return { starters: [], canPublish: false, canManage: false };
        }
        return { starters: await keptRows(at), canPublish: false, canManage: false, stale: true };
      }
    },

    async read(id: string): Promise<StarterKept & { row: TeamStarterRow }> {
      const at = host.where();
      if (!at) throw new Error("Not connected to an organisation.");
      const parseOne = (raw: unknown): StarterKept & { row: TeamStarterRow } => {
        const s = isObject(raw) && isObject(raw.starter) ? raw.starter : raw;
        const row = readTeamStarterRow(s);
        const header = isObject(s) ? reviveHeader(s.header) : undefined;
        if (!row || !isObject(s) || typeof s.html !== "string" || !s.html.trim() || !header) {
          throw new Error("This shared starter could not be read.");
        }
        return {
          row,
          html: sanitize(s.html).html,
          header,
          plan: "",
        };
      };
      try {
        const raw = await host.request("GET", `${basePath(at)}/${enc(id)}`);
        const parsed = parseOne(raw);
        if (host.kv) void host.kv.set(pageCacheKey(at, id), { starter: { ...parsed.row, html: parsed.html, header: parsed.header } }).catch(() => {});
        return parsed;
      } catch (e) {
        if (refused(e)) {
          if (host.kv) await host.kv.set(pageCacheKey(at, id), null).catch(() => {});
          throw mapError(e, "This shared starter could not be opened.");
        }
        const cached = host.kv ? await host.kv.get(pageCacheKey(at, id)).catch(() => null) : null;
        if (cached) {
          try { return parseOne(cached); } catch { /* fall through */ }
        }
        throw mapError(e, "This shared starter could not be opened. Check your connection and try again.");
      }
    },

    async publish(kept: StarterKept, meta: { id?: string; name?: string; about: string; appId?: string }): Promise<TeamStarterRow> {
      const at = host.where();
      if (!at) throw new Error("Open Builder in a team workspace or project to share starters.");
      const cleanHtml = callsAsNow(sanitize(kept.html).html);
      const name = text(meta.name || kept.header.name, 80);
      if (!name) throw new Error("Give the starter a name.");
      const body = {
        ...(meta.id ? { id: meta.id } : {}),
        name,
        about: text(meta.about, MAX_ABOUT),
        icon: text(kept.header.icon, 40),
        has: hasOf(cleanHtml),
        header: { ...kept.header, name },
        html: cleanHtml,
        ...(meta.appId ? { appId: meta.appId } : {}),
      };
      try {
        const raw = await host.request("POST", basePath(at), body);
        const row = readTeamStarterRow(isObject(raw) ? raw.starter : raw);
        if (!row) throw new Error("The Portal did not confirm the shared starter.");
        return row;
      } catch (e) {
        throw mapError(e, "The starter could not be shared with your team. Try again.");
      }
    },

    async say(id: string, said: { name: string; about: string }): Promise<TeamStarterRow> {
      const at = host.where();
      if (!at) throw new Error("Not connected to an organisation.");
      try {
        const raw = await host.request("PATCH", `${basePath(at)}/${enc(id)}`, {
          name: text(said.name, 80),
          about: text(said.about, MAX_ABOUT),
        });
        const row = readTeamStarterRow(isObject(raw) ? raw.starter : raw);
        if (!row) throw new Error("The Portal did not confirm the update.");
        return row;
      } catch (e) {
        throw mapError(e, "The starter could not be updated. Try again.");
      }
    },

    async remove(id: string): Promise<void> {
      const at = host.where();
      if (!at) throw new Error("Not connected to an organisation.");
      try {
        await host.request("DELETE", `${basePath(at)}/${enc(id)}`);
        if (host.kv) void host.kv.set(pageCacheKey(at, id), null).catch(() => {});
      } catch (e) {
        throw mapError(e, "The starter could not be removed. Try again.");
      }
    },
  };
}
