// The private workshop (Prompt 46): author → maintainer → private catalog, without a separate repository.
//
// A project member builds a small app in Builder, runs it on fixture data in the sandboxed preview, and
// submits a *frozen* draft: the exact package bytes, hashed, with the draft it was built from. A maintainer
// reviews that frozen build (version, package contents, requested capabilities and what changed since the
// approved version) and approves or rejects it. Only an approved build enters the team's private catalog,
// and only catalog builds can be installed. Teammates can try a pending draft in the same sandboxed preview
// the author used, which never installs anything and never reaches live project data.
//
// This is not a package manager: no dependency resolution, no public listing, no publishing. The catalog
// is disposable (in memory, one per team pilot). Installing hands the approved bytes to the host's normal
// install review (the `mini.builder.install` message Ship already sends), so the shell still asks the
// person to grant the capabilities.
//
// Who may review: the pilot maps Portal roles to three workshop roles. `maintainer` = project manager, or
// org owner / admin / approver (docs/PORTAL_API.md "Roles"); `member` = project member; `viewer` = read only.

import { draftOf } from "./blueprints";
import { review, type Review } from "./capabilities";
import { appCapabilities, draftToManifest } from "./generate";
import { base64, installPackage } from "./package";
import { previewConfig } from "./preview";
import { previewRuntime, type PreviewApi, type PreviewConfig, type PreviewEnv } from "./previewRuntime";
import { readiness } from "./readiness";
import type { CapDraft, Draft } from "./types";
import { validateDraft } from "./validate";
import { applyVisual, block, visualOf } from "./visual";
import { unzipStored } from "./zip";

export type WorkshopRole = "maintainer" | "member" | "viewer";

/** A run of the app on fixture data: a fixed starting store and a list of actions to call, in order. */
export interface Fixture {
  name: string;
  /** What storage.kv holds before the first step (synthetic data only). */
  kv?: Record<string, unknown>;
  steps: { action: string; input?: unknown }[];
}

export interface FixtureStep { action: string; ok: boolean; output?: unknown; error?: string }
export interface FixtureRun { fixture: string; passed: boolean; steps: FixtureStep[] }
export type FixtureReplay = (config: PreviewConfig, fixture: Fixture) => Promise<FixtureRun>;

/** One requested capability as the reviewer sees it, compared with the approved version. */
export interface CapabilityLine extends Review {
  reason: string;
  /** `new`: not in the approved version. `changed`: same capability, different hosts / folders / mode. */
  change: "new" | "changed" | "unchanged";
}

/**
 * The First look note (Labs) as the reviewer sees it, compared with the approved version. An approval is bound to the frozen
 * manifest, so a note that is new, changed or gone is shown before anyone approves; it grants nothing, so it needs no tick.
 */
export interface IntroReview {
  badge?: string;
  notes: { title: string; body: string; view?: string }[];
  /** `removed`: the approved version had a note and this one has none (`notes` are the approved version's). */
  change: "new" | "changed" | "unchanged" | "removed";
}

export interface FrozenDraft {
  readonly appId: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly submittedAt: number;
  /** SHA-256 of the package bytes, hex. The approval is bound to this. */
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly manifest: Readonly<Record<string, unknown>>;
  readonly capabilities: readonly Readonly<CapDraft>[];
  readonly fixtureRun: FixtureRun;
  readonly readiness: { score: number; label: string };
  /** The draft the package was built from, for the teammate preview. Deep-frozen. */
  readonly draft: Readonly<Draft>;
}

export type SubmissionStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface Decision { by: string; at: number; reason: string }

export interface Submission {
  readonly id: string;
  readonly frozen: FrozenDraft;
  status: SubmissionStatus;
  decision?: Decision;
}

export interface ReviewView {
  submissionId: string;
  appId: string;
  name: string;
  version: string;
  /** The version currently in the catalog, if any. */
  approvedVersion: string | null;
  author: string;
  sha256: string;
  contents: { path: string; bytes: number }[];
  totalBytes: number;
  capabilities: CapabilityLine[];
  /** Capabilities the approved version had and this one drops. */
  removed: string[];
  /** Capability ids the maintainer must acknowledge by name to approve (every `new` or `changed` line). */
  mustAcknowledge: string[];
  fixtureRun: FixtureRun;
  readiness: { score: number; label: string };
  /** What people see the first time they open it (Labs: First look), when this version or the approved one has a note. */
  intro?: IntroReview;
}

export interface CatalogEntry {
  appId: string;
  name: string;
  version: string;
  sha256: string;
  bytes: Uint8Array;
  capabilities: readonly Readonly<CapDraft>[];
  approvedBy: string;
  approvedAt: number;
  submissionId: string;
}

/** Stable errors for the UI and tests. */
export class WorkshopError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "WorkshopError";
  }
}
const fail = (code: string, message: string): never => {
  throw new WorkshopError(code, message);
};

// ---- helpers -------------------------------------------------------------------------------------------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
/** -1, 0 or 1. Release versions only (`1.2.3`); the workshop has no pre-release channel. */
export function compareVersions(a: string, b: string): number {
  const pa = SEMVER.exec(a), pb = SEMVER.exec(b);
  if (!pa || !pb) return fail("version.invalid", `Use a release version like 1.0.0 (got ${pa ? b : a}).`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value) && !ArrayBuffer.isView(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
const clone = <T>(v: T): T => structuredClone(v);

/** What a capability grants, for comparing versions: id plus sorted hosts, folders and mode. */
const scopeOf = (c: CapDraft) => JSON.stringify([[...(c.hosts ?? [])].sort(), [...(c.roots ?? [])].sort(), c.id === "host.fs" || c.id === "host.git" ? (c.mode ?? "r") : ""]);

export function diffCapabilities(next: readonly CapDraft[], approved: readonly CapDraft[] | null): { lines: CapabilityLine[]; removed: string[] } {
  const before = new Map((approved ?? []).map((c) => [c.id, c]));
  const lines = next.map((c): CapabilityLine => {
    const prev = before.get(c.id);
    const change = !prev ? "new" : scopeOf(prev) === scopeOf(c) ? "unchanged" : "changed";
    return { ...review(c), reason: c.reason, change };
  });
  const ids = new Set(next.map((c) => c.id));
  return { lines, removed: [...before.keys()].filter((id) => !ids.has(id)) };
}

/** A manifest's `intro`, read defensively (a package from elsewhere may carry anything): plain strings only, or undefined. */
function introFromManifest(raw: unknown): Omit<IntroReview, "change"> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { badge?: unknown; notes?: unknown };
  const notes = (Array.isArray(r.notes) ? r.notes : []).flatMap((n) => {
    const o = (n && typeof n === "object" ? n : {}) as { title?: unknown; body?: unknown; view?: unknown };
    return typeof o.title === "string" && typeof o.body === "string" ? [{ title: o.title, body: o.body, ...(typeof o.view === "string" ? { view: o.view } : {}) }] : [];
  });
  if (!notes.length) return undefined;
  return { ...(typeof r.badge === "string" ? { badge: r.badge } : {}), notes };
}

/** The submitted note against the approved version's (`approved`: that version's `intro`, undefined when it had none or there is none). */
export function diffIntro(next: unknown, approved: unknown): IntroReview | undefined {
  const n = introFromManifest(next), a = introFromManifest(approved);
  if (!n) return a ? { ...a, change: "removed" } : undefined;
  if (!a) return { ...n, change: "new" };
  return { ...n, change: JSON.stringify(n) === JSON.stringify(a) ? "unchanged" : "changed" };
}

// ---- the author's side ---------------------------------------------------------------------------------

export interface AppIdentity { id: string; name: string; description: string; publisherId: string; publisherName: string; version?: string }

const SDK_WORKER_IMPORT = /^import\s*\{\s*defineWorker\s*\}\s*from\s*["']@mini\/sdk\/worker["'];?[ \t]*\r?\n/m;

/**
 * Turn a Builder template into the team's own installable app. Builder installs visual projects, so the
 * app gets a simple visual view (a title and a description card) while keeping the template's worker,
 * made self-contained: `defineWorker` is an identity helper, so the import is dropped and the object is
 * exported directly. Templates whose worker imports anything else are refused rather than half-converted.
 */
export function appFromTemplate(blueprintId: string, who: AppIdentity): Draft {
  const t = draftOf(blueprintId);
  const base: Draft = { ...t, ...who, version: who.version ?? "1.0.0" };
  const worker = t.files.worker.replace(SDK_WORKER_IMPORT, "").replace(/export\s+default\s+defineWorker\s*\(/, "export default (");
  if (/^\s*import\s/m.test(worker) || /defineWorker/.test(worker)) fail("template.not_installable", `The ${blueprintId} template's worker imports other modules, so Builder cannot package it.`);
  const hero = { ...block("Hero"), text: who.name };
  const card = { ...block("Card"), text: who.description };
  const visual = { ...visualOf(base), blocks: [hero, card], instructions: who.description };
  const d = applyVisual(base, visual);
  // applyVisual writes the studio's widget worker; keep the template's actions instead.
  return { ...d, files: { ...d.files, worker } };
}

/**
 * Preview settings with nothing live in them: the pretend `local:preview` workspace, the fixture's store,
 * no answering endpoint, and connected actions simulated. There is deliberately no host URL or token to pass.
 */
export function fixturePreviewConfig(d: Draft, fixture: Pick<Fixture, "kv">): PreviewConfig {
  return previewConfig(d, { theme: "light", endpointUp: false, kv: clone(fixture.kv ?? {}) });
}

/** In-process fixture entry point for Node callers. */
function bootFixture(d: Draft, fixture: Pick<Fixture, "kv">, env: Partial<PreviewEnv> = {}): PreviewApi {
  return bootFixtureConfig(fixturePreviewConfig(d, fixture), env);
}

export function bootFixtureConfig(config: PreviewConfig, env: Partial<PreviewEnv> = {}): PreviewApi {
  // An html app runs only as a page: replaying its blueprint's worker here would test code it does not ship.
  if (config.appHtml !== undefined) fail("app.replay_in_frame", "An html app replays as its own page in a frame (its smoke run), not through the pretend SDK.");
  return previewRuntime(config, { post: () => {}, globals: {}, onMessage: () => {}, ...env });
}

/** Run every fixture step in the preview. Passes when every step returns without an error. */
export async function runOnFixture(d: Draft, fixture: Fixture): Promise<FixtureRun> {
  const api = bootFixture(d, fixture);
  return runFixtureSteps(fixture, (action, input) => api.run(action, input ?? {}));
}

export async function runFixtureSteps(fixture: Fixture, run: PreviewApi["run"]): Promise<FixtureRun> {
  const steps: FixtureStep[] = [];
  for (const s of fixture.steps) {
    try {
      steps.push({ action: s.action, ok: true, output: await run(s.action, s.input) });
    } catch (e) {
      steps.push({ action: s.action, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { fixture: fixture.name, passed: steps.length > 0 && steps.every((s) => s.ok), steps };
}

/**
 * Freeze a draft for review: build the installable package, hash it, and keep a deep-frozen copy of
 * everything the reviewer and teammates will see. Refuses drafts with errors, or that failed the fixture run.
 */
export async function freezeDraft(draft: Draft, author: string, fixtureRun: FixtureRun, now = Date.now()): Promise<FrozenDraft> {
  const errors = validateDraft(draft).filter((i) => i.severity === "error");
  if (errors.length) fail("draft.invalid", `Fix these first: ${errors.map((e) => e.message).join(" ")}`);
  if (!fixtureRun.passed) fail("fixture.failed", "Run the app on fixture data until every step passes, then submit.");
  if (!draft.visual && !draft.app) fail("draft.not_installable", "Prepare the app in the visual studio, or describe it, so Builder can package it.");
  const d = clone(draft);
  const bytes = installPackage(d);
  const r = readiness(d);
  return deepFreeze({
    appId: d.id,
    name: d.name,
    version: d.version.trim(),
    author,
    submittedAt: now,
    sha256: await sha256Hex(bytes),
    bytes,
    manifest: draftToManifest(d),
    // What the package's manifest asks for: an html app's come from its page (deriveCaps), not the blueprint it started from.
    capabilities: d.app ? appCapabilities(d.app) : clone(d.capabilities),
    fixtureRun: clone(fixtureRun),
    readiness: { score: r.score, label: r.label },
    draft: d,
  });
}

// ---- the catalog ---------------------------------------------------------------------------------------

export interface ApproveInput { decision: "approve"; acknowledged: string[]; note?: string }
export interface RejectInput { decision: "reject"; reason: string }

/**
 * A team's disposable private catalog: the roster, every submission, and the approved build of each app.
 * Every state change goes through here, so the approval gate is in one place.
 */
export class PrivateCatalog {
  private readonly submissions = new Map<string, Submission>();
  private readonly entries = new Map<string, CatalogEntry>();
  /** person → appId → installed version */
  private readonly installs = new Map<string, Map<string, string>>();
  private seq = 0;

  /**
   * `newId` names submissions. The default (`sub-1`, `sub-2`, …) is fine for one process; a catalog shared
   * between people (workshopRoom.ts) passes a random one so two authors never mint the same id.
   */
  constructor(
    readonly name: string,
    private readonly roster: Readonly<Record<string, WorkshopRole>>,
    private readonly clock: () => number = Date.now,
    private readonly newId?: () => string,
  ) {}

  /**
   * Restore state that was saved elsewhere (the team's shared room). It bypasses the gate on purpose: the
   * caller has already checked who wrote each record (workshopRoom.ts `readState`). Replaces what was here.
   */
  load(submissions: readonly Submission[], entries: readonly CatalogEntry[]): void {
    this.submissions.clear();
    this.entries.clear();
    for (const s of submissions) this.submissions.set(s.id, { ...s, decision: s.decision && { ...s.decision } });
    for (const e of entries) this.entries.set(e.appId, { ...e });
  }

  /** Every submission and catalog entry, for saving. Copies, so the caller cannot reach past the gate. */
  snapshot(): { submissions: Submission[]; entries: CatalogEntry[] } {
    return {
      submissions: [...this.submissions.values()].map((s) => ({ ...s, decision: s.decision && { ...s.decision } })),
      entries: [...this.entries.values()].map((e) => ({ ...e })),
    };
  }

  roleOf(person: string): WorkshopRole | null {
    return Object.hasOwn(this.roster, person) ? this.roster[person] : null;
  }
  private need(person: string, ...roles: WorkshopRole[]): WorkshopRole {
    const role = this.roleOf(person);
    if (!role) return fail("not_in_team", `${person} is not on the ${this.name} team.`);
    if (!roles.includes(role)) return fail("forbidden", `${person} is a ${role}; this needs a ${roles.join(" or ")}.`);
    return role;
  }
  private get(id: string): Submission {
    return this.submissions.get(id) ?? fail("not_found", "No such submission.");
  }

  /** A member submits a frozen draft. It must be newer than the approved version and not already waiting. */
  submit(frozen: FrozenDraft): Submission {
    this.need(frozen.author, "member", "maintainer");
    if (!Object.isFrozen(frozen) || !Object.isFrozen(frozen.draft)) fail("not_frozen", "Submit a frozen draft (use freezeDraft).");
    const current = this.entries.get(frozen.appId);
    if (current && compareVersions(frozen.version, current.version) <= 0)
      fail("version.not_newer", `Version ${frozen.version} is not newer than the approved ${current.version}. Raise the version.`);
    for (const s of this.submissions.values())
      if (s.frozen.appId === frozen.appId && s.status === "pending")
        fail("already_pending", `${s.frozen.name} ${s.frozen.version} is still waiting for review. Withdraw it first.`);
    const id = this.newId ? this.newId() : `sub-${++this.seq}`;
    if (this.submissions.has(id)) fail("conflict", "That submission id is taken. Try again.");
    const sub: Submission = { id, frozen, status: "pending" };
    this.submissions.set(sub.id, sub);
    return sub;
  }

  withdraw(id: string, person: string): void {
    const s = this.get(id);
    if (s.frozen.author !== person) fail("forbidden", "Only the author can withdraw a submission.");
    if (s.status !== "pending") fail("not_pending", "Only a pending submission can be withdrawn.");
    s.status = "withdrawn";
  }

  pending(): Submission[] {
    return [...this.submissions.values()].filter((s) => s.status === "pending");
  }

  /** What a maintainer sees before deciding. */
  reviewView(id: string, reviewer: string): ReviewView {
    this.need(reviewer, "maintainer");
    const { frozen: f } = this.get(id);
    const approved = this.entries.get(f.appId) ?? null;
    const { lines, removed } = diffCapabilities(f.capabilities, approved?.capabilities ?? null);
    // The approved build's own submission holds its manifest, and so its First look note.
    const intro = diffIntro(f.manifest.intro, approved ? this.submissions.get(approved.submissionId)?.frozen.manifest.intro : undefined);
    const contents = Object.entries(unzipStored(f.bytes)).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text).length })).sort((a, b) => a.path.localeCompare(b.path));
    return {
      submissionId: id,
      appId: f.appId,
      name: f.name,
      version: f.version,
      approvedVersion: approved?.version ?? null,
      author: f.author,
      sha256: f.sha256,
      contents,
      totalBytes: f.bytes.length,
      capabilities: lines,
      removed,
      mustAcknowledge: lines.filter((l) => l.change !== "unchanged").map((l) => l.id),
      fixtureRun: f.fixtureRun,
      readiness: f.readiness,
      ...(intro ? { intro } : {}),
    };
  }

  /**
   * THE APPROVAL GATE. A maintainer other than the author approves or rejects a pending frozen build.
   * Approving re-hashes the bytes (they must be the ones that were submitted), requires every new or
   * changed capability to be acknowledged by name, and only then puts the build in the catalog.
   * Rejecting needs a reason the author will read, and leaves the catalog exactly as it was.
   */
  async decide(id: string, reviewer: string, input: ApproveInput | RejectInput): Promise<Submission> {
    this.need(reviewer, "maintainer");
    const s = this.get(id);
    const f = s.frozen;
    if (s.status !== "pending") fail("not_pending", `This submission is already ${s.status}.`);
    if (f.author === reviewer) fail("self_review", "Someone other than the author has to review this.");
    if (input.decision === "reject") {
      const reason = input.reason?.trim();
      if (!reason) fail("reason_required", "Say why it was rejected, so the author can fix it.");
      s.status = "rejected";
      s.decision = { by: reviewer, at: this.clock(), reason: reason };
      return s;
    }
    if ((await sha256Hex(f.bytes)) !== f.sha256) fail("tampered", "The package changed after it was submitted. Ask the author to submit again.");
    const view = this.reviewView(id, reviewer);
    const missing = view.mustAcknowledge.filter((c) => !input.acknowledged.includes(c));
    if (missing.length) fail("acknowledge_required", `Review the new or changed permissions before approving: ${missing.join(", ")}.`);
    const current = this.entries.get(f.appId);
    if (current && compareVersions(f.version, current.version) <= 0) fail("version.not_newer", `Version ${f.version} is not newer than the approved ${current.version}.`);
    const at = this.clock();
    s.status = "approved";
    s.decision = { by: reviewer, at, reason: input.note?.trim() || "Approved" };
    this.entries.set(f.appId, { appId: f.appId, name: f.name, version: f.version, sha256: f.sha256, bytes: f.bytes, capabilities: f.capabilities, approvedBy: reviewer, approvedAt: at, submissionId: id });
    return s;
  }

  /** The private catalog: approved builds only. */
  listing(person: string): Omit<CatalogEntry, "bytes">[] {
    this.need(person, "viewer", "member", "maintainer");
    return [...this.entries.values()].map(({ bytes: _bytes, ...e }) => e);
  }

  /** What the author sees about their own submissions, including why one was rejected. */
  mySubmissions(author: string): { id: string; appId: string; version: string; status: SubmissionStatus; decision?: Decision }[] {
    return [...this.submissions.values()]
      .filter((s) => s.frozen.author === author)
      .map((s) => ({ id: s.id, appId: s.frozen.appId, version: s.frozen.version, status: s.status, decision: s.decision }));
  }

  /**
   * A teammate tries a pending (or any) submission in the sandboxed preview with fixture data. Nothing is
   * installed and the preview has no route to live project data.
   */
  tryOut(id: string, person: string, fixture: Pick<Fixture, "kv"> = {}, env: Partial<PreviewEnv> = {}): PreviewApi {
    return bootFixtureConfig(this.tryOutConfig(id, person, fixture), env);
  }

  tryOutConfig(id: string, person: string, fixture: Pick<Fixture, "kv"> = {}): PreviewConfig {
    this.need(person, "viewer", "member", "maintainer");
    const s = this.get(id);
    return fixturePreviewConfig(clone(s.frozen.draft), fixture);
  }

  /**
   * Install the approved build of an app. There is no way to install by submission id: an unapproved
   * draft cannot be installed. Returns the same message Ship sends the shell (ui/shell/src/state/builderHook.ts), which runs its own install review.
   */
  async install(appId: string, person: string): Promise<{ version: string; message: { type: "mini.builder.install"; name: string; base64: string } }> {
    this.need(person, "member", "maintainer");
    const e = this.entries.get(appId) ?? fail("not_approved", "There is no approved build of this app in the team catalog yet.");
    if ((await sha256Hex(e.bytes)) !== e.sha256) fail("tampered", "The catalog copy does not match the approved build.");
    let mine = this.installs.get(person);
    if (!mine) { mine = new Map(); this.installs.set(person, mine); }
    mine.set(appId, e.version);
    return { version: e.version, message: { type: "mini.builder.install", name: e.name, base64: base64(e.bytes) } };
  }

  installed(person: string): Record<string, string> {
    return Object.fromEntries(this.installs.get(person) ?? []);
  }

  /** Throw the pilot catalog away. */
  dispose(): void {
    this.submissions.clear();
    this.entries.clear();
    this.installs.clear();
  }
}
