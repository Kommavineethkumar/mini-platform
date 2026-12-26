// A task's comments, read as one account whatever organisation is on screen when the answer comes
// (`GET /tasks/{id}/comments`).
import type { HandoverComment } from "@mini/briefs/handover";
import { mini, toPortalError } from "./host";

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
