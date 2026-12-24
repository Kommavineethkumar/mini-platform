// A task's comments, read and written as one account whatever organisation is on screen when the answer comes
// (`GET` / `POST /tasks/{id}/comments`).
import type { HandoverComment } from "@mini/briefs/handover";
import { mini, toPortalError } from "./host";
import { clearPortalGetCache } from "./portal";

const pathOf = (task: string) => `/tasks/${encodeURIComponent(task)}/comments`;

function commentOf(raw: unknown): HandoverComment | null {
  const r = raw as Partial<HandoverComment> | null | undefined;
  if (typeof r?.id !== "string" || typeof r.author?.id !== "string" || typeof r.body !== "string") return null;
  return { id: r.id, author: { id: r.author.id, name: String(r.author.name ?? "") }, from: r.from ?? null, body: r.body, createdAt: Number(r.createdAt) || 0 };
}

export async function taskComments(account: string, task: string): Promise<HandoverComment[]> {
  try {
    const r = await mini.portal.request<{ comments?: unknown[] }>(account, "GET", pathOf(task), undefined);
    return (r?.comments ?? []).map(commentOf).filter((c): c is HandoverComment => c !== null);
  } catch (e) { throw toPortalError(e); }
}

/** The comment as the portal keeps it, or null when it took it without saying so. */
export async function addTaskComment(account: string, task: string, body: string): Promise<HandoverComment | null> {
  try { return commentOf((await mini.portal.request<{ comment?: unknown }>(account, "POST", pathOf(task), { body }))?.comment); }
  catch (e) { throw toPortalError(e); }
  finally { clearPortalGetCache(account); }
}

/** Whether a failed write may still have reached the portal: no answer, a timeout, or a fault on its side. */
export function maybeSent(e: unknown): boolean {
  const { status, code } = toPortalError(e);
  if (code === "forbidden" || code === "not_found" || code === "invalid_input" || code === "conflict") return false;
  return !status || status === 408 || status >= 500 || code === "timeout";
}
