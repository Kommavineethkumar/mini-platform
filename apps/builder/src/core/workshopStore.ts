// What the Workshop screen needs from "the team's private catalog", with two homes for it:
//  * LocalWorkshopStore  - the in-memory PrivateCatalog, kept in storage.kv so drafts survive a reload in this profile.
//  * PortalWorkshopStore - the project's own Portal listing, so teammates on other profiles see the same queue and catalog.
// Both run the same gate (workshop.ts) BEFORE anything is written: the Portal only sees what already passed it.
import type { Manifest } from "@mini/types";
import { base64 } from "./package";
import type { PreviewApi, PreviewConfig } from "./previewRuntime";
import { BUILDER_SOURCE_FILE, parseBuilderSource } from "./sourceParcel";
import { openStarters } from "./starters";
import { draftFromStarterKept, openTeamStarters, starterAppId } from "./teamStarters";
import type { CapDraft, Draft } from "./types";
import { WORKSHOP_TEMPLATES, draftFromWorkshopTemplate } from "./workshopTemplates";
import { indexZip } from "./zip";
import {
  PrivateCatalog,
  WorkshopError,
  bootFixtureConfig,
  compareVersions,
  diffCapabilities,
  diffIntro,
  runFixtureSteps,
  sha256Hex,
  type ApproveInput,
  type Fixture,
  type FixtureReplay,
  type FrozenDraft,
  type RejectInput,
  type ReviewView,
  type SubmissionStatus,
  type WorkshopRole,
} from "./workshop";

// ---------------------------------------------------------------- shapes the UI uses

export interface WorkshopMe { id: string; name: string; role: WorkshopRole }

export type WorkshopStarter =
  | {
      kind: "template";
      id: string;
      appId: string;
      title: string;
      description: string;
      source: "builtin";
      blueprintId: string;
      fixture: Fixture;
      draft(version: string): Promise<Draft>;
    }
  | {
      kind: "org-starter";
      id: string;
      starterId: string;
      appId: string;
      title: string;
      description: string;
      source: "org" | "local";
      by?: string;
      version: number;
      draft(version: string): Promise<Draft>;
    };

/** Fallback built-in Workshop templates as WorkshopStarter entries. */
export function builtinWorkshopStarters(): WorkshopStarter[] {
  return WORKSHOP_TEMPLATES.map((t) => ({
    kind: "template",
    id: t.appId,
    appId: t.appId,
    title: t.title,
    description: t.description,
    source: "builtin",
    blueprintId: t.blueprintId,
    fixture: t.fixture,
    draft: async (version: string) => draftFromWorkshopTemplate(t, version),
  }));
}

export interface SubmissionRow {
  id: string;
  appId: string;
  name: string;
  version: string;
  status: SubmissionStatus;
  author: string;
  authorName: string;
  sha256: string;
  submittedAt: number;
  /** Why it was rejected, as the maintainer wrote it. */
  reason?: string;
  decidedBy?: string;
}

export interface CatalogItem {
  appId: string;
  name: string;
  version: string;
  sha256: string;
  capabilities: readonly Readonly<CapDraft>[];
  approvedBy: string;
  approvedAt: number;
  submissionId: string;
}

export interface InstallResult { version: string; message: { type: "mini.builder.install"; name: string; base64: string } }

export interface WorkshopStore {
  readonly kind: "local" | "portal";
  me(): WorkshopMe;
  /** Organisation (or local) starter feed for authoring new submissions, followed by built-in templates. */
  starters?(): Promise<WorkshopStarter[]>;
  submit(frozen: FrozenDraft): Promise<SubmissionRow>;
  withdraw(id: string): Promise<void>;
  /** Everything waiting for a decision that this person is allowed to see. */
  pending(): Promise<SubmissionRow[]>;
  /** This person's own submissions, every status. */
  mine(): Promise<SubmissionRow[]>;
  reviewView(id: string, replay?: FixtureReplay): Promise<ReviewView>;
  decide(id: string, input: ApproveInput | RejectInput): Promise<SubmissionRow>;
  catalog(): Promise<CatalogItem[]>;
  /** Read a teammate's draft as fixture configuration for the browser sandbox. */
  tryOutConfig(id: string, fixture?: Pick<Fixture, "kv">): Promise<PreviewConfig>;
  /** In-process fixture entry point for Node callers. */
  tryOut(id: string, fixture?: Pick<Fixture, "kv">): Promise<PreviewApi>;
  install(appId: string): Promise<InstallResult>;
}

/** The scope Mini hands an app (a structural copy of CollabScope, so this file needs no SDK import). */
export interface ScopeLike {
  kind: "personal" | "workspace" | "project";
  key?: string;
  account?: string;
  orgId?: string;
  projectId?: string;
  role?: string;
  self?: { id: string; name: string };
  /** Human names, as the shell shows them. */
  label?: { workspace?: string; project?: string; org?: string };
}

export interface KvLike { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }

/** Role mapping from a collab role. Unknown or missing roles fail closed to viewer in a team; a personal copy is a one-person team. */
export function workshopRole(role: string | undefined, kind: ScopeLike["kind"] = "project"): WorkshopRole {
  if (kind === "personal") return "member";
  switch (role) {
    case "owner": case "admin": case "manager": case "approver": return "maintainer";
    case "member": case "developer": return "member";
    default: return "viewer";
  }
}

const fail = (code: string, message: string): never => { throw new WorkshopError(code, message); };

/** Plain words for a failure of any kind, for the screen. */
export const explain = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");

// ---------------------------------------------------------------- bytes <-> text

const fromBase64 = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

function toBytes(x: unknown): Uint8Array {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (typeof x === "string") return fromBase64(x);
  if (x && typeof x === "object" && typeof (x as { base64?: unknown }).base64 === "string") return fromBase64((x as { base64: string }).base64);
  return fail("download_failed", "The package could not be downloaded.");
}

const randomId = (prefix: string): string => {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
};

const clone = <T>(v: T): T => structuredClone(v);

// ---------------------------------------------------------------- local

const REPLACER = (_k: string, v: unknown) => (v instanceof Uint8Array ? { $bytes: base64(v) } : v);
const REVIVER = (_k: string, v: unknown) =>
  v && typeof v === "object" && typeof (v as { $bytes?: unknown }).$bytes === "string" ? fromBase64((v as { $bytes: string }).$bytes) : v;

export interface LocalOptions {
  kv: KvLike | null;
  me: WorkshopMe;
  /** Everyone on the team and their role. Defaults to just `me`. */
  roster?: Record<string, WorkshopRole>;
  names?: Record<string, string>;
  /** Where in storage.kv the catalog is kept. */
  key?: string;
  clock?: () => number;
}

interface LocalCore {
  catalog: PrivateCatalog;
  roster: Record<string, WorkshopRole>;
  names: Record<string, string>;
  kv: KvLike | null;
  save(): Promise<void>;
}

export class LocalWorkshopStore implements WorkshopStore {
  readonly kind = "local" as const;
  private constructor(private readonly core: LocalCore, private readonly who: WorkshopMe) {}

  /** Open (and load) the catalog kept under `key`. */
  static async open(o: LocalOptions): Promise<LocalWorkshopStore> {
    const key = o.key ?? "workshop.v1";
    const roster: Record<string, WorkshopRole> = { ...(o.roster ?? {}), [o.me.id]: o.me.role };
    const names: Record<string, string> = { ...(o.names ?? {}), [o.me.id]: o.me.name };
    const catalog = new PrivateCatalog("Private workshop", roster, o.clock ?? Date.now, () => randomId("sub"));
    if (o.kv) {
      try {
        const saved = await o.kv.get(key);
        if (typeof saved === "string") {
          const s = JSON.parse(saved, REVIVER) as ReturnType<PrivateCatalog["snapshot"]>;
          if (Array.isArray(s.submissions) && Array.isArray(s.entries)) catalog.load(s.submissions, s.entries);
        }
      } catch { /* an unreadable saved catalog starts empty rather than blocking the screen */ }
    }
    let chain: Promise<void> = Promise.resolve();
    const save = () => {
      if (!o.kv) return Promise.resolve();
      const kv = o.kv;
      chain = chain.then(() => kv.set(key, JSON.stringify(catalog.snapshot(), REPLACER))).catch(() => {});
      return chain;
    };
    return new LocalWorkshopStore({ catalog, roster, names, kv: o.kv, save }, o.me);
  }

  /** The same catalog seen by another person on the team (used by tests and demos; the real shell has one person per profile). */
  as(me: WorkshopMe): LocalWorkshopStore {
    this.core.roster[me.id] = me.role;
    this.core.names[me.id] = me.name;
    return new LocalWorkshopStore(this.core, me);
  }

  me(): WorkshopMe { return this.who; }

  async starters(): Promise<WorkshopStarter[]> {
    const own: WorkshopStarter[] = [];
    if (this.core.kv) {
      const book = openStarters(this.core.kv);
      const rows = await book.rows().catch(() => []);
      for (const r of rows) {
        const appId = starterAppId({ id: r.id, name: r.name }, "local");
        own.push({
          kind: "org-starter",
          id: `local:${r.id}`,
          starterId: r.id,
          appId,
          title: r.name,
          description: r.about || r.has[0] || `Starter ${r.name}`,
          source: "local",
          version: 1,
          draft: async (version: string) => {
            const kept = await book.read(r.id);
            return draftFromStarterKept(kept, { id: appId, name: r.name, description: r.about || kept.header.description, version, publisherId: "local", publisherName: this.who.name });
          },
        });
      }
    }
    return [...own, ...builtinWorkshopStarters()];
  }

  private row(s: { id: string; frozen: FrozenDraft; status: SubmissionStatus; decision?: { by: string; reason: string } }): SubmissionRow {
    const f = s.frozen;
    return {
      id: s.id, appId: f.appId, name: f.name, version: f.version, status: s.status, author: f.author,
      authorName: this.core.names[f.author] ?? f.author, sha256: f.sha256, submittedAt: f.submittedAt,
      ...(s.status === "rejected" && s.decision ? { reason: s.decision.reason } : {}),
      ...(s.decision ? { decidedBy: this.core.names[s.decision.by] ?? s.decision.by } : {}),
    };
  }
  async submit(frozen: FrozenDraft): Promise<SubmissionRow> {
    const s = this.core.catalog.submit(frozen);
    await this.core.save();
    return this.row(s);
  }
  async withdraw(id: string): Promise<void> {
    this.core.catalog.withdraw(id, this.who.id);
    await this.core.save();
  }
  async pending(): Promise<SubmissionRow[]> { return this.core.catalog.pending().map((s) => this.row(s)); }
  async mine(): Promise<SubmissionRow[]> {
    return this.core.catalog.snapshot().submissions.filter((s) => s.frozen.author === this.who.id).map((s) => this.row(s));
  }
  async reviewView(id: string): Promise<ReviewView> { return this.core.catalog.reviewView(id, this.who.id); }
  async decide(id: string, input: ApproveInput | RejectInput): Promise<SubmissionRow> {
    const s = await this.core.catalog.decide(id, this.who.id, input);
    await this.core.save();
    return this.row(s);
  }
  async catalog(): Promise<CatalogItem[]> {
    return this.core.catalog.listing(this.who.id).map((e) => ({
      appId: e.appId, name: e.name, version: e.version, sha256: e.sha256, capabilities: e.capabilities,
      approvedBy: this.core.names[e.approvedBy] ?? e.approvedBy, approvedAt: e.approvedAt, submissionId: e.submissionId,
    }));
  }
  async tryOut(id: string, fixture: Pick<Fixture, "kv"> = {}): Promise<PreviewApi> {
    return bootFixtureConfig(await this.tryOutConfig(id, fixture));
  }
  async tryOutConfig(id: string, fixture: Pick<Fixture, "kv"> = {}): Promise<PreviewConfig> {
    return this.core.catalog.tryOutConfig(id, this.who.id, fixture);
  }
  async install(appId: string): Promise<InstallResult> { return this.core.catalog.install(appId, this.who.id); }
}

// ---------------------------------------------------------------- portal

/** One call into the host's HTTP API (`mini.request`). Paths are host paths such as `/api/v1/portal/{account}/catalog`. */
export type HostRequest = (method: string, path: string, body?: unknown) => Promise<unknown>;

export interface PortalContext { account: string; orgId: string; projectId: string }

export interface PortalOptions {
  /** The fixture a reviewer re-runs for an app, by package id. */
  fixtures?: (appId: string) => Fixture | undefined;
}

interface PortalListing {
  id: string;
  packageId: string;
  version: string;
  name?: string | null;
  status: string;
  scopeKind?: string;
  scopeId?: string | null;
  requestedBy?: { id?: string; name?: string } | string | null;
  requestedAt?: number;
  decidedBy?: { id?: string; name?: string } | string | null;
  decidedAt?: number | null;
  note?: string | null;
  sha256?: string | null;
  capabilities?: unknown;
}

interface PortalCatalogItem {
  listingId: string;
  packageId: string;
  version: string;
  name: string;
  sha256: string;
  manifest?: { capabilities?: unknown; intro?: unknown };
  publisher?: { id?: string; name?: string | null };
  scopeKind?: string;
  scopeId?: string | null;
  publishedAt?: number;
}

const lastSegment = (id: string | null | undefined) => (id ?? "").split("/").pop() ?? "";
const personId = (p: PortalListing["requestedBy"]) => (typeof p === "string" ? p : p?.id ?? "");
const personName = (p: PortalListing["requestedBy"]) => (typeof p === "string" ? p : p?.name ?? p?.id ?? "");

function capsOf(raw: unknown): CapDraft[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c): CapDraft[] => {
    const o = c as Partial<CapDraft> | null;
    if (!o || typeof o.id !== "string") return [];
    return [{ id: o.id, reason: typeof o.reason === "string" ? o.reason : "", ...(o.hosts ? { hosts: o.hosts } : {}), ...(o.roots ? { roots: o.roots } : {}), ...(o.mode ? { mode: o.mode } : {}) }];
  });
}

/** Turn an HTTP failure from the host or portal into a WorkshopError with words a person can act on. */
function mapError(e: unknown): never {
  if (e instanceof WorkshopError) throw e;
  const err = e as { status?: number; message?: string } | null;
  const said = typeof err?.message === "string" && err.message ? ` (${err.message})` : "";
  switch (err?.status) {
    case 401: case 403: return fail("forbidden", `The portal says you are not allowed to do that${said}.`);
    case 404: return fail("not_found", `The portal could not find that${said}.`);
    case 409: return fail("conflict", `That clashes with what is already in the catalog${said}.`);
    case 400: case 422: return fail("invalid", `The portal refused it${said}.`);
    case undefined: return fail("unreachable", "Could not reach the portal. Check the connection and try again.");
    default: return fail("portal_error", `The portal had a problem${said}. Try again in a moment.`);
  }
}

const statusOf = (s: string): SubmissionStatus => (s === "approved" || s === "pending" || s === "withdrawn" ? s : "rejected");

export class PortalWorkshopStore implements WorkshopStore {
  readonly kind = "portal" as const;
  constructor(
    private readonly request: HostRequest,
    private readonly ctx: PortalContext,
    private readonly who: WorkshopMe,
    private readonly opts: PortalOptions = {},
  ) {}

  me(): WorkshopMe { return this.who; }

  async starters(): Promise<WorkshopStarter[]> {
    const feed = openTeamStarters({
      where: () => ({ account: this.ctx.account, org: this.ctx.orgId }),
      request: this.request,
    });
    const res = await feed.feed().catch(() => ({ starters: [], canPublish: false, canManage: false }));
    const orgStarters: WorkshopStarter[] = res.starters.map((r) => {
      const appId = starterAppId(r, this.ctx.orgId);
      return {
        kind: "org-starter",
        id: `org:${r.id}`,
        starterId: r.id,
        appId,
        title: r.name,
        description: r.about || r.has[0] || `Shared by ${r.by}`,
        source: "org",
        by: r.by,
        version: r.version,
        draft: async (version: string) => {
          const kept = await feed.read(r.id);
          return draftFromStarterKept(kept, { id: appId, name: r.name, description: r.about || kept.header.description, version, publisherId: "team", publisherName: this.ctx.orgId });
        },
      };
    });
    return [...orgStarters, ...builtinWorkshopStarters()];
  }

  private portal<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.request(method, `/api/v1/portal/${encodeURIComponent(this.ctx.account)}/${path.replace(/^\/+/, "")}`, body).then((r) => r as T, mapError);
  }
  private inProject = (l: { scopeKind?: string; scopeId?: string | null }) =>
    l.scopeKind === "project" && lastSegment(l.scopeId) === lastSegment(this.ctx.projectId);

  private row(l: PortalListing): SubmissionRow {
    return {
      id: l.id, appId: l.packageId, name: l.name ?? l.packageId, version: l.version, status: statusOf(l.status),
      author: personId(l.requestedBy), authorName: personName(l.requestedBy), sha256: l.sha256 ?? "", submittedAt: l.requestedAt ?? 0,
      ...(statusOf(l.status) === "rejected" && l.note ? { reason: l.note } : {}),
      ...(l.decidedBy ? { decidedBy: personName(l.decidedBy) } : {}),
    };
  }

  private async listings(): Promise<PortalListing[]> {
    const r = await this.portal<{ listings?: PortalListing[] }>("GET", `orgs/${encodeURIComponent(this.ctx.orgId)}/listings`);
    return (r.listings ?? []).filter(this.inProject);
  }
  private async approvedItems(): Promise<PortalCatalogItem[]> {
    const q = `catalog?org=${encodeURIComponent(this.ctx.orgId)}&project=${encodeURIComponent(this.ctx.projectId)}`;
    const r = await this.portal<{ items?: PortalCatalogItem[] }>("GET", q);
    return (r.items ?? []).filter(this.inProject);
  }
  private async pendingListings(): Promise<PortalListing[]> {
    if (this.who.role === "maintainer") {
      const r = await this.portal<{ listings?: PortalListing[] }>("GET", `listings/pending?org=${encodeURIComponent(this.ctx.orgId)}&scope=project`);
      return (r.listings ?? []).filter(this.inProject).filter((l) => l.status === "pending");
    }
    return (await this.listings()).filter((l) => l.status === "pending");
  }
  private async findListing(id: string): Promise<PortalListing> {
    const all = [...(await this.pendingListings()), ...(await this.listings())];
    return all.find((l) => l.id === id) ?? fail("not_found", "No such submission.");
  }

  private async download(packageId: string, version: string): Promise<Uint8Array> {
    const raw = await this.request("GET", `/api/v1/portal/${encodeURIComponent(this.ctx.account)}/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(version)}/download`).then((r) => r, mapError);
    return toBytes(raw);
  }
  /** Download and refuse anything whose bytes are not exactly what the portal says it holds. */
  private async verified(packageId: string, version: string, sha256: string | null | undefined, what: string): Promise<Uint8Array> {
    const bytes = await this.download(packageId, version);
    if (!sha256 || (await sha256Hex(bytes)) !== sha256) fail("tampered", `The ${what} does not match what was submitted, so it was not used.`);
    return bytes;
  }

  async submit(frozen: FrozenDraft): Promise<SubmissionRow> {
    if (this.who.role === "viewer") fail("forbidden", "Viewers can look at the catalog but cannot submit apps.");
    if (!frozen.fixtureRun.passed) fail("fixture_failed", "Run the app on the fixture data first: every step has to pass before it can be submitted.");
    if ((await sha256Hex(frozen.bytes)) !== frozen.sha256) fail("tampered", "The frozen package changed after it was built. Freeze it again.");
    const approved = (await this.approvedItems()).find((i) => i.packageId === frozen.appId);
    if (approved && compareVersions(frozen.version, approved.version) <= 0)
      fail("version_not_newer", `Version ${frozen.version} is not newer than the approved ${approved.version}. Raise the version first.`);
    if ((await this.pendingListings()).some((l) => l.packageId === frozen.appId))
      fail("already_pending", `${frozen.name} is already waiting for review. Withdraw it first, or wait for the decision.`);
    const r = (await this.request("POST", "/api/v1/packages/publish", {
      pkg: base64(frozen.bytes), account: this.ctx.account, scope: { kind: "project", id: this.ctx.projectId },
    }).then((x) => x, mapError)) as { listing?: PortalListing };
    const listing = r?.listing ?? fail("portal_error", "The portal did not confirm the submission.");
    return this.row({ ...listing, name: listing.name ?? frozen.name, sha256: listing.sha256 ?? frozen.sha256 });
  }

  async withdraw(id: string): Promise<void> {
    const l = await this.findListing(id);
    if (personId(l.requestedBy) !== this.who.id) fail("forbidden", "Only the author can withdraw a submission.");
    if (l.status !== "pending") fail("not_pending", "Only a pending submission can be withdrawn.");
    await this.portal("POST", `listings/${encodeURIComponent(id)}/withdraw`);
  }

  async pending(): Promise<SubmissionRow[]> { return (await this.pendingListings()).map((l) => this.row(l)); }
  async mine(): Promise<SubmissionRow[]> {
    return (await this.listings()).filter((l) => personId(l.requestedBy) === this.who.id).map((l) => this.row(l));
  }

  async reviewView(
    id: string,
    replay: FixtureReplay = (config, fixture) => runFixtureSteps(fixture, bootFixtureConfig(config).run),
  ): Promise<ReviewView> {
    if (this.who.role !== "maintainer") fail("forbidden", `${this.who.name} is a ${this.who.role}; only a maintainer can review.`);
    const l = await this.findListing(id);
    const bytes = await this.verified(l.packageId, l.version, l.sha256, "downloaded package");
    const pkg = await readPackage(bytes);
    const { files, manifest } = pkg;
    const approved = (await this.approvedItems()).find((i) => i.packageId === l.packageId);
    const { lines, removed } = diffCapabilities(capsOf(manifest.capabilities), approved ? capsOf(approved.manifest?.capabilities) : null);
    const intro = diffIntro(manifest.intro, approved?.manifest?.intro);
    const fixture = this.opts.fixtures?.(l.packageId);
    const fixtureRun = fixture
      ? await replay(await packagePreviewConfig(pkg, fixture), fixture)
      : { fixture: "not available for this app", passed: false, steps: [] };
    return {
      submissionId: l.id, appId: l.packageId, name: l.name ?? l.packageId, version: l.version, approvedVersion: approved?.version ?? null,
      author: personName(l.requestedBy), sha256: l.sha256 ?? "",
      contents: Array.from(files, ([path, entry]) => ({ path, bytes: entry.size })).sort((a, b) => a.path.localeCompare(b.path)),
      totalBytes: bytes.length, capabilities: lines, removed,
      mustAcknowledge: lines.filter((c) => c.change !== "unchanged").map((c) => c.id), fixtureRun,
      readiness: fixtureRun.passed ? { score: 100, label: "Fixture passed" } : { score: 0, label: "Not re-run here" },
      ...(intro ? { intro } : {}),
    };
  }

  async decide(id: string, input: ApproveInput | RejectInput): Promise<SubmissionRow> {
    if (this.who.role !== "maintainer") fail("forbidden", `${this.who.name} is a ${this.who.role}; only a maintainer can approve or reject.`);
    const l = await this.findListing(id);
    if (personId(l.requestedBy) === this.who.id) fail("self_review", "Someone other than the author has to review this build.");
    if (l.status !== "pending") fail("not_pending", `This submission is already ${l.status}.`);
    if (input.decision === "reject") {
      const reason = input.reason?.trim();
      if (!reason) fail("reason_required", "Say why it is being rejected, so the author knows what to change.");
      return this.row(await this.send(id, { decision: "reject", note: reason }));
    }
    const bytes = await this.verified(l.packageId, l.version, l.sha256, "package");
    const approved = (await this.approvedItems()).find((i) => i.packageId === l.packageId);
    if (approved && compareVersions(l.version, approved.version) <= 0) fail("version_not_newer", `Version ${l.version} is not newer than the approved ${approved.version}.`);
    const { manifest } = await readPackage(bytes);
    const { lines } = diffCapabilities(capsOf(manifest.capabilities), approved ? capsOf(approved.manifest?.capabilities) : null);
    const missing = lines.filter((c) => c.change !== "unchanged" && !input.acknowledged.includes(c.id)).map((c) => c.id);
    if (missing.length) fail("acknowledge_required", `Review the new permissions before approving: ${missing.join(", ")}.`);
    const note = input.note?.trim();
    return this.row(await this.send(id, { decision: "approve", acknowledged: [...input.acknowledged], ...(note ? { note } : {}) }));
  }
  private async send(id: string, body: Record<string, unknown>): Promise<PortalListing> {
    const r = await this.portal<{ listing?: PortalListing }>("POST", `listings/${encodeURIComponent(id)}/decide`, body);
    return r.listing ?? fail("portal_error", "The portal did not confirm the decision.");
  }

  async catalog(): Promise<CatalogItem[]> {
    return (await this.approvedItems()).map((i) => ({
      appId: i.packageId, name: i.name, version: i.version, sha256: i.sha256, capabilities: capsOf(i.manifest?.capabilities),
      approvedBy: i.publisher?.name ?? i.publisher?.id ?? "", approvedAt: i.publishedAt ?? 0, submissionId: i.listingId,
    }));
  }

  async tryOut(id: string, fixture: Pick<Fixture, "kv"> = {}): Promise<PreviewApi> {
    return bootFixtureConfig(await this.tryOutConfig(id, fixture));
  }

  async tryOutConfig(id: string, fixture: Pick<Fixture, "kv"> = {}): Promise<PreviewConfig> {
    const l = await this.findListing(id).catch(async () => {
      const c = (await this.approvedItems()).find((i) => i.listingId === id);
      return c ? ({ id, packageId: c.packageId, version: c.version, status: "approved", sha256: c.sha256 } as PortalListing) : fail("not_found", "No such submission.");
    });
    if (this.who.role === "viewer") fail("forbidden", "Viewers can look but not run apps.");
    const bytes = await this.verified(l.packageId, l.version, l.sha256, "downloaded package");
    return packagePreviewConfig(await readPackage(bytes), fixture);
  }

  async install(appId: string): Promise<InstallResult> {
    if (this.who.role === "viewer") fail("forbidden", "Viewers can look at the catalog but cannot install from it.");
    const item = (await this.approvedItems()).find((i) => i.packageId === appId) ?? fail("not_approved", "There is no approved build of this app in the team catalog yet.");
    const bytes = await this.verified(item.packageId, item.version, item.sha256, "catalog copy");
    return { version: item.version, message: { type: "mini.builder.install", name: item.name, base64: base64(bytes) } };
  }
}

async function readPackage(bytes: Uint8Array) {
  const files = indexZip(bytes);
  const entry = files.get("manifest.json") ?? fail("invalid", "The package has no manifest.json at its root.");
  if (entry.size > 1024 * 1024) fail("invalid", "The package manifest.json is too large.");
  const manifest: Partial<Pick<Manifest, "id" | "version" | "entry" | "actions" | "capabilities" | "intro">> = JSON.parse(await entry.text());
  return { files, manifest };
}

async function packagePreviewConfig(
  { files, manifest }: Awaited<ReturnType<typeof readPackage>>,
  fixture: Pick<Fixture, "kv">,
): Promise<PreviewConfig> {
  const worker = files.get(manifest.entry?.worker ?? "worker.js");
  if (manifest.entry?.worker && !worker) fail("invalid", `The package is missing its worker, ${manifest.entry.worker}.`);
  const source = worker ? await worker.text() : "";
  // Vite library builds emit an export list for the worker's default action table.
  const workerCode = source.replace(/(?:^|\n)export\s*\{\s*([\w$]+)\s+as\s+default\s*\};?\s*$/, "\nexport default $1;");
  const builderSourceEntry = files.get(BUILDER_SOURCE_FILE);
  let appHtml: string | undefined;
  if (builderSourceEntry && builderSourceEntry.size <= 256 * 1024) {
    try {
      const parsed = parseBuilderSource(JSON.parse(await builderSourceEntry.text()));
      if (parsed) appHtml = parsed.html;
    } catch { /* ignore unreadable builder source */ }
  }
  const caps = capsOf(manifest.capabilities);
  const fs = caps.find((c) => c.id === "host.fs");
  return {
    app: { id: manifest.id ?? "unknown", version: manifest.version ?? "0.0.0" },
    theme: "light",
    context: { workspace: "local:preview" },
    caps: caps.map((c) => c.id),
    hosts: caps.find((c) => c.id === "net.fetch")?.hosts ?? [],
    fsMode: fs?.mode === "rw" ? "rw" : "r",
    kv: clone(fixture.kv ?? {}),
    endpointUp: false,
    handlers: Object.fromEntries((manifest.actions ?? []).map((a) => [a.id, a.handler])),
    viewCode: "",
    workerCode,
    ...(appHtml !== undefined ? { appHtml } : {}),
  };
}

// ---------------------------------------------------------------- choosing a home

export interface OpenOptions {
  scope?: ScopeLike | null;
  kv: KvLike | null;
  request?: HostRequest | null;
  fixtures?: PortalOptions["fixtures"];
}

/** Who this person is in the scope Mini hands Builder. */
function meOf(s: ScopeLike | null | undefined): WorkshopMe {
  return { id: s?.self?.id ?? "me", name: s?.self?.name ?? "You", role: workshopRole(s?.role, s?.kind ?? "personal") };
}

/** The organisation project this scope is in, when it is one with a portal connection. */
function portalContextOf(s: ScopeLike | null | undefined): PortalContext | null {
  return s && s.kind === "project" && s.account && s.orgId && s.projectId ? { account: s.account, orgId: s.orgId, projectId: s.projectId } : null;
}

/** Team project with a portal connection → the project's Portal listing. Anything else → this profile's local catalog. */
export async function openWorkshop(o: OpenOptions): Promise<WorkshopStore> {
  const s = o.scope;
  const me = meOf(s);
  const ctx = portalContextOf(s);
  if (ctx && o.request) return new PortalWorkshopStore(o.request, ctx, me, { fixtures: o.fixtures });
  return LocalWorkshopStore.open({ kv: o.kv, me, key: `workshop.v1.${s?.key ?? "personal"}` });
}
