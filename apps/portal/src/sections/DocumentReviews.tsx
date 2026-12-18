// Document reviews of one project (Prompt 32): each review, its notes with where they stand in the latest revision, and
// "Open in Reader" at the exact revision and passage. If no reader can open it here, draw the available page text instead.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Pill, Section, textPx } from "@mini/kit";
import * as api from "../portal";
import { Async, useResource } from "../kitx";
import { fallbackFor, handOffReview, noteWhere, type ReviewNote, type ReviewRef } from "../docReview";

export function DocumentReviews({ projectId }: { projectId: string }) {
  const workspace = mini.context?.workspace;
  return <ProjectReviews key={JSON.stringify([projectId, workspace])} projectId={projectId} workspace={workspace} />;
}

type OpenReview = { id: string; version: number; confirmedRevision: number };

function ProjectReviews({ projectId, workspace }: { projectId: string; workspace?: string }) {
  const list = useResource(() => api.orMissing(api.documentReviews(projectId)), [projectId], !projectId);
  const [open, setOpen] = useState<OpenReview>();
  const active = useRef<typeof open>();
  const sequence = useRef(0);
  useLayoutEffect(() => () => { active.current = undefined; }, []);
  const toggle = (id: string) => {
    const next = active.current?.id === id ? undefined : { id, version: ++sequence.current, confirmedRevision: 0 };
    active.current = next;
    setOpen(next);
  };
  const cachedEmpty = list.data !== undefined && !list.data?.length;
  // A previous empty result does not mean there are still no reviews after a failed refresh.
  if (cachedEmpty && !list.error) return null;
  const visible = cachedEmpty ? { ...list, data: undefined } : list;
  return (
    <Section title="Document reviews">
      <Async res={visible} rows={2}>
        {(rows) => (
          <ul class="portal-list" aria-label="Document reviews">
            {(rows ?? []).map((r) => (
              <li key={r.id} class="portal-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
                <button type="button" class="portal-rowbtn" aria-expanded={open?.id === r.id} onClick={() => toggle(r.id)}>
                  <span style={{ flex: 1, minWidth: 0 }} class="ell">{r.title} · rev {r.latestRevision}</span>
                  <span class="muted">{r.comments} note{r.comments === 1 ? "" : "s"}</span>
                  {r.onOlderRevisions > 0 && <Pill kind="warn">{r.onOlderRevisions} on an older revision</Pill>}
                </button>
                {open?.id === r.id && <ReviewNotes key={`${open.version}:${r.latestRevision}`} open={open} projectId={projectId} listedRevision={r.latestRevision} isOpen={() => active.current === open && mini.context?.workspace === workspace} />}
              </li>
            ))}
          </ul>
        )}
      </Async>
    </Section>
  );
}

function ReviewNotes({ open, projectId, listedRevision, isOpen }: { open: OpenReview; projectId: string; listedRevision: number; isOpen(): boolean }) {
  const { id } = open;
  const detail = useResource(async () => {
    const result = await api.withFreshPortalReads(() => api.documentReview(id));
    if (result.review?.id !== id || result.review.projectId !== projectId) throw new Error("Portal returned a different document review.");
    if (!Number.isSafeInteger(result.review.latestRevision) || result.review.latestRevision < Math.max(listedRevision, open.confirmedRevision)) {
      throw new Error("Portal returned older document review details.");
    }
    return result;
  }, [id, projectId, listedRevision]);
  useLayoutEffect(() => {
    // Keep this open review's confirmed floor even when a changed summary remounts the notes.
    if (detail.data && isOpen()) open.confirmedRevision = Math.max(open.confirmedRevision, detail.data.review.latestRevision);
  }, [detail.data]);
  const [fallback, setFallback] = useState<{ revision: number; view: ReturnType<typeof fallbackFor> } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [opening, setOpening] = useState<"reader" | "page">();
  const flight = useRef<object>();
  const [failedPage, showFailedPage] = useState<{ ref: ReviewRef; revision: number }>();
  const currentFailedPage = useRef<typeof failedPage>();
  const retryFrom = useRef<HTMLButtonElement>();
  const pageText = useRef<HTMLElement>(null);
  const setFailedPage = (page?: typeof failedPage) => { currentFailedPage.current = page; showFailedPage(page); };
  useLayoutEffect(() => {
    if (!fallback || !failedPage) return;
    const source = retryFrom.current;
    retryFrom.current = undefined;
    if (isOpen() && source?.isConnected && source.ownerDocument.hasFocus()
      && source.ownerDocument.activeElement === source) pageText.current?.focus();
    setFailedPage();
  }, [fallback, failedPage]);
  useLayoutEffect(() => () => { flight.current = undefined; }, []);
  const openRef = async (ref: ReviewRef, revision: number, retry?: NonNullable<typeof failedPage>) => {
    if (!isOpen() || flight.current || ref.reviewId !== id || ref.revision !== revision ||
        (retry && currentFailedPage.current !== retry)) return;
    const request = {};
    flight.current = request;
    const current = () => isOpen() && flight.current === request;
    setOpening(retry ? "page" : "reader");
    setError("");
    setNotice("");
    setFallback(null);
    if (!retry) setFailedPage();
    let readingPage = !!retry;
    try {
      if (!retry) {
        const r = await handOffReview((req) => mini.intents.send(req), ref);
        if (!current()) return;
        if (r === "pending") { setNotice("Reader is waiting for approval in Requests."); return; }
        if (r === "failed") { setError("Mini could not confirm that Reader opened this review."); return; }
        if (r !== "unavailable") return;
        readingPage = true;
        setOpening("page");
      }
      const page = await api.withFreshPortalReads(() => api.documentRevisionText(id, revision));
      if (!current()) return;
      if (page.review?.id !== id || page.review.projectId !== projectId) throw new Error("Portal returned a different document review.");
      if (page.revision.revision !== revision) throw new Error("Portal returned a different review revision.");
      if (!page.pages.some(p => p.page === ref.page)) throw new Error(`Portal did not include page ${ref.page} of this revision.`);
      if (retry) currentFailedPage.current = undefined;
      setFallback({ revision, view: fallbackFor(page, ref) });
    } catch (e) {
      if (current()) {
        retryFrom.current = undefined;
        setError(e instanceof Error ? e.message : String(e));
        if (readingPage) setFailedPage(retry ?? { ref, revision });
      }
    } finally {
      if (flight.current === request) { flight.current = undefined; setOpening(undefined); }
    }
  };
  const openNote = (n: ReviewNote) => {
    if (!isOpen() || flight.current) return;
    const ref = n.reference;
    if (ref.reviewId !== id || ref.revision !== n.revision || ref.commentId !== n.id ||
      ref.page !== n.anchor.page || (ref.quote ?? null) !== n.anchor.quote) {
      setFailedPage(); setFallback(null); setNotice(""); setError("This note does not match its Reader link. Reopen the review to check it again.");
      return;
    }
    return openRef(ref, n.revision);
  };
  return (
    <Async res={detail} rows={2}>
      {(d) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-15) 0" }}>
          {/* A review with no notes yet is still openable: the latest revision, page 1 (ruling 30). */}
          <Button size="sm" kind="ghost" disabled={!!opening} onClick={() => void openRef({ reviewId: d.review.id, revision: d.review.latestRevision, page: 1 }, d.review.latestRevision)}>Open in Reader</Button>
          {d.comments.length === 0 && <div class="muted">No notes yet.</div>}
          {d.comments.map((n, index) => (
            <div key={n.id} style={{ fontSize: textPx(12.5) }}>
              <div><b>{n.cites.text}</b></div>
              <div class="muted">{noteWhere(n)}</div>
              <div>{n.author.name}: {n.body}</div>
              {n.replies.map((r) => <div key={r.id} style={{ paddingLeft: "var(--sp-25)" }}>{r.author.name}: {r.body} <span class="muted">{r.cites.text}</span></div>)}
              <Button size="sm" kind="ghost" disabled={!!opening}
                label={`Open in Reader: note ${index + 1}, revision ${n.revision}, page ${n.anchor.page}`}
                onClick={() => void openNote(n)}>Open in Reader</Button>
            </div>
          ))}
          {(opening || notice) && <p role="status" class="muted">
            {opening === "reader" ? "Checking Reader…" : opening === "page" ? "Reading page text…" : notice}
          </p>}
          {error && <div role="alert" class="muted">{error}</div>}
          {failedPage && <button key="retry-page" type="button" class="btn sm" aria-disabled={opening ? "true" : undefined}
            aria-busy={opening ? "true" : undefined} onClick={event => {
              // Keep the retry focusable while reading, but never allow a second exact request.
              if (!isOpen() || flight.current || currentFailedPage.current !== failedPage) return;
              const source = event.currentTarget;
              retryFrom.current = event.detail === 0 && source.ownerDocument.hasFocus()
                && source.ownerDocument.activeElement === source ? source : undefined;
              void openRef(failedPage.ref, failedPage.revision, failedPage);
            }}>Retry page text</button>}
          {fallback && (
            <section key="fallback-text" ref={pageText} tabIndex={-1} aria-label={`${fallback.view.hasText ? "Text of revision" : "Revision"} ${fallback.revision}, page ${fallback.view.page}`} style={{ padding: "var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--fill2)" }}>
              <div class="muted">Reader isn’t available here. Revision {fallback.revision}, page {fallback.view.page}.</div>
              {fallback.view.hasText
                ? <p style={{ whiteSpace: "pre-wrap" }}>{fallback.view.before}{fallback.view.quote && <mark>{fallback.view.quote}</mark>}{fallback.view.after}</p>
                : <p>This page has no text layer. A PDF reader is needed to see the original page.</p>}
            </section>
          )}
        </div>
      )}
    </Async>
  );
}
