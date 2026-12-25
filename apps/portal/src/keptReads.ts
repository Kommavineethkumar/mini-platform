// The last answers behind Projects, "Your work" and a project's own page, kept on this computer (keptHere.ts) so that those pages
// can be read without a connection. They are given only to a page that has nothing to show yet and gets no answer: a check that
// asks for the portal's word now (`withFreshPortalReads`) fails as before, and nothing that is decided or approved is kept.
import { type HostStatus, hostStatus, isSessionEnded, toPortalError } from "./host";
import { ROOT, clear, droppers, enc, put, read, space } from "./keptHere";
import { lookAgain, notReached } from "./reach";
import type { Me } from "./types";

/** What is kept: lists of tasks and projects, their counts, milestones and updates. */
const KEPT = [
  /^\/orgs\/[^/?]+\/tasks(\?assignee=me)?$/,
  /^\/workspaces\/[^/?]+\/(projects|projects\/summary|milestones)$/,
  /^\/projects\/[^/?]+\/(board|summary|milestones|updates\?limit=50)$/,
];
/** The most one answer takes. A longer one is not kept: half a list would say that the rest is gone. */
const ROOM = 400_000;
/** Writes wait this long, so a run of changes is one write. */
const REST_MS = 2_000;

export const isKept = (path: string): boolean => KEPT.some((p) => p.test(path));

interface Due { timer: ReturnType<typeof setTimeout>; value: unknown; workspace: string | undefined }
const due = new Map<string, Due>();
const start = (account: string) => `${ROOT}${enc(account)}/r`;

function write(key: string) {
  const d = due.get(key);
  if (!d) return;
  clearTimeout(d.timer);
  due.delete(key);
  const fits = JSON.stringify(d.value)?.length <= ROOM;
  void put(key, fits ? { at: Date.now(), v: d.value } : undefined, d.workspace);
}
const writeAll = () => { for (const key of [...due.keys()]) write(key); };
if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener("pagehide", writeAll);
  document.addEventListener?.("visibilitychange", () => { if (document.hidden) writeAll(); });
}
droppers.add((prefix) => { for (const [key, d] of due) if (key.startsWith(prefix)) { clearTimeout(d.timer); due.delete(key); } });

/** The portal's own answer. */
export function keepRead(account: string, path: string, value: unknown): void {
  if (!isKept(path)) return;
  const key = start(account) + path, had = due.get(key);
  if (had) clearTimeout(had.timer);
  due.set(key, { value, workspace: space(), timer: setTimeout(() => write(key), REST_MS) });
}

let pages = 0;
/** A page that has nothing to show yet begins to read, until the answer is called. It may get what was kept also while a check elsewhere asks for the portal's word. */
export function pageRead(): () => void {
  pages++;
  return () => { pages--; };
}
export const pageReads = (): boolean => pages > 0;

let asking: Promise<HostStatus> | undefined;
/** Whether the host cannot reach the portal. It has just tried, so it knows; an answer that only went wrong is a failure as before. */
async function cutOff(account: string): Promise<boolean> {
  lookAgain();
  const ask = asking ??= hostStatus().finally(() => { asking = undefined; });
  try { return (await ask)?.portals?.find((p) => p.id === account)?.status === "offline"; } catch { return false; }
}

/** A read failed: what was kept of it when the portal cannot be reached, else the failure. What the person may not read goes. */
export async function keptInstead<T>(account: string, path: string, e: unknown, may: boolean): Promise<T> {
  if (isKept(path)) {
    const key = start(account) + path;
    if (notReached(e)) {
      if (may && await cutOff(account)) {
        const kept = due.has(key) ? { v: due.get(key)!.value } : await read<{ at: number; v?: unknown }>(key, space());
        if (kept?.v !== undefined) return structuredClone(kept.v) as T;
      }
    } else if (!isSessionEnded(e) && ["forbidden", "not_found"].includes(toPortalError(e).code)) void put(key, undefined, space());
  }
  throw e;
}

/** What is kept of organisations, workspaces and projects this person is no longer in. */
export function keepOnlyOf(account: string, me: Me): void {
  const mine = new Set(me.orgs.flatMap((o) => [o, ...(o.workspaces ?? []).flatMap((w) => [w, ...(w.projects ?? [])])]).map((x) => x.id.slice(x.id.lastIndexOf("/") + 1)));
  const prefix = `${start(account)}/`;
  void clear((key) => !mine.has(decodeURIComponent(key.slice(prefix.length).split("/")[1] ?? "")), prefix);
}

/** Test hook: a new start of the app. */
export function forgetReads() { writeAll(); }
