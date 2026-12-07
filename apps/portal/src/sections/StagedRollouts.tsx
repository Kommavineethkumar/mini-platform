import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Pill, Section, Table } from "@mini/kit";
import { getAccount, promoteReviewedRollout, setRolloutPaused, stagedRollouts, type StagedRollout } from "../portal";
import { mini, toPortalError } from "../host";
import { Async, EmptyState, Note, useResource } from "../kitx";

const STAGE: Record<string, string> = {
  pilot: "Pilot only",
  paused: "Paused",
  broad: "Organisation-wide",
  stopped: "Stopped",
  rolledBack: "Rolled back",
};

const PORTAL_WORKFLOW = new Map([
  ["canvasWorkshopPublicationV1", "Canvas workshop publishing"],
  ["browserPacketRevisionsV1", "Browser research packet revision history"],
]);

export function StagedRollouts({ org, account }: { org: string; account: string }) {
  const res = useResource(() => stagedRollouts(org, account), [org, account]);
  const [promotion, reviewPromotion] = useState<StagedRollout>();
  const activeWorkspace = useRef(mini.context?.workspace).current;
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const active = () => live.current && getAccount() === account && mini.context?.workspace === activeWorkspace;
  const [choice, choose] = useState<StagedRollout | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const pause = choice?.stage === "pilot";
  const latest = choice && res.data?.find((r) => r.id === choice.id);
  const stillCurrent = latest && latest.stage === choice?.stage && latest.toVersion === choice?.toVersion;
  // The last successful list is useful to read, but cannot confirm an action after a failed refresh.
  const hasFreshList = !res.loading && !res.error;
  const submit = async () => {
    if (!choice || !stillCurrent || !hasFreshList || sending.current) return;
    sending.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await setRolloutPaused(account, choice.id, pause);
      setNotice(pause ? "Pilot paused." : "Pilot resumed.");
    } catch (e) {
      setError(toPortalError(e).message);
    } finally {
      choose(null);
      await res.reload();
      sending.current = false;
      setBusy(false);
    }
  };
  const currentPromotion = promotion && res.data?.find(row => row.id === promotion.id && row.orgId === org
    && row.stage === "pilot" && row.readyToPromote && row.promotionReview === promotion.promotionReview);
  const promote = async () => {
    if (!active() || !promotion || !currentPromotion || !hasFreshList || sending.current) return;
    sending.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await promoteReviewedRollout(account, org, promotion);
      if (active()) setNotice("Rollout promoted. The new version is now offered organisation-wide.");
    } catch (e) {
      if (active()) setError(toPortalError(e).message);
    } finally {
      if (active()) { reviewPromotion(undefined); await res.reload(); }
      sending.current = false;
      if (active()) setBusy(false);
    }
  };
  return (
    <Section title="Staged rollouts" sub="Version offers and pilot checks. Pausing or resuming does not change installed copies."
      right={<Button size="sm" disabled={res.loading} onClick={() => void res.reload()}>Refresh rollouts</Button>}>
      <ErrorNote error={error} />
      {notice && <p role="status">{notice}</p>}
      {res.error && res.data?.length ? <p role="status">Showing the last known rollout state. Refresh before changing a pilot.</p> : null}
      <Async res={res}>
        {(rows) => rows === null ? <Note>This Portal does not support staged rollouts.</Note>
          : rows.length === 0 ? <EmptyState icon="box" title="No staged rollouts" sub="Pilot app versions appear here once a rollout is staged." />
          : <ul class="portal-list" aria-label="Staged app rollouts">
            {rows.map((r) => (
              <li key={r.id} style={{ padding: "12px 0", listStyle: "none" }}>
                <h3>{r.subject.id}</h3>
                <p>{r.fromVersion ? `Previous: ${r.fromVersion} · ` : "No previous version · "}Target: {r.toVersion}</p>
                <Pill kind="neutral">{Object.hasOwn(STAGE, r.stage) ? STAGE[r.stage] : "Unknown stage"}</Pill>
                {r.portalRequirement && <p>Required Portal workflow: {PORTAL_WORKFLOW.get(r.portalRequirement) ?? "Unrecognized feature"}</p>}
                {r.stage === "pilot" && <Pill kind={r.readyToPromote ? "ok" : "warn"}>{r.readyToPromote ? "Ready for promotion" : "Promotion blocked"}</Pill>}
                {(r.stage === "pilot" || r.stage === "paused") && (
                  <Button size="sm" disabled={busy || !hasFreshList} onClick={() => choose(r)}>{r.stage === "pilot" ? "Pause pilot…" : "Resume pilot…"}</Button>
                )}
                {r.stage === "pilot" && r.orgId === org && r.readyToPromote && r.promotionReview && (
                  <Button size="sm" disabled={busy || !hasFreshList} onClick={() => {
                    if (active() && !sending.current && hasFreshList) reviewPromotion(r);
                  }}>Review promotion…</Button>
                )}
                <Table rows={r.pilots.map((p) => ({ ...p, key: p.workspaceId }))} columns={[
                  { key: "workspace", title: "Pilot workspace", render: (p) => p.name ?? p.workspaceId },
                  { key: "check", title: "Latest check", render: (p) => p.check
                    ? <Pill kind={p.check.ok ? "ok" : "warn"}>{p.check.ok ? "Check passed" : "Check failed"}</Pill>
                    : "Waiting for check" },
                  ...(r.portalRequirement ? [{
                    key: "portal", title: "Reported Portal support", render: (p: StagedRollout["pilots"][number]) => {
                      const observation = p.check?.portalObservation;
                      if (observation?.capability !== r.portalRequirement || !observation?.portalVersion) return <Pill kind="warn">Not checked</Pill>;
                      if (observation.status === "unsupported") return <Pill kind="warn">Not supported · {observation.portalVersion}</Pill>;
                      if (observation.status === "supported") return <Pill kind="ok">Supported · {observation.portalVersion}</Pill>;
                      return <Pill kind="warn">Not checked</Pill>;
                    },
                  }] : []),
                  { key: "note", title: "Note", render: (p) => p.check?.note ?? "—" },
                ]} />
              </li>
            ))}
          </ul>}
      </Async>
      {choice && (
        <Dialog title={pause ? "Pause the pilot?" : "Resume the pilot?"} width={440} onClose={() => { if (!sending.current) choose(null); }}
          footer={<><Button disabled={busy} onClick={() => { if (!sending.current) choose(null); }}>Cancel</Button>
            <Button kind="primary" disabled={busy || !hasFreshList || !stillCurrent} onClick={() => void submit()}>{pause ? "Pause pilot" : "Resume pilot"}</Button></>}>
          <p><strong>{choice.subject.id}</strong> · {choice.toVersion}</p>
          <p>{pause ? "The catalog will stop offering this version. Installed copies stay as they are."
            : "Only the pilot workspaces will be offered this version. Everyone else keeps their existing offer."}</p>
          {res.error ? <p role="alert">Could not check the rollout. Close this dialog and refresh before continuing.</p>
            : !stillCurrent && <p role="alert">This rollout changed. Close this dialog and check the new state before continuing.</p>}
        </Dialog>
      )}
      {promotion && (
        <Dialog title="Promote this rollout?" width={480} onClose={() => { if (!sending.current) reviewPromotion(undefined); }}
          footer={<><Button disabled={busy} onClick={() => reviewPromotion(undefined)}>Cancel</Button>
            <Button kind="primary" disabled={busy || !active() || !hasFreshList || !currentPromotion}
              onClick={() => void promote()}>Offer to everyone</Button></>}>
          <p><strong>{promotion.subject.id}</strong> · {promotion.toVersion}</p>
          <p>This offers the new version to all eligible workspaces. It does not change any installed copies.</p>
          <p>Required workflow: {PORTAL_WORKFLOW.get(promotion.portalRequirement ?? "") ?? "Portal workflow"}</p>
          <ul aria-label="Reviewed pilot results">{promotion.pilots.map(p => <li key={p.workspaceId}>
            {p.name ?? p.workspaceId} · {p.check?.portalObservation?.portalVersion} · check {p.check?.revision}
          </li>)}</ul>
          {(!hasFreshList || !currentPromotion) && <p role="alert">Review the latest pilot checks before promoting.</p>}
        </Dialog>
      )}
    </Section>
  );
}
