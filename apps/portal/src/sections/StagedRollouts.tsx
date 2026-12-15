import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Pill, Section, Table } from "@mini/kit";
import { checkRecordedPromotion, getAccount, promoteReviewedRollout, promotionAttemptState, setRolloutPaused, stagedRollouts, withFreshPortalReads, type PromotionAttempt, type PromotionCheck, type StagedRollout } from "../portal";
import { mini, toPortalError } from "../host";
import { Async, EmptyState, Note, useResource } from "../kitx";
import { PILOT_PILL, pilotGate, pilotState } from "../pilotGate";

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

const usableCheck = (check: unknown): check is PromotionCheck => {
  const x = check as PromotionCheck | undefined;
  return !!x && Object.keys(x).length === 3 &&
    typeof x.rolloutId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(x.rolloutId) &&
    typeof x.expectedReview === "string" && /^[a-f0-9]{64}$/.test(x.expectedReview) &&
    typeof x.toVersion === "string" && x.toVersion.length > 0 && x.toVersion.length <= 128;
};

const usableAttempt = (value: unknown): value is PromotionAttempt => {
  if (!value || typeof value !== "object") return false;
  const { attemptId, ...binding } = value as PromotionAttempt;
  return typeof attemptId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attemptId) && usableCheck(binding);
};
const sameAttempt = (a: PromotionAttempt, b: PromotionAttempt) =>
  a.rolloutId === b.rolloutId && a.attemptId === b.attemptId && a.expectedReview === b.expectedReview && a.toVersion === b.toVersion;
const attemptLimit = 32;

const pilotResult = (check: StagedRollout["pilots"][number]["check"]) =>
  check === null ? "No report" : typeof check?.ok !== "boolean" || !Number.isSafeInteger(check.revision)
    ? "Unknown" : `${check.ok ? "Passed" : "Failed"}, check ${check.revision}`;

function reviewedPilotLabel(rollout: StagedRollout, index: number): string {
  const name = rollout.pilots[index]?.name?.trim();
  const ordinal = `pilot ${index + 1} of ${rollout.pilots.length}`;
  if (!name) return `Pilot ${index + 1} of ${rollout.pilots.length}`;
  return rollout.pilots.filter(p => p.name?.trim() === name).length > 1 ? `${name}, ${ordinal}` : name;
}

function changedPilotResults(previous: StagedRollout, current: StagedRollout) {
  if (!Array.isArray(current.pilots) || !current.pilots.every(p => typeof p?.workspaceId === "string") ||
      new Set(current.pilots.map(p => p.workspaceId)).size !== current.pilots.length) return [];
  return previous.pilots.flatMap((old, index) => {
    const pilot = current.pilots.find(p => p.workspaceId === old.workspaceId);
    const before = pilotResult(old.check);
    const after = pilot ? pilotResult(pilot.check) : "No longer listed";
    return before === after || before === "Unknown" || after === "Unknown" ? [] : [{ pilot: old, index, before, after }];
  });
}

export function StagedRollouts({ org, account }: { org: string; account: string }) {
  const res = useResource(() => stagedRollouts(org, account), [org, account]);
  const [promotion, paintPromotion] = useState<StagedRollout>();
  const reviewedPromotion = useRef<StagedRollout>();
  const checkingPilots = useRef(false);
  const [checkedPilotReview, setCheckedPilotReview] = useState<StagedRollout>();
  const invalidatedReview = useRef<StagedRollout>();
  const [invalidated, setInvalidated] = useState<StagedRollout>();
  const reviewPromotion = (next?: StagedRollout) => {
    const review = next && { ...next };
    reviewedPromotion.current = review;
    setCheckedPilotReview(undefined);
    paintPromotion(review);
  };
  const activeWorkspace = useRef(mini.context?.workspace).current;
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const active = () => live.current && getAccount() === account && mini.context?.workspace === activeWorkspace;
  const [choice, paintChoice] = useState<StagedRollout | null>(null);
  const reviewedChoice = useRef<StagedRollout | null>(null);
  const choose = (rollout: StagedRollout | null) => {
    const review = rollout && { ...rollout };
    reviewedChoice.current = review;
    paintChoice(review);
  };
  const cancelChoice = () => { if (!sending.current && reviewedChoice.current === choice) choose(null); };
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [pending, setPending] = useState<PromotionCheck>();
  const [journalReady, setJournalReady] = useState(false);
  const [journalRead, setJournalRead] = useState(0);
  const [failedJournalRead, setFailedJournalRead] = useState<number>();
  const retriedJournalRead = useRef<number>();
  const [attempts, setAttempts] = useState<PromotionAttempt[]>([]);
  const [attemptsReady, setAttemptsReady] = useState(false);
  const [attemptRead, setAttemptRead] = useState(0);
  const [failedAttemptRead, setFailedAttemptRead] = useState<number>();
  const retriedAttemptRead = useRef<number>();
  const [unknown, setUnknown] = useState<PromotionAttempt>();
  const [closeReview, setCloseReview] = useState<PromotionAttempt>();
  const key = async (v = 1) => {
    if (!activeWorkspace) throw new Error("Open a Mini workspace before promoting.");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account, org, activeWorkspace])));
    return `rollout-promotion:v${v}:` + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  };
  const readPending = async () => {
    const saved = await mini.kv.get<PromotionCheck>(await key(), activeWorkspace);
    if (saved !== undefined && !usableCheck(saved)) throw new Error("Mini could not verify the private promotion check.");
    return saved;
  };
  const exchange = async (before?: PromotionCheck, after?: PromotionCheck) =>
    mini.kv.compareExchange?.(await key(), before, after, activeWorkspace);
  const readAttempts = async () => {
    const list = await mini.kv.get<PromotionAttempt[]>(await key(2), activeWorkspace);
    if (list !== undefined && (!Array.isArray(list) || list.length > attemptLimit || !list.every(usableAttempt)
      || new Set(list.map(row => row.rolloutId)).size !== list.length)) {
      throw new Error("Mini could not verify the private promotion attempts.");
    }
    return list;
  };
  const saveAttempt = async (marker: PromotionAttempt, insert: boolean) => {
    const raw = await readAttempts();
    if (!active()) return false;
    const list = raw ?? [];
    const current = list.find(row => row.rolloutId === marker.rolloutId);
    if (insert ? current || list.length >= attemptLimit : !current || !sameAttempt(current, marker)) {
      setAttempts(list);
      return false;
    }
    const next = insert ? [...list, marker] : list.filter(row => !sameAttempt(row, marker));
    const ok = await mini.kv.compareExchange?.(await key(2), raw, next, activeWorkspace);
    const latest = await readAttempts();
    if (active()) setAttempts(latest ?? []);
    return ok === true;
  };
  const supportsAttempt = (row: StagedRollout) => row.orgId === org && row.promotionAttemptClosureSupported === true;
  const modern = res.data?.some(supportsAttempt);
  const blocked = (row: StagedRollout) => (row.promotionReceiptSupported === true && (!journalReady || (!!pending && (!supportsAttempt(row) || pending.rolloutId === row.id)))) ||
    (supportsAttempt(row) && (!attemptsReady || attempts.some(marker => marker.rolloutId === row.id)));
  useEffect(() => {
    if (!modern || !active()) return;
    let stopped = false;
    setFailedAttemptRead(undefined);
    setAttemptsReady(false);
    readAttempts().then(saved => {
      if (!stopped && active()) { setAttempts(saved ?? []); setAttemptsReady(true); }
    }).catch(() => {
      if (!stopped && active()) setFailedAttemptRead(attemptRead);
    });
    return () => { stopped = true; };
  }, [modern, attemptRead]);
  const resolveAttempt = async (marker: PromotionAttempt, close: boolean) => {
    if (!active() || sending.current || !res.data?.some(r => r.id === marker.rolloutId && supportsAttempt(r)) ||
      (close && (!unknown || !sameAttempt(marker, unknown) || !closeReview || !sameAttempt(marker, closeReview)))) return;
    sending.current = true;
    setBusy(true); setError(""); setNotice(""); setUnknown(undefined); setCloseReview(undefined);
    try {
      if (close && !(await readAttempts())?.some(row => sameAttempt(row, marker))) throw new Error("This pending attempt changed.");
      if (!active()) return;
      const result = close ? await promotionAttemptState(account, org, marker, true)
        : await withFreshPortalReads(() => promotionAttemptState(account, org, marker, false));
      if (!active()) return;
      if (result === "unknown") {
        setUnknown(marker);
        return;
      }
      const cleared = await saveAttempt(marker, false).catch(() => false);
      const outcome = result === "closed"
        ? `Unconfirmed promotion to ${marker.toVersion} was closed. The offer did not change.`
        : `Promotion to ${marker.toVersion} was recorded. See the rollout below for the current offer.`;
      if (active()) setNotice(cleared ? outcome : `${outcome} Mini couldn’t confirm that it cleared the saved check on this device.`);
    } catch {
      if (active()) setError("Portal hasn’t confirmed this exact attempt. Check its outcome without resending.");
    } finally {
      sending.current = false;
      if (active()) setBusy(false);
    }
  };
  const supported = res.data?.some(r => r.orgId === org && r.promotionReceiptSupported === true);
  useEffect(() => {
    if (!supported || !active()) return;
    let stopped = false;
    setFailedJournalRead(undefined);
    readPending().then(saved => {
      if (!stopped && active()) {
        setPending(saved);
        setJournalReady(true);
      }
    }).catch(() => {
      if (!stopped && active()) setFailedJournalRead(journalRead);
    });
    return () => { stopped = true; };
  }, [supported, journalRead]);
  const check = async () => {
    if (!active() || !pending || sending.current || !supported) return;
    const saved = pending;
    sending.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await withFreshPortalReads(() => checkRecordedPromotion(account, org, saved));
      if (!active()) return;
      await exchange(saved, undefined);
      if (!active()) return;
      const stillPending = await readPending();
      if (!active()) return;
      await res.reload();
      if (active()) {
        setPending(stillPending);
        setNotice(`Promotion to ${saved.toVersion} was recorded. See the rollout below for the current offer.`);
      }
    } catch {
      if (active()) setError("Portal hasn’t confirmed this exact promotion. You can check again without resending.");
    } finally {
      sending.current = false;
      if (active()) setBusy(false);
    }
  };
  const pause = choice?.stage === "pilot";
  const latest = choice && res.data?.find((r) => r.id === choice.id);
  const stillCurrent = choice && latest && latest.stage === choice.stage && latest.toVersion === choice.toVersion
    && latest.subject.id === choice.subject.id && latest.subject.kind === choice.subject.kind
    && (latest.orgId === undefined || latest.orgId === org);
  // The last successful list is useful to read, but cannot confirm an action after a failed refresh.
  const hasFreshList = !res.loading && !res.error;
  const currentRollouts = hasFreshList && Array.isArray(res.data) ? res.data : undefined;
  const hiddenAttempt = attemptsReady && currentRollouts && attempts.some(marker =>
    !currentRollouts.some(row => row.orgId === org && row.id === marker.rolloutId));
  const submit = async () => {
    if (!active() || !choice || reviewedChoice.current !== choice || !stillCurrent || !hasFreshList || sending.current) return;
    sending.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await setRolloutPaused(account, org, choice, pause);
      if (active()) setNotice(pause ? "Pilot paused." : "Pilot resumed.");
    } catch (e) {
      if (active()) setError(toPortalError(e).message);
    } finally {
      if (active()) { choose(null); await res.reload(); }
      sending.current = false;
      if (active()) setBusy(false);
    }
  };
  const matchingRows = promotion && hasFreshList ? res.data?.filter(row => row.id === promotion.id && row.orgId === org
    && row.subject?.id === promotion.subject.id && row.subject?.kind === promotion.subject.kind && row.toVersion === promotion.toVersion) : undefined;
  const freshPromotion = matchingRows?.length === 1 ? matchingRows[0] : undefined;
  const currentPromotion = promotion && freshPromotion?.stage === "pilot" && freshPromotion.readyToPromote
    && freshPromotion.promotionReview === promotion.promotionReview ? freshPromotion : undefined;
  const changes = active() && promotion && checkedPilotReview === promotion && freshPromotion && !currentPromotion
    ? changedPilotResults(promotion, freshPromotion) : [];
  useLayoutEffect(() => {
    if (promotion && checkedPilotReview === promotion && hasFreshList && !currentPromotion && active()) {
      invalidatedReview.current = promotion;
      setInvalidated(promotion);
    }
  }, [promotion, checkedPilotReview, hasFreshList, currentPromotion]);
  const checkLatestPilots = async () => {
    if (!active() || !promotion || reviewedPromotion.current !== promotion || res.loading || sending.current || checkingPilots.current) return;
    checkingPilots.current = true;
    setCheckedPilotReview(promotion);
    try { await res.reload(); } finally { checkingPilots.current = false; }
  };
  const promote = async () => {
    if (!active() || !promotion || reviewedPromotion.current !== promotion || !currentPromotion || !hasFreshList || sending.current || checkingPilots.current ||
      invalidatedReview.current === promotion || blocked(currentPromotion)) return;
    sending.current = true;
    setBusy(true); setError(""); setNotice("");
    let marker: PromotionCheck | undefined;
    let attempt: PromotionAttempt | undefined;
    let posting = false;
    try {
      if (currentPromotion.promotionReceiptSupported === true) {
        const next = { rolloutId: promotion.id, expectedReview: promotion.promotionReview, toVersion: promotion.toVersion };
        if (!usableCheck(next)) throw new Error("Mini could not verify this promotion review.");
        if (supportsAttempt(currentPromotion)) {
          const candidate = { ...next, attemptId: crypto.randomUUID() };
          if (!await saveAttempt(candidate, true)) throw new Error("Mini could not save a private attempt. Nothing was sent from this view.");
          attempt = candidate;
          if (!active()) return;
        } else {
          if (!await exchange(undefined, next)) {
            if (active()) {
              const saved = await readPending();
              if (active()) setPending(saved);
            }
            throw new Error("Mini could not save a private confirmation check. Nothing was sent from this view.");
          }
          marker = next;
          if (!active()) return;
          setPending(marker);
        }
      }
      posting = true;
      await promoteReviewedRollout(account, org, currentPromotion, attempt?.attemptId);
      posting = false;
      if (!active()) return;
      if (attempt) await saveAttempt(attempt, false);
      if (marker) {
        await exchange(marker, undefined);
        if (!active()) return;
        const saved = await readPending();
        if (active()) setPending(saved);
      }
      if (active()) setNotice("Rollout promoted.");
    } catch (e) {
      if (!active()) return;
      const error = toPortalError(e);
      if (posting && marker && error.code === "conflict" && error.status === 409) {
        try {
          await exchange(marker, undefined);
          const saved = await readPending();
          if (active()) {
            setPending(saved);
            setError(error.message);
          }
        } catch {
          if (active()) setError("Portal refused this promotion, but Mini couldn’t clear the private check.");
        }
      } else {
        setError(marker || attempt ? "Portal hasn’t confirmed this exact promotion. Check the recorded decision without resending." : error.message);
      }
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
      {active() && supported && failedJournalRead !== undefined && <>
        <ErrorNote error="Mini could not open the private promotion check." />
        <Button size="sm" disabled={busy} onClick={() => {
          if (!active() || sending.current || failedJournalRead !== journalRead || retriedJournalRead.current === journalRead) return;
          retriedJournalRead.current = journalRead;
          setJournalRead(journalRead + 1);
        }}>Retry saved promotion check</Button>
      </>}
      {active() && modern && failedAttemptRead !== undefined && <>
        <ErrorNote error="Mini could not open the private promotion attempts." />
        <Button size="sm" disabled={busy} onClick={() => {
          if (!active() || sending.current || failedAttemptRead !== attemptRead || retriedAttemptRead.current === attemptRead) return;
          retriedAttemptRead.current = attemptRead;
          setAttemptRead(attemptRead + 1);
        }}>Retry saved promotion attempts</Button>
      </>}
      {active() && notice && <p role="status">{notice}</p>}
      {active() && hiddenAttempt && <p role="status">A saved promotion check is still on this device, but its rollout is not in the current list. Refresh rollouts to check again.</p>}
      {active() && supported && pending && <>
        <p role="status">Promotion to {pending.toVersion} is awaiting confirmation.</p>
        <Button size="sm" disabled={busy} onClick={() => void check()}>Check recorded promotion</Button>
      </>}
      {res.data?.length ? (
        res.loading ? <p role="status">Checking rollouts. Showing the last known pilot reports.</p>
          : res.error ? <p role="status">Showing the last known rollout state. Refresh before changing a pilot.</p> : null
      ) : null}
      <Async res={hasFreshList || res.data?.length ? res : { ...res, data: undefined }}>
        {(rows) => rows === null ? <Note>This Portal does not support staged rollouts.</Note>
          : rows.length === 0 ? <EmptyState icon="box" title="No staged rollouts" sub="Pilot app versions appear here once a rollout is staged." />
          : <ul class="portal-list" aria-label="Staged app rollouts">
            {rows.map((r) => (
              <li key={r.id} style={{ padding: "var(--sp-3) 0", listStyle: "none" }}>
                <h3>{r.subject.id}</h3>
                <p>{r.fromVersion ? `Previous: ${r.fromVersion} · ` : "No previous version · "}Target: {r.toVersion}</p>
                <Pill kind="neutral">{Object.hasOwn(STAGE, r.stage) ? STAGE[r.stage] : "Unknown stage"}</Pill>
                {r.portalRequirement && <p>Required Portal workflow: {PORTAL_WORKFLOW.get(r.portalRequirement) ?? "Unrecognized feature"}</p>}
                {r.stage === "pilot" && (hasFreshList ? <>
                  <Pill kind={r.readyToPromote ? "ok" : "warn"}>{r.readyToPromote ? "Ready for promotion" : "Promotion blocked"}</Pill>
                  <GateCard rollout={r} />
                </> : <Pill kind="neutral">{res.loading ? "Checking promotion readiness…" : "Promotion readiness unverified"}</Pill>)}
                {(r.stage === "pilot" || r.stage === "paused") && (
                  <Button size="sm" disabled={busy || !hasFreshList || !active()} onClick={() => { if (active() && !sending.current) choose(r); }}>{r.stage === "pilot" ? "Pause pilot…" : "Resume pilot…"}</Button>
                )}
                {r.stage === "pilot" && r.orgId === org && r.readyToPromote && r.promotionReview && (
                  <Button size="sm" disabled={busy || !hasFreshList || blocked(r)} onClick={() => {
                    if (active() && !sending.current && hasFreshList && !blocked(r)) reviewPromotion(r);
                  }}>Review promotion…</Button>
                )}
                {active() && supportsAttempt(r) && attempts.filter(row => row.rolloutId === r.id).map(marker =>
                  <div key={marker.attemptId}>
                    <p role="status">{unknown && sameAttempt(unknown, marker)
                      ? `Portal has no recorded outcome for promotion to ${marker.toVersion} yet.`
                      : `Promotion to ${marker.toVersion} is awaiting confirmation.`}</p>
                    <Button size="sm" disabled={busy} onClick={() => void resolveAttempt(marker, false)}>Check promotion attempt</Button>
                    {unknown && sameAttempt(unknown, marker) && <Button size="sm" disabled={busy}
                      onClick={() => setCloseReview(marker)}>Review closing this attempt…</Button>}
                  </div>)}
                <Table rows={r.pilots.map((p) => ({ ...p, key: p.workspaceId }))} columns={[
                  { key: "workspace", title: "Pilot workspace", render: (p) => p.name ?? p.workspaceId },
                  { key: "works", title: "Works", render: (p) => { const pill = PILOT_PILL[pilotState(p)]; return <Pill kind={pill.kind}>{pill.text}</Pill>; } },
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
      {active() && choice && (
        <Dialog title={pause ? "Pause the pilot?" : "Resume the pilot?"} width={440} onClose={cancelChoice}
          footer={<><Button disabled={busy} onClick={cancelChoice}>Cancel</Button>
            <Button kind="primary" disabled={busy || !hasFreshList || !stillCurrent} onClick={() => void submit()}>{pause ? "Pause pilot" : "Resume pilot"}</Button></>}>
          <p><strong>{choice.subject.id}</strong> · {choice.toVersion}</p>
          <p>{pause ? "The catalog will stop offering this version. Installed copies stay as they are."
            : "Only the pilot workspaces will be offered this version. Everyone else keeps their existing offer."}</p>
          {res.error ? <p role="alert">Could not check the rollout. Close this dialog and refresh before continuing.</p>
            : !stillCurrent && <p role="alert">This rollout changed. Close this dialog and check the new state before continuing.</p>}
        </Dialog>
      )}
      {active() && closeReview && (
        <Dialog title="Close this unconfirmed promotion?" width={440} onClose={() => { if (!sending.current) setCloseReview(undefined); }}
          footer={<><Button disabled={busy} onClick={() => setCloseReview(undefined)}>Cancel</Button>
            <Button kind="primary" disabled={busy} onClick={() => void resolveAttempt(closeReview, true)}>Close pending promotion</Button></>}>
          <p>Close the pending promotion to {closeReview.toVersion}. If Portal already recorded it, that promotion stays in place.</p>
          <p>This does not install, promote, or roll back any version.</p>
        </Dialog>
      )}
      {promotion && (
        <Dialog title="Promote this rollout?" width={480} onClose={() => { if (!sending.current) reviewPromotion(undefined); }}
          footer={<><Button disabled={busy} onClick={() => { if (!sending.current) reviewPromotion(undefined); }}>Cancel</Button>
            <Button disabled={busy || res.loading || !active()} onClick={() => void checkLatestPilots()}>Check latest pilot results</Button>
            <Button kind="primary" disabled={busy || !active() || !hasFreshList || !currentPromotion || invalidated === promotion || blocked(currentPromotion)}
              onClick={() => void promote()}>Release to the rest</Button></>}>
          <p><strong>{promotion.subject.id}</strong> · {promotion.toVersion}</p>
          <p>This offers the new version to all eligible workspaces. It does not change any installed copies.</p>
          <p>Required workflow: {PORTAL_WORKFLOW.get(promotion.portalRequirement ?? "") ?? "Portal workflow"}</p>
          <ul aria-label="Reviewed pilot results">{promotion.pilots.map((p, index) => <li key={p.workspaceId}>
            {reviewedPilotLabel(promotion, index)} · {p.check?.portalObservation?.portalVersion} · check {p.check?.revision}
          </li>)}</ul>
          {changes.length > 0 && <ul aria-label="Changed pilot results">{changes.map(({ pilot, index, before, after }) => <li key={pilot.workspaceId}>
            {reviewedPilotLabel(promotion, index)}: {before} → {after}
          </li>)}</ul>}
          {checkedPilotReview === promotion && res.loading && <p role="status">Checking current pilot results…</p>}
          {checkedPilotReview === promotion && res.error && <p role="status">Could not verify current pilot results.</p>}
          {(!hasFreshList || !currentPromotion || invalidated === promotion) && <p role="alert">Review the latest pilot checks before promoting.</p>}
        </Dialog>
      )}
    </Section>
  );
}

/** BLD-18: the gate, from the pilot checks this rollout carries. Open when every pilot reports it works. Promotion still needs the
 *  Portal's own "Ready for promotion" and the reviewed confirm; the card only reads. */
function GateCard({ rollout }: { rollout: StagedRollout }) {
  const gate = pilotGate(rollout.pilots);
  return (
    <div class="portal-gate" data-testid="pilot-gate" role="status" aria-label={`${gate.line}. ${gate.title}.`}>
      <Pill kind={gate.open ? "ok" : "warn"}>{gate.line}</Pill>
      <b>{gate.title}</b>
      {gate.open && !rollout.readyToPromote && <span class="muted">Portal has not cleared promotion yet.</span>}
    </div>
  );
}
