import { blockedHostNotice } from "../../state/hostCompatibility";
// Library logic that does not need the DOM (unit tested).
import type { AppKind, CapabilityRequest, CatalogEntry, ContextsTree, Extends, Grant, InstalledApp, Manifest, SettingDef, Slot } from "@mini/types";
import { HostError, type ExistingApp, type InstallReview, type ShellApp } from "../../api/client";
import { orgIndex, orgName, scopeLabel } from "../common/scopes";
import { badgeLabel } from "../../state/appList";
import { capabilityInfo } from "../common/capabilities";
import { bytes, clock } from "../common/format";
import { findIn, type Findable } from "./findApps";
import { engineBlock } from "@mini/types/kinds";
import { extensionPointsOf } from "@mini/types/extensionPoints";

export type LibTab = "apps" | "installed" | "updates";

/** Catalog entries may carry extra manifest facts; they are optional until the host provides them (see CHANGE_REQUESTS). */
export type RichEntry = CatalogEntry & {
  slots?: Slot[]; sha256?: string; size?: number;
  /** AK5: what the host adds to a catalogue entry (all optional; an older host sends none of them). */
  extends?: Extends[] | null;
  summary?: string | null;
  keywords?: string[];
  /** The publisher's own listing text, as the packer wrote it (`listing/listing.json`); only the web address is read here. */
  listing?: { homepage?: string | null; needs?: unknown } | null;
  screenshots?: Screenshot[];
  whatsNew?: string | null;
  installedVersion?: string | null;
  permissionsAdded?: { id: string; label?: string; reason?: string; change: "new" | "wider" }[];
  updatePolicy?: { value: string; source?: string; locked?: boolean };
  updateError?: { message?: string } | null;
  pinned?: string | null;
  /** The installed copy's version was blocked by the portal operator (host `updates::blocked_installed`). Who blocked it and why are never sent. */
  blocked?: { version: string; blockedAt?: number | null } | null;
  /** The org's staged rollout of this package as the Portal reports it (mini-portal `rollouts::note`); `rollBack` once it was rolled back. */
  rollout?: { id?: string; stage?: string; fromVersion?: string; toVersion?: string; pilot?: boolean; rollBack?: boolean } | null;
};
export interface Screenshot { file: string; alt: string; surface?: string | null; url: string }

// ---------------------------------------------------------------- kinds (AK5)

/** `theme`: the theme packs alone (LIB-16), a narrower Packs; every other value is a kind. */
export type KindFilter = "all" | AppKind | "theme";
/** The chips above the catalogue. The design calls a `plugin` an add-on in the UI. */
export const KIND_CHIPS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "app", label: "Apps" }, { value: "plugin", label: "Add-ons" },
  { value: "service", label: "Services" }, { value: "pack", label: "Packs" }, { value: "theme", label: "Themes" }, { value: "extension", label: "Extensions" },
];
/** A theme pack: a pack whose manifest says `pack.type: "theme"`. */
export const isThemePack = (e: { kind?: AppKind | null; manifest?: { pack?: { type?: string } } | null }) => kindOf(e) === "pack" && e.manifest?.pack?.type === "theme";
export const KIND_LABEL: Record<AppKind, string> = { app: "App", plugin: "Add-on", service: "Service", pack: "Pack", extension: "Extension" };
export const kindOf = (e: { kind?: AppKind | null }): AppKind => e.kind ?? "app";
/** What a pack carries, by `pack.type` in its manifest. A type this shell does not know is shown as a plain "Pack". */
export const PACK_TYPE_LABEL: Record<string, string> = { theme: "Theme pack", engine: "Engine pack", language: "Language pack", skills: "Skills pack" };
export const kindLabel = (e: { kind?: AppKind | null; manifest?: { pack?: { type?: string } } | null }) => {
  if (isEnginePack(e)) return PACK_TYPE_LABEL.engine;
  const kind = kindOf(e);
  return (kind === "pack" && PACK_TYPE_LABEL[e.manifest?.pack?.type ?? ""]) || KIND_LABEL[kind];
};

// ---------------------------------------------------------------- engine packs (EUX1)

/** A pack that carries a browser engine: `pack.type: "engine"`, or the engine block (`pack.engine`, or the older top-level `engine`). */
export const isEnginePack = (e: object): boolean => {
  const manifest = (e as { manifest?: unknown }).manifest;
  return (manifest as { pack?: { type?: unknown } } | null | undefined)?.pack?.type === "engine" || engineBlock(manifest) !== undefined;
};

/** The fields of a `GET /api/v1/engines` row that the Library reads (sdk/types/engines.ts `EngineEntry`). */
export interface EngineRowFacts {
  id: string; family?: string | null; channel?: string | null; installed?: boolean; downloaded?: boolean;
  available?: boolean; reason?: string | null; downloadBytes?: number | null; platform?: unknown;
}
/** How a Library card names an engine pack: a plain label, its download size, and why this computer cannot use it. */
export interface EnginePackView { label: string; size?: string; reason?: string }

const FAMILY_NAME: Record<string, string> = { chromium: "Chromium", webkit: "WebKit" };
const MB = 1024 * 1024;

/**
 * The words for an engine pack's card, from the host's engines row when there is one and the catalogue's engine block
 * otherwise. The label is the engine's family, with "developer preview" only when the pack's channel or name says so. The
 * size is the host's `downloadBytes` for this computer; without a row (an older host, or the list could not be read) it is the
 * catalogue's build for the row's platform, else an estimate from the largest build. Undefined for any other entry.
 */
export function enginePackView(e: { packageId: string; name: string }, rows?: readonly EngineRowFacts[]): EnginePackView | undefined {
  if (!isEnginePack(e)) return undefined;
  const block = engineBlock((e as { manifest?: unknown }).manifest) ?? {};
  const row = rows?.find((r) => r.id === e.packageId);
  const family = FAMILY_NAME[String(row?.family ?? block.family ?? "")];
  const channel = row?.channel ?? block.channel;
  const preview = channel === "developer" || /\bpreview\b/i.test(e.name);
  const label = family ? (preview ? `${family} · developer preview` : family) : e.name;
  const reason = row?.available === false && typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : undefined;
  return { label, size: sizeOf(row, block.artifacts), ...(reason ? { reason } : {}) };
}

function sizeOf(row: EngineRowFacts | undefined, artifacts: unknown): string | undefined {
  if (row?.downloaded) return "Downloaded";
  if (typeof row?.downloadBytes === "number" && row.downloadBytes > 0) return `Download ${bytes(row.downloadBytes)}`;
  const builds = artifacts && typeof artifacts === "object" ? (artifacts as Record<string, { size?: unknown } | undefined>) : {};
  const sizeIn = (key: string) => { const n = builds[key]?.size; return typeof n === "number" && n > 0 ? n : undefined; };
  if (row) {
    // The host listed the pack but gave no size: this computer's build, else nothing (there may be none for it).
    const own = typeof row.platform === "string" ? sizeIn(row.platform) : undefined;
    return own ? `Download ${bytes(own)}` : undefined;
  }
  const largest = Math.max(0, ...Object.keys(builds).map((k) => sizeIn(k) ?? 0));
  return largest ? `Download about ${Math.max(10, Math.round(largest / MB / 10) * 10)} MB` : undefined;
}
export const matchesKind = (e: { kind?: AppKind | null; manifest?: { pack?: { type?: string } } | null }, f: KindFilter) => f === "all" || (f === "theme" ? isThemePack(e) : kindOf(e) === f);
export function kindCounts(entries: { kind?: AppKind | null; manifest?: { pack?: { type?: string } } | null }[]): Record<KindFilter, number> {
  const c: Record<KindFilter, number> = { all: entries.length, app: 0, plugin: 0, service: 0, pack: 0, extension: 0, theme: 0 };
  for (const e of entries) { c[kindOf(e)]++; if (isThemePack(e)) c.theme++; }
  return c;
}

/** "Works with": the add-ons that extend this entry, and the apps it needs (what it extends). Both come from the catalogue, so it works offline. */
export function worksWith(entry: Pick<RichEntry, "packageId" | "extends">, all: RichEntry[]): { addOns: RichEntry[]; needs: { id: string; name: string; point: string; installed: boolean }[] } {
  const addOns = all.filter((x) => x.packageId !== entry.packageId && (x.extends ?? []).some((r) => r.app === entry.packageId));
  const needs = (entry.extends ?? []).map((r) => {
    const host = all.find((x) => x.packageId === r.app);
    return { id: r.app, name: host?.name ?? r.app, point: r.point, installed: host?.installed === true };
  });
  return { addOns, needs };
}

/** "Inside this app": what the package contains, in plain words, from its manifest. */
export function insideApp(m: Pick<Manifest, "views" | "actions"> & Partial<Manifest>): string[] {
  const out: string[] = [];
  // One screen drawn in two places (a page and a panel) has one name: said once.
  const screens = [...new Set((m.views ?? []).map((v) => v.title))];
  if (screens.length) out.push(`${screens.length} ${screens.length === 1 ? "screen" : "screens"}: ${screens.join(", ")}`);
  const actions = m.actions ?? [];
  if (actions.length) out.push(`${actions.length} ${actions.length === 1 ? "thing" : "things"} it can do when you or an agent ask`);
  if (m.entry?.worker) out.push("A part that works in the background");
  if (m.settings?.length) out.push(`${m.settings.length} ${m.settings.length === 1 ? "setting" : "settings"}`);
  const open = extensionPointsOf(m);
  if (open.length) out.push(`${open.length === 1 ? "A place" : `${open.length} places`} for add-ons: ${open.map((p) => p.title).join(", ")}`);
  for (const r of m.extends ?? []) out.push(`Adds to ${r.app} (${r.point})`);
  return out;
}

/** The programs a listing says the app runs on this computer (`needs` in listing.json): plain program names only, whatever else a catalogue sent. */
export function programsOf(e: { listing?: { needs?: unknown } | null }): string[] {
  const raw = e.listing?.needs;
  return Array.isArray(raw) ? [...new Set(raw.filter((n): n is string => typeof n === "string" && /^[a-z0-9][a-z0-9._+-]{0,63}$/.test(n)))].slice(0, 8) : [];
}

/** The publisher's website, only when it is an ordinary web address: a listing is the publisher's text and must not become a script or file link. */
export function homepageOf(e: { listing?: { homepage?: unknown } | null }): string | undefined {
  const raw = e.listing?.homepage;
  if (typeof raw !== "string") return undefined;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** What a listing asks for: its own `capabilities` (a Portal's), else the ones declared inside its manifest (the host's catalogue). */
export function askedCapabilities(e: { capabilities?: CapabilityRequest[] | null; manifest?: unknown }): CapabilityRequest[] | undefined {
  if (e.capabilities) return e.capabilities;
  const declared = (e.manifest as { capabilities?: unknown } | null | undefined)?.capabilities;
  return Array.isArray(declared) ? declared.filter((c): c is CapabilityRequest => Boolean(c) && typeof (c as { id?: unknown }).id === "string") : undefined;
}

/** A permission's title inside a list: "Its own storage" reads "its own storage"; names keep their capital, and a comma ends it ("Your own data, across workspaces"). */
const inList = (title: string) => {
  const t = title.split(",", 1)[0] ?? title;
  return /^(AI|Mini|Git|Portal)\b/.test(t) ? t : `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
};

/**
 * The "Access" line at the foot of a Library card: the titles of the first `max` things the app asks for, those that can reach
 * beyond the app (sensitive ones) first, then in the order the app declares them. Undefined when the entry lists none, so a
 * card never claims "nothing" for an app whose permissions are not shown yet.
 */
export function canSummary(e: { capabilities?: CapabilityRequest[] | null; manifest?: unknown }, max = 3): string | undefined {
  const asked = askedCapabilities(e);
  if (!asked?.length) return undefined;
  const infos = asked.map((c) => capabilityInfo(c.id, c));
  const titles: string[] = [];
  for (const i of [...infos.filter((x) => x.sensitive), ...infos.filter((x) => !x.sensitive)]) if (!titles.includes(inList(i.title))) titles.push(inList(i.title));
  const rest = titles.length - max;
  const said = titles.slice(0, max);
  return `Access: ${rest > 0 ? `${said.join(", ")} and\u00a0${rest}\u00a0more` : said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]}`;
}

export const catalogKey = (e: Pick<CatalogEntry, "packageId" | "source">) => `${e.source}:${e.packageId}`;

/** `source` of a catalog entry -> the `from` of an install request: "local" or the account id. */
export function sourceFrom(source: string): string {
  return source.startsWith("portal:") ? source.slice("portal:".length) : source;
}

export function installSource(e: Pick<CatalogEntry, "packageId" | "version" | "source">) {
  return { kind: "catalog" as const, from: sourceFrom(e.source), packageId: e.packageId, version: e.version };
}

// ---------------------------------------------------------------- scope filter

export interface FilterOption { value: string; label: string }

/** "Everywhere", "Global" and one entry per organisation the person belongs to. */
export function scopeFilterOptions(tree: ContextsTree | undefined): FilterOption[] {
  const out: FilterOption[] = [{ value: "all", label: "Scope: Everywhere" }, { value: "global", label: "Scope: Global" }];
  const seen = new Set<string>();
  for (const a of tree?.accounts ?? []) for (const o of a.orgs) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({ value: `org:${o.id}`, label: `Scope: ${o.name}` });
  }
  return out;
}

export function matchesScope(e: CatalogEntry, filter: string, tree: ContextsTree | undefined): boolean {
  if (filter === "all") return true;
  if (filter === "global") return e.scopeKind === "public" || e.scopeKind === "user" || e.source === "local";
  if (filter.startsWith("org:")) {
    const org = filter.slice(4);
    if (e.scopeKind === "public" || !e.scopeId) return false;
    return orgIndex(tree)[e.scopeId] === org;
  }
  return true;
}

export const matchesQuery = (e: Findable, q: string): boolean => findIn(e, q) !== undefined;

export function filterCatalog(entries: CatalogEntry[], o: { tab: LibTab; scope: string; query: string; tree?: ContextsTree; kind?: KindFilter }): CatalogEntry[] {
  return entries.filter((e) => (o.tab !== "updates" || e.updateAvailable) && matchesKind(e, o.kind ?? "all") && matchesScope(e, o.scope, o.tree) && matchesQuery(e, o.query));
}

// ---------------------------------------------------------------- card text

export interface Status { kind: "ok" | "progress" | "warn" | "neutral" | "danger"; text: string }

export function entryStatus(e: RichEntry, tree: ContextsTree | undefined): Status | undefined {
  // the copy installed here is a blocked version: it keeps working, but the card says so before anything else
  if (e.installed && e.blocked) return { kind: "danger", text: "Blocked" };
  if (e.updateAvailable) return { kind: "progress", text: "Update available" };
  if (e.availability === "required") {
    const o = e.scopeKind === "org" ? orgName(tree, e.scopeId) : undefined;
    return { kind: "progress", text: o ? `Required by ${o}` : "Required by your org" };
  }
  if (e.installed) return { kind: "ok", text: "Installed" };
  return undefined;
}

/** An app someone shares with the people of a workspace or a project, as the catalogue lists it. */
export const isShared = (e: Pick<CatalogEntry, "source" | "scopeKind">): boolean => e.source !== "local" && (e.scopeKind === "workspace" || e.scopeKind === "project");

/** The reader shares it themselves. The catalogue names who shares an app, not their id, so a namesake's app reads as one's own too. */
export const isSharedByMe = (e: Pick<CatalogEntry, "source" | "scopeKind" | "publisher">, tree: ContextsTree | undefined): boolean =>
  isShared(e) && !!e.publisher && tree?.accounts.find((a) => `portal:${a.id}` === e.source)?.user.name === e.publisher;

/** The reader's own app from a Portal: one they share, or one they keep there for themselves alone. */
export const isMine = (e: Pick<CatalogEntry, "source" | "scopeKind" | "publisher">, tree: ContextsTree | undefined): boolean =>
  (e.source !== "local" && e.scopeKind === "user") || isSharedByMe(e, tree);

export function entryByline(e: CatalogEntry, tree: ContextsTree | undefined): string {
  if (isSharedByMe(e, tree)) return "Shared by you";
  if (isShared(e)) return `Shared by ${e.publisher || "someone here"}`;
  const first = e.source === "local"; // the bundled catalogue is Mini's; the publisher in a manifest proves nothing
  const where = first ? "comes with Mini"
    : e.scopeKind === "org" ? "org"
    : e.scopeKind === "user" ? "private"
    : e.source === "local" ? "local" : "portal";
  const pub = e.scopeKind === "org" && orgName(tree, e.scopeId) ? orgName(tree, e.scopeId)! : e.publisher;
  // Mini's own apps say it once, in words anyone uses.
  return first && pub === "Mini" ? "Made by Mini" : `${pub} · ${where}`;
}

/** The host turned an install off for using a name reserved for apps that come with Mini (it did not come from Mini). Nothing was deleted. */
export interface NamespaceNotice { scope?: { kind: string; id?: string }; version?: string; source?: string; kind: string; message: string }
/** `notices` on an installed row (`GET /api/v1/apps`): one per install of the app that was turned off for that reason. */
export const noticesOf = (a: ShellApp): NamespaceNotice[] => ((a as { notices?: NamespaceNotice[] }).notices ?? []).filter((n) => n && typeof n.message === "string");

export function installedStatus(a: ShellApp): Status {
  if (blockedHostNotice(a)) return { kind: "warn", text: "Incompatible Mini version" };
  if (noticesOf(a).some(n => n.kind === "reserved_namespace")) return { kind: "warn", text: "Turned off: reserved name" };
  if (a.source === "dev") return { kind: "progress", text: "Dev" };
  if (!a.enabled) return { kind: "neutral", text: "Off" };
  if (a.required) return { kind: "progress", text: "Required" };
  return { kind: "ok", text: "On" };
}

/** The line under a turned-off app in the Installed tab (LIB-13): it is stopped and its widgets are paused, not gone. */
export function installedOffLine(a: ShellApp): string | undefined {
  if (a.enabled || a.required || a.source === "dev" || blockedHostNotice(a)) return undefined;
  if (noticesOf(a).some(n => n.kind === "reserved_namespace")) return undefined;
  return "Off · stopped, widgets paused";
}

/**
 * What the Installed tab says about a copy beyond on/off (LIB-23): its version was blocked by the portal operator, or the
 * Portal rolled the org's rollout back and this copy is on the version it went back to. `entry` is the catalogue entry for
 * the same package, from the same source. Who blocked a version and why are not known here, so neither is said.
 */
export function installedNote(a: ShellApp, entry: RichEntry | undefined): { status: Status; line: string } | undefined {
  if (!entry || entry.packageId !== a.id || (entry.source !== undefined && entry.source !== a.source)) return undefined;
  if (entry.blocked && entry.blocked.version === a.version) {
    const on = entry.blocked.blockedAt ? ` on ${new Date(entry.blocked.blockedAt).toLocaleDateString()}` : "";
    return { status: { kind: "danger", text: "Blocked" }, line: `${a.version} was blocked by the portal operator${on}. It keeps working, but can’t be reinstalled. Ask your admin for the reason.` };
  }
  const r = entry.rollout;
  if (r?.rollBack && r.stage === "rolledBack" && r.fromVersion && r.fromVersion === a.version) {
    return { status: { kind: "warn", text: `Rolled back to ${r.fromVersion}` }, line: r.toVersion ? `Stopped. ${r.toVersion} was rolled back by your organisation. You can stay on ${r.fromVersion} until an admin allows it.` : `Stopped. Your organisation rolled this app back. You can stay on ${r.fromVersion} until an admin allows it.` };
  }
  return undefined;
}

// ---------------------------------------------------------------- install review

export interface ReviewLine {
  id: string; reason?: string; constraints?: unknown; autoGranted: boolean; isNew: boolean; accepted: boolean; perUse: boolean;
  /** How an update changes this line when it is new: a permission the installed version never asked for, or a wider one. */
  change?: "new" | "wider";
}

/** Lines for the review dialog. `previous` is the installed manifest when this is an update, so new permissions are marked. */
export function reviewLines(review: InstallReview, previous?: { capabilities: CapabilityRequest[] }): ReviewLine[] {
  const had = new Set<string>(previous?.capabilities.map((c) => c.id));
  // The host says which lines an update adds (`review.update.added`); without it, compare with the installed manifest.
  const added = new Map<string, "new" | "wider">(review.update?.added.map((a) => [a.id, a.change]));
  return review.capabilities.map((c) => {
    const isNew = review.update ? added.has(c.id) : previous ? !had.has(c.id) : false;
    const change = isNew ? (review.update ? added.get(c.id) : "new") : undefined;
    return { ...c, perUse: c.perUse === true, isNew, ...(change ? { change } : {}), accepted: true };
  });
}

/** What a permission is limited to, as text to compare: the order its parts are written in says nothing. */
function limits(raw: unknown): string {
  const flat = (v: unknown): unknown => Array.isArray(v) ? v.map(flat).map((x) => JSON.stringify(x)).sort()
    : v && typeof v === "object" ? Object.entries(v).filter(([k]) => k !== "id" && k !== "reason").sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, flat(x)]) : v;
  return JSON.stringify(flat(raw ?? {}));
}

/**
 * The review of a local build of an app that is already here starts from what the person decided about the one they have: a
 * permission they turned off, or let run out, stays off until they turn it on. Only what the app did not ask for before is new.
 */
export function keptLines(lines: ReviewLine[], had: { capabilities: CapabilityRequest[] }, grants: readonly (Pick<Grant, "capability" | "decision"> & { expiresAt?: number })[], now = Date.now()): ReviewLine[] {
  return lines.map((l) => {
    const before = had.capabilities.find((c) => c.id === l.id);
    const grant = grants.find((g) => g.capability === l.id);
    if (!before && !grant) return { ...l, isNew: !l.autoGranted, ...(l.autoGranted ? {} : { change: "new" as const }) };
    const wider = Boolean(before) && limits(before) !== limits(l.constraints);
    const { change: _was, ...line } = l;
    return { ...line, isNew: wider, ...(wider ? { change: "wider" as const } : {}), accepted: l.autoGranted || (grant !== undefined && grant.decision !== "deny" && !(grant.expiresAt && grant.expiresAt <= now)) };
  });
}

/** Capability ids to confirm: automatic ones always, the rest only when the person left them on. */
export function acceptedIds(lines: ReviewLine[]): string[] {
  return lines.filter((l) => l.autoGranted || l.accepted).map((l) => l.id);
}

// ---------------------------------------------------------------- settings form (L3)

export interface FieldState { value: string | boolean; error?: string }

export function settingDefault(d: SettingDef): unknown {
  if (d.default !== undefined) return d.default;
  switch (d.type) {
    case "boolean": return false;
    case "number": return "";
    case "enum": return d.options?.[0] ?? "";
    default: return "";
  }
}

/** Values to show in the form: saved value, else the manifest default. Secrets are never prefilled. */
export function initialValues(defs: SettingDef[], saved: Record<string, unknown> | undefined): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const d of defs) {
    if (d.type === "secret" || d.type === "json") { out[d.key] = ""; continue; } // json: typedFields.ts, as its own text
    const v = saved && saved[d.key] !== undefined ? saved[d.key] : settingDefault(d);
    out[d.key] = d.type === "boolean" ? Boolean(v) : v === undefined || v === null ? "" : String(v);
  }
  return out;
}

/** Validate form values and produce the object to PUT. Secrets are only sent when typed, and a JSON setting only by typedFields.ts. */
export function buildSettings(defs: SettingDef[], values: Record<string, string | boolean>): { payload: Record<string, unknown>; errors: Record<string, string> } {
  const payload: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const d of defs) {
    const raw = values[d.key];
    switch (d.type) {
      case "boolean": payload[d.key] = Boolean(raw); break;
      case "number": {
        const s = String(raw ?? "").trim();
        if (s === "") { if (d.default !== undefined) payload[d.key] = d.default; break; }
        const n = Number(s);
        if (!Number.isFinite(n)) errors[d.key] = "Enter a number.";
        else payload[d.key] = n;
        break;
      }
      case "enum": {
        const s = String(raw ?? "");
        if (d.options?.length && !d.options.includes(s)) errors[d.key] = "Pick one of the options.";
        else payload[d.key] = s;
        break;
      }
      case "secret": { const s = String(raw ?? ""); if (s) payload[d.key] = s; break; }
      case "json": break;
      default: payload[d.key] = String(raw ?? "");
    }
  }
  return { payload, errors };
}

export function settingsChanged(defs: SettingDef[], a: Record<string, string | boolean>, b: Record<string, string | boolean>): boolean {
  return defs.some((d) => a[d.key] !== b[d.key]);
}

// ---------------------------------------------------------------- exported actions (L3)

export function agentAccess(sideEffect: string): { text: string; kind: "ok" | "warn" | "danger" } {
  switch (sideEffect) {
    case "none": return { text: "Allowed", kind: "ok" };
    case "local": return { text: "Asks first, unless you let it make changes", kind: "warn" };
    case "external": return { text: "Asks", kind: "warn" };
    default: return { text: "Asks, may go to admins", kind: "danger" };
  }
}

export function sideEffectText(sideEffect: string): string {
  switch (sideEffect) {
    case "none": return "Reads or computes";
    case "local": return "Changes data in Mini";
    case "external": return "Sends data out";
    default: return "Deletes or overwrites";
  }
}

/**
 * "Until 11:00", "Always". Round two hundred and eighty-nine: the time from `clock`, which writes it with the same options from one
 * kept formatter, since the Granted table writes one for each grant on every draw of the app's page.
 */
export function grantUntil(expiresAt: number | undefined, now = Date.now()): string {
  if (!expiresAt) return "Always";
  if (expiresAt <= now) return "Expired";
  return `Until ${clock(expiresAt)}`;
}

// ---------------------------------------------------------------- id taken (SEC1)

/** The installed app a package would take over: the host refuses with `conflict` and `detail {reason: "app_id_taken", existing}`. */
export function takenBy(e: unknown): ExistingApp | undefined {
  if (!(e instanceof HostError) || e.code !== "conflict") return undefined;
  const d = e.detail as { reason?: unknown; existing?: Partial<ExistingApp> } | undefined;
  if (d?.reason !== "app_id_taken") return undefined;
  const x = d.existing ?? {};
  return { ...x, name: String(x.name ?? "another app"), publisher: String(x.publisher ?? "another publisher"), source: String(x.source ?? ""), version: String(x.version ?? "") };
}

/** Where an installed app came from, in words ("local" = the catalog bundled with Mini, "portal:<id>" = a connected portal). */
export function sourceText(source: string): string {
  if (source === "local") return "Mini's built-in catalogue";
  if (source.startsWith("portal:")) return "your organisation's portal";
  if (source === "dev") return "a development build";
  if (source === "file") return "a package file";
  return source || "an unknown source";
}

/** One sentence: who the app you already have is from. */
export function existingText(a: ExistingApp): string {
  return `${a.name}${a.version ? ` ${a.version}` : ""} from ${a.publisher || "another publisher"}, installed from ${sourceText(a.source)}`;
}

/** What replacing removes, for the confirmation. */
export const REPLACE_LOSSES = ["Everything the app stored on this computer", "Its settings", "The permissions you gave it"] as const;

// ---------------------------------------------------------------- several installs of one app

/** Uninstall confirmation: what goes, and which other installs of the same app stay (they are never touched). */
export function uninstallSub(a: Pick<InstalledApp, "scope" | "installs">, tree?: ContextsTree): string {
  const same = (x: { kind: string; id?: string }) => x.kind === a.scope.kind && (x.id ?? "") === (a.scope.id ?? "");
  const others = (a.installs ?? []).filter((i) => !same(i.scope)).map((i) => badgeLabel(i.scope, tree));
  // "Just me" is a choice's name, not a place: in this sentence it is the person, everywhere on this computer.
  const base = a.scope.kind === "user" ? "This removes it for you, in every workspace." : `This removes it from ${scopeLabel(a.scope, tree)} only.`;
  return others.length ? `${base} Your other install${others.length > 1 ? "s" : ""} (${others.join(", ")}) ${others.length > 1 ? "stay" : "stays"} and ${others.length > 1 ? "take" : "takes"} over here.` : base;
}

/** A stable hue (0-359) for an app, so its card's awning keeps one colour from visit to visit. */
export function appHue(packageId: string): number {
  let h = 0;
  for (let i = 0; i < packageId.length; i++) h = (h * 31 + packageId.charCodeAt(i)) % 360;
  return h;
}
