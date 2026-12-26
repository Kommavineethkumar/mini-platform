// Release readiness decision records (PORTAL_API.md § Release decision records): a read-only record two teams sign off on and
// decide. Every sign-off shows the version and hash the lead saw; changed evidence stays visible. Nothing here ships anything.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, KV, Pill, Section, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Async, EmptyState, Failed, Note, Page, PageHead, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";

export function Releases() {
  const s = useSession();
  const org = bare(s.org.id);
  const initialRecord = s.nav.params.record ?? null;
  return <ScopedReleases key={JSON.stringify([s.account, s.me.user.id, org, initialRecord])} account={s.account} org={org} initialRecord={initialRecord} />;
}

function ScopedReleases({ account, org, initialRecord }: { account: string; org: string; initialRecord: string | null }) {
  const [open, setOpen] = useState(initialRecord);
  const list = useResource(() => api.releaseRecords(account, org), []);
  if (open) return <Page><PageHead title="Release readiness" sub="One read-only record: who agreed, what was still open, and why." /><Record key={open} account={account} org={org} id={open} onBack={() => { setOpen(null); void list.reload(); }} /></Page>;
  return (
    <Page>
      <PageHead title="Release readiness" sub="Decision records for releases your teams own. Recording a decision ships and deploys nothing." />
      <Async res={list} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="flag" title="No release records" sub="Records you or your team lead are part of appear here." />}>
        {(rows) => <div role="list">{rows.map((r) => (
          <div key={r.id} role="listitem"><button type="button" class="row" onClick={() => setOpen(r.id)} style={{ display: "flex", gap: "var(--sp-3)", alignItems: "center", width: "100%", textAlign: "left", padding: "var(--sp-25)" }}>
            <strong>{r.title}</strong>
            <span>{r.teams.map((t) => t.name).join(" and ")}</span>
            <Pill kind={r.state === "frozen" ? (r.outcome === "proceed" ? "ok" : "warn") : "neutral"}>{r.state === "frozen" ? `Frozen: ${r.outcome}` : `Open · v${r.latestVersion}`}</Pill>
            <span>{ago(r.createdAt)}</span>
          </button></div>
        ))}</div>}
      </Async>
    </Page>
  );
}

function Record({ account, org, id, onBack }: { account: string; org: string; id: string; onBack: () => void }) {
  const [version, setVersion] = useState<number | undefined>(undefined);
  const res = useResource(async () => {
    const view = await api.releaseRecord(account, org, id, version);
    if (view.record.id !== id || (version !== undefined && view.selected.version !== version)) {
      throw new Error("Portal returned a different release record or version.");
    }
    return { ...view, requestedVersion: version };
  }, [version]);
  // Browsing a different revision is a different review, not a refresh of the previous evidence.
  const visible = { ...res, data: res.data?.requestedVersion === version ? res.data : undefined };
  const [reason, paintReason] = useState("");
  const currentReason = useRef("");
  const setReason = (text: string) => { currentReason.current = text; paintReason(text); };
  const live = useRef(true);
  const reviewEpoch = useRef(0);
  const writing = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [rejected, setRejected] = useState<{ version: number; hash: string } | null>(null);
  const [busy, wrap] = useBusy();
  const reviewLatest = () => {
    reviewEpoch.current++;
    if (version === undefined) return res.reload();
    setVersion(undefined);
  };
  return (
    <>
      <Button onClick={() => { live.current = false; onBack(); }}>Back to records</Button>
      <Async res={visible}>{(d) => {
        const sel = d.selected;
        const mine = d.actions.filter((a) => a.workspaceId === d.viewer.workspaceId && a.onSelectedVersion);
        const signed = mine.some((a) => a.kind === "signoff");
        const decided = mine.some((a) => a.kind === "decision");
        const mustReview = rejected?.version === sel.version && rejected.hash === sel.contentHash;
        const act = d.viewer.canAct && sel.isLatest && !d.needsSync && !mustReview;
        const epoch = reviewEpoch.current;
        const again = () => res.reload();
        const saveReview = async (done: string, write: () => Promise<unknown>) => {
          if (!act || !live.current || writing.current || reviewEpoch.current !== epoch) return;
          writing.current = true;
          try {
            await wrap(() => run({
              done,
              fail: (e) => {
                const error = toPortalError(e);
                const code = (error.detail as { code?: unknown } | undefined)?.code;
                if (code === "stale_version" || code === "version_mismatch" || code === "evidence_changed") {
                  setRejected({ version: sel.version, hash: sel.contentHash });
                  setReason("");
                }
                return error.message;
              },
            }, write, again));
          } finally { writing.current = false; }
        };
        return (
          <>
            <h2>{d.record.title}</h2>
            <KV rows={[
              ["State", d.record.state === "frozen" ? `Frozen at version ${d.record.frozenVersion}: ${d.record.outcome}` : "Open"],
              ["Teams", d.record.teams.map((t) => `${t.name} (lead ${t.lead?.name ?? "none"})${t.signedOff ? " · signed" : ""}${t.decision ? ` · ${t.decision}` : ""}`).join("; ")],
              ["Showing", `Version ${sel.version}${sel.isLatest ? " (latest)" : " (earlier)"} · ${sel.contentHash.slice(0, 12)} · ${sel.reason}`],
              ["Agreement", sel.agreement],
            ]} />
            <Section title="Versions">
              {d.versions.map((v) => <Button key={v.version} disabled={busy} onClick={() => { if (!writing.current && v.version !== d.selected.version) { reviewEpoch.current++; setReason(""); setVersion(v.version); } }}>{`v${v.version} · ${v.signoffs} sign-off(s) · ${v.decisions} decision(s)`}</Button>)}
            </Section>
            {mustReview && !d.needsSync && (
              <>
                <Failed error="Your action was not recorded because the evidence changed. Review the current evidence before signing off or deciding." />
                <Button disabled={busy || res.loading} onClick={() => void reviewLatest()}>Review updated evidence</Button>
              </>
            )}
            {d.needsSync && <Note>Evidence changed since this version. A lead must record the change as a new version, which needs fresh sign-off.</Note>}
            {d.needsSync && d.viewer.canAct && <Button disabled={busy} onClick={() => wrap(() => run({ done: "New version recorded" }, () => api.releaseSync(account, org, id), () => { setReason(""); return reviewLatest(); }))}>Record changed evidence as a new version</Button>}
            <Section title="Deliverables, checks, risks and evidence">
              {sel.items.map((i) => (
                <div key={i.id}>
                  <Pill kind="neutral">{i.kind}</Pill> <strong>{i.title}</strong> <Pill kind={i.status === "fail" || i.status === "open" || i.status === "revoked" ? "warn" : "ok"}>{i.status}</Pill>
                  {i.changedSinceVersion && <Pill kind="warn">{`now ${i.currentStatus}`}</Pill>}
                  <div>{i.detail}</div>
                </div>
              ))}
            </Section>
            <Section title="Sign-offs and decisions">
              {d.actions.length === 0 && <p>None yet.</p>}
              {d.actions.map((a) => <div key={a.id}><strong>{a.kind === "signoff" ? "Signed off" : `Decided ${a.choice}`}</strong> v{a.version} by {a.by.name} · saw {a.contentHash.slice(0, 12)} · {ago(a.createdAt)}{a.note ? ` · ${a.note}` : ""}</div>)}
            </Section>
            {act && !signed && <Button disabled={busy} onClick={() => saveReview("Signed off", () => api.releaseSignoff(account, org, id, { version: sel.version, contentHash: sel.contentHash }))}>Sign off what I see (v{sel.version})</Button>}
            {act && signed && !decided && (
              <>
                <TextArea label="Why" value={reason} onInput={setReason} />
                {(["proceed", "hold"] as const).map((c) => <Button key={c} disabled={busy || !reason.trim()} onClick={() => {
                  const text = currentReason.current;
                  if (!text.trim()) return;
                  void saveReview(`Decision recorded: ${c}`, () => api.releaseDecide(account, org, id, { version: sel.version, contentHash: sel.contentHash, choice: c, reason: text }));
                }}>{c === "proceed" ? "Proceed" : "Hold"}</Button>)}
              </>
            )}
            {!d.viewer.isLead && d.record.state === "open" && <Note>You can read this record. Only the two team leads sign off and decide.</Note>}
          </>
        );
      }}</Async>
    </>
  );
}
