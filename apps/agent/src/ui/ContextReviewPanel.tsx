/**
 * Prompt 35 UI: the per-run context review above the composer, and the
 * "What this run received" view in the Inspector (read from the run's
 * consumed record, never re-derived).
 */
import { Button, ErrorNote, Pill } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { attachmentKey, attachmentRevision, contextItemId,
  type ConsumedContext, type ContextItem, type ContextItemKind, type ContextProblem, type LeftOutReason } from "../core/context-review";
import { MAX_ATTACHMENT_TEXT } from "../core/launch";
import { MAX_PROVENANCE_EXCERPT, type ContextAttachment } from "../core/types";
import { redactSecrets } from "../core/memory/safety";
import type { DraftItemState } from "../core/context-preview";
import type { Controller, UiState } from "./controller";
import { REVIEW_REGION_ID, reviewRows, runSummary, sentTokens, TOKEN_NOTE, tokenText } from "./contextSummary";

const KIND_LABEL: Record<ContextItemKind, string> = {
  attachment: "Attachment",
  pinned: "Pinned",
  instruction: "Project instruction",
  memory: "Memory",
  skill: "Skill",
};

const STATE_LABEL: Record<DraftItemState, string> = {
  unchanged: "Unchanged",
  new: "New since review, not reviewed",
  changed: "Changed since review",
  missing: "No longer available",
  denied: "Access lost",
};

const PROBLEM_LABEL: Record<ContextProblem, string> = {
  changed: "changed since review",
  missing: "no longer available",
  denied: "access lost",
  scope_changed: "moved to another project",
  destination_changed: "model or provider changed",
};

const LEFT_OUT_LABEL: Record<LeftOutReason, string> = {
  removed: "removed by you",
  not_reviewed: "not in the review",
  changed: "changed since review",
  missing: "no longer available",
  denied: "access lost",
  scope_changed: "moved to another project",
  destination_changed: "model or provider changed",
};

function where(scope: { workspace?: string; project?: string }): string {
  return [scope.workspace, scope.project].filter(Boolean).join(" / ") || "No project";
}

function destinationText(d: { provider?: string; model?: string; fallbackModel?: string }): string {
  const main = [d.provider, d.model].filter(Boolean).join(" · ") || "Default model";
  return d.fallbackModel ? `${main} (falls back to ${d.fallbackModel})` : main;
}

type CapturePreview = { revision: string; source: string; excerpt: string; note?: string };

function captureSource(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? redactSecrets((parsed.host + parsed.pathname).slice(0, 240)).text : "";
  } catch { return ""; }
}

// launch.ts stores the original URL in the text and its normalized href as provenance.
// A page title may span lines. Only count extra body text after a matching source and
// unredacted excerpt; a second plausible boundary makes this interpretation ambiguous.
function pagePreviewNote({ text, url, excerpt }: ContextAttachment): string | undefined {
  if (!url || excerpt?.length !== MAX_PROVENANCE_EXCERPT) return;
  let matched = false;
  for (const line of text.matchAll(/^URL: ([^\n]+)\n\n/gm)) {
    if (line.index !== 0 && !text.startsWith("Title: ")) break;
    try { if (new URL(line[1]).href !== url) continue; } catch { continue; }
    const body = text.slice(line.index + line[0].length).trim();
    if (!body.startsWith(excerpt)) continue;
    if (matched || body.length === excerpt.length) return;
    matched = true;
  }
  if (!matched) return;
  // A clipped multiline title can contain the apparent boundary and hide the real one.
  return text.length === MAX_ATTACHMENT_TEXT && text.startsWith("Title: ")
    ? "This preview may omit some attached text."
    : "This preview shows only part of the attached text.";
}

function useCapturePreviews(review: UiState["contextReview"]) {
  const eligible = review?.savedCheckFailed || review?.recheck?.scopeChanged || review?.recheck?.destinationChanged ? undefined : review;
  const { attachments, preview, convId, recheck } = eligible ?? {};
  // Remove/Put back changes only what will be sent, not the bytes or the review the disclosure already checked.
  const input = useMemo(() => attachments && preview ? { attachments, preview } : undefined, [attachments, preview, convId, recheck]);
  const [result, show] = useState<{ input: NonNullable<typeof input>; captures: Map<string, CapturePreview> }>();
  useEffect(() => {
    if (!input) return;
    let active = true;
    const { attachments, preview } = input;
    const revisions = new Map(preview.items.map(item => [item.id, item.revision]));
    const captures = attachments.map(async (a, i) => {
      if (a.kind !== "page") return undefined;
      const id = contextItemId("attachment", preview.scope, attachmentKey(a, i));
      const revision = await attachmentRevision(a);
      if (revision !== revisions.get(id)) return undefined;
      const note = pagePreviewNote(a);
      const excerpt = redactSecrets(a.excerpt ?? "").text;
      const source = a.url ? captureSource(a.url) : "";
      return source || excerpt ? [id, { revision, source, excerpt, note }] as const : undefined;
    });
    void Promise.allSettled(captures).then(rows => {
      if (active) show({ input, captures: new Map(rows.flatMap(row => row.status === "fulfilled" && row.value ? [row.value] : [])) });
    });
    return () => { active = false; };
  }, [input]);
  return result?.input === input ? result?.captures : undefined;
}

function ItemRow({ toggle, item, removed, state, capture, disabled }: {
  toggle: (id: string) => void; item: ContextItem; removed: boolean; state?: DraftItemState; capture?: CapturePreview; disabled?: boolean;
}) {
  const bad = state && state !== "unchanged";
  const labelId = `ctx-review-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  return (
    <li style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: "var(--sp-15) 0", opacity: removed ? 0.55 : 1 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div id={labelId} style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center", flexWrap: "wrap" }}>
          <Pill kind="neutral">{KIND_LABEL[item.kind]}</Pill>
          <span style={{ fontWeight: "var(--fw-medium)", overflowWrap: "anywhere", textDecoration: removed ? "line-through" : undefined }}>{item.label}</span>
          {item.redactions > 0 && <Pill kind="private">{item.redactions} secret{item.redactions === 1 ? "" : "s"} redacted</Pill>}
          {bad && <Pill kind={state === "new" ? "warn" : "danger"}>{STATE_LABEL[state!]}</Pill>}
          {removed && <Pill kind="neutral">Removed</Pill>}
        </div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
          {item.reason}{typeof item.tokens === "number" ? <> · <span title={TOKEN_NOTE}>{tokenText(item.tokens)}</span></> : ""}{item.bytes > 0 ? ` · ${sizeText(item.bytes)}` : ""} · revision <code>{item.revision.slice(0, 8)}</code> · {where(item.scope)}
        </div>
        {!bad && capture?.revision === item.revision && <details style={{ marginBlockStart: "var(--sp-1)" }}>
          <summary style={{ overflowWrap: "anywhere" }}>
            Captured page{capture.source ? `: ${capture.source}` : ""}
            {capture.note && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{capture.note}</span>}
          </summary>
          {capture.excerpt ? <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 180, overflow: "auto" }}>
            {capture.excerpt}
          </pre> : <p>No excerpt was attached.</p>}
        </details>}
      </div>
      <Button size="sm" kind="ghost" describedBy={labelId} pressed={removed} disabled={disabled} onClick={() => toggle(item.id)}>
        {removed ? "Put back" : "Remove"}
      </Button>
    </li>
  );
}

/** An item's size as measured (bytes). Its token size is shown beside it, marked as an estimate (`tokenText`). */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The review of what the next run will read, shown above the composer while a review is open. */
export function ContextReviewPanel({ c, s, onLaunched }: { c: Controller; s: UiState; onLaunched?: (text: string) => void }) {
  const r = s.contextReview;
  const captures = useCapturePreviews(r);
  const pending = useRef<UiState["contextReview"]>();
  const unconfirmed = useRef(new WeakSet<NonNullable<UiState["contextReview"]>>());
  const [, repaint] = useState(0);
  const [sending, setSending] = useState<UiState["contextReview"]>();
  const refreshing = useRef<UiState["contextReview"]>();
  const [checking, setChecking] = useState<UiState["contextReview"]>();
  if (!r) return null;
  const refresh = async () => {
    if (refreshing.current === r) return;
    refreshing.current = r;
    setChecking(r);
    try { await c.refreshReview(r); }
    finally {
      if (refreshing.current === r) { refreshing.current = undefined; setChecking(undefined); }
    }
  };
  const launching = sending === r;
  const uncertain = unconfirmed.current.has(r);
  const launch = async () => {
    if (r.error || pending.current === r || unconfirmed.current.has(r)) return;
    pending.current = r;
    setSending(r);
    let sent = false;
    try { sent = await c.launchReview(undefined, r); }
    catch {
      unconfirmed.current.add(r);
      repaint(n => n + 1);
    } finally {
      if (pending.current === r) { pending.current = undefined; setSending(undefined); }
    }
    if (sent) onLaunched?.(r.text);
  };
  const rows = reviewRows(r);
  const sum = runSummary(r);
  const { kept, stale } = sum;
  return (
    <section id={REVIEW_REGION_ID} tabIndex={-1} role="region" aria-label="Context review: what this run will read" class="ag-context-review"
      style={{ border: "1px solid var(--line)", borderRadius: "var(--r-xl)", padding: "var(--sp-25) var(--sp-3)", margin: "0 0 var(--sp-2)", background: "var(--raised)" }}>
      <header style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline", flexWrap: "wrap" }}>
        <strong>{r.savedCheckFailed ? "Saved context review" : "What this run will read"}</strong>
        {!r.savedCheckFailed && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>
          {kept} of {rows.length} item{rows.length === 1 ? "" : "s"}{sum.tokens !== undefined && kept > 0 ? <> · <span title={TOKEN_NOTE}>{tokenText(sum.tokens)}</span></> : ""}{sum.bytes > 0 ? ` · ${sizeText(sum.bytes)}` : ""} · from {where(r.preview.scope)} · to {destinationText(r.preview.destination)}
        </span>}
      </header>
      {r.notice && <p role="status" style={{ margin: "var(--sp-15) 0" }}>{r.notice}</p>}
      {r.recheck?.scopeChanged && <p role="status" style={{ margin: "var(--sp-15) 0" }}>This chat is now in a different project than when you reviewed it. Review it again.</p>}
      {r.recheck?.destinationChanged && <p role="status" style={{ margin: "var(--sp-15) 0" }}>The model or provider changed since you reviewed it.</p>}
      <ErrorNote error={r.error} />
      {!r.savedCheckFailed && (rows.length === 0
        ? <p class="muted" style={{ margin: "var(--sp-15) 0" }}>This run reads nothing beyond your message.</p>
        : <ul aria-label="Items" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((x) => <ItemRow key={x.item.id} toggle={(id) => void c.toggleReviewItem(id, r)} item={x.item} disabled={launching || uncertain} removed={x.removed} state={x.state} capture={captures?.get(x.item.id)} />)}
          </ul>)}
      {!r.savedCheckFailed && sum.removed > 0 && <p class="muted" style={{ margin: "var(--sp-15) 0 0", fontSize: "var(--fs-sm)" }}>Removed items are not sent. Saved memory, notes and files are unchanged.</p>}
      {!r.savedCheckFailed && r.preview.denied.length > 0 && (
        <div style={{ marginTop: "var(--sp-15)" }}>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Refused by the host, so the run cannot read them:</div>
          <ul aria-label="Refused items" style={{ margin: "var(--sp-05) 0 0", paddingLeft: 18 }}>
            {r.preview.denied.map((d) => <li key={d.id}>{KIND_LABEL[d.kind]}: {d.label} (access denied)</li>)}
          </ul>
        </div>
      )}
      {checking === r && <p role="status">{r.savedCheckFailed ? "Checking saved context…" : "Rebuilding this context review…"}</p>}
      {launching && <p role="status">Sending this reviewed run…</p>}
      {uncertain && <p role="alert">Mini could not confirm whether this run started. Please check the chat before trying again.</p>}
      <footer style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)", flexWrap: "wrap" }}>
        <Button size="sm" kind="primary" disabled={!!r.error || stale || launching || uncertain} title={stale ? "Things changed since the review. Review again first." : undefined} onClick={() => void launch()}>Launch</Button>
        {r.savedCheckFailed
          ? <Button size="sm" disabled={checking === r} onClick={() => void refresh()}>Retry saved context check</Button>
          : stale && <Button size="sm" disabled={checking === r || launching || uncertain} onClick={() => void refresh()}>Review again</Button>}
        <Button size="sm" kind="ghost" disabled={launching} title={launching ? "Wait for Mini to confirm whether the run started." : undefined}
          onClick={() => { if (pending.current !== r) void c.discardReview(r); }}>Cancel review</Button>
      </footer>
    </section>
  );
}

type BlockedReviewProps = { c: Controller; run: Parameters<Controller["reviewRunAgain"]>[0] };

function BlockedReviewAgain({ c, run }: BlockedReviewProps) {
  const checking = useRef(false);
  const [pending, setPending] = useState(false);
  async function review() {
    if (checking.current) return;
    checking.current = true;
    setPending(true);
    try {
      await c.reviewRunAgain(run);
    } finally {
      checking.current = false;
      setPending(false);
    }
  }
  return <>
    <Button size="sm" disabled={pending} onClick={() => void review()}>Review again</Button>
    {pending && <p>Rebuilding this context review…</p>}
  </>;
}

/** What a reviewed run actually received, from its consumed record. */
export function ConsumedContextView({ c, run, consumed }: BlockedReviewProps & { consumed?: ConsumedContext }) {
  if (!consumed) return <p class="muted">This run was not reviewed, so no record of its context was kept.</p>;
  const blocked = consumed.blocked;
  const sent = blocked ? undefined : sentTokens(consumed);
  return (
    <section aria-label="What this run received">
      <p class="muted" style={{ margin: "0 0 var(--sp-15)", fontSize: "var(--fs-sm)" }}>From {where(consumed.scope)} · to {destinationText(consumed.destination)}</p>
      {blocked ? (
        <div role="status" style={{ marginBottom: "var(--sp-2)" }}>
          <strong>The run did not start.</strong> Nothing was sent to the model. These reviewed items had changed:
          <ul style={{ margin: "var(--sp-1) 0", paddingLeft: 18 }}>
            {blocked.problems.map((p) => <li key={p.id}>{p.label ?? p.id}: {PROBLEM_LABEL[p.reason]}</li>)}
          </ul>
          <BlockedReviewAgain key={JSON.stringify([run.conversationId, run.id])} c={c} run={run} />
        </div>
      ) : <>
        <h4 style={{ margin: "var(--sp-15) 0 var(--sp-05)" }}>Sent ({consumed.sent.length}){consumed.sent.length > 0 && sent !== undefined ? <span class="muted" title={TOKEN_NOTE}> · {tokenText(sent)}</span> : null}</h4>
        {consumed.sent.length === 0 ? <p class="muted">Nothing beyond the message.</p> : (
          <ul aria-label="Sent items" style={{ margin: 0, paddingLeft: 18 }}>
            {consumed.sent.map((x) => (
              <li key={x.id}>{KIND_LABEL[x.kind]}: {x.label}{typeof x.tokens === "number" ? <> · <span title={TOKEN_NOTE}>{tokenText(x.tokens)}</span></> : ""} · revision <code>{x.revision.slice(0, 8)}</code>{x.redactions > 0 ? ` · ${x.redactions} secret${x.redactions === 1 ? "" : "s"} redacted` : ""}</li>
            ))}
          </ul>
        )}
      </>}
      {consumed.leftOut.length > 0 && <>
        <h4 style={{ margin: "var(--sp-2) 0 var(--sp-05)" }}>Left out ({consumed.leftOut.length})</h4>
        <ul aria-label="Left out items" style={{ margin: 0, paddingLeft: 18 }}>
          {consumed.leftOut.map((x) => <li key={x.id}>{x.label ?? x.id}: {LEFT_OUT_LABEL[x.reason]}</li>)}
        </ul>
      </>}
    </section>
  );
}
