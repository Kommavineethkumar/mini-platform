// Stain (labs, moonshots.html#stain): what feeds the wash, beyond the run itself (core/stain-wash.ts).
//
// - People: in a team workspace, the person's own address and the workspace's members, read from their own portal through
//   the `portal.api` capability the Agent already has (`GET /me`, `GET /workspaces/<id>/members`). Kept in memory only, for
//   the account and workspace they were read in, and read again when either changes. A personal workspace has no portal
//   account, so it feeds nothing. Mini keeps no contact book the Agent can read, so contacts stay empty.
// - Sent: the addresses of sends the person allowed that ran and carried nothing from a web page (`sentRecipients`), kept
//   in the Agent's own local storage on this device, per workspace, capped, so a reload does not lose them. Forgotten from
//   the memory sheet (StainSent.tsx).
//
// None of this changes a call, the stain the host is told about or the host's card: a wash only changes what the Agent's
// card says, and the host still asks with only Allow once and Don't allow.
import type { Context } from "@mini/types";
import { normalizeStain } from "../core/stain";

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** An address as the wash compares it (normalised, lower-cased), or undefined when it is not one. */
export function stainAddress(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const n = normalizeStain(v).toLowerCase();
  return n.length <= 254 && EMAIL.test(n) ? n : undefined;
}

// ---------------------------------------------------------------- people, from the person's own portal

/** The most workspace members kept for the wash. */
export const MAX_STAIN_MEMBERS = 500;

export interface StainPeople {
  /** The account and workspace they were read in. */
  key: string;
  own: string[];
  members: { name: string; address: string }[];
}

type PortalLike = { context?: Context; portal?: { request: <T>(account: string, method: string, path: string) => Promise<T> } };

const bare = (id: string) => id.split("/").at(-1) ?? "";

/** The account and team workspace people can be read for, or undefined (a personal or local workspace). */
export function stainPeopleKey(c: Context | undefined): string | undefined {
  if (!c?.account || !c.workspace || c.workspace.startsWith("local:") || !bare(c.workspace)) return undefined;
  return `${c.account}\n${bare(c.workspace)}`;
}

/** The person's own address from `GET /me`, read defensively. */
export function ownFromMe(me: unknown): string[] {
  const a = isRecord(me) && isRecord(me.user) ? stainAddress(me.user.email) : undefined;
  return a ? [a] : [];
}

/** Workspace members from `GET /workspaces/<id>/members`, read defensively: valid addresses only, no repeats, not the person. */
export function membersFrom(list: unknown, own: readonly string[]): { name: string; address: string }[] {
  const rows = isRecord(list) && Array.isArray(list.members) ? list.members : [];
  const out: { name: string; address: string }[] = [];
  const seen = new Set(own);
  for (const r of rows) {
    if (!isRecord(r)) continue;
    const address = stainAddress(r.email);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push({ name: typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim().slice(0, 80) : "", address });
    if (out.length >= MAX_STAIN_MEMBERS) break;
  }
  return out;
}

/**
 * Read the person's own address and their team workspace's members, or undefined when there is no team workspace or no
 * portal. A read that fails gives an empty list for its part, never an error: the wash then has less to go on, and the
 * values stay marked.
 */
export async function loadStainPeople(mini: PortalLike): Promise<StainPeople | undefined> {
  const c = mini.context;
  const key = stainPeopleKey(c);
  if (!key || !c?.account || typeof mini.portal?.request !== "function") return undefined;
  const account = c.account;
  const [me, ms] = await Promise.allSettled([
    mini.portal.request<unknown>(account, "GET", "/me"),
    mini.portal.request<unknown>(account, "GET", `/workspaces/${encodeURIComponent(bare(c.workspace))}/members`),
  ]);
  const own = me.status === "fulfilled" ? ownFromMe(me.value) : [];
  const members = ms.status === "fulfilled" ? membersFrom(ms.value, own) : [];
  return { key, own, members };
}

// ---------------------------------------------------------------- sent, kept on this device

/** The Agent's own local storage key for addresses the person allowed a clean send to. */
export const STAIN_SENT_KEY = "mini.agent.stainSent.v1";
/** The most addresses kept, across workspaces; the oldest goes first. */
export const MAX_STAIN_SENT = 200;

export interface StainSentEntry {
  address: string;
  /** The workspace the send ran in: an address counts only in its own workspace. */
  workspace: string;
  /** When it was last allowed. */
  at: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const local = (): StorageLike | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** Keep only well-formed entries, one per address and workspace (the newest), newest last, capped. */
export function cleanStainSent(raw: unknown): StainSentEntry[] {
  const by = new Map<string, StainSentEntry>();
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!isRecord(e) || typeof e.workspace !== "string" || !e.workspace || e.workspace.length > 200) continue;
    const address = stainAddress(e.address);
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0;
    if (!address) continue;
    const k = `${e.workspace}\n${address}`;
    const had = by.get(k);
    if (!had || had.at <= at) by.set(k, { address, workspace: e.workspace, at });
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-MAX_STAIN_SENT);
}

export function readStainSent(store: StorageLike | undefined = local()): StainSentEntry[] {
  try {
    const raw = store?.getItem(STAIN_SENT_KEY);
    return raw ? cleanStainSent(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function write(list: StainSentEntry[], store: StorageLike | undefined): void {
  try {
    if (!list.length) store?.removeItem(STAIN_SENT_KEY);
    else store?.setItem(STAIN_SENT_KEY, JSON.stringify(list));
  } catch {
    // full or blocked storage: the list lives on in memory for this session
  }
}

/**
 * Add addresses the person allowed a clean send to, in `workspace`. Returns the new list, or undefined when nothing new was
 * added (an address already kept is not written again, so a run's every update does not touch storage).
 */
export function rememberStainSent(list: readonly StainSentEntry[], addresses: readonly string[], workspace: string | undefined, now: number, store: StorageLike | undefined = local()): StainSentEntry[] | undefined {
  if (!workspace || !addresses.length) return undefined;
  const have = new Set(list.filter((e) => e.workspace === workspace).map((e) => e.address));
  const fresh = [...new Set(addresses.map(stainAddress).filter((a): a is string => !!a && !have.has(a)))];
  if (!fresh.length) return undefined;
  const next = cleanStainSent([...list, ...fresh.map((address) => ({ address, workspace, at: now }))]);
  write(next, store);
  return next;
}

/** Forget one kept address (in one workspace), or every kept address of a workspace when `address` is left out. */
export function forgetStainSent(list: readonly StainSentEntry[], workspace: string | undefined, address?: string, store: StorageLike | undefined = local()): StainSentEntry[] {
  const a = address === undefined ? undefined : stainAddress(address) ?? address;
  const next = list.filter((e) => e.workspace !== workspace || (a !== undefined && e.address !== a));
  write(next, store);
  return next;
}

/** The kept addresses of one workspace, newest first. */
export const stainSentIn = (list: readonly StainSentEntry[], workspace: string | undefined): StainSentEntry[] =>
  workspace ? list.filter((e) => e.workspace === workspace).sort((a, b) => b.at - a.at) : [];
