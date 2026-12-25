// A workspace a link asked for that is not among the person's own: who removed them, or that they cannot open it, as a missing
// project says it (`ProjectUnavailable` in AccessNotices.tsx).
import { LinkButton } from "@mini/kit";
import { toPortalError } from "../host";
import { Note, useResource } from "../kitx";
import * as api from "../portal";
import { noticeFromError } from "../projectaccess";
import { NoticeCard } from "./AccessNotices";

export function WorkspaceUnavailable({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const res = useResource(async () => {
    try { await api.withFreshPortalReads(() => api.projects(id)); return { notice: null, message: "This workspace isn’t in your current list." }; }
    catch (e) {
      const error = toPortalError(e);
      // Only the portal's own refusal says anything about access.
      if (!error.status || error.status === 408 || error.status === 429 || error.status >= 500) throw error;
      return { notice: noticeFromError(e), message: error.message };
    }
  }, [id]);
  if (res.loading && res.data === undefined) return <p class="muted" role="status">Checking workspace access…</p>;
  if (res.error) return <Note icon="warn">Could not check workspace access. <LinkButton disabled={res.loading} onClick={() => void res.reload()}>Retry workspace access</LinkButton></Note>;
  if (!res.data) return null;
  return res.data.notice ? <NoticeCard n={res.data.notice} onChanged={() => { void res.reload(); onChanged?.(); }} /> : <Note icon="lock">{res.data.message}</Note>;
}
