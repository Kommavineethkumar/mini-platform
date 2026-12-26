import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { checkConnectedPilotPortal, getAccount, matchesPilotReport, reportPilotCheck, stagedRollouts, withFreshPortalReads, type PilotReportDetails, type StagedRollout } from "../portal";
import { mini, toPortalError } from "../host";
import { Async, Failed, useResource } from "../kitx";

const WORKFLOWS = new Map([
  ["canvasWorkshopPublicationV1", "Canvas workshop publishing"],
  ["browserPacketRevisionsV1", "Browser research packet version history"],
]);
const isVersion = (value: string) => /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value);
type Draft = {
  review: symbol; rollout: StagedRollout; revision: number; capability: string;
  status: "" | "supported" | "unsupported"; result: "" | "passed" | "failed"; version: string; note: string;
};
const hasDraftInput = (draft?: Draft) => Boolean(draft && (draft.result || draft.status || draft.version || draft.note));

export function PilotChecks({ account, org, workspace, workspaceName, onClose }: {
  account: string; org: string; workspace: string; workspaceName: string; onClose: () => void;
}) {
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const live = useRef(true);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [draft, renderDraft] = useState<Draft>();
  const currentDraft = useRef<Draft>();
  const composing = useRef(false);
  const [unfinished, setUnfinished] = useState(false);
  const compose = (next: boolean) => { composing.current = next; setUnfinished(next); };
  const setDraft = (next?: Draft) => { currentDraft.current = next; renderDraft(next); };
  const [needsRefresh, lockDraft] = useState(false);
  const [notice, setNotice] = useState("");
  const [dismissBlocked, setDismissBlocked] = useState<symbol>();
  const [retryRead, setRetryRead] = useState<() => Promise<void>>();
  const checkingReport = useRef(false);
  const active = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const res = useResource(() => stagedRollouts(org, account), [account, org]);
  const fresh = !!res.data && !res.loading && !res.error;
  const refreshGeneration = useRef(0);
  const refreshing = useRef(false);
  const reviewedRefresh = refreshGeneration.current;
  const canReview = () => active() && !refreshing.current && reviewedRefresh === refreshGeneration.current && fresh;
  const refresh = async () => {
    if (!active() || sending.current || refreshing.current || checkingReport.current) return;
    refreshing.current = true;
    refreshGeneration.current++;
    resetProbe();
    try { await res.reload(); } finally { refreshing.current = false; }
  };
  const latest = draft && res.data?.find(r => r.orgId === org && r.id === draft.rollout.id && r.toVersion === draft.rollout.toVersion
    && r.portalRequirement === draft.capability);
  const pilot = latest?.pilots.find(p => p.workspaceId === workspace);
  const draftCurrent = pilot?.canReport === true && (pilot.check?.revision ?? 0) === draft?.revision;
  const probeId = useRef(0);
  const probing = useRef(false);
  const [probe, setProbe] = useState<"checking" | "advertised" | "not-advertised" | "unverified">();
  const resetProbe = () => { probeId.current++; probing.current = false; setProbe(undefined); };
  const scopeGeneration = useRef(0);
  useEffect(() => mini.on?.("context", () => { scopeGeneration.current++; resetProbe(); setRetryRead(undefined); }), []);
  const checkPortal = async () => {
    if (!canReview() || !draft || currentDraft.current?.review !== draft.review || !draftCurrent || sending.current || probing.current) return;
    const id = ++probeId.current;
    probing.current = true;
    setProbe("checking");
    try {
      const advertised = await checkConnectedPilotPortal(account, org, workspace, draft.capability);
      if (active() && id === probeId.current) setProbe(advertised ? "advertised" : "not-advertised");
    } catch {
      if (active() && id === probeId.current) setProbe("unverified");
    } finally {
      if (id === probeId.current) probing.current = false;
    }
  };
  const patch = (next: Partial<Draft>) => {
    const exact = currentDraft.current;
    if (active() && exact && !sending.current && !needsRefresh) setDraft({ ...exact, ...next });
  };
  const submit = async () => {
    const exact = currentDraft.current;
    if (composing.current || !canReview() || sending.current || !draft || !exact || needsRefresh || !draftCurrent
      || exact.review !== draft.review || exact.rollout !== draft.rollout || exact.revision !== draft.revision
      || !exact.result || !exact.status || !isVersion(exact.version.trim())) return;
    const scope = scopeGeneration.current;
    const stillHere = () => active() && scopeGeneration.current === scope && currentDraft.current?.review === exact.review;
    const report: PilotReportDetails = { workspaceId: workspace, expectedCheckRevision: exact.revision,
      ok: exact.result === "passed", note: exact.note.trim() || undefined,
      portalObservation: { capability: exact.capability, status: exact.status, portalVersion: exact.version.trim() } };
    sending.current = true;
    setBusy(true); setNotice(""); setRetryRead(undefined);
    try {
      await reportPilotCheck(account, org, exact.rollout.id, report);
      if (stillHere()) { resetProbe(); setDraft(undefined); setNotice("Pilot check saved."); await res.reload(); }
    } catch (e) {
      if (stillHere()) {
        lockDraft(true);
        const checkSaved = async () => {
          if (!stillHere() || checkingReport.current || refreshing.current) return;
          checkingReport.current = true;
          setRetryRead(undefined);
          setNotice("Checking the latest saved pilot report. Nothing will be resent.");
          try {
            const applyReceiptRows = res.captureSet();
            const rows = await withFreshPortalReads(() => stagedRollouts(org, account));
            if (!stillHere()) return;
            applyReceiptRows(rows);
            const match = rows?.find(row => row.id === exact.rollout.id && row.toVersion === exact.rollout.toVersion &&
              row.subject?.id === exact.rollout.subject.id && row.subject?.kind === exact.rollout.subject.kind &&
              row.portalRequirement === exact.capability);
            if (matchesPilotReport(match, org, exact.rollout.id, report)) {
              resetProbe(); setDraft(undefined);
              setNotice("The latest saved pilot report matches these details. No second report was sent.");
            } else {
              setNotice(`${toPortalError(e).message} Start a fresh check after reviewing the latest report. This draft was not resent.`);
            }
          } catch {
            if (stillHere()) {
              setNotice("Mini couldn’t verify the latest saved pilot report. This draft was not resent.");
              setRetryRead(() => checkSaved);
            }
          } finally {
            checkingReport.current = false;
          }
        };
        await checkSaved();
      }
    } finally {
      sending.current = false;
      if (active()) setBusy(false);
    }
  };
  const protectDraft = !needsRefresh && (unfinished || hasDraftInput(draft));
  const discardDraft = (review: symbol) => {
    if (!active() || sending.current || checkingReport.current || needsRefresh || composing.current ||
        currentDraft.current?.review !== review || !hasDraftInput(currentDraft.current)) return;
    resetProbe();
    setDraft(undefined);
  };
  const dismiss = () => {
    if (!live.current || sending.current) return;
    live.current = false;
    probeId.current++;
    currentDraft.current = undefined;
    onClose();
  };
  const dismissIncidental = () => {
    const exact = currentDraft.current;
    if (active() && exact && (composing.current || hasDraftInput(exact))) {
      setDismissBlocked(exact.review);
      return;
    }
    dismiss();
  };
  return <Dialog title="Pilot checks" sub={workspaceName} width={620} onClose={dismissIncidental}
    footer={<Button disabled={busy} onClick={dismiss}>Close</Button>}>
    {dismissBlocked && draft?.review === dismissBlocked && active() && (unfinished || hasDraftInput(draft)) &&
      <p role="status">Your pilot report draft is still here. Keep reviewing or use Close to leave.</p>}
    {notice && <p role="status">{notice}</p>}
    {retryRead && active() && <Button size="sm" disabled={busy || res.loading}
      onClick={() => void retryRead()}>Check saved report</Button>}
    {!active() ? <Failed error="The active Portal changed. Reopen Pilot checks." /> : <>
      <Button size="sm" disabled={busy || res.loading} onClick={() => void refresh()}>Refresh pilot checks</Button>
      <Async res={res}>{rows => {
        if (rows === null) return <p role="status">Pilot checks aren’t available on this Portal.</p>;
        const pilots = rows?.flatMap(r => {
          if (r.orgId !== org) return [];
          const p = r.pilots.find(p => p.workspaceId === workspace);
          const label = r.portalRequirement && WORKFLOWS.get(r.portalRequirement);
          const observation = p?.check?.portalObservation;
          const support = observation && observation.capability === r.portalRequirement
            ? observation.status === "supported" ? "Supported" : observation.status === "unsupported" ? "Not supported" : "Not reported"
            : "Not reported";
          return p && label ? [{ r, p, label, support }] : [];
        });
        return !pilots?.length ? <p>No Portal-dependent pilot checks for this workspace.</p> : <ul class="portal-list">
          {pilots.map(({r, p, label, support}) => <li key={r.id}>
            <strong>{r.subject.id} · {r.toVersion}</strong>
            <p>{label}</p>
            <p>App check: {p.check?.ok === true ? "Passed" : p.check?.ok === false ? "Failed" : "Not reported"} · Reported Portal support: {support}</p>
            {p.canReport === true && <Button size="sm" disabled={!fresh || busy || protectDraft} onClick={() => {
              if (!canReview() || sending.current || checkingReport.current || !r.portalRequirement ||
                  (!needsRefresh && (composing.current || hasDraftInput(currentDraft.current)))) return;
              resetProbe(); compose(false); lockDraft(false); setNotice(""); setRetryRead(undefined); setDraft({ review: Symbol(), rollout: r, revision: p.check?.revision ?? 0,
                capability: r.portalRequirement, result: "", status: "", version: "", note: "" });
            }}>Start pilot check</Button>}
          </li>)}
        </ul>;
      }}</Async>
      {draft && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <h3>{draft.rollout.subject.id} · {draft.rollout.toVersion}</h3>
        <p>Test {WORKFLOWS.get(draft.capability)} on the Portal your workspace uses. Report what you observed.</p>
        <Button type="button" size="sm" disabled={!fresh || !draftCurrent || busy || probe === "checking"}
          onClick={() => void checkPortal()}>Check connected Portal</Button>
        {draftCurrent && probe && <p role="status">
          {probe === "checking" ? "Checking the connected Portal…" : probe === "advertised" ? "The connected Portal advertises this workflow."
            : probe === "not-advertised" ? "The connected Portal did not advertise this workflow."
            : "Mini couldn’t confirm what this Portal supports."}
          {" This checks the server’s advertised capability, not whether the app passed the pilot."}
        </p>}
        <fieldset disabled={busy || needsRefresh || !draftCurrent} style={{ display: "grid", gap: "var(--sp-2)" }}>
          <label>App check{" "}<select aria-label="App check" value={draft.result}
            onChange={e => patch({ result: e.currentTarget.value as Draft["result"] })}>
            <option value="">Choose result</option><option value="passed">Passed</option><option value="failed">Failed</option>
          </select></label>
          <label>Required Portal workflow{" "}<select aria-label="Required Portal workflow" value={draft.status}
            onChange={e => patch({ status: e.currentTarget.value as Draft["status"] })}>
            <option value="">Choose result</option><option value="supported">Supported</option><option value="unsupported">Not supported</option>
          </select></label>
          <label>Observed Portal version{" "}<input aria-label="Observed Portal version" maxLength={48}
            placeholder="0.1.1-beta.2" value={draft.version} onInput={e => patch({ version: e.currentTarget.value })}
            onCompositionStart={() => compose(true)} onCompositionEnd={e => { patch({ version: e.currentTarget.value }); compose(false); }} /></label>
        </fieldset>
        <label style={{ display: "block", marginBlock: "var(--sp-2)" }}>Pilot note (optional)
          <textarea aria-label="Pilot note" maxLength={2000} value={draft.note} readOnly={busy || needsRefresh || !draftCurrent}
            style={{ display: "block", width: "100%" }} onInput={e => patch({ note: e.currentTarget.value })}
            onCompositionStart={() => compose(true)} onCompositionEnd={e => { patch({ note: e.currentTarget.value }); compose(false); }} />
        </label>
        {!draftCurrent && <p role="status">The pilot check changed. Start a new check to report fresh results.</p>}
        {protectDraft && <>
          <p>Discard this draft before starting another pilot check.</p>
          <Button type="button" size="sm" disabled={busy || unfinished} onClick={() => discardDraft(draft.review)}>Discard unsent draft</Button>
        </>}
        <Button kind="primary" type="submit" onClick={event => { event.preventDefault(); void submit(); }} disabled={unfinished || busy || needsRefresh || !fresh || !draftCurrent || !draft.result
          || !draft.status || !isVersion(draft.version.trim())}>Submit pilot check</Button>
      </form>}
    </>}
  </Dialog>;
}
