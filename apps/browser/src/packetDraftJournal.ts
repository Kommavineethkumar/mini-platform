import type { Kv } from "@mini/sdk";
import { PACKET_MAX_ENTRIES, PACKET_NOTE_MAX, PACKET_TITLE_MAX, textLooksSecret, urlLooksSecret } from "./core/share";
import { isLocalHost } from "./core/url";
import { isManagedPacketId, isPacketPrepareKey, type PacketAddress, type PacketPreparation, type PreparedPacketReservation } from "./portalShare";
import { isPacketAddress, packetSendKey, type PacketSendScope } from "./packetSendJournal";

export type PacketDraftBase = { packetId: string; snapshotId: string; revision: number };
export type PacketDraftScope = { account: string; workspace: string; author: string; projectId: string; base: PacketDraftBase | null };
type Store = Pick<Kv, "get" | "compareExchange">;
type Page = { url: string; private?: boolean };
type DraftPage = { fingerprint: string; note: string };
export type PacketDraft = {
  version: 1;
  scope: PacketDraftScope;
  salt: string;
  title: string;
  pages: DraftPage[];
};

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(v);
const workspaceId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_:/-]{1,240}$/.test(v);
const fingerprintOk = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const saltOk = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9-]{36}$/.test(v);
const fail = () => new Error("Mini could not verify this private research packet draft.");
const privatePage = () => new Error("This draft contains a private, local, or unsupported page. Nothing was saved.");

function keysOnly(value: unknown, names: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k));
}
function scopeOk(v: unknown): v is PacketDraftScope {
  if (!keysOnly(v, ["account", "workspace", "author", "projectId", "base"]) ||
      !id(v.account) || !workspaceId(v.workspace) || !id(v.author) || !id(v.projectId)) return false;
  const b = v.base;
  return b === null || (keysOnly(b, ["packetId", "snapshotId", "revision"]) && id(b.packetId) && id(b.snapshotId) &&
    typeof b.revision === "number" && Number.isSafeInteger(b.revision) && b.revision >= 1);
}
function identity(s: PacketDraftScope) {
  if (!scopeOk(s)) throw fail();
  return [s.account, s.workspace, s.author, s.projectId,
    s.base && [s.base.packetId, s.base.snapshotId, s.base.revision]];
}
const scopeKey = (s: PacketDraftScope) => JSON.stringify(identity(s));
function scopeCopy(s: PacketDraftScope): PacketDraftScope {
  identity(s);
  return { ...s, base: s.base && { ...s.base } };
}
const key = async (s: PacketDraftScope) => `browser.packet.draft.v1.${await digest(scopeKey(s))}`;

async function digest(s: string): Promise<string> {
  const bytes = new TextEncoder().encode(s);
  const value = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(value)].map(n => n.toString(16).padStart(2, "0")).join("");
}

function eligibleAddress(raw: string) {
  if (typeof raw !== "string" || raw.length > 4096) return false;
  try {
    const u = new URL(raw);
    const hostname = u.hostname.replace(/\.$/, "");
    return u.protocol === "https:" && !u.port && !isLocalHost(hostname) && !urlLooksSecret(raw);
  } catch { return false; }
}
function safeText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && !textLooksSecret(value) &&
    [...value.matchAll(/https?:\/\/[^\s<>"']+/gi)].every(m => eligibleAddress(m[0]));
}

function readValue(value: unknown, scope: PacketDraftScope): PacketDraft | undefined {
  if (value === undefined) return undefined;
  if (!keysOnly(value, ["version", "scope", "salt", "title", "pages"]) || value.version !== 1 ||
      !scopeOk(value.scope) || scopeKey(value.scope) !== scopeKey(scope) || !saltOk(value.salt) ||
      !safeText(value.title, PACKET_TITLE_MAX) || !Array.isArray(value.pages) || value.pages.length > PACKET_MAX_ENTRIES) throw fail();
  const seen = new Set<string>();
  for (const page of value.pages) {
    if (!keysOnly(page, ["fingerprint", "note"]) || !fingerprintOk(page.fingerprint) || seen.has(page.fingerprint) ||
        !safeText(page.note, PACKET_NOTE_MAX)) throw fail();
    seen.add(page.fingerprint);
  }
  return value as unknown as PacketDraft;
}

async function pageFingerprint(salt: string, page: Page): Promise<string | undefined> {
  if (page.private || !eligibleAddress(page.url)) return undefined;
  // Hash the exact address with a per-draft salt. A saved fingerprint can resolve only against current eligible pages,
  // not be used as a URL or recover captured page text.
  return digest(JSON.stringify([salt, page.url]));
}

export async function makePacketDraft(scope: PacketDraftScope, title: string, pages: readonly (Page & { note?: string })[]): Promise<PacketDraft> {
  const binding = scopeCopy(scope);
  if (!safeText(title, PACKET_TITLE_MAX) || pages.length > PACKET_MAX_ENTRIES) throw fail();
  const salt = crypto.randomUUID();
  const selections: DraftPage[] = [];
  for (const page of pages) {
    const fingerprint = await pageFingerprint(salt, page);
    if (!fingerprint) throw privatePage();
    const note = page.note ?? "";
    if (!safeText(note, PACKET_NOTE_MAX)) throw fail();
    selections.push({ fingerprint, note });
  }
  const draft = readValue({ version: 1, scope: binding, salt, title, pages: selections }, binding);
  if (!draft) throw fail();
  return draft;
}

export async function readPacketDraft(kv: Store, scope: PacketDraftScope): Promise<PacketDraft | undefined> {
  const binding = scopeCopy(scope);
  return readValue(await kv.get(await key(binding), binding.workspace), binding);
}

export async function replacePacketDraft(
  kv: Store, scope: PacketDraftScope, expected: PacketDraft | undefined, replacement: PacketDraft | undefined,
): Promise<boolean> {
  const binding = scopeCopy(scope);
  const previous = structuredClone(readValue(expected, binding));
  const next = structuredClone(readValue(replacement, binding));
  const exchanged = await kv.compareExchange?.(await key(binding), previous, next, binding.workspace);
  if (typeof exchanged !== "boolean") throw new Error("This version of Mini cannot safely save this draft.");
  return exchanged;
}

export async function resolvePacketDraft<T extends Page>(
  scope: PacketDraftScope, draft: PacketDraft, candidates: readonly T[],
): Promise<{ page: T | null; note: string }[]> {
  readValue(draft, scope);
  const wanted = new Set(draft.pages.map(p => p.fingerprint));
  const matches = new Map<string, T | null>();
  for (const page of candidates) {
    const fingerprint = await pageFingerprint(draft.salt, page);
    if (fingerprint && wanted.has(fingerprint)) {
      matches.set(fingerprint, matches.has(fingerprint) ? null : page);
    }
  }
  return draft.pages.map(p => ({ page: matches.get(p.fingerprint) ?? null, note: p.note }));
}


type DraftSendOwner = PacketSendScope & { author: string };
type DraftSendHold = { scope: PacketDraftScope; digest: string };
export type DraftPreparation = DraftSendHold & { request: PacketPreparation };
type AtomicDraftStore = {
  kv: Pick<Kv, "get">;
  cap<T = unknown>(capability: string, op: string, args: unknown): Promise<T>;
};
const preparationKey = (scope: PacketSendScope) => `${packetSendKey(scope)}.preparation`;
const holdKey = (scope: PacketSendScope, address: PacketAddress) => `${packetSendKey(scope)}.hold.${address.submissionId}`;
const expectation = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
const draftDigest = (draft: PacketDraft) => digest(JSON.stringify([
  identity(draft.scope), draft.salt, draft.title, draft.pages.map(({ fingerprint, note }) => [fingerprint, note]),
]));
function matchesAddress(scope: PacketDraftScope, address: PacketAddress): boolean {
  return isPacketAddress(address) && scope.projectId === address.projectId
    && (scope.base ? scope.base.packetId === address.packetId && scope.base.revision === address.baseRevision : address.baseRevision === 0);
}
async function atomicDraftSend(
  host: AtomicDraftStore, scope: PacketDraftScope, pending: boolean,
  checks: Record<string, unknown>, entries: Record<string, unknown>, deleteKeys: string[], stage?: "preparation",
): Promise<boolean> {
  const result = await host.cap<{ swapped?: unknown }>("storage.kv", "compareExchangeMany", {
    expectedWorkspace: scope.workspace, checks, entries, deleteKeys,
    packetCheckFact: { author: scope.author, project: scope.projectId, pending, ...(stage ? { stage } : {}) },
  });
  if (typeof result?.swapped !== "boolean") throw new Error("This version of Mini could not safely reserve or finish this saved draft.");
  return result.swapped;
}

function requestForDraft(scope: PacketDraftScope, request: unknown): request is PacketPreparation {
  if (!keysOnly(request, ["projectId", "packetId", "baseRevision", "prepareKey"]) || !isPacketPrepareKey(request.prepareKey)) return false;
  const { prepareKey, projectId, packetId, baseRevision } = request;
  const address = { projectId, packetId, baseRevision, submissionId: prepareKey };
  return isPacketAddress(address) && matchesAddress(scope, address);
}

function checkedPreparation(value: unknown, owner: DraftSendOwner): DraftPreparation | undefined {
  if (value === undefined) return undefined;
  if (!keysOnly(value, ["scope", "digest", "request"]) || !scopeOk(value.scope)
      || value.scope.account !== owner.account || value.scope.workspace !== owner.workspace
      || !fingerprintOk(value.digest) || !requestForDraft(value.scope, value.request)) throw fail();
  return value.scope.author === owner.author ? value as unknown as DraftPreparation : undefined;
}

export const draftPreparationMatchesScope = (marker: DraftPreparation, scope: PacketDraftScope) =>
  scopeKey(marker.scope) === scopeKey(scope);

export async function hasDraftPreparation(kv: Pick<Kv, "get">, scope: PacketSendScope): Promise<boolean> {
  if (!id(scope.account) || !workspaceId(scope.workspace)) throw fail();
  return (await kv.get(preparationKey(scope), scope.workspace)) !== undefined;
}

export async function readDraftPreparation(kv: Pick<Kv, "get">, owner: DraftSendOwner): Promise<DraftPreparation | undefined> {
  if (!id(owner.account) || !workspaceId(owner.workspace) || !id(owner.author)) throw fail();
  return checkedPreparation(await kv.get(preparationKey(owner), owner.workspace), owner);
}

/** Record only the original identity before any Portal call, never the reviewed payload. */
export async function beginDraftPreparation(
  host: AtomicDraftStore, scope: PacketDraftScope, draft: PacketDraft, request: PacketPreparation,
): Promise<DraftPreparation | undefined> {
  const binding = scopeCopy(scope);
  const saved = structuredClone(readValue(draft, binding));
  if (!saved || !requestForDraft(binding, request)) throw fail();
  const marker = { scope: binding, digest: await draftDigest(saved), request: { ...request } };
  const prepared = preparationKey(binding);
  const written = await atomicDraftSend(host, binding, true, {
    [await key(binding)]: expectation(saved), [packetSendKey(binding)]: expectation(undefined), [prepared]: expectation(undefined),
  }, { [prepared]: marker }, [], "preparation");
  return written ? marker : undefined;
}

/** Discard only a prepare-stage marker, never a send or private draft. */
export async function discardDraftPreparation(host: AtomicDraftStore, owner: DraftSendOwner, expected: DraftPreparation): Promise<boolean> {
  const marker = checkedPreparation(expected, owner);
  if (!marker) return false;
  const prepared = preparationKey(owner);
  return atomicDraftSend(host, marker.scope, false, {
    [prepared]: expectation(marker), [packetSendKey(owner)]: expectation(undefined),
  }, {}, [prepared], "preparation");
}

/** Promote only the exact reviewed draft. The marker and held send cannot both authorize dispatch. */
export async function holdPreparedDraftSend(
  host: AtomicDraftStore, owner: DraftSendOwner, expected: DraftPreparation, draft: PacketDraft, receipt: PreparedPacketReservation,
): Promise<boolean> {
  const marker = checkedPreparation(expected, owner);
  if (!marker) return false;
  const { scope, request, digest } = marker;
  const saved = structuredClone(readValue(draft, scope));
  const { address } = receipt;
  if (!saved || await draftDigest(saved) !== digest || receipt.prepareKey !== request.prepareKey
      || !isManagedPacketId(address.submissionId) || !matchesAddress(scope, address)
      || address.packetId !== request.packetId || address.baseRevision !== request.baseRevision) return false;
  const prepared = preparationKey(scope), pending = packetSendKey(scope), linked = holdKey(scope, address);
  return atomicDraftSend(host, scope, true, {
    [prepared]: expectation(marker), [await key(scope)]: expectation(saved), [pending]: expectation(undefined), [linked]: expectation(undefined),
  }, { [pending]: { ...address }, [linked]: { scope, digest } }, [prepared]);
}

/** Reserve one exact versioned send and bind it to this private draft without removing the only saved notes. */
export async function reservePacketDraftSend(
  host: AtomicDraftStore, scope: PacketDraftScope, draft: PacketDraft, address: PacketAddress,
): Promise<boolean> {
  const binding = scopeCopy(scope);
  const validated = readValue(draft, binding);
  if (!validated || !matchesAddress(binding, address)) throw fail();
  const snapshot = structuredClone(validated);
  const savedKey = await key(binding), pendingKey = packetSendKey(binding), linkedKey = holdKey(binding, address);
  return atomicDraftSend(host, binding, true, {
    [savedKey]: expectation(snapshot), [pendingKey]: expectation(undefined), [linkedKey]: expectation(undefined),
    [preparationKey(binding)]: expectation(undefined),
  }, {
    [pendingKey]: structuredClone(address),
    [linkedKey]: { scope: binding, digest: await draftDigest(snapshot) },
  }, []);
}

/** A held send must never go through legacy Forget, even if the signed-in author cannot be verified. */
export async function hasPacketDraftSendHold(
  kv: Pick<Kv, "get">, scope: PacketSendScope, address: PacketAddress,
): Promise<boolean> {
  if (!id(scope.account) || !workspaceId(scope.workspace) || !isPacketAddress(address)) throw fail();
  return (await kv.get(holdKey(scope, address), scope.workspace)) !== undefined;
}

/** Recovery knows the signed-in human separately. Never return another author's private binding for a reused alias. */
export async function readPacketDraftSendHold(
  kv: Pick<Kv, "get">, owner: DraftSendOwner, address: PacketAddress,
): Promise<DraftSendHold | undefined> {
  if (!id(owner.account) || !workspaceId(owner.workspace) || !id(owner.author) || !isPacketAddress(address)) throw fail();
  const held = await kv.get(holdKey(owner, address), owner.workspace);
  if (held === undefined) return undefined;
  if (!keysOnly(held, ["scope", "digest"]) || !scopeOk(held.scope) || !fingerprintOk(held.digest)
      || held.scope.account !== owner.account || held.scope.workspace !== owner.workspace || !matchesAddress(held.scope, address)) throw fail();
  return held.scope.author === owner.author ? { scope: held.scope, digest: held.digest } : undefined;
}

/** Release an unposted reservation or finish a confirmed send. A missing receipt is never confirmation. */
export async function releasePacketDraftSend(
  host: AtomicDraftStore, owner: DraftSendOwner, address: PacketAddress, outcome: "not-posted" | "confirmed",
): Promise<boolean> {
  const hold = await readPacketDraftSendHold(host.kv, owner, address);
  if (!hold) return false;
  const { scope } = hold;
  const pendingKey = packetSendKey(owner), linkedKey = holdKey(owner, address);
  const checks = { [pendingKey]: expectation(address), [linkedKey]: expectation(hold) };
  const deleteKeys = [pendingKey, linkedKey];
  if (outcome === "confirmed") {
    const current = await readPacketDraft(host.kv, scope);
    if (current && await draftDigest(current) === hold.digest) {
      const savedKey = await key(scope);
      checks[savedKey] = expectation(current);
      deleteKeys.push(savedKey);
    }
  }
  return atomicDraftSend(host, scope, false, checks, {}, deleteKeys);
}
