// Release readiness decision records (PORTAL_API.md § Release decision records): a read-only record two teams sign off on and
// decide. Every sign-off shows the version and hash the lead saw; changed evidence stays visible. Nothing here ships anything.
import { useState } from "preact/hooks";
import { Button, KV, Pill, Section, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, PageHead, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";

export function Releases() {
  const s = useSession();
  const org = bare(s.org.id);
  const [open, setOpen] = useState<string | null>(s.nav.params.record ?? null);
  const list = useResource(() => api.releaseRecords(org), [org]);
  if (open) return <Page><PageHead title="Release readiness" sub="One read-only record: who agreed, what was still open, and why." /><Record org={org} id={open} onBack={() => { setOpen(null); void list.reload(); }} /></Page>;
  return (
    <Page>
      <PageHead title="Release readiness" sub="Decision records for releases your teams own. Recording a decision ships and deploys nothing." />
      <Async res={list} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="flag" title="No release records" sub="Records you or your team lead are part of appear here." />}>
        {(rows) => <div role="list">{rows.map((r) => (
          <button key={r.id} role="listitem" class="row" onClick={() => setOpen(r.id)} style={{ display: "flex", gap: 12, alignItems: "center", width: "100%", textAlign: "left", padding: 10 }}>
            <strong>{r.title}</strong>
            <span>{r.teams.map((t) => t.name).join(" and ")}</span>
            <Pill kind={r.state === "frozen" ? (r.outcome === "proceed" ? "ok" : "warn") : "neutral"}>{r.state === "frozen" ? `Frozen: ${r.outcome}` : `Open · v${r.latestVersion}`}</Pill>
            <span>{ago(r.createdAt)}</span>
          </button>
        ))}</div>}
      </Async>
    </Page>
  );
}

function Record({ org, id, onBack }: { org: string; id: string; onBack: () => void }) {
  const [version, setVersion] = useState<number | undefined>(undefined);
  const res = useResource(() => api.releaseRecord(org, id, version), [org, id, version]);
  const [reason, setReason] = useState("");
  const [busy, wrap] = useBusy();
  return (
    <>
      <Button onClick={onBack}>Back to records</Button>
      <Async res={res}>{(d) => {
        const sel = d.selected;
        const mine = d.actions.filter((a) => a.workspaceId === d.viewer.workspaceId && a.onSelectedVersion);
        const signed = mine.some((a) => a.kind === "signoff");
        const decided = mine.some((a) => a.kind === "decision");
        const act = d.viewer.canAct && sel.isLatest;
        const again = () => res.reload();
        return (
          <>
            <h2>{d.record.title}</h2>
            <KV rows={[
              ["State", d.record.state === "frozen" ? `Frozen at version ${d.record.frozenVersion}: ${d.record.outcome}` : "Open"],
              ["Teams", d.record.teams.map((t) => `${t.name} (lead ${typeof t.lead === "object" && t.lead ? (t.lead as any).name : "none"})${t.signedOff ? " · signed" : ""}${t.decision ? ` · ${t.decision}` : ""}`).join("; ")],
              ["Showing", `Version ${sel.version}${sel.isLatest ? " (latest)" : " (earlier)"} · ${sel.contentHash.slice(0, 12)} · ${sel.reason}`],
              ["Agreement", sel.agreement],
            ]} />
            <Section title="Versions">
              {d.versions.map((v) => <Button key={v.version} onClick={() => setVersion(v.version)}>{`v${v.version} · ${v.signoffs} sign-off(s) · ${v.decisions} decision(s)`}</Button>)}
            </Section>
            {d.needsSync && <Note>Evidence changed since this version. A lead must record the change as a new version, which needs fresh sign-off.</Note>}
            {d.needsSync && d.viewer.canAct && <Button disabled={busy} onClick={() => wrap(() => run({ done: "New version recorded" }, () => api.releaseSync(org, id), () => { setVersion(undefined); return again(); }))}>Record changed evidence as a new version</Button>}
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
              {d.actions.map((a) => <div key={a.id}><strong>{a.kind === "signoff" ? "Signed off" : `Decided ${a.choice}`}</strong> v{a.version} by {a.by} · saw {a.contentHash.slice(0, 12)} · {ago(a.createdAt)}{a.note ? ` · ${a.note}` : ""}</div>)}
            </Section>
            {act && !signed && <Button disabled={busy} onClick={() => wrap(() => run({ done: "Signed off" }, () => api.releaseSignoff(org, id, { version: sel.version, contentHash: sel.contentHash }), again))}>Sign off what I see (v{sel.version})</Button>}
            {act && signed && !decided && (
              <>
                <TextArea label="Why" value={reason} onInput={setReason} />
                {(["proceed", "hold"] as const).map((c) => <Button key={c} disabled={busy || !reason.trim()} onClick={() => wrap(() => run({ done: `Decision recorded: ${c}` }, () => api.releaseDecide(org, id, { version: sel.version, contentHash: sel.contentHash, choice: c, reason }), again))}>{c === "proceed" ? "Proceed" : "Hold"}</Button>)}
              </>
            )}
            {!d.viewer.isLead && d.record.state === "open" && <Note>You can read this record. Only the two team leads sign off and decide.</Note>}
          </>
        );
      }}</Async>
    </>
  );
}
