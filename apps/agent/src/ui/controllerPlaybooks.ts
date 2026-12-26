// Project playbooks in the Agent view (Prompt 42): who the person is in the project, capturing a finished run's method,
// publishing it, listing and loading revisions, preparing a run under the runner's own access, and reviewing a run
// against its pinned and latest revisions. The storage and rules live in `core/playbooks.ts`; starting the run itself
// is the controller's (`Controller.startPlaybook`), since it opens a new chat with its own session.
import { MiniApiError, type Mini } from "@mini/sdk";
import type { CollabRole, CollabScope } from "@mini/types";
import {
  capturePlaybook,
  canonicalJson,
  checkContract,
  decodePublishedMethod,
  listPlaybooks,
  loadPlaybook,
  preparePlaybookRun,
  projectPlaybookMethod,
  publishPlaybook,
  PUBLISH_ROLES,
  reviewPlaybookRun,
  schemaHash,
  type CaptureOptions,
  type PlaybookDraft,
  type PlaybookIndex,
  type PlaybookInputValue,
  type PlaybookReview,
  type PlaybookRevision,
  type PlaybookStep,
  type PreparedPlaybookRun,
  type PreparePlaybookResult,
} from "../core/playbooks";
import {
  forkPlaybookDraft,
  makePlaybookFile,
  parsePlaybookFile,
  repinPlaybookTools,
  type ExportPlaybookResult,
  type ParsePlaybookResult,
} from "../core/playbookFile";
import type { AgentStore } from "../core/store";
import type { ActionInfo, KvStore, Mode, Run } from "../core/types";
import { batchStorageUnsupported, fixtureRehearsal, listFixtureChecks, type FixtureCheckItem } from "./playbookFixtureRehearsal";
import { playbookScopeKey, watchPlaybookScope } from "./playbookScope";

export interface PlaybookHost {
  readonly mini: Mini;
  readonly store: Pick<AgentStore, "getRun">;
  /** The project's shared store (playbooks are kept there, one copy for the whole project). */
  readonly kv: KvStore;
  /** The runner's tool catalog as it is now. */
  catalog(): readonly ActionInfo[];
  /** The mode the person has chosen for new runs. */
  mode(): Mode;
}

/** Who the person is for playbooks: the project they are in, their role there, and the id their work is kept under. */
export interface PlaybookWho {
  /** Absent outside a project: playbooks belong to a project. */
  projectId?: string;
  projectName?: string;
  role: CollabRole;
  id: string;
}

export interface PlaybookPortalTarget {
  readonly key: string;
  readonly account: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly author: string;
}

export type SharedActionOption = { ownerTeamId: string; ownerTeamName: string; revision: number };
export type SharedActionCursor = { afterOwner: string; afterRevision: number };
export type SharedActionOptionPage = { offered: SharedActionOption[]; next: SharedActionCursor | null };
export type ReviewedSharedAction = {
  reference: { actionId: string; ownerTeamId: string; revision: number };
  contract: { input: string; output: string; scope: string; sideEffect: string; description: string };
  grantsAccess: false;
};
const teamId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const revisionNumber = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2147483647;
const optionsPath = (target: PlaybookPortalTarget) => `projects/${encodeURIComponent(target.projectId)}/playbooks/shared-action-options`;

export interface PortalPlaybookEntry {
  projectId: string;
  playbookId: string;
  publisherId: string;
  title: string;
  revision: number;
  methodHash: string;
}

const isPortalEntry = (e: unknown, projectId: string): e is PortalPlaybookEntry => {
  if (!e || typeof e !== "object") return false;
  const row = e as Partial<PortalPlaybookEntry>;
  return row.projectId === projectId && typeof row.publisherId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(row.publisherId)
    && typeof row.playbookId === "string" && /^[a-z0-9-]{1,64}$/.test(row.playbookId)
    && typeof row.title === "string" && row.title.length > 0 && typeof row.revision === "number"
    && Number.isInteger(row.revision) && row.revision > 0 && row.revision <= 2147483647
    && typeof row.methodHash === "string" && /^[a-f0-9]{64}$/.test(row.methodHash);
};

const referenceFor = ({ publisherId, playbookId, revision, methodHash }: Pick<PortalPlaybookEntry, "publisherId" | "playbookId" | "revision" | "methodHash">) =>
  ({ publisherId, playbookId, revision, methodHash });
function sameReference(value: unknown, entry: PortalPlaybookEntry): boolean {
  if (!value || typeof value !== "object") return false;
  const ref = value as Partial<PortalPlaybookEntry>;
  return ref.publisherId === entry.publisherId && ref.playbookId === entry.playbookId
    && ref.revision === entry.revision && ref.methodHash === entry.methodHash;
}
const revisionPath = (entry: PortalPlaybookEntry) =>
  `projects/${[entry.projectId, "playbooks", entry.publisherId, entry.playbookId, String(entry.revision)]
    .map(encodeURIComponent).join("/")}`;

const comparisonGroups = ["steps", "inputs", "actionContracts", "reviewPoints"] as const;
type ComparisonGroup = typeof comparisonGroups[number];
type Changes = { beforeCount: number; afterCount: number; changedPositions: number[] };
export type PortalRecommendationRef = ReturnType<typeof referenceFor>;
type RetirementReceipt = { v: 1; nonce: string; successor?: string };


type SuccessorComparison = Record<ComparisonGroup, Changes> & {
  titleChanged: boolean; summaryChanged: boolean; outcomeChanged: boolean; actionReferenceChanged?: boolean;
};

export type PortalPlaybookSuccessor =
  | { status: "unavailable"; reference?: PortalRecommendationRef }
  | { status: "available"; entry: PortalPlaybookEntry; comparison?: SuccessorComparison };

function parseComparison(value: unknown): SuccessorComparison | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Partial<SuccessorComparison> & { version?: number };
  if (row.version !== 1 || !["titleChanged", "summaryChanged", "outcomeChanged"].every((key) =>
    typeof row[key as keyof SuccessorComparison] === "boolean")
    || (row.actionReferenceChanged !== undefined && typeof row.actionReferenceChanged !== "boolean")) return undefined;
  for (const key of comparisonGroups) {
    const group = row[key];
    if (!group || ![group.beforeCount, group.afterCount].every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
      || !Array.isArray(group.changedPositions) || group.changedPositions.length > 100
      || !group.changedPositions.every((n, i, all) => Number.isInteger(n) && n > (all[i - 1] ?? 0)
        && n <= Math.max(group.beforeCount, group.afterCount))) return undefined;
  }
  return row as SuccessorComparison;
}

function parseSuccessor(value: unknown, original: PortalPlaybookEntry): PortalPlaybookSuccessor | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return { status: "unavailable" };
  const row = value as { status?: string; revision?: Partial<PortalPlaybookEntry>; title?: string; comparison?: unknown };
  const candidate = { ...row.revision, projectId: original.projectId, title: "Unavailable" };
  if (row.status === "unavailable" && isPortalEntry(candidate, original.projectId)
    && !(candidate.publisherId === original.publisherId && candidate.playbookId === original.playbookId
      && candidate.revision === original.revision)) {
    return { status: "unavailable", reference: referenceFor(candidate) };
  }
  const entry = { ...row.revision, projectId: original.projectId, title: row.title };
  if (row.status !== "available" || !isPortalEntry(entry, original.projectId)
    || (entry.publisherId === original.publisherId && entry.playbookId === original.playbookId
      && entry.revision === original.revision)) return { status: "unavailable" };
  const comparison = parseComparison(row.comparison);
  return { status: "available", entry, ...(comparison ? { comparison } : {}) };
}

type FetchedPortalPlaybook =
  | { kind: "active"; method: unknown; publishedAt: number }
  | { kind: "retired"; successor: PortalPlaybookSuccessor | undefined };

export interface SharedPlaybookSelection {
  readonly target: PlaybookPortalTarget;
  readonly entry: PortalPlaybookEntry;
  readonly recommendedFrom?: PortalPlaybookEntry;
}

export interface PortalSuccessorReview {
  readonly target: PlaybookPortalTarget;
  readonly source: PortalPlaybookEntry;
  readonly entry: PortalPlaybookEntry;
  readonly comparison: SuccessorComparison;
  readonly previewKey: string;
}

export interface PlaybookShareReview {
  readonly target: PlaybookPortalTarget;
  /** Exact serialized body that the reviewer sees. Never reconstruct it from a changing form. */
  readonly body: string;
}

type PublicationReceipt = { v: 1; attempt: string; playbookId: string; revision: number; methodHash: string };
type PublicationStatus = { status: "active" | "retired" } | { status: "not_found"; retryAttempt?: string };
type PendingPortalShare = { target: PlaybookPortalTarget; receipt: PublicationReceipt;
  local?: { rev: PlaybookRevision; review: PlaybookShareReview } };
const samePublication = (a: PublicationReceipt, b: Pick<PublicationReceipt, "playbookId" | "revision" | "methodHash">) =>
  a.playbookId === b.playbookId && a.revision === b.revision && a.methodHash === b.methodHash;

export class PlaybookActions {
  constructor(private readonly h: PlaybookHost) {}

  /**
   * The person's project, role and id. The host's collaboration scope when it has one (a team project); the Agent's own
   * context otherwise, where the person is alone and so the owner. A scope that cannot be read fails closed to `viewer`.
   */
  who(): PlaybookWho {
    const ctx = this.h.mini.context;
    const collab = (this.h.mini as Partial<Mini>).collab;
    let scope: CollabScope | undefined;
    let unreadable = false;
    if (collab) {
      try { scope = collab.scope(); } catch { unreadable = true; }
    }
    const projectId = scope?.projectId ?? ctx?.project;
    return {
      ...(projectId ? { projectId } : {}),
      ...(scope?.label.project ? { projectName: scope.label.project } : {}),
      role: unreadable ? "viewer" : scope?.role ?? "owner",
      id: scope?.self?.id ?? "me",
    };
  }

  canPublish(who = this.who()): boolean {
    return !!who.projectId && PUBLISH_ROLES.has(who.role);
  }

  async list(): Promise<PlaybookIndex[]> {
    const { projectId } = this.who();
    return projectId ? listPlaybooks(this.h.kv, projectId) : [];
  }

  async load(id: string, revision?: number): Promise<PlaybookRevision> {
    return loadPlaybook(this.h.kv, this.need(), id, revision);
  }

  /** A finished run, for the capture form (its plan steps are what review points attach to). */
  async run(runId: string): Promise<Run> {
    const run = await this.h.store.getRun(runId);
    if (!run) throw new Error("That run is no longer stored.");
    return run;
  }

  /**
   * A finished run's method as a draft, with the inputs and review points the author chose; throws `PlaybookError`
   * with a plain reason when it cannot be one (unfinished run, unapproved plan, a credential in the text, ...).
   */
  async capture(runId: string, o: Omit<CaptureOptions, "author" | "catalog">): Promise<PlaybookDraft> {
    return capturePlaybook(await this.run(runId), { ...o, author: this.who().id, catalog: this.h.catalog() });
  }

  async publish(draft: PlaybookDraft, o: { id?: string; note?: string } = {}): Promise<PlaybookRevision> {
    const who = this.who();
    return publishPlaybook(this.h.kv, draft, {
      projectId: this.need(who), role: who.role,
      ...(o.id ? { id: o.id } : {}), ...(o.note?.trim() ? { note: o.note.trim() } : {}),
    });
  }

  /** Export a local or Portal-shared playbook revision as a standalone `.mini-playbook.json` file. */
  exportRevision(rev: PlaybookRevision): ExportPlaybookResult {
    return makePlaybookFile(rev);
  }

  /** Parse and validate an imported `.mini-playbook.json` file before review. */
  parseImportFile(text: string): ParsePlaybookResult {
    return parsePlaybookFile(text);
  }

  private async uniqueId(projectId: string, title: string): Promise<string> {
    const existing = new Set((await listPlaybooks(this.h.kv, projectId)).map((p) => p.id));
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "playbook";
    let id = base;
    for (let n = 2; existing.has(id); n++) id = `${base.slice(0, 34)}-${n}`;
    return id;
  }

  /** Fork any local or Portal-shared playbook revision into a new editable playbook in the current project. */
  async fork(
    rev: PlaybookRevision,
    edits: { title?: string; summary?: string; steps?: PlaybookStep[]; outcome?: string; repinTools?: boolean; note?: string } = {},
  ): Promise<PlaybookRevision> {
    const who = this.who();
    const projectId = this.need(who);
    const draft = forkPlaybookDraft(rev, {
      author: who.id,
      ...(edits.title !== undefined ? { title: edits.title } : {}),
      ...(edits.summary !== undefined ? { summary: edits.summary } : {}),
      ...(edits.steps !== undefined ? { steps: edits.steps } : {}),
      ...(edits.outcome !== undefined ? { outcome: edits.outcome } : {}),
      catalog: this.h.catalog(),
      repinTools: edits.repinTools ?? true,
      dropSharedAction: true,
    });
    const id = await this.uniqueId(projectId, draft.title);
    return publishPlaybook(this.h.kv, draft, {
      projectId,
      id,
      role: who.role,
      ...(edits.note?.trim() ? { note: edits.note.trim() } : { note: `Forked from ${rev.title} r${rev.revision}` }),
    });
  }

  /** Import a reviewed PlaybookDraft from a `.mini-playbook.json` file into the current project. */
  async importDraft(
    draft: PlaybookDraft,
    opts: { title?: string; repinTools?: boolean; note?: string } = {},
  ): Promise<PlaybookRevision> {
    const who = this.who();
    const projectId = this.need(who);
    const title = (opts.title ?? draft.title).replace(/\s+/g, " ").trim().slice(0, 120);
    const baseRev: PlaybookRevision = {
      ...draft,
      projectId,
      id: "import",
      revision: 1,
      hash: "",
      publishedAt: 0,
    };
    const checked = forkPlaybookDraft(baseRev, {
      author: who.id,
      title,
      summary: draft.summary,
      steps: draft.steps,
      outcome: draft.outcome,
      catalog: this.h.catalog(),
      repinTools: opts.repinTools ?? true,
      dropSharedAction: true,
    });
    const tools = opts.repinTools === false ? draft.tools.map((t) => ({ ...t })) : repinPlaybookTools(draft.tools, this.h.catalog());
    const id = await this.uniqueId(projectId, checked.title);
    return publishPlaybook(this.h.kv, { ...checked, tools }, {
      projectId,
      id,
      role: who.role,
      ...(opts.note?.trim() ? { note: opts.note.trim() } : { note: "Imported from file" }),
    });
  }

  portalTarget(forPublishing = true): PlaybookPortalTarget | undefined {
    try {
      const scope = this.h.mini.collab?.scope();
      if (!this.h.mini.portal?.request || scope?.kind !== "project" || !scope.account || !scope.projectId
        || !scope.self?.id || (forPublishing && !PUBLISH_ROLES.has(scope.role))) return undefined;
      return { key: scope.key, account: scope.account, projectId: scope.projectId,
        projectName: scope.label.project ?? scope.projectId, author: scope.self.id };
    } catch { return undefined; }
  }

  requirePortalTarget(reviewed: PlaybookPortalTarget, forPublishing = true): void {
    const current = this.portalTarget(forPublishing);
    if (!current || current.key !== reviewed.key || current.account !== reviewed.account
      || current.projectId !== reviewed.projectId || current.author !== reviewed.author) {
      throw new Error("The Portal account or project changed. Return to the original project to share this revision.");
    }
  }

  async pendingFixtureChecks() {
    const target = this.portalTarget(false);
    if (!target) return [];
    const savedScope = this.libraryScopeKey();
    return listFixtureChecks(this.h, target, () => {
      this.requirePortalTarget(target, false);
      if (savedScope !== this.libraryScopeKey()) throw new Error("The project or account changed. Reopen private rehearsal checks.");
    });
  }

  /** A check from discovery has no prepare or run path. Read the exact method pin only after an explicit click. */
  async checkIndexedRehearsal(locator: FixtureCheckItem) {
    const target = this.portalTarget(false);
    if (!target) throw new Error("Open the original Portal project to check this rehearsal.");
    const savedScope = this.libraryScopeKey();
    const checkScope = () => {
      this.requirePortalTarget(target, false);
      if (savedScope !== this.libraryScopeKey()) throw new Error("The project or account changed. Reopen private rehearsal checks.");
    };
    const tracked = await listFixtureChecks(this.h, target, checkScope);
    const expected = { ...locator, projectId: target.projectId, title: "Saved rehearsal" };
    if (!tracked.some(row => row.checkId === locator.checkId && sameReference(row, expected))) throw new Error("This rehearsal check changed. Reopen Playbooks.");
    const exact = await this.fetchPortalPlaybook(target, expected);
    checkScope();
    if (exact.kind === "retired") throw new Error("This playbook revision was retired. The rehearsal result is not confirmed.");
    const method = decodePublishedMethod(exact.method);
    const entry = { ...expected, title: method.title };
    const revision: PlaybookRevision = {
      ...method, projectId: target.projectId, id: entry.playbookId, revision: entry.revision, hash: entry.methodHash,
      publishedAt: exact.publishedAt, source: { author: entry.publisherId, runId: "", planId: "" },
    };
    if (schemaHash(method) !== entry.methodHash) throw new Error("Portal did not confirm the exact method.");
    const check = fixtureRehearsal(this.h, { target, entry }, revision, checkScope);
    if (!check) throw new Error("Mini could not verify the saved rehearsal’s exact action.");
    return check.check(locator.checkId);
  }

  fixtureRehearsal(shared: SharedPlaybookSelection, rev: PlaybookRevision) {
    const savedScope = this.libraryScopeKey();
    return fixtureRehearsal(this.h, shared, rev, () => {
      this.requirePortalTarget(shared.target);
      if (savedScope !== this.libraryScopeKey()) throw new Error("The project or account changed. Return to the original playbook.");
    });
  }

  async sharedActionOptions(target: PlaybookPortalTarget, cursor?: SharedActionCursor): Promise<SharedActionOptionPage> {
    this.requirePortalTarget(target);
    const suffix = cursor ? `?afterOwner=${encodeURIComponent(cursor.afterOwner)}&afterRevision=${cursor.afterRevision}` : "";
    const response = await this.h.mini.portal.request<SharedActionOptionPage>(target.account, "GET", optionsPath(target) + suffix);
    this.requirePortalTarget(target);
    if (!response || !Array.isArray(response.offered) || response.offered.length > 25
      || response.offered.some(row => !row || !teamId(row.ownerTeamId) || typeof row.ownerTeamName !== "string" || !revisionNumber(row.revision))
      || (response.next !== null && (!teamId(response.next?.afterOwner) || !revisionNumber(response.next?.afterRevision)))) {
      throw new Error("Portal did not return a shared action directory for this project.");
    }
    return response;
  }

  async reviewSharedAction(target: PlaybookPortalTarget, option: SharedActionOption): Promise<ReviewedSharedAction> {
    this.requirePortalTarget(target);
    if (!teamId(option.ownerTeamId) || !revisionNumber(option.revision)) throw new Error("Choose an exact shared action revision.");
    const path = `${optionsPath(target)}/${encodeURIComponent(option.ownerTeamId)}/${option.revision}`;
    const response = await this.h.mini.portal.request<ReviewedSharedAction>(target.account, "GET", path);
    this.requirePortalTarget(target);
    if (response?.reference?.ownerTeamId !== option.ownerTeamId || response.reference.revision !== option.revision
      || response.reference.actionId !== "mini.fixture.service-record" || response.grantsAccess !== false || !response.contract
      || ![response.contract.input, response.contract.output, response.contract.scope, response.contract.sideEffect, response.contract.description]
        .every(field => typeof field === "string")) {
      throw new Error("Portal did not return the exact shared action contract.");
    }
    return response;
  }

  reviewPortalShare(rev: PlaybookRevision, savedIn: PlaybookPortalTarget): PlaybookShareReview {
    this.requirePortalTarget(savedIn);
    if (rev.projectId !== savedIn.projectId || rev.source.author !== savedIn.author) {
      throw new Error("This playbook was not saved under the current Portal publisher.");
    }
    return { target: { ...savedIn }, body: JSON.stringify(projectPlaybookMethod(rev), null, 2) };
  }

  private publicationKey(target: PlaybookPortalTarget) {
    return `playbook-publication:v1:${schemaHash([this.h.mini.context?.workspace ?? null, target.key, target.account, target.projectId, target.author])}`;
  }

  private async publicationAt(key: string): Promise<PublicationReceipt | undefined> {
    const saved = await this.h.kv.get<PublicationReceipt>(key);
    if (saved == null) return undefined;
    if (saved.v !== 1 || !/^[a-z0-9-]{1,64}$/.test(saved.playbookId)
      || !/^[a-f0-9-]{36}$/.test(saved.attempt) || !/^[a-f0-9]{64}$/.test(saved.methodHash)
      || !Number.isSafeInteger(saved.revision) || saved.revision < 1 || saved.revision > 2147483647) {
      throw new Error("This device could not read the saved publication check.");
    }
    return saved;
  }

  /** Publish only a coarse status as part of the exact private receipt mutation. */
  private async exchangePublication(target: PlaybookPortalTarget, key: string, before: PublicationReceipt | undefined, after: PublicationReceipt | undefined) {
    const checkScope = () => {
      this.requirePortalTarget(target, after !== undefined);
      if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Open Playbooks in the original project.");
    };
    checkScope();
    const expectedWorkspace = this.h.mini.context?.workspace;
    if (expectedWorkspace && typeof this.h.mini.cap === "function") {
      try {
        const result = await this.h.mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
          expectedWorkspace, checks: { [key]: before === undefined ? { present: false } : { present: true, value: before } },
          entries: after ? { [key]: after } : {},
          ...(after ? {} : { deleteKeys: [key] }),
          agentPublicationFact: { project: target.projectId, author: target.author, pending: after !== undefined },
        });
        if (typeof result?.swapped !== "boolean") throw new Error("Mini could not confirm the local publication check.");
        checkScope();
        return result.swapped;
      } catch (error) {
        if (!batchStorageUnsupported(error)) throw error;
      }
    }
    checkScope();
    const swapped = await this.h.kv.compareExchange?.(key, before, after);
    checkScope();
    return swapped;
  }

  async pendingPortalShare(includeLocal = true): Promise<PendingPortalShare | undefined> {
    const target = this.portalTarget(false);
    if (!target) return undefined;
    const key = this.publicationKey(target);
    const receipt = await this.publicationAt(key);
    this.requirePortalTarget(target, false);
    if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
    if (!receipt) return undefined;
    if (!includeLocal) return { target, receipt };
    let local: PendingPortalShare["local"];
    try {
      const rev = await loadPlaybook(this.h.kv, target.projectId, receipt.playbookId, receipt.revision);
      const payload = projectPlaybookMethod(rev);
      if (rev.source.author === target.author && samePublication(receipt, payload)) {
        local = { rev, review: { target, body: JSON.stringify(payload, null, 2) } };
      }
    } catch { /* The saved Portal identity is sufficient for a read-only check, not a new share. */ }
    this.requirePortalTarget(target, false);
    if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
    return { target, receipt, ...(local ? { local } : {}) };
  }

  /** A check is possible after a local method is lost, but no new publication can use this receipt. */
  checkPendingPortalShare(pending: PendingPortalShare): Promise<PublicationStatus> {
    return this.checkPublication(pending.target, {
      projectId: pending.target.projectId, publisherId: pending.target.author,
      ...pending.receipt, title: "Saved publication",
    }, pending.receipt.attempt);
  }

  async dismissMissingPortalShare(pending: PendingPortalShare): Promise<"dismissed" | "active" | "retired"> {
    if (pending.local) throw new Error("Open the saved method to review this publication.");
    this.requirePortalTarget(pending.target, false);
    const key = this.publicationKey(pending.target);
    const { status } = await this.checkPendingPortalShare(pending);
    if (status !== "not_found") return status;
    this.requirePortalTarget(pending.target, false);
    if (this.publicationKey(pending.target) !== key
      || await this.exchangePublication(pending.target, key, pending.receipt, undefined) !== true) {
      throw new Error("Mini could not clear this local check. Reopen Playbooks to see the current check.");
    }
    return "dismissed";
  }

  async shareToPortal(review: PlaybookShareReview, retryAttempt?: string): Promise<void> {
    this.requirePortalTarget(review.target);
    const body = JSON.parse(review.body) as ReturnType<typeof projectPlaybookMethod>;
    const key = this.publicationKey(review.target);
    const prior = await this.publicationAt(key);
    if (prior ? !retryAttempt || prior.attempt !== retryAttempt || !samePublication(prior, body) : !!retryAttempt) {
      throw new Error("A publication check changed. Reopen Playbooks to check it before sharing again.");
    }
    this.requirePortalTarget(review.target);
    if (this.publicationKey(review.target) !== key) throw new Error("The workspace changed. Nothing was shared.");
    const pending: PublicationReceipt = { v: 1, playbookId: body.playbookId, revision: body.revision,
      methodHash: body.methodHash, attempt: crypto.randomUUID() };
    if (await this.exchangePublication(review.target, key, prior, pending) !== true) {
      throw new Error("Mini could not save the publication check. Nothing was shared.");
    }
    this.requirePortalTarget(review.target);
    if (this.publicationKey(review.target) !== key) throw new Error("The workspace changed. Nothing was shared.");
    const response = await this.h.mini.portal.request<{ playbook?: { projectId?: string; publisherId?: string;
      playbookId?: string; revision?: number; methodHash?: string; retiredAt?: number | null } }>(
        review.target.account, "POST", `projects/${encodeURIComponent(review.target.projectId)}/playbooks`, body);
    this.requirePortalTarget(review.target);
    const confirmed = response?.playbook;
    if (!confirmed || confirmed.projectId !== review.target.projectId || confirmed.publisherId !== review.target.author
      || confirmed.playbookId !== body.playbookId || confirmed.revision !== body.revision
      || confirmed.methodHash !== body.methodHash || confirmed.retiredAt !== null) {
      throw new Error("Portal did not confirm the exact revision. The local copy is still saved.");
    }
    if (this.publicationKey(review.target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
    await this.clearPublication(review.target, key, pending);
  }

  private async clearPublication(target: PlaybookPortalTarget, key: string, pending: PublicationReceipt) {
    try {
      if (await this.exchangePublication(target, key, pending, undefined) === true) return;
    } catch { /* The exact cleanup may have landed without its reply. Verify, never clear again. */ }
    const checkScope = () => {
      this.requirePortalTarget(target, false);
      if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
    };
    checkScope();
    const retained = await this.publicationAt(key);
    checkScope();
    if (retained) throw new Error("Portal answered, but Mini could not clear this publication check. Check it again before sharing.");
  }

  /** A confirmation uses the reviewed identity, never a second publication or a title search. */
  async checkPortalShare(review: PlaybookShareReview): Promise<PublicationStatus> {
    const body = JSON.parse(review.body) as ReturnType<typeof projectPlaybookMethod>;
    return this.checkPublication(review.target, {
      projectId: review.target.projectId, publisherId: review.target.author,
      playbookId: body.playbookId, revision: body.revision, methodHash: body.methodHash, title: body.method.title,
    });
  }

  private async checkPublication(target: PlaybookPortalTarget, entry: PortalPlaybookEntry,
    readOnlyAttempt?: string): Promise<PublicationStatus> {
    this.requirePortalTarget(target, false);
    const key = this.publicationKey(target);
    const saved = await this.publicationAt(key);
    if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
    if (!isPortalEntry(entry, target.projectId)) throw new Error("The reviewed revision could not be read.");
    if (readOnlyAttempt && (!saved || saved.attempt !== readOnlyAttempt || !samePublication(saved, entry))) {
      throw new Error("The saved publication check changed. Reopen Playbooks to check it.");
    }
    try {
      const exact = await this.fetchPortalPlaybook(target, entry);
      if (this.publicationKey(target) !== key) throw new Error("The workspace changed. Check publication in the original project.");
      if (saved && samePublication(saved, entry)) await this.clearPublication(target, key, saved);
      return { status: exact.kind };
    } catch (e) {
      // Portal also uses 404 for hidden projects and older routes. Only the revision-specific refusal
      // permits reopening review, and only with publishing access still shown in the original scope.
      if (!(e instanceof MiniApiError) || e.status !== 404 || e.code !== "not_found"
        || e.message !== "Playbook revision not found." || !saved || !samePublication(saved, entry)) throw e;
      this.requirePortalTarget(target, !readOnlyAttempt);
      if (this.publicationKey(target) !== key) throw e;
      return readOnlyAttempt ? { status: "not_found" } : { status: "not_found", retryAttempt: saved.attempt };
    }
  }

  libraryScopeKey(): string { return playbookScopeKey(this.h.mini); }

  onPortalScopeChange(refresh: () => void): () => void { return watchPlaybookScope(this.h.mini, refresh); }

  async listPortalPlaybooks(target: PlaybookPortalTarget, query = "", cursor?: string,
    view: "active" | "retired-by-me" = "active"): Promise<{ entries: PortalPlaybookEntry[]; hasMore: boolean; nextCursor?: string }> {
    this.requirePortalTarget(target, view === "retired-by-me");
    const q = query.trim();
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (cursor) params.set("cursor", cursor);
    const suffix = params.toString();
    const result = await this.h.mini.portal.request<{ playbooks?: unknown[]; hasMore?: boolean; query?: string; nextCursor?: unknown; view?: unknown }>(
      target.account, "GET", `projects/${encodeURIComponent(target.projectId)}/playbooks${view === "retired-by-me" ? "/retired-by-me" : ""}${suffix ? `?${suffix}` : ""}`);
    this.requirePortalTarget(target, view === "retired-by-me");
    if (q && result?.query !== q) throw new Error("This Portal did not confirm search. Update Portal to search the whole library.");
    if (!Array.isArray(result?.playbooks) || !result.playbooks.every((e) => isPortalEntry(e, target.projectId))) {
      throw new Error("Portal did not return a readable playbook library.");
    }
    if (view === "retired-by-me" && (result.view !== view || !result.playbooks.every((entry) =>
      entry.publisherId === target.author && "retiredAt" in entry && typeof entry.retiredAt === "number"
      && Number.isFinite(entry.retiredAt) && !("method" in entry)))) {
      throw new Error("Portal did not confirm your own retired revisions.");
    }
    const next = result.nextCursor;
    if ((cursor && !("nextCursor" in result)) || (next != null && (typeof next !== "string"
      || !/^[a-zA-Z0-9_-]{1,1024}$/.test(next) || cursor === next || result.hasMore !== true))) {
      throw new Error("Portal did not confirm the next playbook page. Refresh the library and try again.");
    }
    return { entries: result.playbooks, hasMore: result.hasMore === true, ...(typeof next === "string" ? { nextCursor: next } : {}) };
  }

  private retirementStore(target: PlaybookPortalTarget, entry: PortalPlaybookEntry) {
    const workspace = this.h.mini.context?.workspace;
    const scopeCheck = (write = false) => {
      this.requirePortalTarget(target, write);
      if (workspace !== this.h.mini.context?.workspace || !isPortalEntry(entry, target.projectId) || entry.publisherId !== target.author) {
        throw new Error("Return to the original publisher and project to check retirement.");
      }
    };
    const key = `playbook-retirement:v1:${schemaHash([workspace ?? null, target.key, target.account, target.author,
      target.projectId, referenceFor(entry)])}`;
    const kv = workspace ? this.h.mini.kv : this.h.kv;
    return {
      read: async (): Promise<RetirementReceipt | undefined> => {
        scopeCheck();
        const saved = await kv.get<RetirementReceipt>(key, workspace);
        scopeCheck();
        if (saved === undefined) return undefined;
        if (saved?.v !== 1 || typeof saved.nonce !== "string" || !/^[a-f0-9-]{36}$/.test(saved.nonce)
          || (saved.successor !== undefined && (typeof saved.successor !== "string" || !/^[a-f0-9]{64}$/.test(saved.successor)))
          || Object.keys(saved).some(k => !["v", "nonce", "successor"].includes(k))) {
          throw new Error("Mini could not read the private retirement check.");
        }
        return saved;
      },
      exchange: async (before: RetirementReceipt | undefined, after: RetirementReceipt | undefined) => {
        scopeCheck(!!after);
        const swapped = await kv.compareExchange?.(key, before, after, workspace);
        scopeCheck(!!after);
        if (typeof swapped !== "boolean") throw new Error("Mini could not save the private retirement check.");
        return swapped;
      },
    };
  }

  async hasPendingPortalRetirement(target: PlaybookPortalTarget, entry: PortalPlaybookEntry): Promise<boolean> {
    return entry.publisherId === target.author && !!await this.retirementStore(target, entry).read();
  }

  async checkPortalRetirement(target: PlaybookPortalTarget, entry: PortalPlaybookEntry, clearActive = false) {
    const storage = this.retirementStore(target, entry);
    const saved = await storage.read();
    const current = await this.readPortalPlaybook(target, entry);
    const found = current.kind === "retired" ? current.successor : undefined;
    const ref = found?.status === "available" ? found.entry : found?.reference;
    const exact = !saved || (ref ? schemaHash(referenceFor(ref)) === saved.successor : !found && saved.successor === undefined);
    if (saved && (current.kind === "retired" ? exact : clearActive)) {
      if (!await storage.exchange(saved, undefined)) throw new Error("The saved retirement check changed. Check the exact revision again.");
    }
    return { current, pending: !!saved && current.kind === "active" && !clearActive, exact };
  }

  async retirePortalPlaybook(target: PlaybookPortalTarget, entry: PortalPlaybookEntry): Promise<void> {
    this.requirePortalTarget(target);
    if (entry.projectId !== target.projectId || entry.publisherId !== target.author) {
      throw new Error("You can retire only revisions you published in this project.");
    }
    const path = [target.projectId, "playbooks", entry.publisherId, entry.playbookId, String(entry.revision)]
      .map(encodeURIComponent).join("/");
    const storage = this.retirementStore(target, entry);
    const pending: RetirementReceipt = { v: 1, nonce: crypto.randomUUID() };
    if (!await storage.exchange(undefined, pending)) throw new Error("Check the saved retirement before sending another one.");
    const response = await this.h.mini.portal.request<{ playbook?: unknown }>(target.account, "DELETE", `projects/${path}`);
    this.requirePortalTarget(target);
    const found = response?.playbook;
    if (!isPortalEntry(found, target.projectId) || found.publisherId !== entry.publisherId
      || found.playbookId !== entry.playbookId || found.revision !== entry.revision || found.methodHash !== entry.methodHash
      || !("retiredAt" in found) || typeof found.retiredAt !== "number" || !Number.isFinite(found.retiredAt)) {
      throw new Error("Portal did not confirm retirement of this exact revision. Refresh before trying again.");
    }
    await storage.exchange(pending, undefined);
  }

  async previewPortalSuccessor(target: PlaybookPortalTarget, source: PortalPlaybookEntry,
    entry: PortalPlaybookEntry): Promise<PortalSuccessorReview> {
    this.requirePortalTarget(target);
    if (source.publisherId !== target.author || !isPortalEntry(source, target.projectId)
      || !isPortalEntry(entry, target.projectId) || sameReference(entry, source)) {
      throw new Error("Choose a different shared revision in this project.");
    }
    const result = await this.h.mini.portal.request<{
      projectId?: string; source?: unknown; successor?: unknown; successorTitle?: unknown;
      comparison?: unknown; previewKey?: unknown;
    }>(target.account, "POST", `${revisionPath(source)}/successor-preview`, {
      methodHash: source.methodHash, successor: referenceFor(entry),
    });
    this.requirePortalTarget(target);
    const comparison = parseComparison(result?.comparison);
    if (!comparison || result?.projectId !== target.projectId || !sameReference(result.source, source)
      || !sameReference(result.successor, entry) || result.successorTitle !== entry.title
      || typeof result.previewKey !== "string" || !/^[a-f0-9]{64}$/.test(result.previewKey)) {
      throw new Error("Portal did not confirm this exact comparison.");
    }
    return { target, source: { ...source }, entry: { ...entry }, comparison, previewKey: result.previewKey };
  }

  async confirmPortalSuccessor(review: PortalSuccessorReview): Promise<PortalPlaybookSuccessor> {
    const { target, source, entry, previewKey } = review;
    this.requirePortalTarget(target);
    const storage = this.retirementStore(target, source);
    const pending: RetirementReceipt = { v: 1, nonce: crypto.randomUUID(), successor: schemaHash(referenceFor(entry)) };
    if (!await storage.exchange(undefined, pending)) throw new Error("Check the saved retirement before sending another one.");
    const reply = await this.h.mini.portal.request<{ playbook?: unknown }>(
      target.account, "POST", `${revisionPath(source)}/retire-with-successor`, {
        methodHash: source.methodHash, successor: referenceFor(entry), previewKey,
      });
    this.requirePortalTarget(target);
    const found = reply?.playbook;
    if (!isPortalEntry(found, target.projectId) || !sameReference(found, source)
      || !("retiredAt" in found) || typeof found.retiredAt !== "number" || !Number.isFinite(found.retiredAt)
      || !("successor" in found) || !found.successor || typeof found.successor !== "object"
      || !("revision" in found.successor) || !sameReference(found.successor.revision, entry)) {
      throw new Error("Portal did not confirm retirement with the exact recommendation. Check retirement.");
    }
    const successor = parseSuccessor(found.successor, source);
    if (!successor) throw new Error("Portal did not confirm the recommendation.");
    await storage.exchange(pending, undefined);
    return successor;
  }

  async withdrawPortalSuccessor(target: PlaybookPortalTarget, source: PortalPlaybookEntry,
    successor: PortalRecommendationRef): Promise<void> {
    this.requirePortalTarget(target);
    if (source.publisherId !== target.author || !isPortalEntry(source, target.projectId)) {
      throw new Error("Only the publisher can withdraw this recommendation.");
    }
    const result = await this.h.mini.portal.request<{ playbook?: unknown }>(
      target.account, "POST", `${revisionPath(source)}/withdraw-successor`,
      { methodHash: source.methodHash, successor: referenceFor(successor) },
    );
    this.requirePortalTarget(target);
    const found = result?.playbook;
    if (!isPortalEntry(found, target.projectId) || !sameReference(found, source)
      || !("retiredAt" in found) || typeof found.retiredAt !== "number" || !Number.isFinite(found.retiredAt)
      || "successor" in found) {
      throw new Error("Portal did not confirm the recommendation is gone.");
    }
  }

  private async fetchPortalPlaybook(target: PlaybookPortalTarget, expected: PortalPlaybookEntry): Promise<FetchedPortalPlaybook> {
    this.requirePortalTarget(target, false);
    if (expected.projectId !== target.projectId) throw new Error("This revision belongs to a different project.");
    const path = [target.projectId, "playbooks", expected.publisherId, expected.playbookId, String(expected.revision)]
      .map(encodeURIComponent).join("/");
    const result = await this.h.mini.portal.request<{ playbook?: unknown }>(target.account, "GET", `projects/${path}`);
    this.requirePortalTarget(target, false);
    const found = result?.playbook;
    if (!isPortalEntry(found, target.projectId) || found.publisherId !== expected.publisherId || found.playbookId !== expected.playbookId
      || found.revision !== expected.revision || found.methodHash !== expected.methodHash) {
      throw new Error("Portal did not confirm the selected revision.");
    }
    if ("retiredAt" in found && typeof found.retiredAt === "number" && Number.isFinite(found.retiredAt)) {
      return { kind: "retired", successor: parseSuccessor("successor" in found ? found.successor : undefined, expected) };
    }
    if (!("retiredAt" in found) || found.retiredAt !== null || !("method" in found) || schemaHash(found.method) !== expected.methodHash) {
      throw new Error("Portal did not confirm the exact published method.");
    }
    if (!("publishedAt" in found) || typeof found.publishedAt !== "number" || !Number.isFinite(found.publishedAt)) {
      throw new Error("Portal did not confirm the revision's publication time.");
    }
    return { kind: "active", method: found.method, publishedAt: found.publishedAt };
  }

  async readPortalPlaybook(target: PlaybookPortalTarget, expected: PortalPlaybookEntry) {
    const found = await this.fetchPortalPlaybook(target, expected);
    return found.kind === "retired" ? found : { kind: "active" as const, method: JSON.stringify(found.method, null, 2) };
  }

  async loadPortalForCheck(target: PlaybookPortalTarget, expected: PortalPlaybookEntry,
    recommendedFrom?: PortalPlaybookEntry): Promise<PlaybookRevision> {
    if (recommendedFrom) {
      const previous = await this.fetchPortalPlaybook(target, recommendedFrom);
      if (previous.kind !== "retired" || previous.successor?.status !== "available"
        || !previous.successor.comparison || !sameReference(previous.successor.entry, expected)) {
        throw new Error("Portal no longer recommends this exact replacement. Go back and refresh the replacement status.");
      }
    }
    const live = await this.fetchPortalPlaybook(target, expected);
    if (live.kind === "retired") throw new Error("This revision was retired. Choose an active revision.");
    const method = decodePublishedMethod(live.method);
    if (schemaHash(method) !== expected.methodHash || method.title !== expected.title) {
      throw new Error("The published revision could not be verified as a runnable method.");
    }
    return { ...method, projectId: target.projectId, id: expected.playbookId, revision: expected.revision, hash: expected.methodHash,
      publishedAt: live.publishedAt, source: { author: expected.publisherId, runId: "", planId: "" } };
  }

  async checkPortalRun(target: PlaybookPortalTarget, expected: PortalPlaybookEntry, inputs: Record<string, PlaybookInputValue | undefined>,
    recommendedFrom?: PortalPlaybookEntry): Promise<PreparePlaybookResult> {
    const rev = await this.loadPortalForCheck(target, expected, recommendedFrom);
    this.requirePortalTarget(target, false);
    const who = this.who(), runnerMode = this.h.mode();
    const checked = preparePlaybookRun(rev, { id: who.id, role: who.role, mode: runnerMode === "full" ? "ask" : runnerMode, catalog: this.h.catalog() }, inputs);
    if (checked.ok) checked.run.playbook.portalPublisherId = expected.publisherId;
    return checked;
  }

  async verifyPortalLaunch(selection: SharedPlaybookSelection, preview: PreparedPlaybookRun,
    inputs: Record<string, PlaybookInputValue | undefined>): Promise<PreparePlaybookResult> {
    const updated = await this.checkPortalRun(selection.target, selection.entry, inputs, selection.recommendedFrom);
    if (updated.ok && canonicalJson({ mode: updated.run.mode, tools: updated.run.tools, prompt: updated.run.prompt }) !==
      canonicalJson({ mode: preview.mode, tools: preview.tools, prompt: preview.prompt })) {
      throw new Error("Your inputs or available tools changed. Check the revision again before starting.");
    }
    return updated;
  }

  async confirmPortalLaunch(selection: SharedPlaybookSelection | undefined, prepared: PreparedPlaybookRun): Promise<void> {
    const ref = prepared.playbook;
    if (!selection || selection.entry.publisherId !== ref.portalPublisherId || selection.entry.playbookId !== ref.id
      || selection.entry.revision !== ref.revision || selection.entry.projectId !== ref.projectId || selection.entry.methodHash !== ref.hash) {
      throw new Error("Open the exact published revision before starting this run.");
    }
    const rev = await this.loadPortalForCheck(selection.target, selection.entry, selection.recommendedFrom);
    this.requirePortalTarget(selection.target, false);
    const { role } = this.who();
    if (rev.sharedAction || role === "viewer" || role === "guest" || prepared.mode === "full" || prepared.grantsUsed.length
      || canonicalJson(prepared.allowedActions) !== canonicalJson(rev.tools.map((t) => t.action))
      || rev.tools.some((t) => checkContract(t, this.h.catalog()))) {
      throw new Error("Your role or tools changed. Check the revision again before starting.");
    }
  }

  /** Check a revision against the runner's own access and inputs. Nothing is started. */
  prepare(rev: PlaybookRevision, inputs: Record<string, PlaybookInputValue | undefined>): PreparePlaybookResult {
    const who = this.who();
    return preparePlaybookRun(rev, { id: who.id, role: who.role, mode: this.h.mode(), catalog: this.h.catalog() }, inputs);
  }

  /** How a playbook run went against its pinned revision, and what changed if a newer one is out. */
  async review(run: Run): Promise<PlaybookReview | undefined> {
    const ref = run.playbook;
    if (!ref || ref.portalPublisherId) return undefined;
    const pinned = await loadPlaybook(this.h.kv, ref.projectId, ref.id, ref.revision);
    const latest = await loadPlaybook(this.h.kv, ref.projectId, ref.id).catch(() => undefined);
    return reviewPlaybookRun(run, pinned, latest);
  }

  private need(who = this.who()): string {
    if (!who.projectId) throw new Error("Playbooks belong to a project. Open the Agent in a project to use them.");
    return who.projectId;
  }
}
