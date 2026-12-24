import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Pill } from "@mini/kit";
import * as api from "../portal";
import { Note, toast } from "../kitx";
import { toPortalError } from "../host";
import { CHANGE_LABEL, FRESHNESS_TEXT, canPublishThrough, describeDecision, describeDeciding, isStale, publishFailure, recheckSummary, summarize, viewOf, type Change, type ImpactCase, type ImpactGroup, type Preview } from "../policyImpact";

const KIND: Record<Change, "danger" | "ok" | "warn" | "neutral"> = { becomes_blocked: "danger", newly_allowed: "ok", approver_changed: "warn", unchanged: "neutral" };

type Props = { account: string; person: string; org: string; draftKey: string; onClose: () => void; onPublished: () => Promise<void> };

/** A report only belongs to the account, reviewer and saved draft that opened it. */
export function PolicyImpact(props: Props) {
  return <Review key={JSON.stringify([props.account, props.person, props.org, props.draftKey])} {...props} />;
}

function Review({ account, person, org, onClose, onPublished }: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const live = useRef(false);
  const locked = useRef(false);
  const request = useMemo(() => api.policyImpactFor(account), [account]);
  const current = () => live.current && api.getAccount() === account;
  const close = () => { live.current = false; onClose(); };

  const load = async () => {
    if (locked.current || !current()) return;
    locked.current = true;
    setBusy(true); setPreview(null); setError(null); setNotice(null);
    try {
      const next = await request.create(org, "agent");
      if (!current()) return;
      if (!next?.preview?.id || next.preview.orgId !== org || next.preview.area !== "agent" ||
          next.preview.createdBy !== person || !next.report) throw new Error("Portal did not confirm a preview for this reviewer and organisation.");
      setPreview(next);
    } catch (e) { if (current()) setError(toPortalError(e).message); }
    finally { locked.current = false; if (current()) setBusy(false); }
  };
  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, []);

  const view = useMemo(() => (preview ? viewOf(preview.report) : null), [preview]);
  const stale = isStale(preview);

  const publish = async () => {
    if (locked.current || !current() || !preview || !canPublishThrough(preview)) return;
    locked.current = true; setBusy(true);
    try {
      const r = await request.publish(org, preview.preview.id, "agent");
      if (!current()) return;
      toast("Agent policy published. " + recheckSummary(r.freshAuthorizationRequired), "ok");
      await onPublished();
      if (current()) close();
    } catch (e) {
      if (!current()) return;
      const f = publishFailure(e);
      if (f.stale) {
        setNotice(f.message);
        setPreview({ ...preview, preview: { ...preview.preview, stale: true, freshness: "draft_changed" } });
      } else toast(f.message, "error");
    } finally { locked.current = false; if (current()) setBusy(false); }
  };

  return (
    <Dialog title="Impact of the Agent policy draft" sub="Compares the rules in force with the draft for sample teams and work orders. Nothing is run and no policy changes." width={760} onClose={close}
      footer={<>
        <Button onClick={close}>Close</Button>
        <Button disabled={busy} onClick={load}>{preview ? "Run preview again" : "Run preview"}</Button>
        <Button kind="primary" disabled={busy || !canPublishThrough(preview)} onClick={publish} title={stale ? "Run the preview again first" : undefined}>Publish this draft</Button>
      </>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }} aria-busy={busy}>
        {busy && !preview && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Running the preview…</div>}
        {error && <div role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{error}</div>}
        {notice && <div role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{notice}</div>}
        {preview && stale && <Note icon="warn">{FRESHNESS_TEXT[preview.preview.freshness === "fresh" ? "draft_changed" : preview.preview.freshness]}</Note>}
        {view && preview && <>
          <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{summarize(view)}</div>
          {view.warnings.map((w, i) => <Note key={i} icon="warn">{w.message}</Note>)}
          {view.unevaluated.length > 0 && <Note icon="warn">Not evaluated: {view.unevaluated.join(", ")}.</Note>}

          <CaseSection title="Queued — not started" help="These start under the new policy once it is in force." groups={view.queued} />
          <CaseSection title="Running — already started" help="These keep the decision they started with, but each next protected action is checked again under the new policy." groups={view.running} />

          {view.recheck.length > 0 && (
            <Note icon="lock">A fresh authorisation check is required before the next protected action of {view.recheck.length === 1 ? "this case" : `these ${view.recheck.length} cases`}: {view.recheck.map((c) => c.orderId).join(", ")}.</Note>
          )}

          <div>
            <div style={{ fontSize: "var(--pt-fs-sm)", fontWeight: "var(--fw-medium)", marginBottom: "var(--sp-15)" }}>Effective rules per team</div>
            {preview.report.teams.map((t) => (
              <div key={t.teamId} style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) 0" }}>
                <div style={{ fontSize: "var(--pt-fs-sm)", fontWeight: "var(--fw-medium)" }}>{t.label}{t.role ? <span class="muted"> · {t.role}</span> : null}</div>
                <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>In force: {t.current.length ? t.current.map((r) => `${r.action} → ${describeDecision(r.decision)} (${r.source})`).join("; ") : "no rules"}</div>
                <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Draft: {t.proposed.length ? t.proposed.map((r) => `${r.action} → ${describeDecision(r.decision)} (${r.source})`).join("; ") : "no rules"}</div>
              </div>
            ))}
          </div>
        </>}
      </div>
    </Dialog>
  );
}

function CaseSection({ title, help, groups }: { title: string; help: string; groups: ImpactGroup[] }) {
  return (
    <section aria-label={title}>
      <div style={{ fontSize: "var(--pt-fs-sm)", fontWeight: "var(--fw-medium)" }}>{title}</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--sp-15)" }}>{help}</div>
      {groups.length === 0 && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>None.</div>}
      {groups.map((g) => (
        <div key={g.change} style={{ marginBottom: "var(--sp-2)" }}>
          <Pill kind={KIND[g.change]}>{CHANGE_LABEL[g.change]} · {g.cases.length}</Pill>
          <table style={{ width: "100%", marginTop: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
            <tbody>{g.cases.map((c) => <CaseRow key={c.orderId} c={c} />)}</tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

function CaseRow({ c }: { c: ImpactCase }) {
  return (
    <tr>
      <td style={{ padding: "3px var(--sp-15) 3px 0", whiteSpace: "nowrap" }}><span class="mono">{c.orderId}</span> · {c.teamId}</td>
      <td style={{ padding: "3px var(--sp-15)" }}><span class="mono">{c.action}</span></td>
      <td style={{ padding: "3px var(--sp-15)" }}>{describeDecision(c.current.decision)} → <b>{describeDecision(c.proposed.decision)}</b></td>
      <td class="muted" style={{ padding: "3px 0 3px var(--sp-15)" }}>{c.change === "unchanged" ? describeDeciding(c.proposed) : `${describeDeciding(c.proposed)}${c.proposed.conflict ? ` — ${c.proposed.conflict}` : ""}`}</td>
    </tr>
  );
}
