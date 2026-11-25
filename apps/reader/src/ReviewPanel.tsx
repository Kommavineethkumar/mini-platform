// The review side panel (Prompt 32): notes on the revision that is open, where each one stands in the latest copy, the
// accessible page-text fallback, and — for a PDF from this device — the explicit "share for review" step that shows what
// leaves before anything is sent. All Portal calls go through `ReviewClient` (review.ts).
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { anchorFor, explainReview, noteStatus, sharePlan, uploadBody, type Note, type ReviewClient, type ReviewRef, type ReviewView, type RevisionPages } from "./review";

export interface ActiveReview {
  view: ReviewView;
  /** The revision on screen. */
  revision: number;
  /** Its page text, the fallback when a passage cannot be shown exactly or Reader cannot draw it. */
  pages: RevisionPages["pages"];
  textLayer: boolean;
  /** The note the link pointed at, when it could not be placed exactly on the page. */
  inexact?: { page: number; reason: string } | null;
  /** The session's document generation this review was opened into; another document means no review. */
  generation: number;
}

export interface ProjectChoice { projectId: string; label: string }

export interface ReviewPanelProps {
  client: ReviewClient | null;
  /** Why there is no client (no Portal account here, or Reader not allowed to reach it). */
  unavailable: string;
  active: ActiveReview | null;
  page: number;
  /** For sharing (only once its text is read, so a PDF with text is never shared as a scan): the open file's base name, bytes (null when it cannot be shared) and page text. */
  local: { name: string; bytes: Uint8Array | null; texts: string[]; title: string; textReady: boolean } | null;
  projects: () => Promise<ProjectChoice[]>;
  selection: () => string;
  onOpen: (ref: ReviewRef) => void;
  onGoto: (note: Note) => void;
  onChanged: (view: ReviewView) => void;
  onClose: () => void;
}

export function ReviewPanel(p: ReviewPanelProps) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(explainReview(e)); } finally { setBusy(false); } };

  return (
    <aside class="side review" aria-label="Review" data-mini-region="review" data-mini-region-label="Review panel" onKeyDown={(e) => { if (e.key === "Escape") p.onClose(); }}>
      <div class="side-head">
        <h2 class="review-title">{p.active ? p.active.view.review.title : "Review"}</h2>
        <button type="button" class="tool plain" aria-label="Close review" onClick={p.onClose}><Icon name="x" size={14} /></button>
      </div>
      <div class="side-body">
        {!p.client ? <p class="empty" role="note">{p.unavailable}</p>
          : p.active ? <Thread {...p} active={p.active} busy={busy} run={run} />
          : p.local ? <Share {...p} local={p.local} client={p.client} busy={busy} run={run} />
          : <p class="empty">Open a PDF to share it for review, or open a review link.</p>}
        {error && <p class="err-line" role="alert">{error}</p>}
      </div>
    </aside>
  );
}

function Thread(p: ReviewPanelProps & { active: ActiveReview; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const { view, revision } = p.active;
  const latest = view.review.latestRevision;
  const meta = view.revisions.find((r) => r.revision === revision)!;
  const [body, setBody] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const pageText = p.active.pages.find((x) => x.page === p.page);
  const mine = view.comments.filter((n) => n.revision === revision);
  const older = view.comments.filter((n) => n.revision !== revision);
  const passage = anchorFor(pageText?.text ?? "", p.selection());
  const add = () => p.run(async () => {
    await p.client!.comment(view.review.id, meta, p.page, body, passage);
    setBody("");
    p.onChanged(await p.client!.view(view.review.id));
  });
  const reply = (n: Note) => p.run(async () => {
    await p.client!.reply(view.review.id, n.id, replies[n.id] ?? "");
    setReplies((r) => ({ ...r, [n.id]: "" }));
    p.onChanged(await p.client!.view(view.review.id));
  });
  return (
    <>
      <p class="rev-line">Revision {revision} of {latest} · {meta.fileName}</p>
      {revision < latest && (
        <p class="rev-newer" role="note">A newer revision exists. Notes stay on the revision they were written on.
          <button type="button" class="link" onClick={() => p.onOpen({ reviewId: view.review.id, revision: latest, page: 1 })}>Open revision {latest}</button></p>
      )}
      {(p.active.inexact || !p.active.textLayer) && <Fallback page={p.page} text={pageText} reason={p.active.inexact?.reason ?? "no_text"} />}
      <form class="note-form" onSubmit={(e) => { e.preventDefault(); if (body.trim()) void add(); }}>
        <label for="note-body">Comment on {passage ? "the selected passage" : `page ${p.page}`}</label>
        {passage && <blockquote class="note-quote">“{passage.quote}”</blockquote>}
        {!passage && p.selection() && <p class="note-status">The selection is not on page {p.page}'s text, so this comment applies to the whole page.</p>}
        <textarea id="note-body" rows={3} value={body} maxLength={4000} onInput={(e) => setBody((e.currentTarget as HTMLTextAreaElement).value)} />
        <button type="submit" class="open-primary" disabled={p.busy || !body.trim()}>Add comment</button>
      </form>
      <h3 class="notes-h">On this revision ({mine.length})</h3>
      <NoteList notes={mine} {...p} replies={replies} setReplies={setReplies} reply={reply} />
      {older.length > 0 && <><h3 class="notes-h">On other revisions ({older.length})</h3><NoteList notes={older} {...p} replies={replies} setReplies={setReplies} reply={reply} /></>}
    </>
  );
}

function NoteList(p: ReviewPanelProps & { notes: Note[]; busy: boolean; replies: Record<string, string>; setReplies: (f: (r: Record<string, string>) => Record<string, string>) => void; reply: (n: Note) => void }) {
  if (!p.notes.length) return <p class="empty">No comments yet.</p>;
  return (
    <ul class="notes">
      {p.notes.map((n) => (
        <li key={n.id} class={n.outdated ? "note old" : "note"}>
          <button type="button" class="note-go" onClick={() => p.onGoto(n)} aria-label={`Go to ${n.cites.text}`}>{n.cites.text}</button>
          <p class="note-status">{noteStatus(n, p.active?.view.revisions.find((r) => r.revision === n.onLatest.revision)?.pages)}</p>
          <p class="note-body"><b>{n.author.name}:</b> {n.body}</p>
          {n.replies.map((r) => <p key={r.id} class="note-reply"><b>{r.author.name}:</b> {r.body} <span class="cites">{r.cites.text}</span></p>)}
          <form onSubmit={(e) => { e.preventDefault(); if ((p.replies[n.id] ?? "").trim()) p.reply(n); }}>
            <input class="inp" aria-label={`Reply to ${n.author.name}`} placeholder="Reply" value={p.replies[n.id] ?? ""} onInput={(e) => { const v = (e.currentTarget as HTMLInputElement).value; p.setReplies((r) => ({ ...r, [n.id]: v })); }} />
          </form>
        </li>
      ))}
    </ul>
  );
}

/** The accessible text fallback: the page's own text, or a plain statement that it has none. */
export function Fallback({ page, text, reason }: { page: number; text?: { text: string; hasText: boolean }; reason: string }) {
  return (
    <section class="fallback" aria-label={`Text of page ${page}`}>
      {reason === "passage_not_found" && <p class="note-status">The exact passage could not be marked on the page. Here is the page's text.</p>}
      {text?.hasText ? <p class="fallback-text" tabIndex={0}>{text.text}</p> : <p class="fallback-text">Page {page} has no text layer (it looks like a scan). Comments on it apply to the whole page.</p>}
    </section>
  );
}

function Share(p: ReviewPanelProps & { local: NonNullable<ReviewPanelProps["local"]>; client: ReviewClient; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [projects, setProjects] = useState<ProjectChoice[] | null>(null);
  const [project, setProject] = useState("");
  const [reviews, setReviews] = useState<{ id: string; title: string; latestRevision: number }[]>([]);
  const [target, setTarget] = useState("new");
  const [title, setTitle] = useState(p.local.title);
  useEffect(() => { void p.projects().then((c) => { setProjects(c); setProject(c[0]?.projectId ?? ""); }, () => setProjects([])); }, []);
  useEffect(() => { if (project) void p.client.list(project).then((r) => setReviews(r.reviews), () => setReviews([])); }, [project]);
  if (!p.local.textReady) return <p class="empty" role="status">Reading the PDF's text first, so teammates can quote it…</p>;
  if (!p.local.bytes) return <p class="empty">This PDF was read in slices because it is large, so it cannot be shared for review.</p>;
  const plan = sharePlan(p.local.name, p.local.bytes.length, p.local.texts);
  const send = () => p.run(async () => {
    const body = uploadBody(plan, p.local.bytes!, p.local.texts);
    const existing = reviews.find((r) => r.id === target);
    const view = existing ? await p.client.revise(existing.id, existing.latestRevision, body) : await p.client.share(project, title.trim(), body);
    p.onChanged(view);
  });
  return (
    <form class="share" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label for="share-project">Project</label>
      <select id="share-project" value={project} onChange={(e) => setProject((e.currentTarget as HTMLSelectElement).value)} disabled={!projects?.length}>
        {(projects ?? []).map((c) => <option key={c.projectId} value={c.projectId}>{c.label}</option>)}
      </select>
      <label for="share-target">Share as</label>
      <select id="share-target" value={target} onChange={(e) => setTarget((e.currentTarget as HTMLSelectElement).value)}>
        <option value="new">A new review</option>
        {reviews.map((r) => <option key={r.id} value={r.id}>Revision {r.latestRevision + 1} of “{r.title}”</option>)}
      </select>
      {target === "new" && <><label for="share-title">Title</label><input id="share-title" class="inp" value={title} maxLength={120} onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)} /></>}
      <section class="leaves" aria-label="What leaves this device">
        <h3 class="notes-h">What leaves this device</h3>
        <ul>
          <li>This one file, named <b>{plan.fileName}</b> ({Math.ceil(plan.bytes / 1024)} KB). Not its folder, and no other file.</li>
          <li>The text of its {plan.pages} pages ({plan.textPages ? `${plan.textChars} characters on ${plan.textPages} pages` : "it has no text layer"}), so teammates without Reader can read it.</li>
          <li>Only people who can see the chosen project can open it.</li>
        </ul>
        {plan.tooBig && <p class="err-line" role="alert">This PDF is too large to share for review (the limit is 256 KB).</p>}
      </section>
      <button type="submit" class="open-primary" disabled={p.busy || plan.tooBig || !project || (target === "new" && !title.trim())}>Share for review</button>
    </form>
  );
}
