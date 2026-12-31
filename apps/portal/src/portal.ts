import type { ConversationKind } from "@mini/types";
import { parseFound, type Found } from "./foundMessages";
import type { Mark, Marked } from "./marks";
import { parseLater, parseSaved, type Later, type Saved } from "./ownMessages";
import { parsePoll, type Poll, type PollInput } from "./polls";
import type { rehearsalReviewProjection } from "./strategyRehearsal";
import { handoffResult, type HandoffInbox, type RunHandoff, type RunHandoffAction } from "./runHandoffs";
import { packetHistoryOf, packetLineageOf } from "./packetHistory";
import type { BundleStatus } from "./catalogbundle";
import { gaveOlder } from "./olderAnswers";
// One place that knows the portal API. Every endpoint the app uses is a function here;
// every failure is a PortalError with words for people (see host.ts).
import { botLookOf, parseAddress, parseMessage, type Address, type ExternalReview, type Message, type OrgNotification } from "@mini/types";
import { mini, toPortalError, type PortalError } from "./host";
import { foundBy } from "./profile";
import { normDelivery, type IdpMapping, type IdpPlan, type WebhookDelivery } from "./governance";
import type { AccessApplied, AccessChange, AccessNotice, AccessPreview, AccessReview, AccessReviewItem, AgentRequest, AppConfig, BotInput, EffectivePolicy, GatewayCapacity, GatewayReconcile, GatewayRequest, GatewayRequestLog, GatewayView, Milestone, OrgAccess, OrgTask, Person, ProjectPatch, ProjectSummary, ProjectUpdate, ReviewDecision, Skill, SkillScope, SkillVersion, Snapshot, SnapshotMeta, SsoConfig, TeamBot, AppWithSettings, AuditRow, BoardTemplate, ConfigLevel, CatalogItem, Device, EffectiveItem, Invite, InviteCreated, Listing, Me, Member, Org, Overview, PackageInfo, PackageVersion, PolicyRowDto, Project, ProjectAccess, ScopeMember, Template, TemplateItem, Webhook, WebhookCreated, Workspace } from "./types";
import { normJob, normPools, type ComputeJob, type ComputePools } from "./compute";
import { normRun, type JointRun } from "./jointRun";
import { reviewsByEntry, snapshotMetaOf, type ReviewView } from "./collab";
import { normMyFederation, normOrgFederation } from "./federation";
import type { ExportPreview, IdentityMap, ImportReceipt, MoveBundle } from "./projectmove";
import { isAccessRemoved } from "./projectaccess";
import { normList, normOpened, normPreview, normRecord } from "./partnerShare";
import { activityDays, bare, byWords } from "./util";
import { impactApi } from "./policyImpact";
import { answersApi } from "./answerHere";
import { savedRequiredTemplates } from "./templatepreview";
import type { LinkData, LinkListing } from "./portfolioLinks";
import type { FeedPage } from "./projectChanges";
import type { ConnectedSource, LinkedReview, ReviewItemKind, ReviewSource } from "./externalReview";
import { cleanQuery, normSearch, type ProjectSearch } from "./projectsearch";
import { keepRead, keptInstead, pageReads } from "./keptReads";
import { entryUrlPath, normEntry, normHits, normStamp, normStatus, normTree, type Entry, type RepoStatus, type SearchHit, type Stamp, type Tree } from "./knowledge";

let account = "";
export const setAccount = (id: string) => { account = id; };
export const getAccount = () => account;

const PORTAL_GET_FRESH_MS = 15_000;
const PORTAL_GET_STALE_MS = 300_000;
const PORTAL_GET_CACHE_MAX = 128;

interface CachedPortalGet {
  value: unknown;
  at: number;
}

const portalGetCache = new Map<string, CachedPortalGet>();
const portalInFlightGets = new Map<string, Promise<unknown>>();
let freshReadDepth = 0;
/** A read started before a mutation or invalidation may finish, but it must not service the next read. */
export function clearPortalGetCache(targetAccount?: string): void {
  if (!targetAccount) {
    portalGetCache.clear();
    portalInFlightGets.clear();
    return;
  }
  const prefix = `${targetAccount}\0`;
  for (const cache of [portalGetCache, portalInFlightGets]) {
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  }
}

/** Run `fn` bypassing the fresh GET cache so explicit reloads always fetch live from the portal. */
export async function withFreshPortalReads<T>(fn: () => Promise<T>): Promise<T> {
  freshReadDepth++;
  try {
    return await fn();
  } finally {
    freshReadDepth = Math.max(0, freshReadDepth - 1);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("mini:portal.invalidate", () => clearPortalGetCache());
}

function cacheSet(key: string, value: unknown): void {
  if (portalGetCache.has(key)) portalGetCache.delete(key);
  portalGetCache.set(key, { value, at: Date.now() });
  while (portalGetCache.size > PORTAL_GET_CACHE_MAX) {
    const oldest = portalGetCache.keys().next().value;
    if (oldest === undefined) break;
    portalGetCache.delete(oldest);
  }
}

function fetchAndCache<T>(targetAccount: string, path: string, key: string): Promise<T> {
  // A fresh read must start its own request: an older reply may predate the change the person is checking.
  const fresh = freshReadDepth > 0, mayBeKept = !fresh || pageReads();
  const existing = fresh ? undefined : portalInFlightGets.get(key);
  if (existing) return existing as Promise<T>;
  const p: Promise<T> = Promise.resolve(mini.portal.request<T>(targetAccount, "GET", path, undefined))
    .then((res) => {
      if (portalInFlightGets.get(key) === p) { cacheSet(key, res); keepRead(targetAccount, path, res); }
      return res as T;
    }, (e) => {
      const failed = toPortalError(e);
      return keptInstead<T>(targetAccount, path, failed, mayBeKept);
    })
    .finally(() => {
      if (portalInFlightGets.get(key) === p) portalInFlightGets.delete(key);
    });
  portalInFlightGets.set(key, p);
  return p;
}

async function req<T = unknown>(method: string, path: string, body?: unknown, targetAccount = account): Promise<T> {
  if (!targetAccount) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  const upper = method.toUpperCase();
  if (upper === "GET" && body === undefined) {
    const key = `${targetAccount}\0${path}`;
    if (freshReadDepth === 0) {
      const hit = portalGetCache.get(key);
      if (hit) {
        const age = Date.now() - hit.at;
        if (age <= PORTAL_GET_FRESH_MS) {
          return hit.value as T;
        }
        if (age <= PORTAL_GET_STALE_MS) {
          gaveOlder(fetchAndCache<T>(targetAccount, path, key));
          return hit.value as T;
        }
        portalGetCache.delete(key);
      }
    }
    return await fetchAndCache<T>(targetAccount, path, key);
  }
  try {
    const res = (await mini.portal.request<T>(targetAccount, method, path, body)) as T;
    clearPortalGetCache(targetAccount);
    return res;
  } catch (e) {
    // A lost reply may still have changed the data, so the next read must ask again.
    clearPortalGetCache(targetAccount);
    throw toPortalError(e);
  }
}

/** The same request for a feature that keeps its endpoints in a file of its own (announcementsApi.ts, timeAwayApi.ts), with the same cache, offline copy and words. */
export const portalRequest = req;

/** An explicit review check must start its own GET, not join a background read that began before the click. */
async function readForExplicitCheck<T>(targetAccount: string, path: string): Promise<T> {
  if (!targetAccount) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  try {
    return await mini.portal.request<T>(targetAccount, "GET", path, undefined);
  } catch (e) {
    throw toPortalError(e);
  }
}

const enc = encodeURIComponent;
export interface AgentServiceListing {
  id: string; revision: number; team: { id: string; name: string }; owner: { id: string; name: string };
  name: string; requiredInputs: string; output: string; leadTimeDays: number; excludes: string; retired: boolean;
}
export type ManagedAgentService = AgentServiceListing & { requesterWorkspaceIds: string[]; canRevise: boolean };
export interface ServiceListingDraft {
  name: string; requiredInputs: string; output: string; leadTimeDays: number; excludes: string; requesterWorkspaceIds: string[];
}
export interface AgentServiceDirectory {
  offered: AgentServiceListing[]; managed?: ManagedAgentService[];
  canManage?: boolean; requesterTeams?: { id: string; name: string }[];
}
export interface ServiceOrder {
  id: string; status: string; to: { id: string; name: string }; service: AgentServiceListing;
}
export type StewardshipAction = "accept" | "decline" | "cancel";
export interface ServiceTransfer {
  id: string; serviceId: string; workspaceId: string; toUserId: string; listingRevision: number;
  state: "offered" | "accepted" | "declined" | "cancelled"; acceptedRevision: number | null;
}
export type StewardshipWorkReview = {
  acceptedChecked: number; acceptedUnchecked: number; assignmentNeedsReview: number; knownExecutionNeedsReview: number;
  privateExecution: "not_observed";
};
export interface ServiceStewardship {
  transfer: ServiceTransfer | null; revision: number; nominees: { id: string; name: string }[];
  impact: { awaitingDecision: number; accepted: number; existingWorkChanges: false };
  workReview?: StewardshipWorkReview;
  canAccept: boolean; stale: boolean;
}
export interface WorkOrderTeam { id: string; name: string }
export interface WorkOrderSummary {
  id: string; objective: string; status: string; from: WorkOrderTeam; to: WorkOrderTeam;
  canControlFixtureDispatch?: boolean;
  acceptanceHold?: { holdId: string; heldAt: number; scope: "new_acceptance_only" };
}
export interface WorkOrderTimelineEvent {
  id: string; at: number; source: string; recordId: string; actor: { id: string; name: string } | null;
  step: string; revision: number | null; certainty: "recorded" | "reported" | "unknown"; state: string | null;
}
const FIXTURE_DISPATCH_STATES = [
  "not_queued", "queued", "needs_review", "held", "held_needs_review", "claimed", "outcome_unknown",
  "finished", "failed", "revoked", "cancelled", "unavailable",
] as const;
export interface WorkOrderFixtureDispatch {
  dispatchId: string | null;
  state: (typeof FIXTURE_DISPATCH_STATES)[number];
}
export interface WorkOrderTimeline {
  fixtureDispatch?: WorkOrderFixtureDispatch;
  incomingAssignmentOffer?: AssignmentOfferReceipt;
  outgoingAssignmentOffer?: AssignmentOfferReceipt;
  canDismissAssignmentOffers?: true;
  canRecoverAssignmentOffer?: true;
  serviceListing?: { pinnedRevision: number; currentListing?: { revision: number; stewardChanged: boolean };
    assignmentReview?: { stewardRevision: number; assigneeAccess: "can_write_tasks" | "needs_review" | "unassigned"; canCheckNominee?: true } };
  workOrderId: string; events: WorkOrderTimelineEvent[]; earlierEventsOmitted: number;
  coverage: Record<string, string>;
}

const EVIDENCE_STATES = ["active", "revoked", "expired", "closed", "source_gone", "lapsed"] as const;
const SOURCE_STATES = ["shared", "revoked", "expired", "unavailable"] as const;

type EvidenceLifecycleRow = {
  id: string; sourceTitle: string; status: typeof EVIDENCE_STATES[number]; expiresAt: number; recordedReads: number;
  retainedReport?: { deliverableId: string; revision: number; relationship: "declared_and_accepted" };
  retention: {
    sourceState: typeof SOURCE_STATES[number]; excerptRead: "grant_scoped" | "unavailable";
    grantRecordRetained: true; priorReadsCanBeRecalled: false; derivedCopiesTracked: false;
  };
};
type EvidenceLifecycle = { workOrderId: string; grants: EvidenceLifecycleRow[]; supportsRetainedReportReferences?: boolean };

export type DeliveryDecision = "accepted" | "rejected" | "revision_requested";
export type WorkOrderDeliveryRevision = {
  workOrderId: string; deliverableId: string; currentRevision: number; canReview?: boolean;
  fixtureEvidence?: SharedFixtureResult;
  declaredEvidence?: {
    id: string; sourceState: typeof SOURCE_STATES[number];
    excerptRead: "grant_scoped" | "unavailable"; recordedReads: number | null;
  }[];
  revision: {
    number: number; hash: string; binding: string; contractVersion: number; submittedBy: {name: string}; submittedAt: number;
    run: {id: string; reported: "succeeded" | "failed"; verified: false} | null;
    checks: {passed: boolean; superseded: boolean; results: {name: string; passed: boolean; detail?: string}[]};
    verdict: {decision: DeliveryDecision; by: {name: string}; at: number; reasons: string[]} | null;
    artifact: {
      title: string; sections: {heading: string; body: string}[];
      evidence: {source: string; url?: string; quote?: string}[];
      checklist: {item: string; done: boolean}[];
      evidenceGrantIds?: string[];
      fixturePublicationId?: string;
    };
  };
};

export type DeliveryDraft = WorkOrderDeliveryRevision["revision"]["artifact"] & {
  run?: {id: string; status: "succeeded" | "failed"};
};
export type DeliverySubmissionContext = {
  workOrderId: string; deliverableId: string; contractVersion: number; latestRevision: number | null; evidenceReferenceOptions?: boolean;
  checks: {name: string; kind: string; value: string}[];
  availableFixtureEvidence?: SharedFixtureResult;
};
export type DeliverySubmissionPreview = {
  workOrderId: string; deliverableId: string; contractVersion: number; baseRevision: number | null; candidateRevision: number;
  reviewBinding: string; artifactDigest: string; artifact: WorkOrderDeliveryRevision["revision"]["artifact"];
  run: DeliveryDraft["run"] | null;
  checks: {passed:boolean; results: WorkOrderDeliveryRevision["revision"]["checks"]["results"]};
  fixtureEvidence?: SharedFixtureResult;
  submitted: false;
};
export type DeliverySubmissionReceipt = {
  workOrderId: string; deliverableId: string; reviewBinding: string; revision: number;
  artifactDigest: string; run: DeliveryDraft["run"] | null;
};

const submissionPath = (order:string) => `/work-orders/${enc(order)}/deliverable`;
export type DeliveryEvidenceChoices = {
  workOrderId:string; deliverableId:string; runId:string; options:{id:string;sourceTitle:string;expiresAt:number}[];
};
export const deliverySubmission = {
  evidenceOptions: (account:string,order:string,runId:string) => req<DeliveryEvidenceChoices>("GET",
    `${submissionPath(order)}/evidence-options${qs({runId})}`,undefined,account),
  context: (account:string,order:string) => req<DeliverySubmissionContext>("GET",
    `${submissionPath(order)}/submission-context`,undefined,account),
  preview: (account:string,order:string,draft:DeliveryDraft) => req<DeliverySubmissionPreview>("POST",
    `${submissionPath(order)}/submit-preview`,draft,account),
  send: (account:string,order:string,reviewBinding:string,draft:DeliveryDraft) => req<DeliverySubmissionReceipt>("POST",
    `${submissionPath(order)}/submit-reviewed`,{reviewBinding,draft},account),
  receipt: (account:string,order:string,reviewBinding:string) => withFreshPortalReads(() => req<DeliverySubmissionReceipt>("GET",
    `${submissionPath(order)}/submissions/${enc(reviewBinding)}`,undefined,account)),
};

export type FixtureControlAction = "hold" | "release" | "re-review" | "share-result";
export type FixtureResult = { kind: "fixture_sum"; verification: "matches_fixed_fixture"; sum: number; observedAt: number };
export type SharedFixtureResult = FixtureResult & { publicationId: string; dispatchId: string; sharedAt: number };
export const validFixtureResult = (r: FixtureResult | undefined): r is FixtureResult =>
  r?.kind === "fixture_sum" && r.verification === "matches_fixed_fixture" && r.sum === 10 &&
  Number.isSafeInteger(r.observedAt) && r.observedAt > 0;
export const validSharedFixtureResult = (r: SharedFixtureResult | undefined, dispatch: string): r is SharedFixtureResult =>
  validFixtureResult(r) && r.dispatchId === dispatch && /^fr_[a-f0-9]{64}$/.test(r.publicationId) &&
  Number.isSafeInteger(r.sharedAt) && r.sharedAt >= r.observedAt;
export const validDeliveryFixtureEvidence = (value: SharedFixtureResult | undefined): value is SharedFixtureResult =>
  !!value && typeof value.dispatchId === "string" && /^fd_[a-f0-9]{64}$/.test(value.dispatchId) &&
  validSharedFixtureResult(value, value.dispatchId);
export type FixtureControlReview = {
  workOrderId: string; dispatchId: string; action: FixtureControlAction;
  reviewBinding: string; runningWorkAffected: false;
  revision?: number; onConfirm?: "held";
  replacesGoalRevision?: number; previewOnly?: true; confirmAvailable?: true;
  goalReview?: { reviewId: string; proposalRevision: number; goalApplied: false } | null;
  pool?: { name: string }; fixture?: { id: string; kind: string };
  poolPolicy?: { maxConcurrent: number; maxQueued: number; leaseMs: number };
  requestingWorkspaceId?: string; approvalRevision?: number; published?: false; grantsAccess?: false;
  result?: FixtureResult;
};
export type FixtureControlReceipt = FixtureControlReview & {
  requestId: string; recordedAt?: number; transitionedTo: "held" | "queued" | "shared";
  replacementGoalReviewId?: string;
  result?: SharedFixtureResult;
};
const fixtureControlBase = (order: string) => `/work-orders/${enc(order)}/fixture-dispatch`;
const fixtureControlRoute = (order: string, action: FixtureControlAction) =>
  `${fixtureControlBase(order)}/${action === "share-result" ? "shared-result" : action === "re-review" ? "re-review" : `controls/${action}`}`;
export type FixturePool = { id: string; name: string };
export type FixtureAdmissionReview = {
  workOrderId: string; receivingWorkspaceId: string; reviewBinding: string; dispatchState: "not_queued"; grantsAccess: false;
  pool: FixturePool; fixture: { id: string; kind: string; input: { op: string; values: number[] } }; goalReview: null;
};
export type FixtureAdmissionReceipt = {
  workOrderId: string; dispatchId: string; requestId: string; reviewBinding: string;
  queuedAt: number; admissionState: "queued"; grantsAccess: false;
};
const fixedFixture = (poolId: string) => ({ poolId, fixtureId: "three-counts-v1" });
export const fixtureAdmission = {
  choices(account: string, order: string) {
    return req<{workOrderId: string; fixtureId: string; pools: FixturePool[]; more: boolean}>(
      "GET", `${fixtureControlBase(order)}/pool-choices`, undefined, account);
  },
  preview(account: string, order: string, pool: string) {
    return req<FixtureAdmissionReview>("POST", `${fixtureControlBase(order)}-preview`, fixedFixture(pool), account);
  },
  confirm(account: string, order: string, pool: string, reviewBinding: string, requestId: string) {
    return req<FixtureAdmissionReceipt>("POST", fixtureControlBase(order), {reviewBinding,requestId,draft:fixedFixture(pool)}, account);
  },
  receipt(account: string, order: string, requestId: string) {
    return withFreshPortalReads(() => req<FixtureAdmissionReceipt>("GET", `${fixtureControlBase(order)}/receipts/${enc(requestId)}`, undefined, account));
  },
};
export const fixtureDispatchControls = {
  async sharedResult(account: string, order: string, dispatch: string) {
    const snapshot = await req<{workOrderId: string; result: SharedFixtureResult | null}>(
      "GET", `${fixtureControlBase(order)}/shared-result`, undefined, account);
    if (snapshot?.workOrderId !== order || (snapshot.result !== null && !validSharedFixtureResult(snapshot.result, dispatch))) {
      throw new Error("Portal did not return the shared test result for this exact order.");
    }
    return snapshot.result;
  },
  preview(account: string, order: string, action: FixtureControlAction) {
    return req<FixtureControlReview>("GET", `${fixtureControlRoute(order, action)}/preview`, undefined, account);
  },
  replacementGoalChoice(account: string, order: string) {
    return withFreshPortalReads(() => req<{ preview: FixtureControlReview | null }>(
      "GET", `${fixtureControlRoute(order, "re-review")}/goal-choice`, undefined, account));
  },
  confirm(account: string, order: string, action: FixtureControlAction,
    input: { dispatchId: string; reviewBinding: string; requestId: string; goalReviewId?: string }) {
    const route = fixtureControlRoute(order, action);
    return req<FixtureControlReceipt>("POST", input.goalReviewId === undefined ? route : `${route}/goal`, input, account);
  },
  receipt(account: string, order: string, action: FixtureControlAction, requestId: string) {
    const segment = action === "share-result" ? "shared-result/receipts"
      : action === "re-review" ? "re-review/receipts" : "control-receipts";
    return withFreshPortalReads(() => req<FixtureControlReceipt>("GET", `${fixtureControlBase(order)}/${segment}/${enc(requestId)}`, undefined, account));
  },
};
export type AssignmentNominee = { id: string; name: string };
const ASSIGNMENT_BLOCKERS = ["order_not_accepted", "nominee_ineligible", "already_assigned",
  "registered_agent_requires_review", "fixture_dispatch_requires_review"] as const;

export async function assignmentNominees(accountId: string, order: string, query: string) {
  const data = await req<{ workOrderId: string; query: string; people: AssignmentNominee[]; hasMore: boolean }>(
    "GET", `/work-orders/${enc(order)}/assignment-nominees?q=${enc(query)}`, undefined, accountId);
  if (data?.workOrderId !== order || data.query !== query || typeof data.hasMore !== "boolean" ||
      !Array.isArray(data.people) || data.people.length > 20 ||
      !data.people.every(row => typeof row?.id === "string" && !!row.id && typeof row.name === "string" && !!row.name.trim()) ||
      new Set(data.people.map(row => row.id)).size !== data.people.length) throw new Error("Wrong nominee search result.");
  return { people: data.people, hasMore: data.hasMore };
}

export async function assignmentPreflight(accountId: string, order: string, nominee: string) {
  const data = await req<{ workOrderId: string; nomineeId: string; nomineeEligible: boolean; agentExecution: string;
    blockers: Array<(typeof ASSIGNMENT_BLOCKERS)[number]>; reviewBinding?: string }>(
    "GET", `/work-orders/${enc(order)}/assignment-preflight?nominee=${enc(nominee)}`, undefined, accountId);
  if (data?.workOrderId !== order || data.nomineeId !== nominee || typeof data.nomineeEligible !== "boolean" ||
      data.agentExecution !== "not_observed_by_portal" || !Array.isArray(data.blockers) ||
      !data.blockers.every(reason => ASSIGNMENT_BLOCKERS.includes(reason)) ||
      data.nomineeEligible === data.blockers.includes("nominee_ineligible")) throw new Error("Wrong assignment check result.");
  return { blockers: data.blockers, reviewBinding: data.blockers.length === 0 &&
    typeof data.reviewBinding === "string" && /^[a-f0-9]{64}$/.test(data.reviewBinding) ? data.reviewBinding : undefined };
}

export type AssignmentOfferReceipt = { id: string; workOrderId: string; nomineeId: string; proposedBy: string;
  state: "offered" | "expired" | "accepted" | "declined" | "withdrawn"; expiresAt: number };

function confirmedAssignmentOffer(value: AssignmentOfferReceipt, order: string, lead: string, nominee: string) {
  if (!value || typeof value.id !== "string" || !value.id || value.workOrderId !== order || value.proposedBy !== lead ||
      value.nomineeId !== nominee || !["offered", "expired", "accepted", "declined", "withdrawn"].includes(value.state) ||
      !Number.isSafeInteger(value.expiresAt)) throw new Error("Portal returned a different work-order offer.");
  return value;
}

export async function sendAssignmentOffer(accountId: string, order: string, lead: string,
  record: { nomineeId: string; requestId: string; reviewBinding: string }) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed.");
  const result = await req<{ offer: AssignmentOfferReceipt }>("POST", `/work-orders/${enc(order)}/assignment-offers`, {
    nomineeId: record.nomineeId, requestId: record.requestId, reviewBinding: record.reviewBinding, confirmedNoKnownActiveWork: true,
  }, accountId);
  return confirmedAssignmentOffer(result?.offer, order, lead, record.nomineeId);
}

export async function readAssignmentOfferReceipt(accountId: string, order: string, lead: string,
  record: { nomineeId: string; requestId: string }) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed.");
  const result = await withFreshPortalReads(() => req<{ offer: AssignmentOfferReceipt | null }>("GET",
    `/work-orders/${enc(order)}/assignment-offers/receipts/${enc(record.requestId)}`, undefined, accountId));
  return result?.offer === null ? null : confirmedAssignmentOffer(result?.offer, order, lead, record.nomineeId);
}

export type AssignmentOfferDecision = "accept" | "decline" | "withdraw";

export async function checkAssignmentOffer(accountId: string, offer: AssignmentOfferReceipt, decision?: AssignmentOfferDecision) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed.");
  const path = `/work-orders/${enc(offer.workOrderId)}/assignment-offers/${enc(offer.id)}`;
  const send = () => req<{ offer: AssignmentOfferReceipt }>(decision ? "POST" : "GET",
    decision === "accept" ? `${path}/accept` : decision ? `${path}/dismiss` : path,
    decision === "accept" ? { confirmed: true } : decision ? { confirmed: true, action: decision } : undefined, accountId);
  const result = await (decision ? send() : withFreshPortalReads(send));
  const checked = confirmedAssignmentOffer(result?.offer, offer.workOrderId, offer.proposedBy, offer.nomineeId);
  const expected = decision === "accept" ? "accepted" : decision === "decline" ? "declined" : decision === "withdraw" ? "withdrawn" : undefined;
  if (checked.id !== offer.id || (expected && checked.state !== expected)) throw new Error("Portal did not confirm this exact decision.");
  return checked;
}

export const workOrderHistory = {
  async savedDelivery(account: string, order: string) {
    type Section = { heading: string; body: string };
    type Revision = { number: number; verdict: { decision: DeliveryDecision } | null; artifact: { title: string; sections: Section[] } };
    const result = await req<{ deliverable: null | { workOrderId: string;
      summary: { delivered: number | null; verdict: DeliveryDecision | null; accepted: boolean }; revisions: Revision[] } }>(
      "GET", `/work-orders/${enc(order)}/deliverable`, undefined, account);
    const d = result?.deliverable;
    if (d === null) return null;
    const summary = d?.summary;
    const wrong = () => new Error("Portal did not confirm the saved delivery for this work order.");
    if (d?.workOrderId !== order || !summary || !Array.isArray(d.revisions) || typeof summary.accepted !== "boolean" ||
      summary.accepted !== (summary.verdict === "accepted") ||
      !(summary.verdict === null || ["accepted", "rejected", "revision_requested"].includes(summary.verdict))) throw wrong();
    if (summary.delivered === null && summary.verdict === null && d.revisions.length === 0) return null;
    if (!Number.isSafeInteger(summary.delivered) || (summary.delivered ?? 0) < 1) throw wrong();
    const matches = d.revisions.filter(r => r?.number === summary.delivered);
    const r = matches[0];
    if (matches.length !== 1 || !r || (r.verdict?.decision ?? null) !== summary.verdict ||
      typeof r.artifact?.title !== "string" || !Array.isArray(r.artifact.sections) ||
      r.artifact.sections.length < 1 || r.artifact.sections.length > 20 ||
      !r.artifact.sections.every(section => typeof section?.heading === "string" && typeof section.body === "string")) throw wrong();
    return { number: r.number, verdict: summary.verdict, title: r.artifact.title,
      sections: r.artifact.sections.map(({ heading, body }) => ({ heading, body })) };
  },
  async reviewDeliveryRevision(account: string, opened: WorkOrderDeliveryRevision, decision: DeliveryDecision, reasons: string[]) {
    const {workOrderId:order,revision:{number,binding}} = opened;
    const saved = await req<WorkOrderDeliveryRevision>("POST", `/work-orders/${enc(order)}/deliverable/revisions/${number}/decision`,
      {binding,decision,reasons:decision === "accepted" ? [] : reasons}, account);
    if (saved?.workOrderId !== order || saved.deliverableId !== opened.deliverableId || saved.revision?.number !== number ||
        saved.revision.binding !== binding || saved.revision.verdict?.decision !== decision ||
        (!saved.revision.verdict.reasons || JSON.stringify(saved.revision.verdict.reasons) !== JSON.stringify(reasons))) {
      throw new Error("Portal did not confirm this exact decision.");
    }
  },
  async deliveryRevision(account: string, order: string, number: number) {
    try {
      const result = await req<WorkOrderDeliveryRevision>("GET", `/work-orders/${enc(order)}/deliverable/revisions/${number}`, undefined, account);
      const r = result?.revision;
      const hash = /^[a-f0-9]{64}$/;
      if (result?.workOrderId !== order || !result.deliverableId || !Number.isSafeInteger(result.currentRevision) ||
          result.currentRevision < number || r?.number !== number || !hash.test(r.hash) || !hash.test(r.binding) ||
          !Number.isSafeInteger(r.contractVersion) || r.contractVersion < 1 || typeof r.submittedBy?.name !== "string" ||
          !Number.isFinite(r.submittedAt) || (r.run !== null && !(r.run?.verified === false &&
            typeof r.run.id === "string" && ["succeeded","failed"].includes(r.run.reported))) ||
          typeof r.checks?.passed !== "boolean" || typeof r.checks.superseded !== "boolean" ||
          !Array.isArray(r.checks.results) || !r.checks.results.every(c => typeof c?.name === "string" && typeof c.passed === "boolean") ||
          (r.verdict !== null && !(r.verdict && ["accepted","rejected","revision_requested"].includes(r.verdict.decision) &&
            typeof r.verdict.by?.name === "string" && Number.isFinite(r.verdict.at) &&
            Array.isArray(r.verdict.reasons) && r.verdict.reasons.every(reason => typeof reason === "string"))) ||
          typeof r.artifact?.title !== "string" || !Array.isArray(r.artifact.sections) ||
          !r.artifact.sections.every(section => typeof section?.heading === "string" && typeof section.body === "string") ||
          !Array.isArray(r.artifact.evidence) || !r.artifact.evidence.every(e => typeof e?.source === "string" &&
            (e.url === undefined || typeof e.url === "string") && (e.quote === undefined || typeof e.quote === "string")) ||
          !Array.isArray(r.artifact.checklist) || !r.artifact.checklist.every(c => typeof c?.item === "string" && typeof c.done === "boolean") ||
          (r.artifact.evidenceGrantIds !== undefined && (!Array.isArray(r.artifact.evidenceGrantIds) ||
            !r.artifact.evidenceGrantIds.every(id => typeof id === "string")))) {
        throw new Error("Portal did not return the selected delivery version.");
      }
      if (r.artifact.fixturePublicationId !== undefined
        ? !validDeliveryFixtureEvidence(result.fixtureEvidence) || result.fixtureEvidence.publicationId !== r.artifact.fixturePublicationId
        : result.fixtureEvidence !== undefined) {
        throw new Error("Portal returned checked test evidence for a different report.");
      }
      const ids = r.artifact.evidenceGrantIds ?? [];
      if (result.declaredEvidence !== undefined && (!Array.isArray(result.declaredEvidence) ||
          result.declaredEvidence.length !== ids.length || new Set(result.declaredEvidence.map(item => item?.id)).size !== ids.length ||
          !result.declaredEvidence.every(item => !!item && ids.includes(item.id) &&
            SOURCE_STATES.includes(item.sourceState) && ["grant_scoped","unavailable"].includes(item.excerptRead) &&
            (item.recordedReads === null || (Number.isSafeInteger(item.recordedReads) && item.recordedReads >= 0))))) {
        throw new Error("Portal returned evidence status for a different report.");
      }
      return result;
    } catch (e) {
      const error = toPortalError(e);
      if (error.code === "not_found" && error.status === 404 && error.message === "No such endpoint.") return null;
      throw error;
    }
  },
  async evidenceLifecycle(account: string, order: string) {
    try {
      const result = await readPortalReviewFresh<EvidenceLifecycle>(account, `/work-orders/${enc(order)}/evidence-lifecycle`);
      if (result?.workOrderId !== order || !Array.isArray(result.grants) || result.grants.length > 50 ||
          !result.grants.every(row => typeof row?.id === "string" && typeof row.sourceTitle === "string" &&
            Number.isSafeInteger(row.expiresAt) && Number.isSafeInteger(row.recordedReads) && row.recordedReads >= 0 &&
            EVIDENCE_STATES.includes(row.status) && row.retention &&
            SOURCE_STATES.includes(row.retention.sourceState) &&
            row.retention.excerptRead === (row.status === "active" ? "grant_scoped" : "unavailable") &&
            row.retention.grantRecordRetained === true && row.retention.priorReadsCanBeRecalled === false &&
            row.retention.derivedCopiesTracked === false &&
            (row.retainedReport === undefined || (result.supportsRetainedReportReferences === true &&
              typeof row.retainedReport?.deliverableId === "string" && !!row.retainedReport.deliverableId &&
              Number.isSafeInteger(row.retainedReport.revision) && row.retainedReport.revision > 0 &&
              row.retainedReport.relationship === "declared_and_accepted")))) {
        throw new Error("Portal did not return the evidence status for this work order.");
      }
      return result;
    } catch (e) {
      const error = toPortalError(e);
      if (error.code === "not_found" && error.status === 404 && error.message === "No such endpoint.") return null;
      throw error;
    }
  },
  async list(account: string, workspace: string): Promise<{ sent: WorkOrderSummary[]; received: WorkOrderSummary[] }> {
    const result = await req<{ sent: WorkOrderSummary[]; received: WorkOrderSummary[] }>(
      "GET", `/workspaces/${enc(workspace)}/work-orders`, undefined, account);
    const valid = (order: WorkOrderSummary) => !!order?.id && typeof order.objective === "string"
      && typeof order.from?.name === "string" && typeof order.to?.name === "string";
    if (!Array.isArray(result?.sent) || !Array.isArray(result.received)
      || !result.sent.every(order => valid(order) && order.from.id === workspace)
      || !result.received.every(order => valid(order) && order.to.id === workspace)) {
      throw new Error("Portal did not confirm the work orders for this workspace.");
    }
    return { sent: result.sent, received: result.received };
  },
  async open(account: string, id: string): Promise<WorkOrderTimeline> {
    const result = await req<WorkOrderTimeline>("GET", `/work-orders/${enc(id)}/timeline`, undefined, account);
    if (result?.workOrderId !== id || !Array.isArray(result.events) || !result.coverage
      || !Number.isSafeInteger(result.earlierEventsOmitted) || result.earlierEventsOmitted < 0
      || !result.events.every(event => event?.id && event.recordId && typeof event.step === "string"
        && Number.isFinite(event.at) && ["recorded", "reported", "unknown"].includes(event.certainty))) {
      throw new Error("Portal did not confirm the timeline for this work order.");
    }
    const listing = result.serviceListing;
    if (listing !== undefined && (!listing || !Number.isSafeInteger(listing.pinnedRevision) || listing.pinnedRevision < 1
      || (listing.currentListing !== undefined && (!listing.currentListing
        || !Number.isSafeInteger(listing.currentListing.revision) || listing.currentListing.revision < listing.pinnedRevision
        || typeof listing.currentListing.stewardChanged !== "boolean"
        || (listing.currentListing.stewardChanged && listing.currentListing.revision === listing.pinnedRevision))))) {
      throw new Error("Portal did not confirm the service listing linked to this work order.");
    }
    const assignment = listing?.assignmentReview;
    if (assignment !== undefined && (!assignment || !Number.isSafeInteger(assignment.stewardRevision)
      || assignment.stewardRevision <= (listing?.pinnedRevision ?? 0)
      || (assignment.canCheckNominee !== undefined && assignment.canCheckNominee !== true)
      || !["can_write_tasks", "needs_review", "unassigned"].includes(assignment.assigneeAccess))) {
      throw new Error("Portal did not confirm the assignment review for this work order.");
    }
    for (const offer of [result.incomingAssignmentOffer, result.outgoingAssignmentOffer]) {
      if (offer === undefined) continue;
      if (!offer || typeof offer.proposedBy !== "string" || !offer.proposedBy
        || typeof offer.nomineeId !== "string" || !offer.nomineeId) throw new Error("Portal returned a different assignment offer.");
      confirmedAssignmentOffer(offer, id, offer.proposedBy, offer.nomineeId);
    }
    if ((result.canRecoverAssignmentOffer !== undefined && result.canRecoverAssignmentOffer !== true)
      || (result.canDismissAssignmentOffers !== undefined && result.canDismissAssignmentOffers !== true)) {
      throw new Error("Portal did not confirm the assignment offer status.");
    }
    const dispatch = result.fixtureDispatch;
    if (dispatch !== undefined) {
      if (!dispatch || !FIXTURE_DISPATCH_STATES.includes(dispatch.state) ||
          (dispatch.state === "not_queued" ? dispatch.dispatchId !== null
            : typeof dispatch.dispatchId !== "string" || !/^fd_[a-f0-9]{64}$/.test(dispatch.dispatchId))) {
        throw new Error("Portal did not confirm the test dispatch for this work order.");
      }
      return { ...result, fixtureDispatch: { dispatchId: dispatch.dispatchId, state: dispatch.state } };
    }
    return result;
  },
};

export type RecommendationSource = {
  workOrderId: string; revision: number; contractVersion: number;
  provider: { id: string; name: string }; isCurrent: boolean; title: string;
};
export type RecommendationChoice = "left" | "right" | "combine" | "defer";
export type RecommendationDecision = {
  id: string; binding: string; reviewerId: string; at: number; reason: string;
  outcome: { kind: "preferred"; workOrderId: string } | { kind: "combine" | "defer" };
};
export type RecommendationComparison = {
  binding?: string; comparisonDecision?: RecommendationDecision | null;
  left: RecommendationSource; right: RecommendationSource; evidenceStatus: "not_rechecked";
  sections: { heading: string; relation: "same_text" | "different_text" | "left_only" | "right_only";
    left: string | null; right: string | null }[];
};
export type RecommendationRef = { order: WorkOrderSummary; revision: number };

function validRecommendationDecision(decision: RecommendationDecision, binding: string | undefined,
  left: RecommendationRef, right: RecommendationRef) {
  return !!binding && decision?.binding === binding && typeof decision.id === "string" && !!decision.id
    && typeof decision.reviewerId === "string" && !!decision.reviewerId && Number.isFinite(decision.at)
    && typeof decision.reason === "string" && !!decision.reason
    && (decision.outcome?.kind === "combine" || decision.outcome?.kind === "defer"
      || (decision.outcome?.kind === "preferred" && [left.order.id, right.order.id].includes(decision.outcome.workOrderId)));
}

export async function compareRecommendations(account: string, left: RecommendationRef, right: RecommendationRef,
  { fresh = false }: { fresh?: boolean } = {}) {
  const query = new URLSearchParams({ otherOrder: right.order.id, leftRevision: String(left.revision), rightRevision: String(right.revision) });
  const path = `/work-orders/${enc(left.order.id)}/recommendation-comparison?${query}`;
  type Reply = { comparison: RecommendationComparison };
  const result = (await (fresh ? readPortalReviewFresh<Reply>(account, path) : req<Reply>("GET", path, undefined, account)))?.comparison;
  const exact = (source: RecommendationSource, ref: RecommendationRef) => source?.workOrderId === ref.order.id
    && source.revision === ref.revision && source.provider?.id === ref.order.to.id && typeof source.provider.name === "string"
    && typeof source.title === "string" && typeof source.isCurrent === "boolean" && Number.isSafeInteger(source.contractVersion);
  if (!result || !exact(result.left, left) || !exact(result.right, right) || result.evidenceStatus !== "not_rechecked"
    || (result.binding !== undefined && (typeof result.binding !== "string" || !result.binding))
    || (result.comparisonDecision != null && !validRecommendationDecision(result.comparisonDecision, result.binding, left, right))
    || !Array.isArray(result.sections) || !result.sections.every(section => section && typeof section.heading === "string"
      && ["same_text", "different_text", "left_only", "right_only"].includes(section.relation)
      && [section.left, section.right].every(body => body === null || typeof body === "string"))) {
    throw new Error("Portal did not confirm both selected report versions.");
  }
  return result;
}

type EvidenceAvailability = "none_declared" | "grant_scoped" | "unavailable";
type ComparisonEvidenceSide = { workOrderId: string; revision: number; status: EvidenceAvailability };

export async function checkRecommendationEvidence(account: string, left: RecommendationRef, right: RecommendationRef, binding: string) {
  const query = new URLSearchParams({ otherOrder: right.order.id, leftRevision: String(left.revision), rightRevision: String(right.revision) });
  const result = await req<{ binding: string; left: ComparisonEvidenceSide; right: ComparisonEvidenceSide }>(
    "GET", `/work-orders/${enc(left.order.id)}/recommendation-comparison/evidence?${query}`, undefined, account);
  const exact = (side: ComparisonEvidenceSide, expected: RecommendationRef) => side?.workOrderId === expected.order.id
    && side.revision === expected.revision && ["none_declared", "grant_scoped", "unavailable"].includes(side.status);
  if (!result || result.binding !== binding || !exact(result.left, left) || !exact(result.right, right)) {
    throw new Error("Portal did not confirm evidence status for both selected versions.");
  }
  return result;
}

export type ProviderSummaryOutcome = "preferred" | "not_preferred" | "combine" | "defer";
type ProviderSummaryReceipt = { workOrderId: string; revision: number; outcome: ProviderSummaryOutcome; publishedAt: number };
export type ProviderSummaryPreview = { outcome: ProviderSummaryOutcome } & (
  { kind: "preview_only" } | { kind: "ready"; key: string } | { kind: "different_review" } | { kind: "published"; publishedAt: number }
);
function exactSummaryReceipt(receipt: ProviderSummaryReceipt | undefined, target: RecommendationRef, outcome: ProviderSummaryOutcome) {
  if (receipt?.workOrderId !== target.order.id || receipt.revision !== target.revision
      || receipt.outcome !== outcome || !Number.isFinite(receipt.publishedAt)) {
    throw new Error("Portal did not confirm the published summary for this provider.");
  }
  return receipt.publishedAt;
}

export async function previewRecommendationSummary(account: string, target: RecommendationRef, other: RecommendationRef,
  decision: RecommendationDecision): Promise<ProviderSummaryPreview> {
  const query = new URLSearchParams({ otherOrder: other.order.id, leftRevision: String(target.revision), rightRevision: String(other.revision) });
  // This also checks a publication whose reply was lost; a cached "ready" preview
  // must never be treated as proof that the exact outcome was not published.
  const response = await readPortalReviewFresh<{ comparisonBinding?: unknown; previewKey?: unknown;
    publication?: { state?: unknown; receipt?: ProviderSummaryReceipt }; summaryPreview?: {
    workOrderId?: unknown; revision?: unknown; state?: unknown; outcome?: unknown;
  } }>(account, `/work-orders/${enc(target.order.id)}/recommendation-comparison/summary-preview?${query}`);
  const preview = response?.summaryPreview;
  const expected = decision.outcome.kind === "preferred"
    ? decision.outcome.workOrderId === target.order.id ? "preferred" : "not_preferred"
    : decision.outcome.kind;
  if (response?.comparisonBinding !== decision.binding || preview?.workOrderId !== target.order.id || preview.revision !== target.revision
    || preview.state !== "preview_only" || preview.outcome !== expected) {
    throw new Error("Portal did not confirm the preview for this decision and provider.");
  }
  const state = response.publication?.state;
  if (state === "published") return { kind: "published", outcome: expected,
    publishedAt: exactSummaryReceipt(response.publication?.receipt, target, expected) };
  if (state === "different_review") return { kind: "different_review", outcome: expected };
  if (state === "ready" && typeof response.previewKey === "string" && /^[a-f0-9]{64}$/.test(response.previewKey)) {
    return { kind: "ready", outcome: expected, key: response.previewKey };
  }
  return { kind: "preview_only", outcome: expected };
}

export async function readPublishedRecommendationSummary(account: string, orderId: string, revision: number): Promise<ProviderSummaryReceipt | null> {
  const result = await readPortalReviewFresh<{ summary?: ProviderSummaryReceipt | null }>(account,
    `/work-orders/${enc(orderId)}/recommendation-summary?revision=${revision}`);
  const summary = result?.summary;
  if (summary === null) return null;
  if (summary?.workOrderId !== orderId || summary.revision !== revision || !Number.isFinite(summary.publishedAt)
    || !["preferred", "not_preferred", "combine", "defer"].includes(summary.outcome)) {
    throw new Error("Portal did not confirm a published summary for this work order and version.");
  }
  return { workOrderId: orderId, revision, outcome: summary.outcome, publishedAt: summary.publishedAt };
}

export async function publishRecommendationSummary(account: string, target: RecommendationRef, other: RecommendationRef,
  preview: Extract<ProviderSummaryPreview, { kind: "ready" }>) {
  const result = await req<{ summary?: ProviderSummaryReceipt }>("POST",
    `/work-orders/${enc(target.order.id)}/recommendation-comparison/summary`,
    { otherOrder: other.order.id, leftRevision: target.revision, rightRevision: other.revision, previewKey: preview.key }, account);
  return exactSummaryReceipt(result?.summary, target, preview.outcome);
}

export async function saveRecommendationDecision(account: string, left: RecommendationRef, right: RecommendationRef,
  binding: string, choice: RecommendationChoice, reason: string) {
  const response = await req<{ decision: RecommendationDecision }>(
    "POST", `/work-orders/${enc(left.order.id)}/recommendation-comparison`,
    { otherOrder: right.order.id, leftRevision: left.revision, rightRevision: right.revision, binding, choice, reason }, account);
  const decision = response?.decision;
  const preferred = choice === "left" ? left.order.id : right.order.id;
  if (!decision || !validRecommendationDecision(decision, binding, left, right) || decision.reason !== reason
    || (choice === "left" || choice === "right"
      ? decision.outcome.kind !== "preferred" || decision.outcome.workOrderId !== preferred
      : decision.outcome.kind !== choice)) {
    throw new Error("Portal did not confirm exactly the decision you sent.");
  }
  return decision;
}

export type SharedActionSummary = { ownerTeamId: string; ownerTeamName: string; revision: number };
export type SharedActionCursor = { afterOwner: string; afterRevision: number };
export type SharedActionPreview = {
  reference: { actionId: string; ownerTeamId: string; revision: number };
  contract: { input: string; output: string; scope: string; sideEffect: string; description: string };
  grantsAccess: false;
};
export type SharedActionManaged = SharedActionPreview & {
  state: "unpublished" | "published" | "retired";
  audience?: { id: string; name: string | null };
};
export type SharedActionManagement = { managed: SharedActionManaged[]; audiences: { id: string; name: string; slug: string }[] };
const sharedActionPath = (workspace: string) => `/workspaces/${enc(workspace)}/shared-action-fixtures`;
export const sharedActionFixtures = {
  management: (account: string, workspace: string) =>
    req<SharedActionManagement>("GET", `${sharedActionPath(workspace)}/management`, undefined, account),
  publish: (account: string, workspace: string, revision: number, audienceWorkspaceId: string) =>
    req<SharedActionPreview>("POST", `${sharedActionPath(workspace)}/${revision}`, { audienceWorkspaceId }, account),
  retire: (account: string, workspace: string, revision: number) =>
    req<{ retired: true }>("DELETE", `${sharedActionPath(workspace)}/${revision}`, undefined, account),
  list: (account: string, workspace: string, cursor?: SharedActionCursor) =>
    req<{ offered: SharedActionSummary[]; next: SharedActionCursor | null }>("GET",
      sharedActionPath(workspace) + (cursor ? `?afterOwner=${enc(cursor.afterOwner)}&afterRevision=${cursor.afterRevision}` : ""), undefined, account),
  preview: (account: string, workspace: string, row: SharedActionSummary) =>
    req<SharedActionPreview>("GET", `${sharedActionPath(workspace)}/${enc(row.ownerTeamId)}/${row.revision}`, undefined, account),
};

const servicePath = (workspace: string) => `/workspaces/${enc(workspace)}/agent-services`;
const serviceRevisionPath = (workspace: string, id: string, revision: number) => `${servicePath(workspace)}/${enc(id)}/revisions/${revision}`;
const stewardshipPath = (workspace: string, id: string) => `${servicePath(workspace)}/${enc(id)}/stewardship`;
export const agentServices = {
  stewardship: (account: string, workspace: string, id: string) =>
    req<ServiceStewardship>("GET", stewardshipPath(workspace, id), undefined, account),
  offerStewardship: (account: string, workspace: string, id: string, expectedRevision: number, toUserId: string) =>
    req<{ transfer: ServiceTransfer }>("POST", stewardshipPath(workspace, id), { expectedRevision, toUserId }, account),
  stewardshipReceipt: (account: string, workspace: string, id: string, offer: string) =>
    req<{ transfer: ServiceTransfer }>("GET", `${stewardshipPath(workspace, id)}/${enc(offer)}`, undefined, account),
  settleStewardship: (account: string, workspace: string, id: string, offer: string, action: StewardshipAction) =>
    req<{ transfer: ServiceTransfer }>("POST", `${stewardshipPath(workspace, id)}/${enc(offer)}/${action}`, {}, account),
  list: (account: string, workspace: string) => req<AgentServiceDirectory>("GET", servicePath(workspace), undefined, account),
  listForRevisionCheck: (account: string, workspace: string) =>
    readForExplicitCheck<AgentServiceDirectory>(account, servicePath(workspace)),
  publish: (account: string, workspace: string, body: ServiceListingDraft) =>
    req<{ listing: ManagedAgentService }>("POST", servicePath(workspace), body, account),
  revise: (account: string, workspace: string, id: string, expectedRevision: number, listing: ServiceListingDraft) =>
    req<{ listing: ManagedAgentService }>("PUT", `${servicePath(workspace)}/${enc(id)}`, { expectedRevision, listing }, account),
  retire: (account: string, workspace: string, id: string, expectedRevision: number) =>
    req<{ listing: ManagedAgentService }>("POST", `${servicePath(workspace)}/${enc(id)}/retire`, { expectedRevision }, account),
  open: (account: string, workspace: string, id: string, revision: number) =>
    req<{ listing: AgentServiceListing }>("GET", serviceRevisionPath(workspace, id, revision), undefined, account),
  receipt: (account: string, workspace: string, id: string, revision: number, key: string) =>
    req<{ state: "unconfirmed" } | { state: "recorded"; order: ServiceOrder }>(
      "GET", `${serviceRevisionPath(workspace, id, revision)}/receipt?key=${enc(key)}`, undefined, account),
  request: (account: string, workspace: string, id: string, revision: number, body: { objective: string; acceptance: string; key: string }) =>
    req<{ order: ServiceOrder; duplicate: boolean }>("POST", `${serviceRevisionPath(workspace, id, revision)}/request`, body, account),
};

export type RehearsalDirection = "sent" | "received";
export type RehearsalAction = "acknowledge" | "request_changes";
type RehearsalActor = { id: string; name: string };
type RehearsalService = { id: string; name: string; revision: number };
export type RehearsalSummary = {
  id: string; service: RehearsalService; otherWorkspaceName: string; publishedAt: number; decision: RehearsalAction | null;
  digestHint?: string | null;
};
export type RehearsalPage = { rehearsals: RehearsalSummary[]; nextBefore: string | null };
export type PreviousRehearsal = {
  publicationId: string; comparisonDigest: string; serviceRevision: number;
  decision: "request_changes"; decisionRecordedAt: number;
};
type RehearsalEvidence = {
  service: RehearsalService; reviewer: RehearsalActor;
  providerWorkspace: RehearsalActor; reviewerWorkspace: RehearsalActor;
  comparison: ReturnType<typeof rehearsalReviewProjection>; reviewBinding: string; comparisonDigest: string;
  failed: boolean; incomplete: boolean; portalVerifiedReplay: false; previousReview?: PreviousRehearsal;
};
export type RehearsalPreview = RehearsalEvidence & { published: false };
export type RehearsalPublication = RehearsalEvidence & { id: string; author: RehearsalActor; publishedAt: number; published: true };
export type RehearsalPreviewInput = {
  reviewerWorkspaceId: string; reviewerId: string; comparison: RehearsalEvidence["comparison"]; respondingTo?: string;
};
export type RehearsalReviewers = {
  service: RehearsalService; reviewerWorkspace: RehearsalActor; reviewers: RehearsalActor[]; nextAfter: string | null;
};
export type RehearsalDecision = {
  publicationId: string; reviewBinding: string; reviewer: RehearsalActor; decision: RehearsalAction; recordedAt: number; feedback?: string;
};
export type OpenRehearsal = { publication: RehearsalPublication; decision: RehearsalDecision | null; feedbackVersion?: number; followUpVersion?: number; pilotPlanVersion?: number };
export type PilotReadinessBlocker = "required_check_failed" | "case_not_run" | "candidate_unchanged"
  | "review_changes_requested" | "review_pending" | "reviewer_unavailable";
export type PilotReadiness = {
  state: "blocked" | "ready_for_pilot_review";
  publicationId: string; serviceId: string; serviceRevision: number; comparisonDigest: string; fixtureDigest: string;
  candidateConfig: RehearsalPublication["comparison"]["configs"]["candidate"];
  blockers: PilotReadinessBlocker[];
  evidenceIssues: { case: string; team: string; lane: "current" | "candidate"; reason: "required_check_failed" | "case_not_run" }[];
  portalVerifiedReplay: false;
};
export type PilotStopCondition = "service_or_participant_changed" | "required_check_failed"
  | "unexpected_unconfirmed_usage" | "fixture_limits_exceeded" | "live_access_required";
export type PilotPlanPreview = {
  kind: "mini.agent.synthetic-pilot-plan.v1"; state: "draft_only"; planDigest: string;
  publicationId: string; serviceId: string; serviceRevision: number; comparisonDigest: string; fixtureDigest: string;
  reviewBinding: string; acknowledgmentRecordedAt: number;
  people: Record<"owner" | "independentReviewer", { workspaceId: string; userId: string }>;
  cases: { id: string; fixtureTeam: string }[];
  lanes: RehearsalPublication["comparison"]["configs"];
  limits: { mode: "offline_fixtures_only"; attemptsPerCasePerLane: 1; maxFixtureAttempts: number;
    liveProviderCalls: 0; productionTraffic: 0; workspaceWrites: 0 };
  stopWhen: PilotStopCondition[]; onStop: "leave_current_configuration_unchanged";
  requiresSeparateDecisions: ["owner", "independentReviewer"]; portalVerifiedReplay: false;
};
export type PilotPlanRole = "owner" | "independentReviewer";
export type PilotPlanChoice = "recommend" | "hold";
export type SharedPilotPlan = {
  plan: PilotPlanPreview; sharedAt: number; state: "awaiting_decisions" | "hold" | "both_recommend";
  current: boolean; canDecide: boolean; yourRole: PilotPlanRole;
  decisions: { role: PilotPlanRole; choice: PilotPlanChoice; recordedAt: number }[];
  repeated: boolean; executionAuthorized: false;
};
const rehearsalPath = (id: string) => `/agent-service-rehearsals/${enc(id)}`;
export const agentRehearsals = {
  reviewers: (account: string, workspace: string, service: RehearsalService, reviewerWorkspaceId: string, after?: string) =>
    req<RehearsalReviewers>("GET", `${serviceRevisionPath(workspace, service.id, service.revision)}/rehearsal-reviewers${qs({ reviewerWorkspaceId, after })}`, undefined, account),
  preview: (account: string, workspace: string, service: RehearsalService, input: RehearsalPreviewInput) =>
    req<RehearsalPreview>("POST", `${serviceRevisionPath(workspace, service.id, service.revision)}/rehearsal-preview`, input, account),
  publish: (account: string, workspace: string, service: RehearsalService, requestId: string,
    reviewBinding: string, preview: RehearsalPreviewInput) =>
    req<{ publication: RehearsalPublication; repeated: boolean }>("POST",
      `${serviceRevisionPath(workspace, service.id, service.revision)}/rehearsals`, {requestId, reviewBinding, preview}, account),
  receipt: (account: string, workspace: string, serviceId: string, requestId: string) =>
    req<{ publication: RehearsalPublication; requestId: string }>("GET",
      `${servicePath(workspace)}/${enc(serviceId)}/rehearsal-requests/${enc(requestId)}`, undefined, account),
  list: (account: string, workspace: string, direction: RehearsalDirection, before?: string) =>
    req<RehearsalPage>("GET", `/workspaces/${enc(workspace)}/agent-service-rehearsals${qs({ direction, before })}`, undefined, account),
  open: (account: string, id: string) => req<OpenRehearsal>("GET", rehearsalPath(id), undefined, account),
  openForRevisionCheck: (account: string, id: string) =>
    readForExplicitCheck<OpenRehearsal>(account, rehearsalPath(id)),
  pilotReadiness: (account: string, id: string) =>
    req<PilotReadiness>("GET", `${rehearsalPath(id)}/pilot-readiness`, undefined, account),
  pilotPlanPreview: (account: string, id: string) =>
    req<PilotPlanPreview>("GET", `${rehearsalPath(id)}/pilot-plan-preview`, undefined, account),
  readPilotPlan: (account: string, id: string) =>
    req<SharedPilotPlan>("GET", `${rehearsalPath(id)}/pilot-plan`, undefined, account),
  sharePilotPlan: (account: string, id: string, planDigest: string) =>
    req<SharedPilotPlan>("POST", `${rehearsalPath(id)}/pilot-plan`, { planDigest }, account),
  decidePilotPlan: (account: string, id: string, planDigest: string, choice: PilotPlanChoice) =>
    req<SharedPilotPlan>("POST", `${rehearsalPath(id)}/pilot-plan-decision`, { planDigest, choice }, account),
  async decide(account: string, opened: RehearsalPublication, decision: RehearsalAction, feedback?: string) {
    const {id, reviewBinding} = opened;
    const result = await req<{ decision: RehearsalDecision }>(
      "POST", `${rehearsalPath(id)}/decision`, { reviewBinding, decision, ...(feedback ? { feedback } : {}) }, account);
    const saved = result?.decision;
    if (!saved || saved.publicationId !== id || saved.reviewBinding !== reviewBinding ||
        saved.reviewer?.id !== opened.reviewer.id || saved.decision !== decision || saved.feedback !== feedback) {
      throw new Error("Portal did not confirm the decision for this rehearsal.");
    }
    return saved;
  },
};

function qs(o: Record<string, string | number | undefined | null>): string {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
}

/** Lists come back as a bare array or wrapped in an object; accept both. */
export function asList<T>(raw: unknown, ...keys: string[]): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object") {
    for (const k of [...keys, "items", "data", "results"]) {
      const v = (raw as any)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}

const num = (...vals: unknown[]): number => { for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v; return 0; };

/** True when the portal does not have this route (an older portal): `404` or `405`, or `not_found` with no status. A removal is a `404` too, but the route is there. */
export function isMissingRoute(e: unknown): boolean {
  const p = toPortalError(e) as PortalError;
  if (isAccessRemoved(p)) return false;
  return p.status === 404 || p.status === 405 || (p.status === 0 && p.code === "not_found");
}
/** Run a call against a newer route; `null` when this portal does not have it, so the caller can fall back. */
export async function orMissing<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { if (isMissingRoute(e)) return null; throw e; }
}

// ---------------------------------------------------------------- human Agent handoffs

/** Read scoped review data without reusing a Portal or Relay response from a previous viewer. */
async function readPortalReviewFresh<T>(targetAccount: string, path: string, signal?: AbortSignal): Promise<T> {
  if (!targetAccount) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  try {
    return await mini.request<T>("GET", `/api/v1/portal/${enc(targetAccount)}${path}`, undefined, { cache: "no-store", ...(signal ? { signal } : {}) });
  } catch (e) { throw toPortalError(e); }
}

export async function runHandoffs(targetAccount: string, org: string, reviewer: string): Promise<HandoffInbox> {
  const r = await readPortalReviewFresh<HandoffInbox>(targetAccount, `/orgs/${enc(org)}/handoffs`);
  if (!Array.isArray(r?.received) || !Array.isArray(r?.sent)) throw new Error("Portal did not return the run handoffs.");
  const actor = bare(reviewer);
  const matches = (h: RunHandoff, side: "to" | "from") =>
    h?.orgId === org && !!actor && typeof h[side]?.id === "string" && bare(h[side].id) === actor;
  return { received: r.received.filter(h => matches(h, "to")), sent: r.sent.filter(h => matches(h, "from")) };
}

/** Two fresh, authorized reads for evidence in the current handoff review. HTTP no-store skips both SWR and Relay coalescing. */
export async function readHandoffEvidence(targetAccount: string, offer: RunHandoff, snapshot: string, current: () => boolean): Promise<unknown> {
  const unavailable = () => new Error("Shared evidence could not be confirmed.");
  if (!targetAccount || !current()) throw unavailable();
  const fresh = (await readPortalReviewFresh<{ handoff?: RunHandoff }>(targetAccount, `/orgs/${enc(offer.orgId)}/handoffs/${enc(offer.id)}`))?.handoff;
  if (!current() || !fresh || fresh.id !== offer.id || fresh.orgId !== offer.orgId || fresh.projectId !== offer.projectId ||
      fresh.version !== offer.version || fresh.status !== offer.status || fresh.from?.id !== offer.from.id || fresh.to?.id !== offer.to.id ||
      !Array.isArray(fresh.evidence) || !fresh.evidence.some(e => e?.snapshotId === snapshot && e.accessible === true)) throw unavailable();
  const result = await readPortalReviewFresh<{ snapshot?: { id?: string }; content?: unknown; readOnly?: boolean }>(targetAccount, `/snapshots/${enc(snapshot)}`);
  if (!current() || result?.snapshot?.id !== snapshot || result.readOnly !== true || result.content === undefined) throw unavailable();
  return result.content;
}

/** Check one handoff after a lost decision reply; an offered response never establishes that the submit failed. */
export async function checkRunHandoffDecision(targetAccount: string, offer: RunHandoff): Promise<RunHandoff> {
  const fresh = (await readPortalReviewFresh<{ handoff?: RunHandoff }>(targetAccount, `/orgs/${enc(offer.orgId)}/handoffs/${enc(offer.id)}`))?.handoff;
  if (!fresh || fresh.id !== offer.id || fresh.orgId !== offer.orgId || fresh.projectId !== offer.projectId ||
      fresh.from?.id !== offer.from.id || fresh.to?.id !== offer.to.id ||
      !(fresh.version === offer.version && (fresh.status === "offered" || fresh.status === "expired")
        || fresh.version === offer.version + 1 && (["accepted", "declined", "withdrawn"] as const).some(status => status === fresh.status))) {
    throw new Error("Portal did not confirm the exact handoff decision.");
  }
  return fresh;
}

export async function decideRunHandoff(targetAccount: string, offer: RunHandoff, action: RunHandoffAction, choice?: string, continueStep?: string) {
  const r = await req<{ handoff: RunHandoff }>("POST", `/orgs/${enc(offer.orgId)}/handoffs/${enc(offer.id)}/${action}`,
    action === "accept" ? { version: offer.version, choice, continueStep } : { version: offer.version }, targetAccount);
  if (r?.handoff?.id !== offer.id || r.handoff.orgId !== offer.orgId || r.handoff.version !== offer.version + 1
    || r.handoff.status !== handoffResult[action]) {
    throw new Error("Portal did not confirm this decision. Check the refreshed handoff before responding again.");
  }
  return r.handoff;
}

// ---------------------------------------------------------------- me and organisations

export const snapshotStorage = (o: string) => req<{ usedBytes: number; limitBytes: number | null; remainingBytes: number | null }>("GET", `/orgs/${enc(o)}/snapshot-storage`);

/** The portal orders projects letter by letter, so "Sprint 10" came before "Sprint 2". */
const inOrder = <T extends { name: string }>(rows: T[]): T[] => (Array.isArray(rows) ? [...rows].sort((a, b) => byWords(String(a?.name ?? ""), String(b?.name ?? ""))) : rows);
export const me = async (targetAccount?: string): Promise<Me> => {
  const m = await req<Me>("GET", "/me", undefined, targetAccount);
  return Array.isArray(m?.orgs) ? { ...m, orgs: m.orgs.map((o) => (Array.isArray(o?.workspaces) ? { ...o, workspaces: o.workspaces.map((w) => ({ ...w, projects: inOrder(w.projects) })) } : o)) } : m;
};
export const org = async (o: string) => { const r: any = await req("GET", `/orgs/${enc(o)}`); return (r?.org ?? r) as Org; };
export const patchOrg = (o: string, body: { name?: string; color?: string | null; logoSvg?: string | null; sharedBots?: boolean | null }) => req("PATCH", `/orgs/${enc(o)}`, body);

// ---------------------------------------------------------------- members and invites

export function normMember(r: any): Member {
  const u = r?.user ?? {};
  return {
    userId: String(r?.userId ?? u.id ?? r?.id ?? ""),
    email: String(r?.email ?? u.email ?? ""),
    name: String(r?.name ?? u.name ?? r?.email ?? u.email ?? ""),
    role: r?.role ?? "member",
    status: r?.status ?? "active",
    joinedAt: r?.joinedAt,
    offboardAt: r?.offboardAt ?? undefined,
    removedAt: typeof r?.removedAt === "number" ? r.removedAt : undefined,
    restoreUntil: typeof r?.restoreUntil === "number" ? r.restoreUntil : undefined,
    daysLeft: typeof r?.daysLeft === "number" ? r.daysLeft : undefined,
    transferTo: r?.transferTo ?? undefined,
    title: typeof r?.title === "string" && r.title ? r.title : null,
    managerUserId: typeof r?.managerUserId === "string" && r.managerUserId ? r.managerUserId : null,
    ...(r?.found && { found: foundBy(r.found) }),
  };
}
/** `within: "profile"` also finds people by their title, what they can help with and the languages they speak. */
export async function members(o: string, f: { q?: string; role?: string; within?: "profile" } = {}): Promise<Member[]> {
  return asList(await req("GET", `/orgs/${enc(o)}/members${qs({ q: f.q, role: f.role, within: f.q ? f.within : undefined })}`), "members").map(normMember);
}
export async function memberPage(o: string, f: { q?: string; role?: string; status?: "removed"; cursor?: string }) {
  const r = await req<{ nextCursor?: string | null } | undefined>("GET", `/orgs/${enc(o)}/members${qs({ ...f, limit: 50 })}`);
  const nextCursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : null;
  return { rows: asList(r, "members").map(normMember), nextCursor, paged: r?.nextCursor === null || nextCursor !== null };
}
/** A single label lookup, or undefined for a portal without this GET method. */
export async function memberById(o: string, id: string): Promise<Member | null | undefined> {
  try {
    const r = await req<{ member?: unknown } | undefined>("GET", `/orgs/${enc(o)}/members/${enc(id)}`);
    return r?.member ? normMember(r.member) : null;
  } catch (e) {
    const p = toPortalError(e);
    if (p.status === 405) return undefined;
    if (p.status === 404) return null;
    throw e;
  }
}
/** People removed in the last 30 days, who can still be restored (each has `daysLeft`). */
export async function removedMembers(o: string): Promise<Member[]> {
  return asList(await req("GET", `/orgs/${enc(o)}/members${qs({ status: "removed" })}`), "members").map(normMember);
}
/** Brings a removed person back with the role they had. Doing it for someone already back is not an error. */
export const restoreMember = (o: string, user: string) => req<any>("POST", `/orgs/${enc(o)}/members/${enc(user)}/restore`).then((r) => normMember(r?.member ?? r));
/** `from`: the role on show when it was changed. When a teammate gave them another one meanwhile, the portal refuses (`access_changed`). */
export const setMemberRole = (o: string, user: string, role: string, from?: string) => req("PATCH", `/orgs/${enc(o)}/members/${enc(user)}`, { role, ...(from ? { from } : {}) });
/** Calls off a removal that was scheduled and has not happened yet. */
export const keepMember = (o: string, user: string) => req<any>("DELETE", `/orgs/${enc(o)}/members/${enc(user)}/offboard`).then((r) => normMember(r?.member ?? r));
export const offboardMember = (o: string, user: string, body: { transferTo: string; at?: number }) => req("POST", `/orgs/${enc(o)}/members/${enc(user)}/offboard`, body);
export const removeMember = (o: string, user: string) => req("DELETE", `/orgs/${enc(o)}/members/${enc(user)}`);
/** A one-time code an owner hands to a member who forgot their password; nothing changes until they use it. */
export interface PasswordResetCode { code: string; expiresAt: number; email: string }
export const issueMemberPasswordReset = (o: string, user: string) =>
  req<PasswordResetCode>("POST", `/orgs/${enc(o)}/members/${enc(user)}/password-reset`);
/** Title for an admin or the person themself; manager and role for admins. `null` clears the title or the manager. */
export const patchMember = (o: string, user: string, body: { role?: string; title?: string | null; managerUserId?: string | null }) =>
  req<any>("PATCH", `/orgs/${enc(o)}/members/${enc(user)}`, body).then((r) => normMember(r?.member ?? r));
/** The refusal of a manager that would make a reporting loop (its message names the loop). */
export const isManagerCycle = (e: unknown) => ((toPortalError(e) as PortalError).detail as any)?.code === "manager_cycle";

export function normPerson(r: any): Person {
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    userId: String(r?.userId ?? ""), name: String(r?.name || r?.email || "Someone"),
    ...(typeof r?.email === "string" ? { email: r.email } : {}), ...(typeof r?.role === "string" ? { role: r.role } : {}),
    title: str(r?.title), managerUserId: str(r?.managerUserId), reports: num(r?.reports),
    teams: Array.isArray(r?.teams) ? r.teams.map((t: any) => ({ workspaceId: String(t?.workspaceId ?? ""), name: String(t?.name ?? ""), role: String(t?.role ?? "member"), lead: !!t?.lead })) : [],
  };
}
/** Every page of the people directory; `null` from a portal without it. */
export async function people(o: string): Promise<Person[] | null> {
  const out: Person[] = [];
  let cursor: string | null = null;
  // a few hundred people is one page; the bound only stops a portal that never ends the list
  for (let page = 0; page < 100; page++) {
    const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/people${qs({ limit: 500, cursor })}`));
    if (r === null) return null;
    out.push(...asList(r, "people").map(normPerson));
    cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : null;
    if (!cursor) break;
  }
  return out;
}

export async function invites(o: string, targetAccount: string): Promise<{ rows: Invite[]; countKnown: boolean }> {
  const now = Date.now();
  const response = await readPortalReviewFresh<{ invites?: Invite[] } | Invite[]>(targetAccount, `/orgs/${enc(o)}/invites`);
  const rows = Array.isArray(response) ? response : response?.invites;
  if (!Array.isArray(rows) || rows.some(i => typeof i?.id !== "string" || !i.id || typeof i.email !== "string" || !i.email ||
    typeof i.role !== "string" || (i.orgId !== undefined && i.orgId !== o))) {
    throw new Error("Portal did not confirm the invitation list.");
  }
  const countKnown = new Set(rows.map(i => i.id)).size === rows.length &&
    rows.every(i => ["pending", "revoked", "accepted", "expired"].includes(i.state ?? i.status ?? ""));
  return { countKnown, rows: rows.map(i => ({
    ...i,
    workspaceIds: i.workspaceIds ?? [],
    state: i.state ?? i.status ?? (i.revokedAt ? "revoked" : i.acceptedAt ? "accepted" : i.expiresAt && i.expiresAt <= now ? "expired" : "pending"),
  })) };
}
/** `projectIds` joins the recipient to those projects as a member on acceptance. */
export interface InviteInput {
  email: string; role: string; workspaceIds: string[]; projectIds?: string[];
  expiresInDays: number; message?: string; operationId?: string;
}
type InviteResponse = Pick<InviteCreated, "invite" | "recovered" | "token" | "url">;
const replacementPath = (org: string, id: string) => `/orgs/${enc(org)}/invites/${enc(id)}/replacement`;
export async function createInvite(o: string, body: InviteInput, targetAccount?: string): Promise<InviteCreated> {
  const r = await req<InviteResponse>("POST", `/orgs/${enc(o)}/invites`, body, targetAccount);
  return { email: body.email, invite: r?.invite, token: r?.token, url: r?.url ?? undefined, recovered: r?.recovered };
}
export const findInviteOperation = (account: string, org: string, operation: string) =>
  readForExplicitCheck<InviteResponse>(account, `/orgs/${enc(org)}/invites/operations/${enc(operation)}`);
export const findInviteReplacement = (account: string, org: string, prior: string) =>
  readForExplicitCheck<InviteResponse>(account, replacementPath(org, prior));
export const replacePendingInvite = (account: string, org: string, prior: string) =>
  req<InviteResponse>("POST", replacementPath(org, prior), {}, account);
export const revokeInvite = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/invites/${enc(id)}`);

// ---------------------------------------------------------------- workspaces and projects

export const workspaces = async (o: string, targetAccount?: string) => asList<Workspace>(await req("GET", `/orgs/${enc(o)}/workspaces`, undefined, targetAccount), "workspaces");
export const createWorkspace = (o: string, body: { name: string; slug: string }) => req<any>("POST", `/orgs/${enc(o)}/workspaces`, body).then((r): Workspace => r?.workspace ?? r);
/**
 * A form's changes, with `base`: what it showed for them, so that a field a teammate has changed since is refused (`newerValues`). An older
 * Portal ignores it. An empty description goes as "", since the Portal takes null for "not changed".
 */
const changed = <T extends { description?: string | null }>(body: T, base?: object) => ({ ...body, ...(body.description === null ? { description: "" } : {}), ...(base ? { base } : {}) });
type WorkspacePatch = { name?: string; slug?: string; description?: string; leadUserId?: string | null };
export const patchWorkspace = (ws: string, body: WorkspacePatch, base?: WorkspacePatch) => req<any>("PATCH", `/workspaces/${enc(ws)}`, changed(body, base)).then((r): Workspace => r?.workspace ?? r);
export const deleteWorkspace = (ws: string) => req("DELETE", `/workspaces/${enc(ws)}`);
export const projects = async (ws: string) => inOrder(asList<Project>(await req("GET", `/workspaces/${enc(ws)}/projects`), "projects"));
export const createProject = (ws: string, body: { name: string; slug: string } & Pick<ProjectPatch, "status"> & { description?: string; targetDate?: string }) => req<any>("POST", `/workspaces/${enc(ws)}/projects`, body).then((r): Project => r?.project ?? r);
export const patchProject = (p: string, body: ProjectPatch, base?: Record<string, unknown>) => req<any>("PATCH", `/projects/${enc(p)}`, changed(body, base)).then((r): Project => r?.project ?? r);

// ---------------------------------------------------------------- moving a project to another portal (Prompt 37)

export const previewProjectExport = (p: string) => req<ExportPreview>("GET", `/projects/${enc(p)}/export`);
export const exportProject = (p: string, artifactIds: string[]) => req<MoveBundle>("POST", `/projects/${enc(p)}/export`, { artifactIds });
export const importProject = (ws: string, body: { bundle: MoveBundle; identityMap: IdentityMap; name?: string }) => req<ImportReceipt>("POST", `/workspaces/${enc(ws)}/project-imports`, body);

// ---------------------------------------------------------------- project management (migration 9)

export function normSummary(r: any): ProjectSummary {
  const t = r?.tasks ?? {}, m = r?.milestones ?? {};
  return {
    project: (r?.project ?? {}) as Project,
    lead: r?.lead && typeof r.lead === "object" ? r.lead : null,
    memberCount: num(r?.memberCount),
    tasks: { total: num(t.total), open: num(t.open), done: num(t.done), overdue: num(t.overdue), blocked: num(t.blocked), byColumn: Array.isArray(t.byColumn) ? t.byColumn : [] },
    milestones: { open: num(m.open), closed: num(m.closed), nextDue: typeof m.nextDue === "string" && m.nextDue ? m.nextDue : null },
    latestUpdate: r?.latestUpdate && typeof r.latestUpdate === "object" ? normUpdate(r.latestUpdate) : null,
  };
}
/** The server's project rollups for a workspace; `null` from a portal without the route (the caller rolls up tasks). */
export async function projectSummaries(ws: string): Promise<ProjectSummary[] | null> {
  const r = await orMissing(req("GET", `/workspaces/${enc(ws)}/projects/summary`));
  return r === null ? null : asList(r, "projects", "summaries").map(normSummary);
}
/** One project's rollup, for a reader who has only its id (`GET /projects/{p}/summary`); refused without access. */
export const projectSummary = async (p: string): Promise<ProjectSummary> => normSummary((await req<{ summary?: unknown }>("GET", `/projects/${enc(p)}/summary`))?.summary);

export function normMilestone(r: any): Milestone {
  return {
    ...r,
    id: String(r?.id ?? ""), title: String(r?.title ?? ""), status: r?.status === "closed" ? "closed" : "open",
    dueDate: typeof r?.dueDate === "string" && r.dueDate ? r.dueDate : null,
    projectId: r?.projectId ?? null, totalTasks: num(r?.totalTasks), doneTasks: num(r?.doneTasks),
  };
}
export const milestones = async (p: string) => asList(await req("GET", `/projects/${enc(p)}/milestones`), "milestones").map(normMilestone);
export const workspaceMilestones = async (ws: string) => asList(await req("GET", `/workspaces/${enc(ws)}/milestones`), "milestones").map(normMilestone);
export const createMilestone = (p: string, body: { title: string; description?: string; dueDate?: string }) => req<any>("POST", `/projects/${enc(p)}/milestones`, body).then((r) => normMilestone(r?.milestone ?? r));
export const patchMilestone = (id: string, body: { title?: string; description?: string | null; dueDate?: string | null; status?: "open" | "closed" }, base?: Record<string, unknown>) => req<any>("PATCH", `/milestones/${enc(id)}`, changed(body, base)).then((r) => normMilestone(r?.milestone ?? r));
export const deleteMilestone = (id: string) => req("DELETE", `/milestones/${enc(id)}`);

export function normUpdate(r: any): ProjectUpdate {
  return { ...r, id: String(r?.id ?? ""), health: String(r?.health ?? "on_track"), body: String(r?.body ?? ""), title: r?.title ?? null, author: r?.author && typeof r.author === "object" ? r.author : null, createdAt: num(r?.createdAt) };
}
export const projectUpdates = async (p: string, limit = 50) => asList(await req("GET", `/projects/${enc(p)}/updates${qs({ limit })}`), "updates").map(normUpdate);
/** An unconfirmed post must not compare against the cached or already-running ordinary list read. */
export const checkRecentProjectUpdates = async (targetAccount: string, project: string) =>
  asList(await readForExplicitCheck(targetAccount, `/projects/${enc(project)}/updates${qs({ limit: 3 })}`), "updates").map(normUpdate);
/** Credentials in the text are refused with `400` and `detail.code: "secret_detected"` (see `isSecretDetected`). `syncProjectHealth: false` keeps `project.health` reserved for explicit manager overrides (owner decision 3). */
export const postProjectUpdate = (p: string, body: { health: string; title?: string; body: string }) => req<any>("POST", `/projects/${enc(p)}/updates`, { syncProjectHealth: false, ...body }).then((r) => normUpdate(r?.update ?? r));
export const deleteProjectUpdate = (id: string) => req("DELETE", `/project-updates/${enc(id)}`);
/** Records that the caller saw a project update (Prompt 34, CR P34-1) → `{recorded}`. The portal ignores the author's own view and a repeat view. */
export const markProjectUpdateSeen = (id: string) => req<{ recorded?: boolean }>("POST", `/project-updates/${enc(id)}/seen`, {});
export const isSecretDetected = (e: unknown) => { const d = (toPortalError(e) as PortalError).detail as any; return d?.code === "secret_detected" || d?.reason === "secret_detected"; };
export const deleteProject = (p: string) => req("DELETE", `/projects/${enc(p)}`);

export function normScopeMember(r: any): ScopeMember {
  const u = r?.user ?? {};
  return { userId: String(r?.userId ?? u.id ?? r?.id ?? ""), email: String(r?.email ?? u.email ?? ""), name: String(r?.name ?? u.name ?? r?.email ?? ""), role: String(r?.role ?? "member"), ...(typeof r?.fromWorkspace === "string" ? { fromWorkspace: r.fromWorkspace } : {}) };
}
export type MemberScopeKind = "workspace" | "project";
const scopePath = (k: MemberScopeKind, id: string) => (k === "workspace" ? `/workspaces/${enc(id)}/members` : `/projects/${enc(id)}/members`);
export async function scopeMembers(k: MemberScopeKind, id: string): Promise<ScopeMember[]> {
  return asList(await req("GET", scopePath(k, id)), "members").map(normScopeMember);
}
/** PUT replaces the member list of the scope. */
export const putScopeMembers = (k: MemberScopeKind, id: string, list: { userId: string; role: string }[]) => req("PUT", scopePath(k, id), { members: list.map((m) => ({ userId: m.userId, role: m.role })) });
/** Adds one person or changes their role; asking for what is already there changes nothing. `null` from a portal without the route. */
export const addScopeMember = async (k: MemberScopeKind, id: string, userId: string, role: string, from: string | null): Promise<ScopeMember[] | null> => {
  const r = await orMissing(req("POST", scopePath(k, id), { userId, role, from }));
  return r === null ? null : asList(r, "members").map(normScopeMember);
};
/** Removes one person (a no-op when they are not there). `null` from a portal without the route. */
export const removeScopeMember = async (k: MemberScopeKind, id: string, userId: string, from: string): Promise<ScopeMember[] | null> => {
  const r = await orMissing(req("DELETE", `${scopePath(k, id)}/${enc(userId)}${qs({ from })}`));
  return r === null ? null : asList(r, "members").map(normScopeMember);
};

// ---------------------------------------------------------------- catalog, listings, packages

export function normCatalog(r: any): CatalogItem {
  const p = r?.package ?? {};
  return {
    packageId: String(r?.packageId ?? r?.id ?? p.id ?? ""),
    version: String(r?.version ?? ""),
    name: String(r?.name ?? p.name ?? r?.packageId ?? ""),
    description: r?.description ?? p.description,
    category: r?.category ?? p.category,
    availability: r?.availability,
    scopeKind: r?.scopeKind ?? r?.scope?.kind,
    scopeId: r?.scopeId ?? r?.scope?.id,
    iconSvg: r?.icon ?? r?.iconSvg ?? p.iconSvg,
    approvedAt: r?.publishedAt ?? r?.decidedAt ?? r?.approvedAt ?? r?.requestedAt,
  };
}
/** Existing Portal app rollouts. A missing endpoint means this Portal predates staging, not that it has no pilots. */
export interface StagedRollout {
  id: string;
  orgId?: string;
  subject: { id: string; kind: string };
  stage: string;
  fromVersion?: string | null;
  toVersion: string;
  readyToPromote: boolean;
  promotionReview?: string;
  promotionReceiptSupported?: boolean;
  promotionAttemptClosureSupported?: boolean;
  portalRequirement?: string;
  pilots: { workspaceId: string; name?: string | null; canReport?: boolean; check: { ok: boolean; note?: string | null; revision?: number;
    portalObservation?: { capability: string; status: "supported" | "unsupported"; portalVersion: string };
  } | null }[];
}
export async function stagedRollouts(org: string, targetAccount = account): Promise<StagedRollout[] | null> {
  const r = await orMissing(req("GET", `/orgs/${enc(org)}/rollouts`, undefined, targetAccount));
  return r === null ? null : asList<StagedRollout>(r, "rollouts");
}

export async function checkConnectedPilotPortal(accountId: string, org: string, workspace: string, capability: string) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed. Reopen Pilot checks.");
  if (capability !== "canvasWorkshopPublicationV1" && capability !== "browserPacketRevisionsV1") {
    throw new Error("This workflow cannot be checked here.");
  }
  // A user-requested capability check must not share a directory read started before a workspace change.
  const me = await mini.portal.request<{ user?: { id?: string }; orgs?: Array<{ id: string; workspaces?: { id: string }[] }>;
    workshopPublication?: unknown; researchPacketRevisions?: unknown }>(accountId, "GET", "/me", undefined)
    .catch((error) => { throw toPortalError(error); });
  if (getAccount() !== accountId || typeof me?.user?.id !== "string" || !me.user.id ||
    !Array.isArray(me.orgs) || !me.orgs.some(row => row?.id === org && Array.isArray(row?.workspaces) &&
      row.workspaces.some(item => item?.id === workspace))) {
    throw new Error("Portal did not confirm access to this pilot workspace.");
  }
  return capability === "canvasWorkshopPublicationV1" ? me.workshopPublication === 1 : me.researchPacketRevisions === true;
}

export type PilotReportDetails = {
  workspaceId: string; expectedCheckRevision: number; ok: boolean; note?: string;
  portalObservation: { capability: string; status: "supported" | "unsupported"; portalVersion: string };
};

export function matchesPilotReport(rollout: StagedRollout | undefined, org: string, rolloutId: string, body: PilotReportDetails) {
  const saved = rollout?.pilots?.find(p => p.workspaceId === body.workspaceId)?.check;
  return rollout?.id === rolloutId && rollout.orgId === org && saved?.revision === body.expectedCheckRevision + 1 &&
    saved.ok === body.ok && (saved.note ?? "") === (body.note ?? "") &&
    saved.portalObservation?.capability === body.portalObservation.capability &&
    saved.portalObservation.status === body.portalObservation.status && saved.portalObservation.portalVersion === body.portalObservation.portalVersion;
}

export async function reportPilotCheck(accountId: string, org: string, rolloutId: string, body: PilotReportDetails) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed. Reopen Pilot checks.");
  const result = (await req<{ rollout: StagedRollout }>("POST", `/rollouts/${enc(rolloutId)}/checks`, body, accountId))?.rollout;
  if (!matchesPilotReport(result, org, rolloutId, body)) throw new Error("Portal did not confirm this pilot report.");
}

export type PromotionCheck = { rolloutId: string; expectedReview: string; toVersion: string };
export type PromotionAttempt = PromotionCheck & { attemptId: string };
export type PromotionAttemptState = "unknown" | "closed" | "recorded";
type PromotionReceipt = PromotionCheck & { orgId: string; promotedAt: number };
const exactPromotionReceipt = (org: string, check: PromotionCheck, receipt?: PromotionReceipt) =>
  receipt?.orgId === org && receipt.rolloutId === check.rolloutId &&
  receipt.expectedReview === check.expectedReview && receipt.toVersion === check.toVersion &&
  Number.isSafeInteger(receipt.promotedAt) && receipt.promotedAt > 0;

export async function checkRecordedPromotion(accountId: string, org: string, check: PromotionCheck) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed.");
  const result = await req<{ promotionReceipt?: PromotionReceipt }>("GET",
    `/rollouts/${enc(check.rolloutId)}/promotion-receipt?expectedReview=${enc(check.expectedReview)}`, undefined, accountId);
  if (!exactPromotionReceipt(org, check, result?.promotionReceipt)) throw new Error("Portal did not confirm this exact promotion.");
}

export async function promotionAttemptState(accountId: string, org: string, marker: PromotionAttempt, close: boolean): Promise<PromotionAttemptState> {
  if (getAccount() !== accountId) throw new Error("The Portal account changed.");
  const { attemptId, expectedReview, toVersion } = marker;
  const input = { attemptId, expectedReview, toVersion };
  const route = `/rollouts/${enc(marker.rolloutId)}/promotion-attempt`;
  const query = close ? "" : `?${new URLSearchParams(input)}`;
  const result = await req<{ attempt?: PromotionAttempt & { orgId: string; state: PromotionAttemptState; decidedAt: number | null } }>(
    close ? "POST" : "GET", route + query, close ? input : undefined, accountId);
  const row = result?.attempt;
  if (row?.rolloutId !== marker.rolloutId || row.orgId !== org || row.attemptId !== attemptId ||
    row.expectedReview !== expectedReview || row.toVersion !== toVersion ||
    (row.state === "unknown" ? close || row.decidedAt !== null :
      (row.state !== "recorded" && row.state !== "closed") || !Number.isSafeInteger(row.decidedAt) || (row.decidedAt ?? 0) <= 0)) {
    throw new Error("Portal did not confirm this exact promotion attempt.");
  }
  return row.state;
}

export async function promoteReviewedRollout(accountId: string, org: string, rollout: StagedRollout, attemptId?: string) {
  if (!rollout.promotionReview || !rollout.readyToPromote || getAccount() !== accountId) {
    throw new Error("Review the current pilot checks before promoting.");
  }
  const reply = await req<{ rollout: StagedRollout; promotionReceipt?: PromotionReceipt }>("POST", `/rollouts/${enc(rollout.id)}/promote`,
    { expectedReview: rollout.promotionReview, ...(attemptId ? {attemptId} : {}) }, accountId);
  const result = reply?.rollout;
  if (result?.id !== rollout.id || result.orgId !== org || result.toVersion !== rollout.toVersion || result.stage !== "broad" ||
    (rollout.promotionReceiptSupported === true && !exactPromotionReceipt(org,
      { rolloutId: rollout.id, expectedReview: rollout.promotionReview, toVersion: rollout.toVersion }, reply?.promotionReceipt))) {
    throw new Error("Portal did not confirm promotion. Refresh to see the current offer.");
  }
}

export async function setRolloutPaused(accountId: string, org: string, rollout: StagedRollout, paused: boolean) {
  if (getAccount() !== accountId) throw toPortalError({ code: "conflict", message: "The Portal account changed. Reopen the rollout before changing it." });
  const result = (await req<{ rollout: StagedRollout }>("POST", `/rollouts/${enc(rollout.id)}/${paused ? "pause" : "resume"}`, {}, accountId))?.rollout;
  if (result?.id !== rollout.id || result.orgId !== org || result.toVersion !== rollout.toVersion ||
    result.subject?.kind !== rollout.subject.kind || result.subject?.id !== rollout.subject.id ||
    result.stage !== (paused ? "paused" : "pilot")) {
    throw new Error("Portal did not confirm this pilot change. Check the current offer before trying again.");
  }
}

export async function catalog(f: { org: string; workspace?: string; project?: string; q?: string }): Promise<CatalogItem[]> {
  return asList(await req("GET", `/catalog${qs({ org: f.org, workspace: f.workspace, project: f.project, q: f.q })}`), "listings", "catalog").map(normCatalog);
}
export const catalogBundle = async (): Promise<BundleStatus> => (await req("GET", "/catalog/bundle")) as BundleStatus;
export async function checkCatalogBundle(targetAccount: string): Promise<BundleStatus> {
  const status = await readPortalReviewFresh<BundleStatus>(targetAccount, "/catalog/bundle");
  const last = status?.lastImport;
  if (!status?.origins || typeof status.origins !== "object" || Array.isArray(status.origins) ||
    (status.highestBundleVersion !== null && !Number.isSafeInteger(status.highestBundleVersion)) ||
    (last !== null && (!last || typeof last.outcome !== "string" || typeof last.reason !== "string" ||
      !Number.isFinite(last.checkedAt) || !Array.isArray(last.packages) ||
      !last.packages.every(pkg => typeof pkg?.appId === "string" && typeof pkg.version === "string")))) {
    throw new Error("Portal did not return a bundle status.");
  }
  return status;
}
export const pkg = async (id: string) => { const r: any = await req("GET", `/packages/${enc(id)}`); return (r?.package ?? r) as PackageInfo; };
export async function packageVersions(id: string): Promise<PackageVersion[]> {
  return asList<PackageVersion>(await req("GET", `/packages/${enc(id)}/versions`), "versions");
}
const idOf = (x: any): string => (typeof x === "string" ? x : x?.id ?? "");
/** Listings carry the people as {id,name,email}; the app works with ids and keeps the names. */
export function normListing(r: any): Listing {
  return {
    ...r,
    scopeKind: r.scopeKind ?? r.scope?.kind, scopeId: r.scopeId ?? r.scope?.id, scopeName: r.scope?.name,
    requestedBy: idOf(r.requestedBy), requestedByName: r.requestedBy?.name,
    decidedBy: idOf(r.decidedBy) || null, decidedByName: r.decidedBy?.name,
  };
}
export async function pendingListings(o: string): Promise<Listing[]> {
  return asList(await req("GET", `/listings/pending${qs({ org: o })}`), "listings").map(normListing);
}
export async function orgListings(o: string, status?: string): Promise<Listing[]> {
  return asList(await req("GET", `/orgs/${enc(o)}/listings${qs({ status })}`), "listings").map(normListing);
}
/** Exact approved workspace listing evidence, not an assessment of who can install the package. */
export async function workspaceListingVersions(accountId: string, org: string, workspace: string, packages: readonly string[]) {
  const reply = await readPortalReviewFresh<{ listings?: Listing[] }>(accountId, `/orgs/${enc(org)}/listings?status=approved`);
  if (!Array.isArray(reply?.listings)) throw new Error("Portal did not return workspace listing evidence.");
  const versions = new Map<string, { packageId: string; version: string }>();
  for (const listing of reply.listings) {
    if (!listing || listing.orgId !== org || listing.scopeKind !== "workspace" || listing.scopeId !== workspace ||
        !packages.includes(listing.packageId) || listing.status !== "approved") continue;
    if (listing.versionBlockedAt === undefined || typeof listing.version !== "string" || !listing.version.trim() ||
        typeof listing.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(listing.sha256)) {
      throw new Error("Portal returned incomplete workspace listing evidence.");
    }
    if (listing.versionBlockedAt === null) {
      versions.set(JSON.stringify([listing.packageId, listing.version]), { packageId: listing.packageId, version: listing.version });
    }
  }
  return [...versions.values()];
}
export const decideListing = (id: string, body: { decision: "approve" | "reject" | "block"; note?: string; availability?: "available" | "required"; vibe?: "cleared" | "skipped" }) => req("POST", `/listings/${enc(id)}/decide`, body);
export const withdrawListing = (id: string, targetAccount: string) => req("POST", `/listings/${enc(id)}/withdraw`, undefined, targetAccount);
/** Operator only: block or unblock one package version in every scope. The note goes to the audit log. */
export const blockVersion = (packageId: string, version: string, note?: string) =>
  req("POST", `/admin/packages/${enc(packageId)}/versions/${enc(version)}/block`, { note: note?.trim() || undefined });
export const unblockVersion = (packageId: string, version: string, note?: string) =>
  req("POST", `/admin/packages/${enc(packageId)}/versions/${enc(version)}/unblock`, { note: note?.trim() || undefined });

// ---------------------------------------------------------------- staged app rollouts

export type RolloutStage = "pilot" | "paused" | "broad" | "stopped" | "rolledBack";
export type RolloutAction = "promote" | "pause" | "resume" | "stop" | "rollback";
export interface RolloutCheck { workspaceId: string; ok: boolean; note: string | null; by: string; at: number }
export interface Rollout {
  id: string; subject: { kind: string; id: string }; fromVersion: string | null; toVersion: string; stage: RolloutStage;
  pilots: { workspaceId: string; name: string | null; check: RolloutCheck | null }[];
  readyToPromote: boolean; waitingOn: string[]; history: { stage: RolloutStage; by: string; at: number; note: string | null }[];
}
export const rollouts = async (o: string) => asList<Rollout>(await req("GET", `/orgs/${enc(o)}/rollouts`), "rollouts");
/** A lost start reply needs a new read, rather than the existing rollout list cache. */
export async function checkAppRollouts(targetAccount: string, org: string): Promise<Rollout[]> {
  const response = await readForExplicitCheck<{ rollouts: Rollout[] }>(targetAccount, `/orgs/${enc(org)}/rollouts`);
  if (!Array.isArray(response?.rollouts)) throw new Error("Portal did not return a rollout list.");
  return response.rollouts;
}
export const createRollout = (o: string, body: { subject: { kind: "app"; id: string }; toVersion: string; fromVersion?: string; pilotWorkspaces: string[]; note?: string }) => req("POST", `/orgs/${enc(o)}/rollouts`, body);
export const reportRolloutCheck = (id: string, body: { workspaceId: string; ok: boolean; note?: string }) => req("POST", `/rollouts/${enc(id)}/checks`, body);
export const changeRolloutStage = (id: string, action: RolloutAction, note?: string) => req("POST", `/rollouts/${enc(id)}/${action}`, note ? { note } : {});

// ---------------------------------------------------------------- templates

export function normTemplate(r: any): Template {
  return { id: r.id, orgId: r.orgId, scopeKind: r.scopeKind, scopeId: r.scopeId, name: r.name ?? "", items: asList<TemplateItem>(r.items ?? r.itemsJson ?? []).map((i) => ({ packageId: i.packageId, version: i.version, required: !!i.required })), updatedAt: r.updatedAt };
}
export async function templates(o: string): Promise<Template[]> {
  return asList(await req("GET", `/orgs/${enc(o)}/templates`), "templates").map(normTemplate);
}
/** This deliberate check must not reuse a cached or already pending template read. */
export async function requiredTemplatesForListing(targetAccount: string, org: string, packageId: string, version: string) {
  const raw = await mini.portal.request<unknown>(targetAccount, "GET", `/orgs/${enc(org)}/templates`, undefined);
  return savedRequiredTemplates(raw, org, packageId, version);
}
export const createTemplate = (o: string, body: { scopeKind: string; scopeId: string; name: string; items: TemplateItem[] }) => req("POST", `/orgs/${enc(o)}/templates`, body);
export type TemplateCreationScope = {
  account: string;
  actor: string;
  org: string;
  operation: string;
  scopeKind: "org" | "workspace";
  scopeId: string;
};
export type TemplateCreationReceipt =
  | { state: "not_recorded" | "removed" | "closed" }
  | { state: "recorded" | "changed"; templateId: string; createdAt: number };

type TemplateCreationAction = { kind: "check" } | { kind: "close" } | { kind: "create"; name: string; items: TemplateItem[] };
async function templateCreation(scope: TemplateCreationScope, action: TemplateCreationAction): Promise<TemplateCreationReceipt> {
  const { account, actor, org, operation, scopeKind, scopeId } = scope;
  const path = `/orgs/${enc(org)}/templates/operations/${enc(operation)}`;
  const who = { expectedActorId: actor, expectedOrgId: org };
  let reply: Record<string, unknown> | null;
  try {
    reply = action.kind === "check" ? await req("GET", path, undefined, account) : action.kind === "close"
      ? await req("POST", `${path}/close`, who, account)
      : await req("POST", path, { ...who, scopeKind, scopeId, name: action.name, items: action.items }, account);
  } catch (e) {
    const err = toPortalError(e);
    if (err.code === "not_found" && err.message === "No such endpoint.") {
      throw toPortalError({ code: "not_found", message: "This Portal does not support verified template creation. Update Portal before creating a template." });
    }
    throw err;
  }
  if (reply?.operationId === operation && reply.orgId === org) {
    const { state, templateId, createdAt } = reply;
    if (state === "not_recorded" || state === "removed" || state === "closed") return { state };
    if ((state === "recorded" || state === "changed") && reply.scopeKind === scopeKind && reply.scopeId === scopeId &&
        typeof templateId === "string" && /^tpl_[A-Za-z0-9_-]+$/.test(templateId) &&
        typeof createdAt === "number" && Number.isSafeInteger(createdAt) && createdAt > 0) {
      return { state, templateId, createdAt };
    }
  }
  throw toPortalError({ code: "invalid_input", message: "Portal did not confirm this exact template operation." });
}

export const createReviewedTemplate = (scope: TemplateCreationScope, input: { name: string; items: TemplateItem[] }) =>
  templateCreation(scope, { kind: "create", ...input });
export const readTemplateCreation = (scope: TemplateCreationScope) => templateCreation(scope, { kind: "check" });
export const closeTemplateCreation = (scope: TemplateCreationScope) => templateCreation(scope, { kind: "close" });

/** The server only lets a template's name and items change. */
export const putTemplate = (id: string, body: { name: string; items: TemplateItem[] }) => req("PUT", `/templates/${enc(id)}`, body);
export const deleteTemplate = (id: string) => req("DELETE", `/templates/${enc(id)}`);
/** The reviewed endpoint is intentionally separate: older Portals must not silently ignore the precondition. */
async function reviewedTemplateRequest(account: string, method: "PUT" | "DELETE", id: string, expectedUpdatedAt: number, body?: { name: string; items: TemplateItem[] }) {
  const path = `/templates/${enc(id)}/reviewed`;
  try {
    return await req(method, method === "DELETE" ? path + qs({ expectedUpdatedAt }) : path,
      method === "PUT" ? { ...body, expectedUpdatedAt } : undefined, account);
  } catch (e) {
    const err = toPortalError(e);
    if (err.code === "not_found" && err.message === "No such endpoint.") {
      throw toPortalError({ code: "not_found", message: "This Portal does not support guarded template changes. Update Portal before saving or deleting this template." });
    }
    throw err;
  }
}
export const putReviewedTemplate = (account: string, id: string, stamp: number, body: { name: string; items: TemplateItem[] }) =>
  reviewedTemplateRequest(account, "PUT", id, stamp, body);
export const deleteReviewedTemplate = (account: string, id: string, stamp: number) =>
  reviewedTemplateRequest(account, "DELETE", id, stamp);
export async function effectiveTemplate(o: string, workspace?: string): Promise<EffectiveItem[]> {
  const r = await req("GET", `/orgs/${enc(o)}/templates/effective${qs({ workspace })}`);
  const envelope = r !== null && typeof r === "object" ? r as Record<string, unknown> : undefined;
  const rows = Array.isArray(r) ? r : ["apps", "installs", "packages", "items", "data", "results"]
    .map(key => envelope?.[key]).find(Array.isArray);
  const unconfirmed = () => new Error("Portal did not confirm the workspace app list.");
  if (!rows) throw unconfirmed();
  return rows.map((value: unknown) => {
    if (!value || typeof value !== "object") throw unconfirmed();
    const i = value as Record<string, unknown>;
    const packageId = i.packageId ?? i.id;
    if (typeof packageId !== "string" || !packageId.trim()) throw unconfirmed();
    return { packageId, version: typeof i.version === "string" ? i.version : undefined,
      required: !!i.required || i.availability === "required", name: typeof i.name === "string" ? i.name : undefined };
  });
}

export type PublishedOnboardingSource = { packageId: string; name?: string; source: "org" | "workspace" | "listing" };

/** Read only the published configuration source, not offer availability or installation. */
export async function publishedOnboardingSources(account: string, org: string, workspace: string): Promise<PublishedOnboardingSource[]> {
  const result = await readPortalReviewFresh<{ orgId?: unknown; workspaceId?: unknown; items?: unknown }>(
    account, `/orgs/${enc(org)}/templates/effective${qs({ workspace })}`,
  );
  const unconfirmed = () => new Error("Portal did not confirm the published workspace settings.");
  if (result?.orgId !== org || result.workspaceId !== workspace || !Array.isArray(result.items)) throw unconfirmed();
  const seen = new Set<string>();
  return result.items.map((value: unknown) => {
    if (!value || typeof value !== "object") throw unconfirmed();
    const { packageId, name, source, templateId } = value as Record<string, unknown>;
    if (typeof packageId !== "string" || !packageId || packageId.trim() !== packageId || seen.has(packageId) ||
        (source !== "org" && source !== "workspace" && source !== "listing") ||
        (source === "listing" ? templateId !== null : typeof templateId !== "string" || !templateId.trim())) throw unconfirmed();
    seen.add(packageId);
    const title = typeof name === "string" ? name.trim() : "";
    return { packageId, source, name: title && title !== packageId ? title : undefined };
  });
}

// ---------------------------------------------------------------- policies

export async function policies(o: string): Promise<PolicyRowDto[]> {
  const r: any = await req("GET", `/orgs/${enc(o)}/policies`);
  const out: PolicyRowDto[] = [];
  for (const e of asList<any>(r, "policies")) {
    if (e && "published" in e || e && "draft" in e) {
      // { area, published: Policy|null, draft: Policy|null }
      for (const p of [e.published, e.draft]) if (p) out.push({ ...p, area: p.area ?? e.area });
    } else if (e?.area) out.push(e);
  }
  return out;
}
/** The time of the version that was changed, for settings that are saved whole. In the address: an older Portal refuses or keeps an unknown key of these bodies. */
const seenVersion = (at?: number) => at === undefined ? "" : `?expectedUpdatedAt=${at}`;
export const saveDraftPolicy = (o: string, area: string, json: unknown, seen?: number) => req<{ policy?: { publishedAt?: number } }>("PUT", `/orgs/${enc(o)}/policies/${enc(area)}${seenVersion(seen)}`, { json });
export const publishPolicy = (o: string, area: string, note?: string, seen?: number) => req("POST", `/orgs/${enc(o)}/policies/${enc(area)}/publish${seenVersion(seen)}`, note ? { note } : {});
/** Impact preview of the Agent policy draft (Prompt 57): simulation only, nothing is dispatched. */
/** Reading, answering and deciding one task, for the answers in Home's "Needs you" (answerHere.ts). */
export const answersFor = (targetAccount: string) => answersApi((method, path, body) => req(method, path, body, targetAccount), normTask);
export const policyImpactFor = (targetAccount: string) => impactApi((method, path, body) => req(method, path, body, targetAccount));

// ---------------------------------------------------------------- agent requests, audit, devices

export async function agentRequests(o: string, status?: string): Promise<AgentRequest[]> {
  return asList<AgentRequest>(await req("GET", `/orgs/${enc(o)}/agent-requests${qs({ status })}`), "requests");
}
export async function readAgentRequest(targetAccount: string, id: string): Promise<(AgentRequest & { orgId?: string }) | undefined> {
  const result = await req<{ request?: AgentRequest & { orgId?: string } }>("GET", `/agent-requests/${enc(id)}`, undefined, targetAccount);
  return result?.request;
}
export const decideAgentRequest = (id: string, body: { decision: "allow" | "allow_task" | "deny"; note?: string }) => req("POST", `/agent-requests/${enc(id)}/decide`, body);

// Control room for shared Agent runs (Prompt 56). Pausing stops new dispatch only; it never undoes work already claimed, running or finished.
export interface ControlRun {
  taskId: string; title: string; team: { id: string; name: string } | null; assignee: string | null; parentId: string | null;
  state: string; step: string; outcome: "finished" | "failed" | "in_flight" | "unknown" | "waiting" | "not_started"; note: string;
  pendingDecision: { kind: string; text: string } | null; lastProgressAt: number; heldByDevice: boolean;
}
export interface ControlState { paused: boolean; revision: number; reason?: string; pausedBy?: { id: string; name: string } | null; pausedAt?: number | null; resumedBy?: { id: string; name: string } | null; resumedAt?: number | null }
export interface ControlOrder {
  id: string; title: string | null; team: { id: string; name: string } | null; rootVisible: boolean; paused: boolean; revision: number;
  control: ControlState; canIntervene: boolean; cannotInterveneBecause: string | null; runs: ControlRun[]; hiddenRuns: number;
  counts: Record<string, number>; limits: string;
}
export async function controlRoom(o: string): Promise<ControlOrder[]> {
  return asList<ControlOrder>(await req("GET", `/orgs/${enc(o)}/control-room`), "orders");
}
export async function taskControl(id: string): Promise<ControlOrder> {
  const r = await req<{ order: ControlOrder }>("GET", `/tasks/${enc(id)}/control`);
  return r.order;
}
export const pauseDispatch = (id: string, body: { revision: number; reason: string }) => req("POST", `/tasks/${enc(id)}/control/pause`, body);
export const resumeDispatch = (id: string, body: { revision: number; reviewed: boolean }) => req("POST", `/tasks/${enc(id)}/control/resume`, body);

/** The server clamps `limit` to 1–1000 (default 100); the Audit section asks for AUDIT_LIMIT. */
export const AUDIT_LIMIT = 300;
export const AUDIT_MAX = 1000;
export interface AuditFilter { actor?: string; action?: string; target?: string; since?: number; limit?: number }
/** `target` is filtered by newer portals; older ones ignore it (the Audit section filters the loaded rows too). */
export async function audit(o: string, f: AuditFilter = {}): Promise<AuditRow[]> {
  const limit = Math.min(AUDIT_MAX, Math.max(1, f.limit ?? 200));
  return asList<AuditRow>(await req("GET", `/orgs/${enc(o)}/audit${qs({ actor: f.actor, action: f.action, target: f.target, since: f.since, limit })}`), "events", "audit");
}
/** Rows the server-side export returns at most. */
export const AUDIT_EXPORT_MAX = 10_000;
/** Server-side CSV of the filtered audit log (`GET /orgs/{o}/audit.csv`); `null` from a portal without it. */
export async function auditCsvExport(o: string, f: AuditFilter = {}): Promise<string | null> {
  const limit = Math.min(AUDIT_EXPORT_MAX, Math.max(1, f.limit ?? AUDIT_EXPORT_MAX));
  const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/audit.csv${qs({ actor: f.actor, action: f.action, target: f.target, since: f.since, limit })}`));
  if (r === null) return null;
  if (typeof r === "string") return r;
  return typeof r?.csv === "string" ? r.csv : null;
}

export async function devices(o: string): Promise<Device[]> {
  return asList<any>(await req("GET", `/orgs/${enc(o)}/devices`), "devices").map((d) => ({ ...d, ownerName: d.ownerName ?? d.user?.name ?? d.userName }));
}
export const approveDevice = (o: string, id: string) => req("POST", `/orgs/${enc(o)}/devices/${enc(id)}/approve`);
export const revokeDevice = (o: string, id: string) => req("POST", `/orgs/${enc(o)}/devices/${enc(id)}/revoke`);

// ---------------------------------------------------------------- overview and operator

/** GET /orgs/{org}/overview: members {active,...}, invited, devices {total, byStatus}, pendingApprovals {total,...}, listings by status, activity [{day,count}]. */
export function normOverview(r: any): Overview {
  const m = r?.members, d = r?.devices, pa = r?.pendingApprovals;
  const act = Array.isArray(r?.activity) ? r.activity : [];
  return {
    members: num(typeof m === "object" ? m?.active : m),
    invited: num(r?.invited),
    devices: num(typeof d === "object" ? d?.total : d),
    devicesWaiting: num(d?.byStatus?.pending),
    approvals: num(typeof pa === "object" ? pa?.total : pa),
    listings: (r?.listings && typeof r.listings === "object" ? r.listings : {}) as Record<string, number>,
    activity: activityDays(act, Math.max(2, Math.ceil(act.length / 7))),
    raw: r,
  };
}
export const overview = async (o: string) => normOverview(await req("GET", `/orgs/${enc(o)}/overview`));
export const adminStats = () => req<Record<string, unknown>>("GET", "/admin/stats");
export type HealthStatus = "healthy" | "degraded" | "down" | "stale" | "unknown";
export interface HealthComponent { id: string; label: string; affectedWorkflow: string; status: HealthStatus; observedAt: number | null; ageMs: number | null; detail: string; nextCheck: string }
export interface RestoreReceipt {
  schemaVersion: 1;
  backupId: string;
  contentSha256: string;
  checkedAt: number;
  portalBinarySha256: string;
  outcome: "passed" | "failed";
  checks: string[];
}
export interface RestoreProof {
  status: "neverRehearsed" | "verified" | "failed" | "stale";
  currentBackupId: string | null;
  currentBackupContentSha256?: string | null;
  lastRehearsal: {
    backupId: string;
    checkedAt: number;
    outcome: "passed" | "failed";
    portalBinarySha256: string;
    checks: string[];
  } | null;
  freshWithinMs: number;
}
export interface HealthReport { generatedAt: number; freshWithinMs?: number; overall: "healthy" | "attention"; attention: string[]; components: HealthComponent[]; restoreProof?: RestoreProof }
export type SignUp = "open" | "invite";
/** A setting of the portal itself; `fixed` when it was given where the server is started and cannot be changed here. */
export interface PortalSettingsView { publicUrl: { value: string | null; fixed: boolean }; signUp: { value: SignUp; fixed: boolean } }
export interface PortalSettingsPatch { publicUrl?: string | null; signUp?: SignUp }
export const adminSettings = async (targetAccount?: string) => (await req<{ settings: PortalSettingsView }>("GET", "/admin/settings", undefined, targetAccount)).settings;
export const adminSaveSettings = async (targetAccount: string, patch: PortalSettingsPatch) => (await req<{ settings: PortalSettingsView }>("PATCH", "/admin/settings", patch, targetAccount)).settings;
export const adminHealthExport = (targetAccount?: string) => req<Record<string, unknown>>("GET", "/admin/health/export", undefined, targetAccount);
export const adminSetBackupPolicy = (backupMaxAgeHours: number) => req<{ backupMaxAgeHours: number }>("PUT", "/admin/health/policy", { backupMaxAgeHours });
export const adminHealth = (targetAccount?: string) => req<HealthReport>("GET", "/admin/health", undefined, targetAccount);
export const recordRestoreReceipt = (targetAccount: string, receipt: RestoreReceipt) =>
  req<{ changed: boolean }>("POST", "/admin/health/restore-proof", receipt, targetAccount);
type ServerOrganisation = { id: string; name: string; slug: string; members?: number; memberCount?: number; createdAt?: number };

export async function adminOrgs(targetAccount: string): Promise<ServerOrganisation[]> {
  const response = await readPortalReviewFresh<{ orgs?: unknown }>(targetAccount, "/admin/orgs");
  const rows = response?.orgs;
  if (!Array.isArray(rows) || !rows.every((row): row is ServerOrganisation => !!row &&
    typeof row.id === "string" && !!row.id && typeof row.name === "string" && !!row.name &&
    typeof row.slug === "string" && !!row.slug &&
    [row.members, row.memberCount].every(value => value === undefined || Number.isSafeInteger(value) && value >= 0) &&
    (row.createdAt === undefined || Number.isSafeInteger(row.createdAt)))) {
    throw new Error("Portal did not return an organisation list.");
  }
  return rows;
}

export { bare };

// ---------------------------------------------------------------- app settings

/** The items discussed in a workspace or project, as Mini's shell keeps them (docs/design/collaboration-framework.md, "Discussions"). Teammates write them: itemDiscussions.ts checks each. */
export const discussedItems = (targetAccount: string, o: string, scope: { kind: "workspace" | "project"; id: string }) =>
  mini.portal.request<unknown>(targetAccount, "GET", `/orgs/${enc(o)}/collab/${scope.kind}/${enc(scope.id)}/core/items`);

/** The items a workspace or project keeps on its team shelf, from the shell too, and checked the same way. */
export const shelvedItems = (targetAccount: string, o: string, scope: { kind: "workspace" | "project"; id: string }) =>
  mini.portal.request<unknown>(targetAccount, "GET", `/orgs/${enc(o)}/collab/${scope.kind}/${enc(scope.id)}/core/shelf`);

/** What people did to the items of a workspace or project, from the shell too: projectChanges.ts checks each. */
export const changedInScope = (targetAccount: string, o: string, scope: { kind: "workspace" | "project"; id: string }) =>
  mini.portal.request<unknown>(targetAccount, "GET", `/orgs/${enc(o)}/collab/${scope.kind}/${enc(scope.id)}/core/activity`);

/** A room that an app's team keeps in a workspace or project. Teammates write what is in it: whoever reads it checks each entry. */
export const roomInScope = (targetAccount: string, o: string, scope: { kind: "workspace" | "project"; id: string }, app: string, room: string) =>
  mini.portal.request<unknown>(targetAccount, "GET", `/orgs/${enc(o)}/collab/${scope.kind}/${enc(scope.id)}/${enc(app)}/${enc(room)}`);

/** One page of the organisation's feed of changes after `since`: only what the caller may see, and only what this Portal still holds. */
export const changeFeed = (targetAccount: string, o: string, since: number, limit: number) =>
  mini.portal.request<FeedPage>(targetAccount, "GET", `/orgs/${enc(o)}/events?since=${since}&limit=${limit}`);

export interface BoardTask extends OrgTask { notes: string; milestoneId: string | null }
/** A project's board (`GET /projects/{p}/board`): its tasks in the board's order, and the names of its columns where the project has its own. */
export async function projectBoard(p: string): Promise<{ tasks: BoardTask[]; ownColumns: string[] }> {
  const r: any = await req("GET", `/projects/${enc(p)}/board`), board = r?.board;
  return {
    tasks: asList<any>(r, "tasks").map((t) => ({ ...normTask(t), notes: typeof t?.notes === "string" ? t.notes : "", milestoneId: typeof t?.milestoneId === "string" && t.milestoneId ? t.milestoneId : null })),
    ownColumns: board?.sources?.columns === "project" && Array.isArray(board.columns) ? board.columns.map((c: any) => (typeof c?.name === "string" ? c.name : "")) : [],
  };
}
/** Gives a project's board columns of its own (`PUT /projects/{p}/board`). Names alone: each becomes a new column. */
export const putProjectColumns = (p: string, names: readonly string[]) => req("PUT", `/projects/${enc(p)}/board`, { columns: names.map((name) => ({ name })) });

export const orgApps = async (o: string) => asList<AppWithSettings>(await req("GET", `/orgs/${enc(o)}/apps`), "apps");
/** Effective settings of an app at an organisation, a workspace (`workspace`) or a project (`project`). */
export const appConfig = (o: string, appId: string, scope: { workspace?: string; project?: string } = {}) =>
  req<AppConfig>("GET", `/orgs/${enc(o)}/apps/${enc(appId)}/config${qs({ workspace: scope.workspace, project: scope.project })}`);
/** Sets keys at one level; a `null` value clears the key there so it is inherited again. `base`: what was shown for them (`newerValues`). */
export const putAppConfig = (level: ConfigLevel, id: string, appId: string, values: Record<string, unknown>, base?: Record<string, unknown>) =>
  req<AppConfig>("PUT", `${level === "org" ? "/orgs" : level === "workspace" ? "/workspaces" : "/projects"}/${enc(id)}/apps/${enc(appId)}/config`, { values, ...(base ? { base } : {}) });

export const boardTemplates = async (o: string) => asList<BoardTemplate>(await req("GET", `/orgs/${enc(o)}/board-templates`), "templates");
export const applyBoardTemplate = (o: string, templateId: string, body: { level: ConfigLevel; workspaceId?: string; projectId?: string; moveTasks?: boolean; resetBelow?: boolean; dryRun?: boolean }) =>
  req<any>("POST", `/orgs/${enc(o)}/board-templates/${enc(templateId)}/apply`, body);

// ---------------------------------------------------------------- collaboration: tasks, snapshots, skills, published policy

/** Tasks across every board the caller can read (`GET /orgs/{o}/tasks`). */
export async function orgTasks(o: string, f: { assignee?: string; column?: string; label?: string; q?: string } = {}): Promise<OrgTask[]> {
  return asList(await req("GET", `/orgs/${enc(o)}/tasks${qs(f)}`), "tasks").map(normTask);
}
export function normTask(r: any): OrgTask {
  const ws = r?.scope?.workspace, pr = r?.scope?.project;
  return {
    ...r,
    id: String(r?.id ?? ""),
    title: String(r?.title ?? ""),
    workspaceId: String(r?.workspaceId ?? ws?.id ?? ""),
    projectId: r?.projectId ?? pr?.id ?? null,
    done: !!r?.done,
    labels: Array.isArray(r?.labels) ? r.labels : [],
    due: typeof r?.due === "string" && r.due ? r.due : null,
    assignee: parseAddress(r?.assignee),
    assigneeLabel: typeof r?.assigneeLabel === "string" && r.assigneeLabel ? r.assigneeLabel : null,
  };
}

/** The portfolios this person leads or may view (`GET /orgs/{org}/portfolios`): id, name and role, nothing more. */
export const portfolios = async (o: string) => asList<LinkListing>(await req("GET", `/orgs/${enc(o)}/portfolios`), "portfolios");
/** One portfolio as the caller may see it: the lead's full view or the limited viewer's. */
export const portfolio = (id: string) => req<LinkData>("GET", `/portfolios/${enc(id)}`);

/** Project Home starts only from this account's current authorized directory. */
export async function readProjectLinkPortfolios(account: string, org: string, signal: AbortSignal): Promise<string[]> {
  const received = await readPortalReviewFresh<{ portfolios?: LinkListing[] }>(account, `/orgs/${enc(org)}/portfolios`, signal);
  const rows = received?.portfolios;
  if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string" || !row.id.trim())) {
    throw new Error("Portal did not confirm the portfolio list.");
  }
  return [...new Set(rows.map(row => row.id))];
}

export async function readProjectLinkPortfolio(account: string, id: string, signal: AbortSignal): Promise<LinkData> {
  const data = await readPortalReviewFresh<LinkData>(account, `/portfolios/${enc(id)}`, signal);
  if (data?.portfolio?.id !== id || !Array.isArray(data.projects) || !Array.isArray(data.items) || !Array.isArray(data.dependencies)) {
    throw new Error("Portal did not confirm this portfolio.");
  }
  return data;
}

export async function snapshots(o: string, f: { kind?: string; workspace?: string; project?: string; mine?: boolean; limit?: number; before?: number } = {}): Promise<SnapshotMeta[]> {
  return asList<unknown>(await req("GET", `/orgs/${enc(o)}/snapshots${qs({ kind: f.kind, workspace: f.workspace, project: f.project, mine: f.mine ? 1 : undefined, limit: f.limit, before: f.before })}`), "snapshots").map(snapshotMetaOf);
}
/** `GET /snapshots/{id}` answers `{ snapshot, content, readOnly }`: the body is the `content`. */
type SnapshotResponse = { snapshot?: { packetLineage?: unknown; packetCorrectionVersion?: number }; content?: unknown; body?: unknown; packetLineage?: unknown; packetCorrectionVersion?: number };
const asSnapshot = (r?: SnapshotResponse): Snapshot => {
  const meta = r?.snapshot ?? r;
  return { ...snapshotMetaOf(meta), body: r?.content ?? r?.body, packetLineage: packetLineageOf(meta?.packetLineage), packetCorrectionVersion: meta?.packetCorrectionVersion };
};
export const snapshot = async (id: string, targetAccount?: string): Promise<Snapshot> =>
  asSnapshot(await req<SnapshotResponse>("GET", `/snapshots/${enc(id)}`, undefined, targetAccount));
export const freshSnapshot = async (id: string, targetAccount: string, signal?: AbortSignal): Promise<Snapshot> => {
  const result = asSnapshot(await readPortalReviewFresh<SnapshotResponse>(targetAccount, `/snapshots/${enc(id)}`, signal));
  if (result.id !== id || result.body === undefined) throw new Error("Portal did not confirm the shared snapshot.");
  return result;
};
export const packetHistory = async (targetAccount: string, project: string, packet: string, before?: number) =>
  packetHistoryOf(await req("GET", `/projects/${enc(bare(project))}/research-packets/${enc(packet)}${qs({ before })}`, undefined, targetAccount), packet, before);
export type PacketCorrectionScope = { projectId: string; packetId: string; revision: number; snapshotId: string };
export type PacketCorrectionAction = "acknowledged" | "declined";
export type PacketCorrectionResponse = { action: PacketCorrectionAction; recordedAt: number };
export type PacketCorrection = PacketCorrectionScope & {
  id: string; authorId: string; requesterId: string; note: string; createdAt: number;
  response?: PacketCorrectionResponse;
};
export type PacketCorrectionList = PacketCorrectionScope & {
  current: boolean; canRequest: boolean; canRespond?: boolean; canFollowUp?: boolean; followUpAttemptsVersion?: number; truncated: boolean; corrections: PacketCorrection[];
};
export type PacketCorrectionReceipt = { requestId: string; correction: PacketCorrection; current?: boolean; repeated?: boolean };
export type PacketCorrectionResponseView = { correction: PacketCorrection; response: PacketCorrectionResponse | null; repeated?: boolean };
export type PacketCorrectionFollowUp = { targetRevision: number; targetSnapshotId: string; recordedAt: number };
export type PacketCorrectionFollowUpView = PacketCorrectionScope & { correctionId: string; followUp: PacketCorrectionFollowUp | null };
export type PacketFollowUpAttemptView = PacketCorrectionFollowUpView & {attempt: {
  id:string; state:"unknown" | "closed" | "recorded"; targetRevision:number; targetSnapshotId:string; closedAt:number | null;
}};
const correctionPacketPath = (s: PacketCorrectionScope) => `/projects/${enc(bare(s.projectId))}/research-packets/${enc(s.packetId)}`;
export const packetCorrections = {
  recordFollowUp: (account: string, scope: PacketCorrectionScope, id: string, target: Pick<PacketCorrectionFollowUp,"targetRevision" | "targetSnapshotId">, attemptId?:string) => req<PacketCorrectionFollowUpView>(
    "POST", `${correctionPacketPath(scope)}/corrections/${enc(id)}/follow-up`, {
      revision:scope.revision,snapshotId:scope.snapshotId,targetRevision:target.targetRevision,targetSnapshotId:target.targetSnapshotId,attemptId,
    }, account),
  followUpAttempt: (account: string, scope: PacketCorrectionScope, id: string, attemptId: string,
    target: Pick<PacketCorrectionFollowUp,"targetRevision" | "targetSnapshotId">, close: boolean) => {
    const path = `${correctionPacketPath(scope)}/corrections/${enc(id)}/follow-up/attempts/${enc(attemptId)}`;
    const binding = {revision:scope.revision,snapshotId:scope.snapshotId,targetRevision:target.targetRevision,targetSnapshotId:target.targetSnapshotId};
    return req<PacketFollowUpAttemptView>(close ? "POST" : "GET", close ? path : `${path}${qs(binding)}`, close ? binding : undefined, account);
  },
  followUp: (account: string, scope: PacketCorrectionScope, id: string) => req<PacketCorrectionFollowUpView>(
    "GET", `${correctionPacketPath(scope)}/corrections/${enc(id)}/follow-up${qs({revision:scope.revision,snapshotId:scope.snapshotId})}`, undefined, account),
  list: (account: string, scope: PacketCorrectionScope) => req<PacketCorrectionList>(
    "GET", `${correctionPacketPath(scope)}/corrections${qs({ revision:scope.revision,snapshotId:scope.snapshotId })}`, undefined, account),
  send: (account: string, scope: PacketCorrectionScope, requestId: string, note: string) => req<PacketCorrectionReceipt>(
    "POST", `${correctionPacketPath(scope)}/corrections`, { requestId,revision:scope.revision,snapshotId:scope.snapshotId,note }, account),
  receipt: (account: string, scope: PacketCorrectionScope, requestId: string) => req<PacketCorrectionReceipt>(
    "GET", `${correctionPacketPath(scope)}/correction-requests/${enc(requestId)}`, undefined, account),
  respond: (account: string, scope: PacketCorrectionScope, id: string, action: PacketCorrectionAction) => req<PacketCorrectionResponseView>(
    "POST", `${correctionPacketPath(scope)}/corrections/${enc(id)}/response`, { revision:scope.revision,snapshotId:scope.snapshotId,action }, account),
  response: (account: string, scope: PacketCorrectionScope, id: string) => req<PacketCorrectionResponseView>(
    "GET", `${correctionPacketPath(scope)}/corrections/${enc(id)}/response${qs({revision:scope.revision,snapshotId:scope.snapshotId})}`, undefined, account),
};
/**
 * Teammates' reviews of one research packet. A review is its own `note` snapshot in the packet's project (the Browser
 * writes it), so reading them is the ordinary snapshot list the caller is already allowed to see: nobody gets to see a
 * review of a packet they cannot open. At most 50 notes are read, newest first.
 */
export interface PacketReviewWindow { entries: Map<number, ReviewView[]>; coverage: "partial" | "unconfirmed" }
export async function packetReviews(targetAccount: string, org: string, projectId: string, packetId: string, signal: AbortSignal): Promise<PacketReviewWindow> {
  const max = 50;
  const path = `/orgs/${enc(org)}/snapshots${qs({ kind: "note", project: projectId, limit: max })}`;
  const result = await readPortalReviewFresh<{ snapshots?: unknown[] }>(targetAccount, path, signal);
  if (!Array.isArray(result?.snapshots) || signal.aborted) throw new Error("Portal did not confirm the review list.");
  const matchingScope = (m: SnapshotMeta) => m.kind === "note" && !!m.orgId && bare(m.orgId) === org &&
    !!m.projectId && bare(m.projectId) === projectId;
  const metas = result.snapshots.map(snapshotMetaOf).filter(m => matchingScope(m) && !!m.id && !!m.authorId);
  const bounded = [...new Map(metas.map(m => [m.id, m])).values()].slice(0, max);
  const bodies = await Promise.all(bounded.map(async (m) => {
    try {
      const note = await freshSnapshot(m.id, targetAccount, signal);
      if (!matchingScope(note) || note.authorId !== m.authorId || note.body == null) return null;
      return { id: m.id, authorId: note.authorId, authorName: note.authorName ?? m.authorName, createdAt: m.createdAt, body: note.body };
    } catch { return null; }
  }));
  const observed = bodies.filter((body): body is NonNullable<typeof body> => !!body);
  return {
    entries: reviewsByEntry(packetId, observed),
    // The existing snapshot list supplies no attestation that all authorized review notes were examined.
    coverage: bounded.length >= max || observed.length < bounded.length ? "partial" : "unconfirmed",
  };
}
/** Search this project (Prompt 24): its shared task titles, published notes and research packets only. `404` without access. */
export const projectSearch = async (p: string, q: string, signal?: AbortSignal): Promise<ProjectSearch> => {
  const path = `/projects/${enc(bare(p))}/search${qs({ q: cleanQuery(q) })}`;
  return normSearch(signal ? await readPortalReviewFresh(account, path, signal) : await req("GET", path), p);
};
/** One task through the normal checks (`GET /tasks/{id}`). */
export const task = async (id: string): Promise<OrgTask> => { const r: any = await req("GET", `/tasks/${enc(id)}`); return normTask({ ...(r?.task ?? r), ...r?.standing }); };
/** A new task on a workspace's or a project's board, through the board's own checks. `assignee` is an address of this portal. */
export const createTask = async (at: { workspace: string; project?: string }, t: { title: string; notes?: string; due?: string; assignee?: string; labels?: string[]; milestoneId?: string }): Promise<OrgTask> => {
  const r: any = await req("POST", at.project ? `/projects/${enc(at.project)}/tasks` : `/workspaces/${enc(at.workspace)}/tasks`, t);
  return normTask(r?.task ?? r);
};
export const deleteSnapshot = (org: string, id: string, targetAccount: string) =>
  req("DELETE", `/orgs/${enc(org)}/snapshots/${enc(id)}`, undefined, targetAccount);
/** `POST /orgs/{o}/snapshots/{id}/pin`: pin a project-scoped snapshot to its project's home, or unpin it (Prompt 21). */
export const pinSnapshot = async (o: string, id: string, pinned: boolean, project: string) => {
  const r = await req<{ snapshot?: SnapshotMeta; changed?: boolean }>("POST", `/orgs/${enc(o)}/snapshots/${enc(id)}/pin`, { pinned });
  const snapshot = r?.snapshot;
  if (!snapshot || snapshot.id !== id || !project || bare(snapshot.projectId) !== bare(project) ||
      typeof r.changed !== "boolean" ||
      (pinned ? !Number.isSafeInteger(snapshot.pinnedAt) || (snapshot.pinnedAt ?? 0) <= 0 : snapshot.pinnedAt !== null)) {
    throw toPortalError({ code: "pin_unconfirmed", message: "Portal did not confirm the pin change. Check the latest pinned evidence." });
  }
  return { snapshot, changed: r.changed };
};

export const skills = async (o: string) => asList<Skill>(await req("GET", `/orgs/${enc(o)}/skills`), "skills");
/** The base path of a scope's skills: org, workspace or project (owner decision 4). */
export const skillBase = (o: string, scope: SkillScope) => scope.kind === "org" ? `/orgs/${enc(o)}/skills` : scope.kind === "workspace" ? `/workspaces/${enc(scope.id)}/skills` : `/projects/${enc(scope.id)}/skills`;
/** Skills published for one scope; `null` from a portal that has only organisation skills. */
export async function scopedSkills(o: string, scope: SkillScope): Promise<Skill[] | null> {
  if (scope.kind === "org") return (await skills(o)).map((k) => ({ ...k, scope }));
  const r = await orMissing(req("GET", skillBase(o, scope)));
  return r === null ? null : asList<Skill>(r, "skills").map((k) => ({ ...k, scope: (k.scope as SkillScope | undefined) ?? scope }));
}
export const scopedSkill = async (o: string, scope: SkillScope, name: string, version?: number) => { const r: any = await req("GET", `${skillBase(o, scope)}/${enc(name)}${qs({ version })}`); return { ...(r?.skill ?? r), scope } as Skill; };
export const scopedSkillVersions = async (o: string, scope: SkillScope, name: string) => asList<SkillVersion>(await req("GET", `${skillBase(o, scope)}/${enc(name)}/versions`), "versions");
export const publishScopedSkill = async (o: string, scope: SkillScope, body: { name: string; description?: string; body: string }) => { const r: any = await req("POST", skillBase(o, scope), body); return { ...(r?.skill ?? r), scope } as Skill; };
export const retractScopedSkill = (o: string, scope: SkillScope, name: string) => req("DELETE", `${skillBase(o, scope)}/${enc(name)}`);
export const skill = async (o: string, name: string, version?: number) => { const r: any = await req("GET", `/orgs/${enc(o)}/skills/${enc(name)}${qs({ version })}`); return (r?.skill ?? r) as Skill; };
export const skillVersions = async (o: string, name: string) => asList<SkillVersion>(await req("GET", `/orgs/${enc(o)}/skills/${enc(name)}/versions`), "versions");
/** Publishing an unchanged skill returns the current version and writes nothing. */
export const publishSkill = async (o: string, body: { name: string; description?: string; body: string }) => { const r: any = await req("POST", `/orgs/${enc(o)}/skills`, body); return (r?.skill ?? r) as Skill; };
export const retractSkill = (o: string, name: string) => req("DELETE", `/orgs/${enc(o)}/skills/${enc(name)}`);

/** Published policy, any member (`GET /orgs/{o}/policy`). */
export async function effectivePolicy(o: string): Promise<EffectivePolicy> {
  const r: any = await req("GET", `/orgs/${enc(o)}/policy`);
  return { orgId: r?.orgId, policies: r?.policies && typeof r.policies === "object" ? r.policies : {} };
}

// ---------------------------------------------------------------- governance: single sign-on, SIEM webhooks, access reviews
// Newer portals only: each read returns `null` from a portal without the route, so the section can say so.

export function normSso(r: any): SsoConfig {
  const c = r?.sso ?? r ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    enabled: !!c.enabled, issuer: s(c.issuer), authorizationEndpoint: s(c.authorizationEndpoint), tokenEndpoint: s(c.tokenEndpoint), clientId: s(c.clientId),
    clientSecretSet: !!(c.clientSecretSet ?? c.hasClientSecret), defaultRole: s(c.defaultRole) || "member", jitProvisioning: c.jitProvisioning !== false, updatedAt: c.updatedAt ?? null,
    redirectUri: s(c.redirectUri ?? r?.redirectUri) || null,
  };
}
export const sso = async (o: string): Promise<SsoConfig | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/sso`)); return r === null ? null : normSso(r); };
type SsoForm = Omit<SsoConfig, "clientSecretSet" | "updatedAt" | "redirectUri">;
/** `clientSecret` is sent only when the admin typed a new one; leaving it out keeps the saved secret. `base`: what the form was made from (`newerValues`). */
export const putSso = (o: string, body: SsoForm & { clientSecret?: string }, base?: SsoForm & { updatedAt: number | null }) => req<any>("PUT", `/orgs/${enc(o)}/sso`, { ...body, ...(base ? { base } : {}) }).then(normSso);

export const webhooks = async (o: string): Promise<Webhook[] | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/webhooks`)); return r === null ? null : asList<Webhook>(r, "webhooks"); };
export const createWebhook = (o: string, body: { url: string; description?: string }) => req<any>("POST", `/orgs/${enc(o)}/webhooks`, body).then((r): WebhookCreated => ({ webhook: r?.webhook ?? r, secret: typeof r?.secret === "string" ? r.secret : undefined }));
export const deleteWebhook = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/webhooks/${enc(id)}`);
/** Sends one signed test event; resolves with whether the receiver answered 2xx. */
export const testWebhook = (o: string, id: string) => req<any>("POST", `/orgs/${enc(o)}/webhooks/${enc(id)}/test`).then((r) => {
  const d = r?.delivery ?? r ?? {};
  const status = typeof d.status === "number" ? d.status : undefined;
  // A portal that queues the event for its delivery worker answers `queued` with a "pending" delivery: not yet arrived.
  const queued = r?.queued === true || d.status === "pending";
  return { ok: d.ok ?? (status !== undefined ? status >= 200 && status < 300 : true), queued, status, error: typeof d.error === "string" ? d.error : undefined };
});
/** The newest deliveries of one webhook (PTL-40), or `null` from a portal without the delivery log. */
export const webhookDeliveries = async (o: string, id: string, limit = 20): Promise<WebhookDelivery[] | null> => {
  const r = await orMissing(req("GET", `/orgs/${enc(o)}/webhooks/${enc(id)}/deliveries?limit=${limit}`));
  return r === null ? null : asList<unknown>(r, "deliveries").map(normDelivery);
};

export function normReviewItem(r: any): AccessReviewItem {
  const u = r?.user ?? {};
  const d = r?.decision;
  return {
    userId: String(r?.userId ?? u.id ?? ""), name: String(r?.name ?? u.name ?? r?.email ?? u.email ?? ""), email: String(r?.email ?? u.email ?? ""),
    role: String(r?.role ?? "member"), decision: d === "keep" || d === "remove" ? d : null, note: r?.note ?? null, decidedBy: r?.decidedBy ?? null, decidedAt: r?.decidedAt ?? null,
  };
}
export function normReview(r: any): AccessReview {
  const v = r?.review ?? r ?? {};
  const items = Array.isArray(r?.items) ? r.items : Array.isArray(v.items) ? v.items : undefined;
  return { ...v, id: String(v.id ?? ""), scopeKind: v.scopeKind ?? v.scope?.kind ?? "org", scopeId: v.scopeId ?? v.scope?.id ?? null, status: v.status === "closed" ? "closed" : "open", createdAt: num(v.createdAt), items: items?.map(normReviewItem) };
}
export const accessReviews = async (o: string): Promise<AccessReview[] | null> => { const r = await orMissing(req("GET", `/orgs/${enc(o)}/access-reviews`)); return r === null ? null : asList(r, "reviews").map(normReview); };
export const startAccessReview = (o: string, body: { scopeKind: "org" | "workspace"; scopeId?: string; title?: string; dueAt?: number }) => req<any>("POST", `/orgs/${enc(o)}/access-reviews`, body).then(normReview);
export const accessReview = (id: string) => req<any>("GET", `/access-reviews/${enc(id)}`).then(normReview);
export const decideAccessReview = (id: string, user: string, body: { decision: ReviewDecision; note: string }) => req<any>("POST", `/access-reviews/${enc(id)}/items/${enc(user)}/decide`, body);
export const closeAccessReview = (id: string) => req<any>("POST", `/access-reviews/${enc(id)}/close`).then(normReview);

// ---------------------------------------------------------------- project access: who can use a project, and what a change would do

export const projectAccess = (p: string) => req<ProjectAccess>("GET", `/projects/${enc(p)}/access`);
/** Read-only: what the change would take away, keep and leave behind. */
export const previewProjectAccess = (p: string, change: AccessChange) => req<AccessPreview>("POST", `/projects/${enc(p)}/access/preview`, change);
/** Carries out the change the preview described; `409 stale_preview` when the membership moved since (see `isStalePreview`). */
export const applyProjectAccess = (p: string, change: AccessChange, fingerprint: string) => req<AccessApplied>("POST", `/projects/${enc(p)}/access/apply`, { change, fingerprint });
/** Projects and workspaces the signed-in person lost and still cannot see; none from a portal without the route. */
export const accessNotices = async (): Promise<AccessNotice[]> => asList<AccessNotice>(await orMissing(req("GET", "/me/access-notices")), "notices");
/** Put a notice away for this person; it stays away after a reload (`POST /me/access-notices/{id}/dismiss`). */
export const dismissAccessNotice = async (id: string): Promise<void> => { await req("POST", `/me/access-notices/${enc(id)}/dismiss`, {}); };
const noticeBase = (n: Pick<AccessNotice, "scopeKind" | "scopeId">): string => `/${n.scopeKind === "project" ? "projects" : "workspaces"}/${enc(n.scopeId)}/access-requests`;
/** Ask to be let back into the project or workspace a notice is about. Asking again while one is pending answers with it. */
export const requestNoticeAccess = async (n: Pick<AccessNotice, "scopeKind" | "scopeId">): Promise<{ id: string }> => {
  const r = await req<{ request?: { id?: string } }>("POST", noticeBase(n), {});
  return { id: String(r?.request?.id ?? "") };
};
/** Take back one's own pending request to be let back in. */
export const withdrawNoticeAccess = async (n: Pick<AccessNotice, "scopeKind" | "scopeId">, request: string): Promise<void> => {
  await req("POST", `${noticeBase(n)}/${enc(request)}/withdraw`, {});
};
/** One pending request to be let back into a project the viewer manages (`toDecide` of `GET /orgs/{org}/project-access-requests`). */
export interface ProjectAccessToDecide { id: string; projectId: string; projectName: string; requester: string; requesterId: string; createdAt: number | null }
export function normProjectAccessToDecide(raw: unknown): ProjectAccessToDecide[] {
  const list = Array.isArray((raw as any)?.toDecide) ? (raw as any).toDecide as any[] : [];
  return list.filter((r) => typeof r?.id === "string" && r.id && typeof r?.projectId === "string").map((r) => ({
    id: r.id, projectId: r.projectId, projectName: typeof r.projectName === "string" && r.projectName ? r.projectName : "a project",
    requester: String(r.requester?.name || r.requester?.email || "Someone"), requesterId: String(r.requester?.userId ?? ""),
    createdAt: typeof r.createdAt === "number" ? r.createdAt : null,
  }));
}
/** Pending project access requests the viewer can decide; none from a portal without the route. */
export async function projectAccessToDecide(o: string, targetAccount: string): Promise<ProjectAccessToDecide[]> {
  const response = await readPortalReviewFresh<{ toDecide?: unknown[] }>(targetAccount, `/orgs/${enc(o)}/project-access-requests`);
  const rows = normProjectAccessToDecide(response);
  if (!Array.isArray(response?.toDecide) || rows.length !== response.toDecide.length || rows.some(row => !row.projectId || !row.requesterId)) {
    throw new Error("Portal did not confirm the project access queue.");
  }
  return rows;
}
/** Approve (adds them back as a member) or deny one request; the portal keeps no reason for either. */
export const decideProjectAccess = async (project: string, id: string, decision: "approve" | "deny"): Promise<void> => {
  await req("POST", `/projects/${enc(project)}/access-requests/${enc(id)}/decision`, { decision });
};

// ---------------------------------------------------------------- org model gateway, team bots, org access

const n0 = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const nOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function normGatewayCapacity(value: any): GatewayCapacity | undefined {
  const whole = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
  if (!value || ![value.bookedMicros, value.pendingMicros, value.jointReservedMicros, value.jointSettledMicros, value.committedMicros].every(whole) ||
      (value.limitMicros !== null && !whole(value.limitMicros)) || (value.availableMicros !== null && !whole(value.availableMicros)) ||
      typeof value.limitedByOrganization !== "boolean") return undefined;
  const { bookedMicros, pendingMicros, jointReservedMicros, jointSettledMicros, committedMicros, limitMicros, availableMicros, limitedByOrganization } = value;
  if (bookedMicros + pendingMicros + jointReservedMicros + jointSettledMicros !== committedMicros) return undefined;
  const bookedEstimatedMicros = value.bookedEstimatedMicros, unconfirmedMicros = value.unconfirmedMicros;
  return { bookedMicros, pendingMicros, jointReservedMicros, jointSettledMicros, committedMicros, limitMicros, availableMicros, limitedByOrganization,
    ...(whole(bookedEstimatedMicros) && bookedEstimatedMicros <= bookedMicros ? { bookedEstimatedMicros } : {}),
    ...(whole(unconfirmedMicros) && unconfirmedMicros <= pendingMicros ? { unconfirmedMicros } : {}) };
}

/** `GET|PUT /orgs/{o}/gateway`: fills in what an older portal leaves out. */
export function normGateway(r: any): GatewayView {
  const g = r?.gateway ?? {}, u = r?.usage ?? {};
  const organization = normGatewayCapacity(u.budgetCapacity?.organization);
  const workspaces = (Array.isArray(u.budgetCapacity?.workspaces) ? u.budgetCapacity.workspaces : []).flatMap((row: any) => {
    const capacity = normGatewayCapacity(row?.capacity);
    return capacity && typeof row.workspaceId === "string" && row.workspaceId ? [{ workspaceId: row.workspaceId, capacity }] : [];
  });
  return {
    canManage: !!r?.canManage,
    supportsConditionalSave: r?.supportsConditionalSave === true &&
      (g.updatedAt === null || (Number.isSafeInteger(g.updatedAt) && g.updatedAt >= 0)),
    gateway: {
      enabled: !!g.enabled, defaultModel: g.defaultModel ?? null, allowedModels: Array.isArray(g.allowedModels) ? g.allowedModels : [],
      monthlyBudgetMicros: n0(g.monthlyBudgetMicros), perMemberDailyMicros: n0(g.perMemberDailyMicros),
      workspaceBudgetsMicros: g.workspaceBudgetsMicros && typeof g.workspaceBudgetsMicros === "object" ? g.workspaceBudgetsMicros : {},
      providers: Array.isArray(g.providers) ? g.providers : [], updatedAt: g.updatedAt ?? null, updatedBy: g.updatedBy ?? null,
    },
    usage: {
      month: String(u.month ?? ""), spentMicros: n0(u.spentMicros), remainingMicros: nOrNull(u.remainingMicros),
      inputTokens: n0(u.inputTokens), outputTokens: n0(u.outputTokens), requests: n0(u.requests),
      myTodayMicros: n0(u.myTodayMicros), myTodayRemainingMicros: nOrNull(u.myTodayRemainingMicros),
      byWorkspace: Array.isArray(u.byWorkspace) ? u.byWorkspace : [],
      ...(organization ? { budgetCapacity: { organization, workspaces } } : {}),
    },
  };
}
export const gateway = async (o: string, targetAccount?: string) => normGateway(await req("GET", `/orgs/${enc(o)}/gateway`, undefined, targetAccount));
export const putGateway = async (o: string, body: Record<string, unknown>, targetAccount?: string) => normGateway(await req("PUT", `/orgs/${enc(o)}/gateway`, body, targetAccount));

export function normGatewayRequest(r: any): GatewayRequest {
  return {
    id: String(r?.id ?? ""), at: n0(r?.at), updatedAt: n0(r?.updatedAt), state: String(r?.state ?? ""), reason: r?.reason ?? null, scope: r?.scope ?? null,
    model: String(r?.model ?? ""), providerKind: String(r?.providerKind ?? ""), workspaceId: r?.workspaceId ?? null, workspaceName: r?.workspaceName ?? null,
    runId: r?.runId ?? null, clientRequestId: r?.clientRequestId ?? null, inputTokens: n0(r?.inputTokens), outputTokens: n0(r?.outputTokens),
    costMicros: n0(r?.costMicros), heldMicros: n0(r?.heldMicros), estimated: !!r?.estimated, nextStep: r?.nextStep ?? null, user: r?.user ?? null,
  };
}
/** `GET /orgs/{o}/gateway/requests`: a member gets their own decisions; an admin gets everyone's plus who spent what. `null` on an older portal. */
export async function gatewayRequests(o: string, q: { user?: string; workspace?: string; run?: string } = {}, targetAccount?: string): Promise<GatewayRequestLog | null> {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString();
  const r: any = await orMissing(req("GET", `/orgs/${enc(o)}/gateway/requests${qs ? `?${qs}` : ""}`, undefined, targetAccount));
  if (r === null) return null;
  return {
    requests: asList(r, "requests").map(normGatewayRequest), canSeeEveryone: !!r?.canSeeEveryone, month: String(r?.month ?? ""),
    byMember: Array.isArray(r?.byMember) ? r.byMember.map((m: any) => ({ user: m?.user ?? null, spentMicros: n0(m?.spentMicros), inputTokens: n0(m?.inputTokens), outputTokens: n0(m?.outputTokens), requests: n0(m?.requests) })) : [],
  };
}
export async function gatewayUsageHoldReview(accountId: string, o: string, requestId: string) {
  const r: any = await req("GET", `/orgs/${enc(o)}/gateway/requests/${enc(requestId)}/usage-review`, undefined, accountId);
  if (r?.requestId !== requestId || r?.usageStatus !== "unconfirmed" || !Number.isSafeInteger(r.heldMicros) || r.heldMicros < 0 ||
      (r.workspaceId !== null && typeof r.workspaceId !== "string")) throw new Error("Portal did not return the selected hold.");
  return { requestId, heldMicros: r.heldMicros as number, workspaceId: r.workspaceId as string | null,
    updatedAt: Number.isSafeInteger(r.updatedAt) && r.updatedAt >= 0 ? r.updatedAt as number : undefined,
    supportsNoChargeRelease: r.supportsNoChargeRelease === true,
    supportsPositiveUsageBooking: r.supportsPositiveUsageBooking === true,
    supportsReviewClosure: r.supportsReviewClosure === true,
    providerReference: typeof r.providerReference === "string" && /^req_[A-Za-z0-9_-]{4,124}$/.test(r.providerReference) ? r.providerReference : null };
}

export interface GatewayHoldReleaseInput {
  reviewedUpdatedAt: number;
  heldMicros: number;
  providerReference: string;
  evidenceReference: string;
  confirmedNoCharge: true;
}
export interface GatewayHoldReleaseReceipt {
  requestId: string; reviewedUpdatedAt: number; releasedMicros: number;
  providerReference: string; evidenceReference: string; releasedBy: string; releasedAt: number;
}
export async function gatewayUsageHoldRelease(
  account: string, org: string, id: string, body?: GatewayHoldReleaseInput,
): Promise<GatewayHoldReleaseReceipt> {
  if (getAccount() !== account) throw new Error("The Portal account changed.");
  const response: any = await req(body ? "POST" : "GET", `/orgs/${enc(org)}/gateway/requests/${enc(id)}/usage-release`, body, account);
  const r = response?.receipt;
  if (r?.requestId !== id || r?.resolution !== "operator_attested_no_charge" ||
    ![r.reviewedUpdatedAt,r.releasedMicros,r.releasedAt].every(n => Number.isSafeInteger(n) && n >= 0) ||
    ![r.providerReference,r.evidenceReference,r.releasedBy].every(v => typeof v === "string" && !!v)) {
    throw new Error("Portal did not return the selected release receipt.");
  }
  return { requestId:id, reviewedUpdatedAt:r.reviewedUpdatedAt, releasedMicros:r.releasedMicros,
    providerReference:r.providerReference, evidenceReference:r.evidenceReference, releasedBy:r.releasedBy, releasedAt:r.releasedAt };
}
export interface GatewayHoldBookingInput extends Omit<GatewayHoldReleaseInput, "confirmedNoCharge"> {
  confirmedUsageAndCost: true;
  costMicros: number;
  inputTokens: number;
  outputTokens: number;
}
export interface GatewayHoldBookingReceipt extends Omit<GatewayHoldBookingInput, "confirmedUsageAndCost"> {
  requestId: string;
  recordedBy: string;
  recordedAt: number;
  month: string;
}
export async function gatewayUsageHoldBooking(
  account: string, org: string, id: string, body?: GatewayHoldBookingInput,
): Promise<GatewayHoldBookingReceipt> {
  if (getAccount() !== account) throw new Error("The Portal account changed.");
  const response: any = await req(body ? "POST" : "GET", `/orgs/${enc(org)}/gateway/requests/${enc(id)}/usage-booking`, body, account);
  const r = response?.receipt;
  if (r?.requestId !== id || r?.resolution !== "operator_attested_charge" ||
    ![r.reviewedUpdatedAt,r.heldMicros,r.recordedAt,r.costMicros,r.inputTokens,r.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0) ||
    r.costMicros === 0 || ![r.providerReference,r.evidenceReference,r.recordedBy].every(v => typeof v === "string" && !!v) ||
    typeof r.month !== "string" || !/^\d{4}-\d{2}$/.test(r.month)) {
    throw new Error("Portal did not return the selected booking receipt.");
  }
  return { requestId:id, reviewedUpdatedAt:r.reviewedUpdatedAt, heldMicros:r.heldMicros,
    providerReference:r.providerReference, evidenceReference:r.evidenceReference, recordedBy:r.recordedBy,
    recordedAt:r.recordedAt, costMicros:r.costMicros, inputTokens:r.inputTokens, outputTokens:r.outputTokens, month:r.month };
}
export interface GatewayReviewClosure {
  requestId: string; reviewedUpdatedAt: number; nextReviewedUpdatedAt: number; heldMicros: number;
  providerReference: string; closedBy: string; closedAt: number;
}
export async function gatewayReviewClosure(account: string, org: string, id: string, revision: number,
  body?: { heldMicros: number; providerReference: string; confirmedCloseReview: true }): Promise<GatewayReviewClosure> {
  if (getAccount() !== account) throw new Error("The Portal account changed.");
  const value: any = await req(body ? "POST" : "GET", `/orgs/${enc(org)}/gateway/requests/${enc(id)}/usage-review-closures/${revision}`, body, account);
  const r = value?.receipt;
  if (r?.requestId !== id || r?.resolution !== "review_closed_hold_retained" || r.reviewedUpdatedAt !== revision ||
    ![r.nextReviewedUpdatedAt,r.heldMicros,r.closedAt].every(n => Number.isSafeInteger(n) && n >= 0) ||
    r.nextReviewedUpdatedAt <= revision || typeof r.closedBy !== "string" || !r.closedBy ||
    typeof r.providerReference !== "string" || !/^req_[A-Za-z0-9_-]{4,124}$/.test(r.providerReference)) {
    throw new Error("Portal did not return the selected review closure.");
  }
  return r as GatewayReviewClosure;
}
export interface GatewayEstimateAmounts { inputTokens: number; outputTokens: number; costMicros: number }
interface GatewayEstimatePeriod { settledAt: number; billingMonth: string; billingDay: string }
export interface GatewayEstimateCorrectionInput {
  settledAt: number; providerReference: string; evidenceReference: string; before: GatewayEstimateAmounts;
  after: GatewayEstimateAmounts; confirmedUsageAndCost: true;
}
export interface GatewayEstimateCorrectionReceipt extends Omit<GatewayEstimateCorrectionInput, "confirmedUsageAndCost">, GatewayEstimatePeriod {
  requestId: string; workspaceId: string; recordedBy: string; recordedAt: number;
}
const exactCounts = (r: any): r is GatewayEstimateAmounts =>
  !!r && [r.inputTokens,r.outputTokens,r.costMicros].every(n => Number.isSafeInteger(n) && n >= 0);
const exactPeriod = (r: any) => {
  if (!Number.isSafeInteger(r?.settledAt) || r.settledAt < 0 || r.settledAt > 8.64e15) return false;
  const day = new Date(r.settledAt).toISOString().slice(0,10);
  return r.billingDay === day && r.billingMonth === day.slice(0,7);
};
const providerLocator = (value: unknown): value is string => typeof value === "string" && /^req_[A-Za-z0-9_-]{4,124}$/.test(value);

export async function gatewayEstimateReview(account: string, org: string, id: string) {
  if (getAccount() !== account) throw new Error("The Portal account changed.");
  let r: any;
  try { r = await req("GET", `/orgs/${enc(org)}/gateway/requests/${enc(id)}/estimate-review`, undefined, account); }
  catch (cause) { if (toPortalError(cause).status === 404) return null; throw cause; }
  if (r?.requestId !== id || r?.usageStatus !== "booked_estimate" ||
    (r.workspaceId !== null && typeof r.workspaceId !== "string") || !exactPeriod(r)) throw new Error("Portal did not return the selected estimate.");
  const {settledAt, billingMonth, billingDay, workspaceId, supportsEstimateCorrection, providerReference} = r;
  if (!exactCounts(r)) throw new Error("Portal did not return the booked amounts.");
  return {settledAt:settledAt as number, billingMonth:billingMonth as string, billingDay:billingDay as string,
    workspaceId:workspaceId as string | null, supportsEstimateCorrection:supportsEstimateCorrection === true,
    providerReference:providerLocator(providerReference) ? providerReference : null,
    before:{ inputTokens:r.inputTokens, outputTokens:r.outputTokens, costMicros:r.costMicros }};
}

export async function gatewayEstimateCorrection(account: string, org: string, id: string,
  body?: GatewayEstimateCorrectionInput): Promise<GatewayEstimateCorrectionReceipt> {
  if (getAccount() !== account) throw new Error("The Portal account changed.");
  const response: any = await req(body ? "POST" : "GET", `/orgs/${enc(org)}/gateway/requests/${enc(id)}/estimate-correction`, body, account);
  const r = response?.receipt;
  if (r?.requestId !== id || !exactPeriod(r) || !exactCounts(r.before) || !exactCounts(r.after) ||
    typeof r.workspaceId !== "string" || typeof r.evidenceReference !== "string" || !providerLocator(r.providerReference) ||
    typeof r.recordedBy !== "string" || !r.recordedBy || !Number.isSafeInteger(r.recordedAt) || r.recordedAt < 0)
    throw new Error("Portal did not return the exact correction receipt.");
  return r as GatewayEstimateCorrectionReceipt;
}
/** `POST /orgs/{o}/gateway/reconcile`: compares what the Portal booked for an Agent run with the run's own outcome. */
export async function reconcileRun(o: string, body: { runId: string; userId?: string; inputTokens?: number; outputTokens?: number; requests?: number }): Promise<GatewayReconcile> {
  const r: any = await req("POST", `/orgs/${enc(o)}/gateway/reconcile`, body);
  const p = r?.portal ?? {};
  return {
    runId: String(r?.runId ?? body.runId), verdict: String(r?.verdict ?? ""), explain: String(r?.explain ?? ""),
    portal: { inputTokens: n0(p.inputTokens), outputTokens: n0(p.outputTokens), costMicros: n0(p.costMicros), requests: n0(p.requests), waiting: n0(p.waiting), declined: n0(p.declined), failed: n0(p.failed), estimated: n0(p.estimated), released: n0(p.released) },
    differences: Array.isArray(r?.differences) ? r.differences.map((d: any) => ({ field: String(d?.field ?? ""), run: n0(d?.run), portal: n0(d?.portal) })) : [],
    requests: asList(r, "requests").map(normGatewayRequest),
    byMember: Array.isArray(r?.byMember)
      ? r.byMember.map((m: any) => ({ user: m?.user ?? null, requests: n0(m?.requests), inputTokens: n0(m?.inputTokens), outputTokens: n0(m?.outputTokens), costMicros: n0(m?.costMicros) }))
      : null,
  };
}

export function normBot(r: any): TeamBot {
  return { ...r, tagline: typeof r?.tagline === "string" ? r.tagline : "", ...(r?.look && typeof r.look === "object" ? { look: botLookOf(r.look, String(r?.id ?? "")) } : {}), workspaceId: r?.workspaceId ?? null, recommendedModel: r?.recommendedModel ?? null, scheduleHint: r?.scheduleHint ?? null, allowedActions: Array.isArray(r?.allowedActions) ? r.allowedActions : [], defaultMode: r?.defaultMode === "read" ? "read" : "ask" };
}
export async function teamBots(o: string): Promise<{ bots: TeamBot[]; canPublish: boolean }> {
  const r: any = await req("GET", `/orgs/${enc(o)}/bots`);
  return { bots: asList(r, "bots").map(normBot), canPublish: !!r?.canPublish };
}
export const createBot = (o: string, body: BotInput) => req<any>("POST", `/orgs/${enc(o)}/bots`, body).then((r): TeamBot => normBot(r?.bot ?? r));
export const patchBot = (o: string, id: string, body: Partial<BotInput>) => req<any>("PATCH", `/orgs/${enc(o)}/bots/${enc(id)}`, body).then((r): TeamBot => normBot(r?.bot ?? r));
export const deleteBot = (o: string, id: string) => req("DELETE", `/orgs/${enc(o)}/bots/${enc(id)}`);

export async function orgAccess(o: string): Promise<{ access: OrgAccess; canEdit: boolean }> {
  const r: any = await req("GET", `/orgs/${enc(o)}/access`);
  return normAccess(r);
}
export const putOrgAccess = async (o: string, body: { joinMode?: string; allowedDomains?: string[]; ssoProvider?: unknown }, base?: object) => normAccess(await req("PUT", `/orgs/${enc(o)}/access`, base ? { ...body, base } : body));
function normAccess(r: any): { access: OrgAccess; canEdit: boolean } {
  const a = r?.access ?? {};
  return { canEdit: !!r?.canEdit, access: { joinMode: ["domain_auto_join", "domain_request"].includes(a.joinMode) ? a.joinMode : "invite_only", allowedDomains: Array.isArray(a.allowedDomains) ? a.allowedDomains : [], ssoProvider: a.ssoProvider ?? null, updatedAt: a.updatedAt ?? null, updatedBy: a.updatedBy ?? null } };
}

const marksOf = (raw: unknown): Mark[] => (Array.isArray(raw) ? raw : []).flatMap((m) => (typeof m?.emoji === "string" && Array.isArray(m.by) && m.by.length ? [{ emoji: m.emoji, by: m.by.map(String) }] : []));
/** The messages that hold every word of `q`, newest first, of the conversations this person is in; `null` on a portal that cannot look. */
export async function searchMessages(targetAccount: string, o: string, q: string, { kind, limit }: { kind?: ConversationKind | undefined; limit: number }): Promise<Found | null> {
  const r = await orMissing(readForExplicitCheck<unknown>(targetAccount, `/orgs/${enc(o)}/conversations/search${qs({ q, kind, limit })}`));
  return r ? parseFound(r) : null;
}
/** The marks on up to `limit` messages after `since`, asked now and never from the cache; `null` on a portal without them. */
export const messageMarks = async (targetAccount: string, o: string, conversation: string, since: number, limit: number): Promise<{ canReact: boolean; canChange: boolean; reactions: Marked[] } | null> => {
  const r: any = await orMissing(readForExplicitCheck(targetAccount, `/orgs/${enc(o)}/conversations/${enc(conversation)}/reactions${qs({ since, limit })}`));
  return r ? { canReact: r.canReact === true, canChange: r.canChange === true, reactions: asList(r, "reactions").map((x: any) => ({ message: String(x.message), seq: Number(x.seq), marks: marksOf(x.marks) })) } : null;
};
/** Puts one's own mark on a message or takes it off; the message's marks as they are then. */
export const markMessage = async (targetAccount: string, o: string, conversation: string, message: string, emoji: string, on: boolean): Promise<Mark[]> =>
  marksOf((await req<any>("POST", `/orgs/${enc(o)}/conversations/${enc(conversation)}/messages/${enc(message)}/reactions`, { emoji, on }, targetAccount))?.marks);
const messagePath = (o: string, conversation: string, message: string) => `/orgs/${enc(o)}/conversations/${enc(conversation)}/messages/${enc(message)}`;
/** A pinned message as the list at the top carries it: the start of its words, and who pinned it. */
export type Pin = Message & { by: Address; cut: boolean };
const pinsOf = (r: any, conversation: string): Pin[] => asList(r, "pins").flatMap((p: any) => {
  const m = parseMessage({ id: p?.message, conversation, seq: p?.seq, from: p?.from, at: p?.at, body: p?.text, subject: p?.subject, mentions: [], hops: 0 });
  return m ? [{ ...m, by: `user:${String(p.by)}` as Address, cut: p.cut === true }] : [];
});
/** What is pinned at the top of a conversation, the newest first, asked now and never from the cache; `null` on a portal without it. */
export const messagePins = async (targetAccount: string, o: string, conversation: string): Promise<{ canPin: boolean; pins: Pin[] } | null> => {
  const r: any = await orMissing(readForExplicitCheck(targetAccount, `/orgs/${enc(o)}/conversations/${enc(conversation)}/pins`));
  return r ? { canPin: r.canPin === true, pins: pinsOf(r, conversation) } : null;
};
/** Pins a message for everyone in the conversation, or unpins it; what is pinned then. */
export const pinMessage = async (targetAccount: string, o: string, conversation: string, message: string, on: boolean): Promise<Pin[]> =>
  pinsOf(await req<any>("POST", `${messagePath(o, conversation, message)}/pin`, { on }, targetAccount), conversation);
export interface PollsRead { canPoll: boolean; canBePrivate: boolean; people: number; /** The portal's clock when it answered. */ at: number; polls: Poll[] }
const pollsPath = (o: string, conversation: string) => `/orgs/${enc(o)}/conversations/${enc(conversation)}/polls`;
/** The polls among up to `limit` messages after `since`, asked now and never from the cache; `null` on a portal without them. */
export const conversationPolls = async (targetAccount: string, o: string, conversation: string, since: number, limit: number): Promise<PollsRead | null> => {
  const r: any = await orMissing(readForExplicitCheck(targetAccount, `${pollsPath(o, conversation)}${qs({ since, limit })}`));
  return r ? { canPoll: r.canPoll === true, canBePrivate: r.canBePrivate === true, people: Number(r.people) || 0, at: Number(r.at) || Date.now(), polls: asList(r, "polls").flatMap((p: unknown) => parsePoll(p) ?? []) } : null;
};
/** Asks a poll: the message that asks it, and the poll. The same `clientId` again is the same poll. */
export const askPoll = async (targetAccount: string, o: string, conversation: string, input: PollInput, clientId: string): Promise<{ message: Message | null; poll: Poll | null }> => {
  const r: any = await req("POST", pollsPath(o, conversation), { ...input, clientId }, targetAccount);
  return { message: parseMessage(r?.message), poll: parsePoll(r?.poll) };
};
/** Makes `choices` all that this person chose; the poll as it is then. */
export const votePoll = async (targetAccount: string, o: string, conversation: string, message: string, choices: readonly number[]): Promise<Poll | null> =>
  parsePoll((await req<any>("POST", `${pollsPath(o, conversation)}/${enc(message)}/votes`, { choices }, targetAccount))?.poll);
/** Ends a poll now, for good. */
export const closePoll = async (targetAccount: string, o: string, conversation: string, message: string): Promise<Poll | null> =>
  parsePoll((await req<any>("POST", `${pollsPath(o, conversation)}/${enc(message)}/close`, {}, targetAccount))?.poll);
export interface LaterInput { body: string; subject?: string; replyTo?: string; sendAt: number; clientId: string }
const laterPath = (o: string, id?: string) => `/orgs/${enc(o)}/conversations/later${id ? `/${enc(id)}` : ""}`;
const oneLater = (r: any): Later => { const x = parseLater(r?.later); if (!x) throw toPortalError({ code: "upstream_error", message: "Your organisation's portal gave an answer Mini could not read." }); return x; };
/** This person's own messages that wait for a time; `null` on a portal without them. */
export const laterMessages = async (targetAccount: string, o: string): Promise<Later[] | null> => {
  const r: any = await orMissing(readForExplicitCheck(targetAccount, laterPath(o)));
  return r ? asList(r, "later").flatMap((x: unknown) => parseLater(x) ?? []) : null;
};
/** Keeps a message at the portal until its time. The same `clientId` again is the same message. */
export const sendLater = async (targetAccount: string, o: string, conversation: string, input: LaterInput): Promise<Later> =>
  oneLater(await req("POST", `/orgs/${enc(o)}/conversations/${enc(conversation)}/later`, input, targetAccount));
export const changeLater = async (targetAccount: string, o: string, id: string, to: { body?: string; sendAt?: number }): Promise<Later> =>
  oneLater(await req("PATCH", laterPath(o, id), to, targetAccount));
export const cancelLater = async (targetAccount: string, o: string, id: string): Promise<void> => { await req("DELETE", laterPath(o, id), undefined, targetAccount); };
/** Sends one that waits now; the message it became. */
export const sendLaterNow = async (targetAccount: string, o: string, id: string): Promise<Message | null> =>
  parseMessage((await req<any>("POST", `${laterPath(o, id)}/send`, {}, targetAccount))?.message);
/** The messages this person saved, the newest first; `null` on a portal without them. */
export const savedMessages = async (targetAccount: string, o: string): Promise<Saved[] | null> => {
  const r: any = await orMissing(readForExplicitCheck(targetAccount, `/orgs/${enc(o)}/conversations/saved`));
  return r ? asList(r, "saved").flatMap((x: unknown) => parseSaved(x) ?? []) : null;
};
/** Saves a message for oneself, with a reminder or without, or takes it out; it as it is saved then. */
export const saveMessage = async (targetAccount: string, o: string, conversation: string, message: string, to: { on: boolean; remindAt?: number }): Promise<Saved | null> =>
  parseSaved((await req<any>("POST", `${messagePath(o, conversation, message)}/saved`, to, targetAccount))?.saved);
/** Gives a channel another name, for everyone in it; the name as the portal keeps it. `was`: the name the person saw, so that one
 *  somebody else gave it meanwhile is not written over (`409`; an older portal does not look at it). */
export const renameChannel = async (targetAccount: string, o: string, conversation: string, title: string, was?: string): Promise<string> => {
  const now = (await req<any>("PATCH", `/orgs/${enc(o)}/conversations/${enc(conversation)}`, { title, ...(was ? { was } : {}) }, targetAccount))?.conversation?.title;
  return typeof now === "string" ? now : title;
};
/** One message as it reads now; what is wrong is thrown, the same for one that is gone and one this person may not read. */
export const messageById = async (targetAccount: string, o: string, conversation: string, message: string): Promise<Message | null> =>
  parseMessage((await readForExplicitCheck<any>(targetAccount, messagePath(o, conversation, message)))?.message);
/** Gives one's own message other words; the message as everyone reads it then. */
export const correctMessage = async (targetAccount: string, o: string, conversation: string, message: string, body: string): Promise<Message | null> =>
  parseMessage((await req<any>("PATCH", messagePath(o, conversation, message), { body }, targetAccount))?.message);
/** Takes one's own message back: its words are gone, and a line stands where it was. */
export const takeBackMessage = async (targetAccount: string, o: string, conversation: string, message: string): Promise<Message | null> =>
  parseMessage((await req<any>("DELETE", messagePath(o, conversation, message), undefined, targetAccount))?.message);

/** Whom the org exchanges mail with (docs/PORTAL_API.md § Federation); `null` on a portal without federation routes. */
export const orgFederation = async (o: string) => {
  const r = await orMissing(req("GET", `/orgs/${enc(o)}/federation`));
  return r ? normOrgFederation(r) : null;
};
export const putOrgFederation = async (o: string, body: { enabled: boolean; allow: string[]; deny: string[] }, seen?: number) => normOrgFederation(await req("PUT", `/orgs/${enc(o)}/federation${seenVersion(seen)}`, body));
/** Where the signed-in person's mail from outside arrives; `null` on a portal without federation routes. */
export const myFederation = async () => {
  const r = await orMissing(req("GET", "/me/federation"));
  return r ? normMyFederation(r) : null;
};
export const putMyFederation = async (receiveOrg: string | null) => normMyFederation(await req("PUT", "/me/federation", { receiveOrg }));

/** Partner review (docs/PORTAL_API.md § Partner review): the pilot switch and the sharing record; `null` on a portal without the routes. */
export const partnerShares = async (o: string, account?: string) => {
  const r = await orMissing(req("GET", `/orgs/${enc(o)}/partner-shares`, undefined, account));
  return r ? normList(r) : null;
};
export type PartnerShareInput = { snapshotId: string; recipient: string; note?: string };
/** Who will receive it and exactly what leaves, without sending anything. */
export const previewPartnerShare = async (o: string, body: PartnerShareInput) => normPreview(await req("POST", `/orgs/${enc(o)}/partner-shares/preview`, body));
export const createPartnerShare = async (o: string, body: PartnerShareInput) => normRecord((await req<any>("POST", `/orgs/${enc(o)}/partner-shares`, body))?.share);
export const setPartnerPilot = (o: string, enabled: boolean) => req("PUT", `/orgs/${enc(o)}/partner-shares/pilot`, { enabled });
export const revokePartnerShare = async (o: string, id: string) => {
  const r: any = await req("DELETE", `/orgs/${enc(o)}/partner-shares/${enc(id)}`);
  return { share: normRecord(r?.share), alreadyRevoked: r?.alreadyRevoked === true };
};
/** Opens a share someone on another portal sent the signed-in person; the origin checks it on every call. */
export const openPartnerShare = async (reference: string) => normOpened(await req("POST", "/me/partner-shares/open", { reference }));

/** Mentions and assignments (docs/PORTAL_API.md § Team board). */
// Inbox refreshes must not join a list request that started before the live signal.
export async function notifications(accountId: string, org: string): Promise<OrgNotification[]> {
  if (!accountId) throw toPortalError({ code: "not_found", message: "No portal account is active." });
  try {
    const result = await mini.portal.request<{ notifications: OrgNotification[] }>(accountId, "GET", `/orgs/${enc(org)}/notifications`, undefined);
    return result.notifications;
  } catch (e) { throw toPortalError(e); }
}
export const readNotification = (accountId: string, org: string, id: string) => req("POST", `/orgs/${enc(org)}/notifications/${enc(id)}/read`, {}, accountId);
export type AssignedPlanNotice = Extract<OrgNotification,{
  kind:"assigned_plan_changes" | "assigned_plan_revision_ready" | "assigned_plan_revision_decided" |
    "assigned_plan_successor_ready" | "assigned_plan_successor_decided";
}>;
export const isAssignedPlanNotice = (row: OrgNotification): row is AssignedPlanNotice =>
  row.kind === "assigned_plan_changes" || row.kind === "assigned_plan_revision_ready" || row.kind === "assigned_plan_revision_decided" ||
  row.kind === "assigned_plan_successor_ready" || row.kind === "assigned_plan_successor_decided";

export const openAssignedPlanNotice = async (
  account: string, org: string, person: string, row: AssignedPlanNotice,
): Promise<string> => {
  const revision = row.kind === "assigned_plan_revision_ready" || row.kind === "assigned_plan_successor_ready";
  const outcome = row.kind === "assigned_plan_revision_decided" || row.kind === "assigned_plan_successor_decided";
  const version = row.kind === "assigned_plan_successor_ready" || row.kind === "assigned_plan_successor_decided" ? 3 : 2;
  const suffix = version === 3 ? (outcome ? "assigned-plan-successor-outcome" : "assigned-plan-successor") :
    (outcome ? "assigned-plan-outcome" : revision ? "assigned-plan-revision" : "assigned-plan-change");
  const reply = await readPortalReviewFresh<{kind?:unknown; notificationId?:unknown; orgId?:unknown; authorId?:unknown; reviewerId?:unknown;
    taskId?:unknown; workspaceId?:unknown; projectId?:unknown; feedback?:unknown; text?:unknown; version?:unknown;
    recordedAt?:unknown; decision?:unknown}>(account, `/orgs/${enc(org)}/notifications/${enc(row.id)}/${suffix}`);
  const fail = () => new Error("Portal did not confirm this exact review notice.");
  if (reply?.notificationId !== row.id || reply.orgId !== org || reply.taskId !== row.taskId ||
      reply.workspaceId !== row.workspaceId || reply.projectId !== row.projectId) throw fail();
  const text = revision ? reply.text : reply.feedback;
  if (outcome) {
    if (reply.kind !== "assigned-plan-revision-outcome" || reply.version !== version || reply.authorId !== person) throw fail();
    if (reply.decision === "signed-off" && text === null) return `The reviewer signed off on the version ${version} text plan.`;
    if (reply.decision !== "changes-requested") throw fail();
  } else if (revision) {
    if (reply.kind !== "assigned-plan-revision-preview" || reply.version !== version || reply.reviewerId !== person) throw fail();
  } else if (reply.kind !== "assigned-plan-change-feedback" || reply.authorId !== person ||
      typeof reply.recordedAt !== "number" || !Number.isSafeInteger(reply.recordedAt) || reply.recordedAt <= 0) throw fail();

  if (typeof text !== "string" || !text.trim() || (!revision && text !== text.trim()) ||
      new TextEncoder().encode(text).length > (revision ? 16000 : 2000) ||
      [...text].some(ch => /\p{Cc}/u.test(ch) && ch !== "\n" && ch !== "\t" && !(revision && ch === "\r"))) throw fail();
  return outcome ? `The reviewer requested changes to version ${version}.\n\n${text}` : text;
};
/** Reads a linked external review again from its provider (Prompt 39). Never changes the task. */
export const refreshExternalReview = (account: string, id: string) => req<{ link?: ExternalReview }>("POST", `/review-links/${enc(id)}/refresh`, {}, account);
/** A project's review sources and linked items (CR P39-1). The portal never returns a source's secret. */
export const externalReviews = async (project: string): Promise<{ sources: ReviewSource[]; links: LinkedReview[] }> => {
  const r = await req<{ sources?: ReviewSource[]; links?: LinkedReview[] }>("GET", `/projects/${enc(project)}/review-links`);
  return { sources: Array.isArray(r?.sources) ? r.sources : [], links: Array.isArray(r?.links) ? r.links : [] };
};
/** Connects one provider scope. The answer that makes a signing secret carries it once; the portal never returns it again. */
export const connectReviewSource = async (project: string, scope: string): Promise<ConnectedSource> => {
  const r = await req<{ source: ReviewSource; created?: boolean; secret?: unknown }>("POST", `/projects/${enc(project)}/review-sources`, { provider: "simulator", scope: scope.trim() });
  return { source: r.source, created: r.created === true, ...(typeof r.secret === "string" && r.secret.length > 0 ? { secret: r.secret } : {}) };
};
/** Disconnects a source. Its reviews and their last mirror stay. */
export const disconnectReviewSource = (id: string) => req<{ source: ReviewSource }>("DELETE", `/review-sources/${enc(id)}`);
/** Brings one pull request or issue in as a review task assigned to `reviewer` (a user id). The same item again answers the existing link with `created: false`. */
export const linkExternalReview = (project: string, body: { sourceId: string; kind: ReviewItemKind; number: number; reviewer: string }) =>
  req<{ link: ExternalReview; created: boolean }>("POST", `/projects/${enc(project)}/review-links`, body);
/** Unlinks one item: the link and its mirror go, the review task stays as an ordinary task. Managers, or whoever linked it. */
export const unlinkExternalReview = (id: string) =>
  req<{ unlinked: { id: string; taskId: string; projectId: string } }>("DELETE", `/review-links/${enc(id)}`);

// ---------------------------------------------------------------- shared compute pools (Prompt 53)

export const computePools = async (account: string, o: string): Promise<ComputePools> => normPools(await req("GET", `/orgs/${enc(o)}/compute/pools`, undefined, account));
export const computeJobs = async (account: string, o: string): Promise<ComputeJob[]> => asList(await req("GET", `/orgs/${enc(o)}/compute/jobs`, undefined, account), "jobs").map(normJob);
export const submitComputeJob = async (account: string, o: string, pool: string, body: { kind: string; input: Record<string, unknown> }): Promise<ComputeJob> => normJob((await req<any>("POST", `/orgs/${enc(o)}/compute/pools/${enc(pool)}/jobs`, body, account))?.job);
const computeSubmissionPath = (o: string, pool: string, id: string) => `/orgs/${enc(o)}/compute/pools/${enc(pool)}/submissions/${enc(id)}`;
export const checkComputeSubmission = (account: string, o: string, pool: string, id: string) =>
  withFreshPortalReads(() => req("GET", computeSubmissionPath(o, pool, id), undefined, account));
export const putComputeSubmission = (account: string, o: string, pool: string, id: string, body: { kind: string; input: Record<string, unknown> }) =>
  req("PUT", computeSubmissionPath(o, pool, id), body, account);
export const closeComputeSubmission = (account: string, o: string, pool: string, id: string) =>
  req("POST", `${computeSubmissionPath(o, pool, id)}/close`, {}, account);
export const cancelComputeJob = async (account: string, o: string, id: string): Promise<ComputeJob> => normJob((await req<any>("POST", `/orgs/${enc(o)}/compute/jobs/${enc(id)}/cancel`, undefined, account))?.job);
export const createComputePool = (account: string, o: string, body: { name: string; maxQueue?: number; leaseMs?: number }) => req("POST", `/orgs/${enc(o)}/compute/pools`, body, account);
export const putComputeGrant = (account: string, pool: string, body: { team: string; maxConcurrent: number; maxQueued: number; termsRef?: string }) => req("PUT", `/compute/pools/${enc(pool)}/grants`, body, account);
export const removeComputeGrant = (account: string, pool: string, team: string) => req("DELETE", `/compute/pools/${enc(pool)}/grants/${enc(team)}`, undefined, account);
export const setComputePoolStatus = (account: string, pool: string, status: "open" | "draining") => req("POST", `/compute/pools/${enc(pool)}/status`, { status }, account);
/** The runner's token comes back once, here, and is never shown again. */
export const registerComputeRunner = async (account: string, pool: string, body: { name: string; kinds?: string[] }): Promise<string> => String((await req<any>("POST", `/compute/pools/${enc(pool)}/runners`, body, account))?.runner?.token ?? "");
export const drainComputeRunner = (account: string, pool: string, runner: string) => req("POST", `/compute/pools/${enc(pool)}/runners/${enc(runner)}/drain`, undefined, account);

// ---------------------------------------------------------------- joint runs (Prompt 58)
const jr = (o: string, rest = "") => `/orgs/${enc(o)}/joint-runs${rest}`;
export const jointRuns = async (accountId: string, o: string): Promise<JointRun[]> =>
  asList<JointRun>(await req("GET", jr(o), undefined, accountId), "jointRuns").map(normRun);

async function jointRunWrite(accountId: string, path: string, body: unknown) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed. Reopen Runs with partners.");
  return normRun((await req<{ jointRun: unknown }>("POST", path, body, accountId)).jointRun);
}

export async function jointRunReceipt(accountId: string, o: string, id: string) {
  if (getAccount() !== accountId) throw new Error("The Portal account changed. Reopen Runs with partners.");
  return normRun((await req<{ jointRun: unknown }>("GET", jr(o, `/${enc(id)}`), undefined, accountId)).jointRun);
}

export const proposeJointRun = (accountId: string, o: string, body: Record<string, unknown>) => jointRunWrite(accountId, jr(o), body);
export const decideJointRun = (accountId: string, o: string, id: string, action: "approve" | "cancel") =>
  jointRunWrite(accountId, jr(o, `/${enc(id)}/${action}`), {});
export const reconcileReviewedJointRun = (accountId: string, o: string, id: string, review: string) =>
  jointRunWrite(accountId, jr(o, `/${enc(id)}/reconcile-reviewed`), { review });
export const declineJointRun = (accountId: string, o: string, id: string, note: string) =>
  jointRunWrite(accountId, jr(o, `/${enc(id)}/decline`), { decision: "decline", note: note.trim() || undefined });

// ---------------------------------------------------------------- release readiness decision records (PORTAL_API.md § Release decision records)
export interface ReleaseItem { id: string; kind: string; title: string; detail: string; status: string; teamId: string; itemHash: string; currentStatus: string; changedSinceVersion: boolean }
export interface ReleasePerson { id: string; name: string }
export interface ReleaseTeam { id: string; name: string; lead: ReleasePerson | null; signedOff?: boolean; decision?: string | null }
export interface ReleaseAction { id: string; kind: "signoff" | "decision"; version: number; workspaceId: string; choice: string | null; by: ReleasePerson; note: string | null; contentHash: string; createdAt: number; onSelectedVersion: boolean }
export interface ReleaseRecordMeta { id: string; title: string; state: "open" | "frozen"; outcome: string | null; latestVersion: number; createdAt: number; frozenAt: number | null; teams: ReleaseTeam[]; viewerIsLead: boolean }
export interface ReleaseRecordView {
  readOnly: true;
  record: { id: string; title: string; teams: ReleaseTeam[]; state: "open" | "frozen"; frozenVersion: number | null; outcome: string | null; latestVersion: number; createdBy: unknown; createdAt: number };
  selected: { version: number; contentHash: string; reason: string; isLatest: boolean; items: ReleaseItem[]; unresolved: { openRisks?: unknown[]; failingChecks?: unknown[] } & Record<string, unknown>; changedSinceVersion: string[]; agreement: string };
  needsSync: boolean;
  versions: { version: number; contentHash: string; reason: string; createdAt: number; signoffs: number; decisions: number }[];
  actions: ReleaseAction[];
  viewer: { workspaceId: string; isLead: boolean; canAct: boolean };
}
const relBase = (o: string) => `/orgs/${enc(o)}/release-records`;
export const releaseRecords = async (account: string, o: string): Promise<ReleaseRecordMeta[]> => asList<ReleaseRecordMeta>(await req("GET", relBase(o), undefined, account), "records");
export const releaseRecord = (account: string, o: string, id: string, version?: number): Promise<ReleaseRecordView> =>
  req("GET", `${relBase(o)}/${enc(id)}${qs({ version })}`, undefined, account);
export const releaseSync = (account: string, o: string, id: string) => req("POST", `${relBase(o)}/${enc(id)}/sync`, {}, account);
export const releaseSignoff = (account: string, o: string, id: string, b: { version: number; contentHash: string; note?: string }) => req("POST", `${relBase(o)}/${enc(id)}/signoff`, b, account);
export const releaseDecide = (account: string, o: string, id: string, b: { version: number; contentHash: string; choice: "proceed" | "hold"; reason: string }) => req("POST", `${relBase(o)}/${enc(id)}/decision`, b, account);
// ---------------------------------------------------------------- identity-provider group onboarding
export const idpMappings = async (o: string, targetAccount?: string): Promise<IdpMapping[] | null> => {
  const r = await orMissing(req<any>("GET", `/orgs/${enc(o)}/idp/mappings`, undefined, targetAccount));
  return r === null ? null : Array.isArray(r?.mappings) ? r.mappings : [];
};
/** Replaces the whole list. `base`: the list it was made from; with another one saved by now the portal refuses it (`newerValues`). */
export const putIdpMappings = (o: string, mappings: IdpMapping[], targetAccount?: string, base?: IdpMapping[]) =>
  req<any>("PUT", `/orgs/${enc(o)}/idp/mappings`, { mappings, ...(base ? { base: { mappings: base } } : {}) }, targetAccount).then(r => Array.isArray(r?.mappings) ? r.mappings as IdpMapping[] : []);
export const idpPreview = (o: string, groups: Record<string, string[]>, targetAccount: string) =>
  req<IdpPlan>("POST", `/orgs/${enc(o)}/idp/preview`, { groups }, targetAccount);
export const idpApplyReviewed = (o: string, eventId: string, groups: Record<string, string[]>, reviewBinding: string, targetAccount: string) =>
  req<IdpPlan>("POST", `/orgs/${enc(o)}/idp/apply-reviewed`, { eventId, groups, reviewBinding }, targetAccount);
export const idpReviewedApplyReceipt = (o: string, eventId: string, targetAccount: string) =>
  req<{ eventId: string; reviewBinding: string; recordedAt: number }>("GET",
    `/orgs/${enc(o)}/idp/apply-reviewed/${enc(eventId)}`, undefined, targetAccount);

export type IdpPreparedAddress = { eventId: string; reviewBinding: string; expiresAt: number };
export type IdpPreparedStatus = {
  eventId: string; reviewBinding: string; state: "prepared" | "window-elapsed" | "closed" | "applied";
  expiresAt?: number; closedAt?: number; recordedAt?: number;
};
export const idpPrepareReviewed = (o: string, groups: Record<string, string[]>, reviewBinding: string, account: string) =>
  req<IdpPreparedAddress>("POST", `/orgs/${enc(o)}/idp/prepare-reviewed`, { groups, reviewBinding }, account);
export const idpCommitReviewed = (o: string, eventId: string, groups: Record<string, string[]>, reviewBinding: string, account: string) =>
  req<IdpPlan>("POST", `/orgs/${enc(o)}/idp/commit-reviewed`, { eventId, groups, reviewBinding }, account);
export const idpPreparedStatus = (o: string, eventId: string, account: string) =>
  req<IdpPreparedStatus>("GET", `/orgs/${enc(o)}/idp/prepare-reviewed/${enc(eventId)}`, undefined, account);
export const idpClosePreparation = (o: string, eventId: string, reviewBinding: string, account: string) =>
  req<IdpPreparedStatus>("POST", `/orgs/${enc(o)}/idp/prepare-reviewed/${enc(eventId)}/close`, { reviewBinding }, account);

// ---- knowledge repository ---------------------------------------------------------------------------------------
export const knowledgeRepo = async (org: string): Promise<RepoStatus> => normStatus(await req("GET", `/orgs/${enc(org)}/knowledge/repo`));
/** The answer (`{connected, repo}`) is not a status; callers re-read the status after saving. */
export const saveKnowledgeRepo = async (org: string, body: Record<string, unknown>): Promise<void> => { await req("PUT", `/orgs/${enc(org)}/knowledge/repo`, body); };
export const disconnectKnowledge = (org: string) => req<void>("DELETE", `/orgs/${enc(org)}/knowledge/repo`);
export const syncKnowledge = async (org: string): Promise<RepoStatus> => normStatus(await req("POST", `/orgs/${enc(org)}/knowledge/repo/sync`));
export const knowledgeTree = async (org: string, path: string): Promise<Tree> => normTree(await req("GET", `/orgs/${enc(org)}/knowledge/tree${qs({ path })}`));
/** Each segment of the entry path is encoded on its own, so `/` stays a separator. */
export const knowledgeEntry = async (org: string, path: string): Promise<{ entry: Entry | null; stamp: Stamp }> => {
  const raw = await req("GET", `/orgs/${enc(org)}/knowledge/entries/${entryUrlPath(path)}`);
  return { entry: normEntry(raw), stamp: normStamp((raw as { stamp?: unknown } | null)?.stamp) };
};
export const knowledgeSearch = async (org: string, q: string): Promise<{ query: string; results: SearchHit[]; stamp: Stamp }> => normHits(await req("GET", `/orgs/${enc(org)}/knowledge/search${qs({ q })}`));
/** Refresh the visible query without joining its previous pending search. */
export const checkKnowledgeSearch = async (targetAccount: string, org: string, q: string) =>
  normHits(await readForExplicitCheck(targetAccount, `/orgs/${enc(org)}/knowledge/search${qs({ q })}`));

// ---- document reviews (Prompt 32) ---------------------------------------------------------------------------------
export const documentReviews = async (projectId: string) => asList<import("./docReview").ReviewListing>(await req("GET", `/projects/${enc(projectId)}/document-reviews`), "reviews");
export const documentReview = (id: string) => req<import("./docReview").ReviewDetail>("GET", `/document-reviews/${enc(id)}`);
export const documentRevisionText = (id: string, n: number) => req<import("./docReview").RevisionText>("GET", `/document-reviews/${enc(id)}/revisions/${n}`);

export type PartnerWorkTerms = { recipient: string; objective: string; acceptanceCondition: string };
export type PartnerWorkReview = {
  reviewDigest: string;
  candidate: Omit<PartnerWorkTerms, "recipient"> & { recipient: { address: string; portal: string } };
  blockers: { code: string; message: string }[];
};
export type PartnerWorkDraft = PartnerWorkReview & { state: "privateDraft"; requestId: string; savedAt: number };
export type PartnerWorkDraftPage = { drafts: { requestId: string; recipient: string; savedAt: number }[]; next: string | null };
const partnerWorkPath = (org: string) => `/orgs/${enc(org)}/partner-work-orders`;
export const partnerWorkDrafts = (a: string, o: string, before?: string) =>
  req<PartnerWorkDraftPage>("GET", `${partnerWorkPath(o)}/drafts${before ? `?before=${enc(before)}` : ""}`, undefined, a);
export const previewPartnerWork = (a: string, o: string, proposal: PartnerWorkTerms) =>
  req<PartnerWorkReview>("POST", `${partnerWorkPath(o)}/preview`, proposal, a);
export const savePartnerWork = (a: string, o: string, input: { requestId: string; reviewDigest: string; proposal: PartnerWorkTerms }) =>
  req<PartnerWorkDraft>("POST", `${partnerWorkPath(o)}/drafts`, input, a);
export const openPartnerWork = (a: string, o: string, requestId: string) =>
  req<PartnerWorkDraft>("GET", `${partnerWorkPath(o)}/drafts/${enc(requestId)}`, undefined, a);
export const discardPartnerWork = (a: string, o: string, requestId: string) =>
  req<{ state: "discarded"; requestId: string }>("DELETE", `${partnerWorkPath(o)}/drafts/${enc(requestId)}`, undefined, a);
export type PartnerProposalPreview = {
  requestId: string; state: "sendPreviewOnly"; sendDigest: string; recipient: string; subject: string; body: string;
  blockers: { code: string; message: string }[];
};
export type PartnerWithdrawalIdentity = { revision: 1 | 2; digest: string };
export type PartnerWithdrawal = PartnerWithdrawalIdentity & { withdrawnAt: number; workStarted: false };
export type PartnerWithdrawalPreview = PartnerWithdrawalIdentity & {
  requestId: string; recipient: string; objective: string; acceptanceCondition: string;
  canWithdraw: boolean; withdrawal: PartnerWithdrawal | null;
};
export type PartnerProposalReceipt = {
  requestId: string; state: "proposed"; delivery: "pending" | "retrying" | "delivered" | "refused" | "failed" | "unknown";
  proposedAt: number; accepted: boolean; withdrawal?: PartnerWithdrawal;
};
export type PartnerProposalPage = { proposals: (PartnerProposalReceipt & { recipient: string })[]; next: string | null };
export const partnerProposalHistory = (a: string, o: string, before?: string) =>
  req<PartnerProposalPage>("GET", `${partnerWorkPath(o)}/proposals${before ? `?before=${enc(before)}` : ""}`, undefined, a);
export const checkPartnerProposalHistory = (a: string, o: string, before?: string) =>
  readPortalReviewFresh<PartnerProposalPage>(a, `${partnerWorkPath(o)}/proposals${before ? `?before=${enc(before)}` : ""}`);
export const previewPartnerProposal = (a: string, o: string, id: string) =>
  req<PartnerProposalPreview>("GET", `${partnerWorkPath(o)}/drafts/${enc(id)}/send-preview`, undefined, a);
export const sendPartnerProposal = (a: string, o: string, id: string, sendDigest: string) =>
  req<PartnerProposalReceipt>("POST", `${partnerWorkPath(o)}/proposals/${enc(id)}`, { sendDigest }, a);
export const partnerProposalStatus = (a: string, o: string, id: string) =>
  req<PartnerProposalReceipt>("GET", `${partnerWorkPath(o)}/proposals/${enc(id)}`, undefined, a);

const partnerWithdrawalPath = (o: string, id: string) => `${partnerWorkPath(o)}/proposals/${enc(id)}/withdrawal`;
export const previewPartnerWithdrawal = (a: string, o: string, id: string) =>
  req<PartnerWithdrawalPreview>("GET", partnerWithdrawalPath(o, id), undefined, a);
export const withdrawPartnerProposal = (a: string, o: string, id: string, input: PartnerWithdrawalIdentity) =>
  req<{ requestId: string; withdrawal: PartnerWithdrawal }>("POST", partnerWithdrawalPath(o, id), input, a);

export type PartnerResultAgreement = { revision: 1 | 2; digest: string };
type PartnerResultArtifact = { title: string; kind: string; recipient: string; expiresAt: number };
export type PartnerResultPreview = PartnerResultArtifact & {
  state: "resultPreviewOnly"; requestId: string; shareId: string; agreement: PartnerResultAgreement;
  resultDigest: string; workStarted: false;
};
export type PartnerResultReceipt = {
  requestId: string;
  result: {
    agreement: PartnerResultAgreement; shareId: string; resultDigest: string; attachedAt: number;
    available: boolean; accepted: boolean; workStarted: false; artifact: PartnerResultArtifact | null;
  } | null;
};
const partnerResultPath = (o: string, id: string) => `${partnerWorkPath(o)}/proposals/${enc(id)}/result`;
export const previewPartnerResult = (a: string, o: string, id: string, shareId: string) =>
  req<PartnerResultPreview>("POST", `${partnerResultPath(o, id)}-preview`, { shareId }, a);
export const attachedPartnerResult = (a: string, o: string, id: string) =>
  req<PartnerResultReceipt>("GET", partnerResultPath(o, id), undefined, a);
export const checkAttachedPartnerResult = (a: string, o: string, id: string) =>
  readPortalReviewFresh<PartnerResultReceipt>(a, partnerResultPath(o, id));
export const attachPartnerResult = (a: string, o: string, id: string, shareId: string, resultDigest: string) =>
  req<PartnerResultReceipt>("POST", partnerResultPath(o, id), { shareId, resultDigest }, a);

export type PartnerReplacementPreview = {
  state: "resultReplacementPreviewOnly"; requestId: string; previousResultDigest: string;
  agreement: PartnerResultAgreement; changesRequestedAt: number; reviewDigest: string;
  candidate: PartnerResultPreview; workStarted: false;
};
export type PartnerReplacement = {
  state: "privateReplacement"; agreement: PartnerResultAgreement; previousResultDigest: string;
  shareId: string; resultDigest: string; reviewDigest: string; savedAt: number; publishedAt?: number | null; available: boolean; workStarted: false;
};
export type PartnerReplacementReceipt = { requestId: string; previousResultDigest: string; replacement: PartnerReplacement | null };
export const previewPartnerReplacement = (a: string, o: string, id: string, previousResultDigest: string, shareId: string) =>
  req<PartnerReplacementPreview>("POST", `${partnerResultPath(o, id)}-replacement-preview`, { previousResultDigest, shareId }, a);
const partnerReplacementPath = (o: string, id: string, previous: string) => `${partnerResultPath(o, id)}-replacement/${enc(previous)}`;
export const readPartnerReplacement = (a: string, o: string, id: string, previous: string) =>
  req<PartnerReplacementReceipt>("GET", partnerReplacementPath(o, id, previous), undefined, a);
export const savePartnerReplacement = (a: string, o: string, id: string, previous: string, shareId: string, reviewDigest: string) =>
  req<PartnerReplacementReceipt>("POST", partnerReplacementPath(o, id, previous), { shareId, reviewDigest }, a);

export const publishPartnerReplacement = (a: string, o: string, id: string, previous: string, reviewDigest: string) =>
  req<PartnerReplacementReceipt>("POST", `${partnerReplacementPath(o, id, previous)}/publish`, { reviewDigest }, a);

export type PartnerRevisionDecision = {
  requestId: string; previousResultDigest: string; version: 2; resultDigest: string;
  agreement: PartnerResultAgreement; publishedAt: number; reviewState: "awaitingReview" | "approved";
  approval: { acceptedAt: number; workStarted: false } | null; workStarted: false;
};
export const readPartnerRevisionDecision = (a: string, o: string, id: string, previous: string, resultDigest: string) =>
  req<PartnerRevisionDecision>("GET", `${partnerReplacementPath(o, id, previous)}/decision/${enc(resultDigest)}`, undefined, a);

export type PartnerResultChangeRequest = {
  agreement: PartnerResultAgreement; resultDigest: string; requestedAt: number; note: string; workStarted: false;
};
export type PartnerAuthorResultDecision = {
  requestId: string;
  binding?: { agreement: PartnerResultAgreement; resultDigest: string } | null;
  changeRequest?: PartnerResultChangeRequest | null;
  decision: PartnerResultDecision | null;
};
export const partnerAuthorResultDecision = (a: string, o: string, id: string) =>
  req<PartnerAuthorResultDecision>("GET", `${partnerResultPath(o, id)}-decision`, undefined, a);

export type ReceivedPartnerProposalReview = {
  messageId: string;
  proposal: {
    message: string; origin: string; originOrg: string; recipient: string;
    objective: string; acceptanceCondition: string; reviewDigest: string; proposedAt: number;
    readOnly: true; accepted: boolean; withdrawnAt?: number;
  };
};
export type ReceivedPartnerResult =
  | { state: "notAttached" }
  | { state: "unavailable" }
  | { state: "available"; agreement: PartnerResultAgreement; resultDigest: string; attachedAt: number;
      artifact: { title: string; kind: string; expiresAt: number }; readOnly: true; accepted: boolean; workStarted: false };
export const receivedPartnerResult = (a: string, o: string, conversationId: string, messageId: string) =>
  req<{ messageId: string; result: ReceivedPartnerResult }>("POST", `${partnerWorkPath(o)}/received/result-status`, { conversationId, messageId }, a);

export type OpenedPartnerResult = {
  messageId: string; agreement: PartnerResultAgreement; resultDigest: string; readOnly: true; resultAccepted: boolean;
  workStarted: false; artifact: { title: string; kind: string; content: string; expiresAt: number };
};
export const openReceivedPartnerResult = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string) =>
  req<OpenedPartnerResult>("POST", `${partnerWorkPath(o)}/received/result-open`, { conversationId, messageId, resultDigest }, a);

export type PartnerResultVersion = {
  version: 1 | 2; agreement: PartnerResultAgreement; resultDigest: string; attachedAt: number;
  reviewState: "awaitingReview" | "changesRequested" | "approved"; available: boolean;
  artifact: { title: string; kind: string; expiresAt: number } | null;
};
export const receivedPartnerResultVersions = (a: string, o: string, conversationId: string, messageId: string) =>
  req<{ messageId: string; protocolVersion: 1 | 2; current: PartnerResultVersion | null }>(
    "POST", `${partnerWorkPath(o)}/received/result-versions`, { conversationId, messageId }, a);
export const openReceivedPartnerResultRevision = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string) =>
  req<OpenedPartnerResult & { version: 2 }>("POST", `${partnerWorkPath(o)}/received/result-version-open`,
    { conversationId, messageId, version: 2, resultDigest }, a);

export const readOriginalPartnerResultFeedback = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string) =>
  req<{ messageId: string; version: 2; resultDigest: string; original: PartnerResultChangeRequest }>(
    "POST", `${partnerWorkPath(o)}/received/result-original-feedback`, { conversationId, messageId, version: 2, resultDigest }, a);

type ReceivedRevisionApproval = {
  messageId: string; version: 2; agreement: PartnerResultAgreement; resultDigest: string;
  approval: { acceptedAt: number; workStarted: false } | null;
};
const revisionApprovalBody = (conversationId: string, messageId: string, resultDigest: string) =>
  ({ conversationId, messageId, version: 2, resultDigest });
export const approveReceivedPartnerResultRevision = (a: string, o: string, c: string, m: string, digest: string) =>
  req<ReceivedRevisionApproval>("POST", `${partnerWorkPath(o)}/received/result-version-approve`, revisionApprovalBody(c, m, digest), a);
export const readReceivedPartnerResultRevisionApproval = (a: string, o: string, c: string, m: string, digest: string) =>
  req<ReceivedRevisionApproval>("POST", `${partnerWorkPath(o)}/received/result-version-approval`, revisionApprovalBody(c, m, digest), a);

export type PartnerResultDecision = {
  agreement: PartnerResultAgreement; resultDigest: string; acceptedAt: number; accepted: true; workStarted: false;
};
type ReceivedResultDecision = { messageId: string; decision: PartnerResultDecision | null };
export const acceptReceivedPartnerResult = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string) =>
  req<ReceivedResultDecision>("POST", `${partnerWorkPath(o)}/received/result-accept`, { conversationId, messageId, resultDigest }, a);
type ReceivedResultChange = { messageId: string; changeRequest: PartnerResultChangeRequest | null };
export const requestReceivedPartnerResultChanges = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string, note: string) =>
  req<ReceivedResultChange>("POST", `${partnerWorkPath(o)}/received/result-request-changes`, { conversationId, messageId, resultDigest, note }, a);
export const readReceivedPartnerResultChanges = (a: string, o: string, conversationId: string, messageId: string, resultDigest: string) =>
  req<ReceivedResultChange>("POST", `${partnerWorkPath(o)}/received/result-change-status`, { conversationId, messageId, resultDigest }, a);
export const readReceivedPartnerResultDecision = (a: string, o: string, conversationId: string, messageId: string) =>
  req<ReceivedResultDecision>("POST", `${partnerWorkPath(o)}/received/result-decision`, { conversationId, messageId }, a);

export const reviewReceivedPartnerProposal = (account: string, org: string, conversationId: string, messageId: string) =>
  req<ReceivedPartnerProposalReview>("POST", `${partnerWorkPath(org)}/received/review`, { conversationId, messageId }, account);
export type PartnerAgreementReceipt = {
  messageId: string;
  agreement: { message: string; recipient: string; reviewDigest: string; acceptedAt: number; accepted: true; workStarted: false };
};
export const acceptReceivedPartnerProposal = (account: string, org: string, conversationId: string, messageId: string, reviewDigest: string) =>
  req<PartnerAgreementReceipt>("POST", `${partnerWorkPath(org)}/received/accept`, { conversationId, messageId, reviewDigest }, account);

export type PartnerCounter = {
  revision: 2; baseReviewDigest: string; counterDigest: string; objective: string; acceptanceCondition: string;
  proposedAt: number; state: "pending" | "accepted" | "declined" | "withdrawn"; accepted: boolean; workStarted: false;
};
export type PartnerCounterChoice = "accept" | "decline";
export type PartnerCounterView = {
  requestId: string;
  withdrawal?: PartnerWithdrawal | null;
  original: { revision: 1; objective: string; acceptanceCondition: string };
  counter: PartnerCounter | null;
  decision: { counterDigest: string; choice: PartnerCounterChoice; decidedAt: number; workStarted: false } | null;
};
const partnerCounterPath = (o: string, id: string) => `${partnerWorkPath(o)}/proposals/${enc(id)}/counter`;
export const partnerCounterReview = (a: string, o: string, id: string) =>
  req<PartnerCounterView>("GET", partnerCounterPath(o, id), undefined, a);
export const decidePartnerCounter = (a: string, o: string, id: string, counterDigest: string, choice: PartnerCounterChoice) =>
  req<PartnerCounterView>("POST", partnerCounterPath(o, id), { counterDigest, choice }, a);

type ReceivedCounterReply = { messageId: string; counter: PartnerCounter | null };
export const receivedPartnerCounterStatus = (account: string, org: string, conversationId: string, messageId: string) =>
  req<ReceivedCounterReply>("POST", `${partnerWorkPath(org)}/received/counter-status`, { conversationId, messageId }, account);
export const counterReceivedPartnerProposal = (account: string, org: string, conversationId: string, messageId: string,
  terms: { reviewDigest: string; objective: string; acceptanceCondition: string }) =>
  req<ReceivedCounterReply>("POST", `${partnerWorkPath(org)}/received/counter`, { conversationId, messageId, ...terms }, account);
