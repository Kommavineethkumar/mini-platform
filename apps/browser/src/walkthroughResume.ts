import type { Kv } from "@mini/sdk";
import type { CollabScope, Context } from "@mini/types";
import { walkthroughProblem, type WalkthroughAccess, type WalkthroughMeta, type WalkthroughPerson } from "./core/walkthrough";
import { inviteCode, parseInviteCode, type WalkthroughInvite } from "./walkthroughRoom";

const lifetime = 24 * 60 * 60 * 1000;
const bare = (v: string | undefined) => v?.split("/").at(-1);
const opaque = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(v);
const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
type Store = Pick<Kv, "get" | "compareExchange">;
export interface WalkthroughBinding { account: string; org: string; workspace: string; project: string; person: string }
export interface SavedWalkthrough { v: 1; owner: string; room: string; presenter: string; started: number; savedAt: number }

export function walkthroughBinding(ctx: Context | undefined, scope: CollabScope): WalkthroughBinding | null {
  const project = bare(scope.projectId);
  const person = scope.self?.id;
  if (scope.kind !== "project" || !scope.capabilities.canRead || !ctx || ctx.account !== scope.account ||
    bare(ctx.org) !== scope.orgId || bare(ctx.workspace) !== bare(scope.workspaceId) || bare(ctx.project) !== bare(scope.projectId) ||
    !opaque(ctx.account) || !opaque(scope.orgId) || !opaque(project) || !opaque(person) ||
    !/^[A-Za-z0-9_:/-]{1,240}$/.test(ctx.workspace)) return null;
  return { account: ctx.account, org: scope.orgId, workspace: ctx.workspace, project, person };
}

export const walkthroughBindingKey = (b: WalkthroughBinding) => JSON.stringify([b.account, b.org, b.workspace, b.project, b.person]);
const failure = () => new Error("Mini could not verify the saved walkthrough.");

export function walkthroughResumeStore(kv: Store, binding: WalkthroughBinding, role: "follow" | "presenter" = "follow") {
  const owner = walkthroughBindingKey(binding);
  const key = async () => `browser.walkthrough.${role}.v1.${Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(owner))), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const verify = (value: unknown): SavedWalkthrough => {
    const v = record(value);
    if (!v || Object.keys(v).length !== 6 || v.v !== 1 || v.owner !== owner || !opaque(v.room) || !opaque(v.presenter)
        || !parseInviteCode(inviteCode({ room: v.room, presenter: v.presenter })) || (v.presenter === binding.person) !== (role === "presenter")
        || typeof v.started !== "number" || !Number.isSafeInteger(v.started) || v.started < 0
        || typeof v.savedAt !== "number" || !Number.isSafeInteger(v.savedAt) || v.savedAt < 0) throw failure();
    return { v: 1, owner, room: v.room, presenter: v.presenter, started: v.started, savedAt: v.savedAt };
  };
  const stored = async (): Promise<SavedWalkthrough | undefined> => {
    const raw = await kv.get(await key(), binding.workspace);
    return raw === undefined ? undefined : verify(raw);
  };
  const exchange = async (old: SavedWalkthrough | undefined, next: SavedWalkthrough | undefined, isCurrent?: () => boolean) => {
    const storageKey = await key();
    if ((isCurrent && !isCurrent()) || await kv.compareExchange?.(storageKey, old, next, binding.workspace) !== true) throw failure();
  };
  return {
    async read(now = Date.now()) {
      const v = await stored();
      return v && v.savedAt <= now && now - v.savedAt < lifetime ? v : undefined;
    },
    async remember(invite: WalkthroughInvite, started: number, isCurrent: () => boolean) {
      const next = verify({ v: 1, owner, room: invite.room, presenter: invite.presenter, started, savedAt: Date.now() });
      const prior = await stored();
      await exchange(prior, next, isCurrent);
    },
    async forget(saved: SavedWalkthrough) { await exchange(verify(saved), undefined); },
  };
}

export function walkthroughCheckPath(binding: WalkthroughBinding, saved: Pick<SavedWalkthrough, "room">, action?: "walkthrough-share-receipt" | "walkthrough-end" | "walkthrough-share" | "walkthrough-remove-guest" | "walkthrough-invite-candidates" | "walkthrough-invite" | "walkthrough-presence"): string {
  const enc = encodeURIComponent;
  return `/api/v1/collab/project/${enc(binding.project)}/${enc(saved.room)}${action ? `/${action}` : ""}?account=${enc(binding.account)}&org=${enc(binding.org)}`;
}

function checkedSnapshot(value: unknown, saved: SavedWalkthrough) {
  const raw = record(value);
  const doc = record(raw?.doc) ?? raw;
  const entries = record(doc?.entries);
  if (doc?.v !== 1 || doc.room !== saved.room || !entries) throw failure();
  const meta = record(entries.meta);
  if (meta?.by !== saved.presenter || meta.pending === true || meta.tomb === true ||
      typeof meta.seq !== "number" || meta.seq <= 0 || walkthroughProblem("meta", meta.value) !== null ||
      (meta.value as WalkthroughMeta).started !== saved.started) throw failure();
  return { entries, meta: meta.value as WalkthroughMeta };
}

/** Fresh host snapshot only. No room handle, no presence, no subscription, and no reading step contents. */
export function savedWalkthroughStatus(value: unknown, binding: WalkthroughBinding, saved: SavedWalkthrough): "listed" | "ended" | "not-listed" {
  const { entries, meta } = checkedSnapshot(value, saved);
  if (meta.ended !== undefined) return "ended";
  const access = record(entries.access);
  if (access?.by !== saved.presenter || access.pending === true || access.tomb === true ||
      typeof access.seq !== "number" || access.seq <= 0 || walkthroughProblem("access", access.value) !== null) throw failure();
  return (access.value as WalkthroughAccess).guests.some((guest) => guest.id === binding.person) ? "listed" : "not-listed";
}

/** A presenter needs their own exact, confirmed metadata. An empty guest list is still a valid presentation. */
export type SavedPresentationFence = { expectedEpoch: number; expectedHead: number; started: number };

export function savedPresentationSnapshot(
  value: unknown, binding: WalkthroughBinding, saved: SavedWalkthrough,
): { status: "active" | "ended"; fence?: SavedPresentationFence; recoveryEpoch?: number; canShare?: true; canInvite?: true; canRemove?: true; canShowPresence?: true; guests?: WalkthroughPerson[] } {
  if (binding.person !== saved.presenter) throw failure();
  const { meta, entries } = checkedSnapshot(value, saved);
  if (meta.ended !== undefined) return { status: "ended" };
  const raw = record(value);
  const doc = record(raw?.doc) ?? raw;
  const epoch = raw?.walkthroughEpoch, head = doc?.head, seq = record(entries.meta)?.seq;
  const valid = typeof epoch === "number" && Number.isSafeInteger(epoch) && epoch > 0 &&
    typeof head === "number" && Number.isSafeInteger(head) && typeof seq === "number" && Number.isSafeInteger(seq) && head >= seq &&
    record(doc?.capabilities)?.canWrite === true;
  if (!valid) return { status: "active" };
  let guests: WalkthroughPerson[] | undefined;
  const access = record(entries.access);
  if ((raw?.walkthroughRemoveGuest === true || raw?.walkthroughInviteGuest === true) && access?.by === saved.presenter && access.pending !== true && access.tomb !== true &&
      typeof access.seq === "number" && Number.isSafeInteger(access.seq) && access.seq > 0 && access.seq <= head &&
      walkthroughProblem("access", access.value) === null) {
    const persons = (access.value as WalkthroughAccess).guests;
    if (new Set(persons.map((p) => p.id)).size === persons.length) guests = persons.map(({ id, name }) => ({ id, name }));
  }
  if (entries.access === undefined && raw?.walkthroughInviteGuest === true) guests = [];
  return { status: "active", fence: { expectedEpoch: epoch, expectedHead: head, started: saved.started },
    ...(raw?.restoreEpoch === epoch ? { recoveryEpoch: epoch } : {}),
    ...(raw?.walkthroughShare === true ? { canShare: true } : {}),
    ...(raw?.walkthroughPresence === true ? { canShowPresence: true } : {}),
    ...(raw?.walkthroughInviteGuest === true && guests && guests.length < 32 ? { canInvite: true } : {}),
    ...(raw?.walkthroughRemoveGuest === true && guests ? { canRemove: true } : {}), guests,
  };
}

export function savedInviteCandidates(value: unknown): { candidates: WalkthroughPerson[]; moreMatches: boolean } {
  const raw = record(value);
  const candidates = raw?.candidates;
  if (!Array.isArray(candidates) || candidates.length > 20 || typeof raw?.moreMatches !== "boolean" ||
      walkthroughProblem("access", { guests: candidates }) !== null ||
      new Set(candidates.map((p) => p.id)).size !== candidates.length) throw failure();
  return { candidates: candidates.map(({ id, name }) => ({ id, name })), moreMatches: raw.moreMatches };
}

/** An acknowledgement for a single guarded write, not an inference from the current shared page. */
export function savedShareReceipt(value: unknown, fence: SavedPresentationFence): number | undefined {
  const reply = record(value), step = reply?.stepSeq;
  const applied = reply?.applied, rejected = reply?.rejected;
  if (typeof step !== "number" || !Number.isSafeInteger(step) || step <= 0 ||
      reply?.head !== fence.expectedHead + 1 || !Array.isArray(applied) || applied.length !== 1 ||
      record(applied[0])?.i !== 0 || record(applied[0])?.seq !== reply.head ||
      !Array.isArray(rejected) || rejected.length !== 0) return undefined;
  return step;
}

export type PendingWalkthroughShare = SavedPresentationFence & {
  v: 1;
  owner: string;
  room: string;
  operationId: string;
  reservedAt: number;
};

const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export function walkthroughShareCheckPath(
  binding: WalkthroughBinding, saved: Pick<SavedWalkthrough, "room">, operationId?: string,
): string {
  const path = walkthroughCheckPath(binding, saved, "walkthrough-share-receipt");
  return operationId ? `${path}&operationId=${encodeURIComponent(operationId)}` : `${path}&probe=1`;
}

export function confirmsWalkthroughShareSupport(value: unknown, fence: SavedPresentationFence): boolean {
  const v = record(value);
  return v?.walkthroughShareReceiptVersion === 1 && v.started === fence.started &&
    v.expectedEpoch === fence.expectedEpoch && v.head === fence.expectedHead;
}

export function exactWalkthroughShareStep(value: unknown, pending: PendingWalkthroughShare): number | undefined {
  const v = record(value);
  if (v?.operationId !== pending.operationId || v.started !== pending.started ||
      v.expectedEpoch !== pending.expectedEpoch || v.head !== pending.expectedHead + 1 ||
      !positive(v.stepSeq) || !positive(v.expiresAt)) return undefined;
  return v.stepSeq;
}

/** One local unresolved share per presenter and scope, independent of the current saved presentation. */
export function walkthroughShareStore(kv: Store, binding: WalkthroughBinding) {
  const owner = walkthroughBindingKey(binding);
  const key = async () => `browser.walkthrough.share.v1.${Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(owner))), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const verify = (raw: unknown): PendingWalkthroughShare => {
    const v = record(raw);
    if (!v || Object.keys(v).length !== 8 || v.v !== 1 || v.owner !== owner ||
        !opaque(v.room) || !parseInviteCode(inviteCode({ room: v.room, presenter: binding.person })) ||
        typeof v.operationId !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(v.operationId) ||
        !positive(v.expectedHead) || !positive(v.expectedEpoch) || !positive(v.reservedAt) ||
        typeof v.started !== "number" || !Number.isSafeInteger(v.started) || v.started < 0) throw failure();
    return { v: 1, owner, room: v.room, operationId: v.operationId, expectedHead: v.expectedHead,
      expectedEpoch: v.expectedEpoch, started: v.started, reservedAt: v.reservedAt };
  };
  const stored = async () => {
    const storageKey = await key();
    const raw = await kv.get(storageKey, binding.workspace);
    return { storageKey, prior: raw === undefined ? undefined : verify(raw) };
  };
  const isCurrent = (ref: PendingWalkthroughShare, now: number) => now - ref.reservedAt < lifetime;
  return {
    async read(now = Date.now()) {
      const { prior } = await stored();
      return prior && isCurrent(prior, now) ? prior : undefined;
    },
    async reserve(saved: SavedWalkthrough, fence: SavedPresentationFence, stillCurrent: () => boolean) {
      if (saved.owner !== owner || saved.presenter !== binding.person || saved.started !== fence.started) throw failure();
      const { storageKey, prior } = await stored();
      const now = Date.now();
      if ((prior && isCurrent(prior, now)) || !stillCurrent()) return undefined;
      const next = verify({ v: 1, owner, room: saved.room, operationId: crypto.randomUUID(), reservedAt: now, ...fence });
      return await kv.compareExchange?.(storageKey, prior, next, binding.workspace) === true ? next : undefined;
    },
    /** Read exactly this raw key without expiry filtering or coalescing explicit null into a missing key. */
    async readExact(read: (key: string, workspace: string) => Promise<unknown>) {
      const storageKey = await key();
      const values = record(record(await read(storageKey, binding.workspace))?.values);
      if (!values || Object.keys(values).some(name => name !== storageKey)) throw failure();
      return Object.hasOwn(values, storageKey) ? verify(values[storageKey]) : undefined;
    },
    async clear(exact: PendingWalkthroughShare, stillCurrent?: () => boolean) {
      const storageKey = await key();
      return (!stillCurrent || stillCurrent()) &&
        await kv.compareExchange?.(storageKey, verify(exact), undefined, binding.workspace) === true;
    },
  };
}
