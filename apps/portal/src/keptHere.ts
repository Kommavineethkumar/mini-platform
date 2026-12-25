// What the Portal app keeps on this computer to show without a connection: who the person is on an account, their list of
// conversations, and the last page of the ones they were in lately. It is shown only while the portal gives no answer, and goes
// when the portal says the person may no longer read it. Mini stores an app's data encrypted, in the workspace it was read in.
import { mini } from "./host";
import type { Me } from "./types";

export const enc = encodeURIComponent;
export const ROOT = "kept/";
const DAYS = 30 * 86_400_000;

export const space = () => mini.context?.workspace;
const isKept = (v: unknown): v is { at: number } => !!v && typeof v === "object" && typeof (v as { at?: unknown }).at === "number";
export async function read<T extends { at: number }>(key: string, workspace: string | undefined): Promise<T | null> {
  try { const v = await mini.kv.get<unknown>(key, workspace); return isKept(v) && Date.now() - v.at < DAYS ? v as T : null; } catch { return null; }
}
/** Not kept is no fault: there is less to read without a connection. */
export async function put(key: string, v: unknown, workspace: string | undefined): Promise<void> {
  try { await (v === undefined ? mini.kv.delete(key, workspace) : mini.kv.set(key, v, workspace)); } catch { /* as above */ }
}

// ---------------------------------------------------------------- the account

const meKey = (account: string) => `${ROOT}${enc(account)}/me`;
const told = new Map<string, string>();
/** Who the person is and which organisations they are in, written when it changed. */
export function keepMe(account: string, me: Me): void {
  const key = meKey(account), words = JSON.stringify(me);
  if (told.get(key) === words) return;
  told.set(key, words);
  void put(key, { at: Date.now(), me }, space());
}
export async function keptMe(account: string): Promise<Me | null> {
  const v = await read<{ at: number; me?: Me }>(meKey(account), space());
  return v?.me?.user?.id && Array.isArray(v.me.orgs) ? v.me : null;
}
/** Told which keys go, so that nothing still waiting to be written brings them back. */
export const droppers = new Set<(prefix: string) => void>();
/** Everything kept of an account: its sign-in is gone. */
export async function forgetAccount(account: string): Promise<void> {
  told.delete(meKey(account));
  for (const drop of droppers) drop(`${ROOT}${enc(account)}/`);
  await clear((key) => key.startsWith(`${ROOT}${enc(account)}/`));
}
/** What is kept of accounts that are no longer connected to this Mini. */
export const forgetOthers = (accounts: readonly string[]): Promise<void> => {
  const stay = accounts.map((a) => `${ROOT}${enc(a)}/`);
  return clear((key) => !stay.some((p) => key.startsWith(p)));
};
/** The keys under `prefix` for which `gone` holds. */
export async function clear(gone: (key: string) => boolean, prefix = ROOT): Promise<void> {
  const workspace = space();
  try { for (const key of await mini.kv.list(prefix, workspace)) if (gone(key)) await put(key, undefined, workspace); } catch { /* the next start tries again */ }
}

/** Test hook: a new start of the app. */
export const forgetTold = () => told.clear();
