import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, KV, Section } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { confirmDialog } from "../kitx";
import * as api from "../portal";
import { fmtTime } from "../util";
import { partnerResultReceipt, partnerRevisionApprovalReceipt, type PendingRevisionApproval, partnerChangeNoteDigest, validPartnerChangeNote, type PendingPartnerResult, type PendingPartnerChanges } from "../partnerResultReceipt";

const KEEP_CHANGE_DRAFT = "Your unsent change request is still here. Cancel it before checking the attachment again.";

export function ReceivedPartnerResultPanel({ account, org, recipientId, conversationId, messageId, agreement, workspace }: {
  account: string; org: string; recipientId: string; conversationId: string; messageId: string;
  agreement: api.PartnerResultAgreement; workspace?: string;
}) {
  const version = useRef(0);
  const checkControl = useRef<HTMLSpanElement>(null);
  const returnCheckFocus = useRef(false);
  const [result, setResult] = useState<api.ReceivedPartnerResult>();
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState<api.OpenedPartnerResult>();
  const seenRevision = useRef<string>();
  const [revised, setRevised] = useState<api.PartnerResultVersion>();
  const [revisedOpen, setRevisedOpen] = useState<Awaited<ReturnType<typeof api.openReceivedPartnerResultRevision>>>();
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState<PendingPartnerResult | PendingPartnerChanges | "loading" | "unavailable" | undefined>("loading");
  const [canDismiss, setCanDismiss] = useState(false);
  const [revisionPending, setRevisionPending] = useState<PendingRevisionApproval | "loading" | "unavailable" | undefined>("loading");
  const [dismissibleRevision, setDismissibleRevision] = useState<string>();
  const [confirmedRevision, setConfirmedRevision] = useState<{ digest: string; at: number; localCheck?: Pick<PendingRevisionApproval, "nonce" | "publishedAt"> }>();
  const actionLock = useRef(false);
  const [decision, setDecision] = useState<api.PartnerResultDecision>();
  const [deciding, setDeciding] = useState(false);
  const receipt = partnerResultReceipt(account, org, recipientId, conversationId, messageId, agreement.revision, agreement.digest, workspace);
  const revisionReceipt = partnerRevisionApprovalReceipt(account, org, recipientId, conversationId, messageId,
    agreement.revision, agreement.digest, workspace);
  const stored = typeof pending === "object" && pending.v === 1 ? pending : undefined;
  const pendingChanges = typeof pending === "object" && pending.v === 2 ? pending : undefined;
  const [changeDraft, setChangeDraft] = useState<{ note: string }>();
  const liveChangeDraft = useRef<typeof changeDraft>();
  const setChangeNote = (note?: string) => {
    liveChangeDraft.current = note === undefined ? undefined : { note };
    setChangeDraft(liveChangeDraft.current);
  };
  const [changes, setChanges] = useState<api.PartnerResultChangeRequest>();
  const [originalFeedback, setOriginalFeedback] = useState<api.PartnerResultChangeRequest>();
  const [dismissibleChange, setDismissibleChange] = useState<string>();
  const retryOriginal = useRef<() => void>();
  const retryRevision = useRef<() => void>();
  const inOpeningWorkspace = () => mini.context?.workspace === workspace;
  const sameWorkspace = () => !!workspace && inOpeningWorkspace();
  useLayoutEffect(() => {
    let active = true;
    const reader = <T,>(read: () => Promise<T>, show: (state: T | "loading" | "unavailable") => void) => {
      let reading = false;
      return async () => {
        if (!active || reading) return;
        if (!sameWorkspace()) { show("unavailable"); return; }
        reading = true;
        show("loading");
        try {
          const saved = await read();
          if (active) show(sameWorkspace() ? saved : "unavailable");
        } catch {
          if (active) show("unavailable");
        } finally {
          reading = false;
        }
      };
    };
    const readOriginal = reader(receipt.read, setPending);
    const readRevision = reader(revisionReceipt.read, setRevisionPending);
    void readOriginal();
    void readRevision();
    retryOriginal.current = readOriginal;
    retryRevision.current = readRevision;
    return () => { active = false; retryOriginal.current = undefined; retryRevision.current = undefined; version.current++; };
  }, []);


  useLayoutEffect(() => {
    if (!returnCheckFocus.current) return;
    returnCheckFocus.current = false;
    checkControl.current?.querySelector("button")?.focus();
  });

  function clear(event: MouseEvent) {
    if (actionLock.current) return;
    returnCheckFocus.current = event.currentTarget === document.activeElement;
    version.current++;
    setBusy(false); setOpening(false); setDeciding(false); setResult(undefined); setOpened(undefined); setProblem(""); setChangeNote(undefined);
    setRevised(undefined); setRevisedOpen(undefined); setOriginalFeedback(undefined);
  }
  function matchesAgreement(a: api.PartnerResultAgreement | undefined) {
    return a?.revision === agreement.revision && a.digest === agreement.digest;
  }
  async function checkRevision(epoch: number, mayBeLegacy: boolean) {
    let reply: Awaited<ReturnType<typeof api.receivedPartnerResultVersions>>;
    try {
      reply = await api.receivedPartnerResultVersions(account, org, conversationId, messageId);
    } catch (error) {
      if (epoch !== version.current || !inOpeningWorkspace()) return;
      const failure = toPortalError(error);
      if (mayBeLegacy && failure.status === 404 && failure.message === "No such endpoint.") setResult({ state: "unavailable" });
      else setProblem("Portal could not verify the current revised result. Check the attached result again.");
      return;
    }
    if (epoch !== version.current || !inOpeningWorkspace()) return;
    if (!reply) {
      setProblem("Portal could not verify the current revised result. Check the attached result again.");
      return;
    }
    if (reply.messageId !== messageId || ![1, 2].includes(reply.protocolVersion)) {
      setProblem("Portal did not verify the current result for this exact agreement.");
      return;
    }
    const r = reply.current;
    if (mayBeLegacy && (r === null || r?.version === 1)) {
      // The legacy read found no available artifact. Never copy bytes or approve from this fallback.
      setResult({ state: "unavailable" });
      return;
    }
    const a = r?.artifact;
    if (reply.protocolVersion !== 2 || r?.version !== 2 || !matchesAgreement(r.agreement) ||
        !/^[a-f0-9]{64}$/.test(r.resultDigest) || typeof r.resultDigest !== "string" ||
        (seenRevision.current && seenRevision.current !== r.resultDigest) ||
        !["awaitingReview", "approved"].includes(r.reviewState) ||
        !Number.isSafeInteger(r.attachedAt) || r.attachedAt <= 0 || typeof r.available !== "boolean" ||
        (r.available ? !a || typeof a.title !== "string" || !a.title.trim() ||
          !["conversation", "run", "note", "report"].includes(a.kind) ||
          !Number.isSafeInteger(a.expiresAt) || a.expiresAt <= Date.now() : a !== null)) {
      setProblem("Portal did not verify the current revised result for this exact agreement.");
      return;
    }
    seenRevision.current = r.resultDigest;
    setRevised(r);
  }
  async function check(reviewed: number) {
    if (reviewed !== version.current || !inOpeningWorkspace()) return;
    if (liveChangeDraft.current?.note) {
      setProblem(KEEP_CHANGE_DRAFT);
      return;
    }
    const current = ++version.current;
    setBusy(true); setResult(undefined); setOpened(undefined); setProblem(""); setChangeNote(undefined);
    setRevised(undefined); setRevisedOpen(undefined); setOriginalFeedback(undefined);
    try {
      if (seenRevision.current) {
        await checkRevision(current, false);
        return;
      }
      const reply = await api.receivedPartnerResult(account, org, conversationId, messageId);
      if (current !== version.current || !inOpeningWorkspace()) return;
      const r = reply?.result;
      if (reply?.messageId !== messageId || !r || !["notAttached", "unavailable", "available"].includes(r.state) ||
          (r.state === "available" && (r.agreement?.revision !== agreement.revision || r.agreement.digest !== agreement.digest ||
            r.readOnly !== true || typeof r.accepted !== "boolean" || r.workStarted !== false ||
            typeof r.resultDigest !== "string" || !/^[a-f0-9]{64}$/.test(r.resultDigest) ||
            !Number.isSafeInteger(r.attachedAt) || r.attachedAt <= 0 || !r.artifact ||
            typeof r.artifact.title !== "string" || !r.artifact.title.trim() ||
            !["conversation", "run", "note", "report"].includes(r.artifact.kind) ||
            !Number.isSafeInteger(r.artifact.expiresAt) || r.artifact.expiresAt <= Date.now()))) {
        setProblem("Portal did not verify an attached result for this exact agreement.");
        return;
      }
      if (r.state === "unavailable") {
        await checkRevision(current, true);
        return;
      }
      setResult(r);
    } catch (error) {
      if (current !== version.current || !inOpeningWorkspace()) return;
      const e = toPortalError(error);
      setProblem(e.status === 403 || e.status === 404 || e.status === 405
        ? "Attached result details could not be shown." : "Portal could not check the attached result right now.");
    } finally {
      if (current === version.current) setBusy(false);
    }
  }
  async function open(expected: Extract<api.ReceivedPartnerResult, { state: "available" }>, reviewed: number) {
    if (reviewed !== version.current || !inOpeningWorkspace()) return;
    const current = ++version.current;
    setOpening(true); setOpened(undefined); setProblem(""); setChangeNote(undefined);
    try {
      const r = await api.openReceivedPartnerResult(account, org, conversationId, messageId, expected.resultDigest);
      if (current !== version.current || !inOpeningWorkspace()) return;
      const a = r?.artifact;
      if (r?.messageId !== messageId || r.resultDigest !== expected.resultDigest ||
          r.agreement?.revision !== agreement.revision || r.agreement.digest !== agreement.digest ||
          r.readOnly !== true || typeof r.resultAccepted !== "boolean" || r.workStarted !== false || !a ||
          a.title !== expected.artifact.title || a.kind !== expected.artifact.kind ||
          a.expiresAt !== expected.artifact.expiresAt || a.expiresAt <= Date.now() ||
          typeof a.content !== "string" || new TextEncoder().encode(a.content).length > 256 * 1024) {
        setProblem("Portal did not verify the exact attached artifact.");
        return;
      }
      setOpened(r);
    } catch (error) {
      if (current !== version.current || !inOpeningWorkspace()) return;
      const e = toPortalError(error);
      if (e.status === 403 || e.status === 404 || e.status === 409) {
        setResult(undefined);
        setProblem("This artifact could not be opened. Check the attached result again.");
      } else setProblem("Portal could not open the attached artifact right now.");
    } finally {
      if (current === version.current) setOpening(false);
    }
  }
  async function openRevision(expected: api.PartnerResultVersion, reviewed: number) {
    const summary = expected.artifact;
    if (reviewed !== version.current || !inOpeningWorkspace() || opening || !summary || !expected.available || seenRevision.current !== expected.resultDigest) return;
    const current = ++version.current;
    setOpening(true); setRevisedOpen(undefined); setProblem("");
    try {
      const r = await api.openReceivedPartnerResultRevision(account, org, conversationId, messageId, expected.resultDigest);
      if (current !== version.current || !inOpeningWorkspace()) return;
      const a = r?.artifact;
      if (r?.messageId !== messageId || r.version !== 2 || r.resultDigest !== expected.resultDigest ||
          !matchesAgreement(r.agreement) || r.readOnly !== true || r.workStarted !== false ||
          r.resultAccepted !== (expected.reviewState === "approved") || a?.title !== summary.title || a.kind !== summary.kind ||
          a.expiresAt !== summary.expiresAt || a.expiresAt <= Date.now() ||
          typeof a.content !== "string" || new TextEncoder().encode(a.content).length > 256 * 1024) {
        setProblem("Portal did not verify the exact revised artifact.");
        return;
      }
      setRevisedOpen(r);
    } catch (e) {
      if (current !== version.current || !inOpeningWorkspace()) return;
      const failure = toPortalError(e);
      if ([403, 404, 409].includes(failure.status)) setRevised(undefined);
      setProblem("This revised artifact could not be opened. Check the attached result again.");
    } finally {
      if (current === version.current) setOpening(false);
    }
  }
  function revisionApproval(reply: Awaited<ReturnType<typeof api.readReceivedPartnerResultRevisionApproval>>, marker: Pick<PendingRevisionApproval, "resultDigest" | "publishedAt">) {
    const saved = reply?.approval;
    if (reply?.messageId !== messageId || reply.version !== 2 || !matchesAgreement(reply.agreement) ||
        reply.resultDigest !== marker.resultDigest || (saved !== null && (!saved || !Number.isSafeInteger(saved.acceptedAt) ||
        saved.acceptedAt < marker.publishedAt || saved.workStarted !== false))) {
      throw new Error("Portal did not verify approval for this exact revised result.");
    }
    return saved;
  }
  async function decideRevision(reviewed: number, expected?: api.PartnerResultVersion, dismiss = false) {
    if (reviewed !== version.current || actionLock.current || !sameWorkspace()) return;
    let marker = typeof revisionPending === "object" ? revisionPending : undefined;
    if (dismiss && (!marker || marker.nonce !== dismissibleRevision)) return;
    if (expected ? revisionPending || expected.version !== 2 || expected.reviewState !== "awaitingReview" ||
        !expected.available || revisedOpen?.resultDigest !== expected.resultDigest || revisedOpen.resultAccepted ||
        seenRevision.current !== expected.resultDigest || confirmedRevision?.digest === expected.resultDigest ||
        !expected.artifact || expected.artifact.expiresAt <= Date.now() : !marker) return;
    const next = ++version.current;
    const here = () => next === version.current && sameWorkspace();
    actionLock.current = true;
    setDeciding(true); setProblem(""); setDismissibleRevision(undefined);
    try {
      if (dismiss) {
        const ok = await confirmDialog({ title: "Dismiss this local revision approval check?", confirmLabel: "Confirm local revision dismissal",
          body: "Mini will check Portal again first. This only clears the check on this device. It does not cancel an approval or send one again.", danger: false });
        if (!here()) return;
        if (!ok) { setDismissibleRevision(marker?.nonce); return; }
      }
      if (expected) {
        const ok = await confirmDialog({ title: "Approve this revised result?", confirmLabel: "Confirm revised result approval",
          body: "This approves only the opened version 2 artifact. It does not replace the original feedback, change the agreement or start work.", danger: false });
        if (!ok || !here()) return;
        marker = await revisionReceipt.reserve(expected.resultDigest, expected.attachedAt);
        if (!here()) return;
        if (!marker) {
          const latest = await revisionReceipt.read();
          if (here()) setRevisionPending(latest ?? "unavailable");
          return;
        }
        setRevisionPending(marker);
      }
      if (!marker || !here()) return;
      const call = expected ? api.approveReceivedPartnerResultRevision : api.readReceivedPartnerResultRevisionApproval;
      const reply = await call(account, org, conversationId, messageId, marker.resultDigest);
      if (!here()) return;
      const saved = revisionApproval(reply, marker);
      if (!saved) {
        if (expected) throw new Error("Expected an exact approval receipt");
        if (!dismiss) {
          setDismissibleRevision(marker.nonce);
          setProblem("No revised result approval is recorded. Mini kept the check and did not approve again.");
          return;
        }
        const cleared = await revisionReceipt.clear(marker);
        if (!here()) return;
        if (cleared) {
          setRevisionPending(undefined);
          setRevisedOpen(undefined);
          setProblem("Local revision approval check dismissed. No approval was sent again.");
        } else {
          const latest = await revisionReceipt.read();
          if (!here()) return;
          setRevisionPending(latest ?? "unavailable");
          setProblem("The local revision approval check changed. Check Portal again.");
        }
        return;
      }
      const digest = marker.resultDigest;
      setConfirmedRevision({ digest, at: saved.acceptedAt, localCheck: { nonce: marker.nonce, publishedAt: marker.publishedAt } });
      setRevised(previous => previous?.resultDigest === digest ? { ...previous, reviewState: "approved" } : previous);
      if (await revisionReceipt.clear(marker).catch(() => false) && here()) setRevisionPending(undefined);
    } catch {
      if (!here()) return;
      if (marker) setProblem("Portal did not confirm revised result approval. Check the recorded approval without submitting again.");
      else {
        setRevisionPending("unavailable");
        setProblem("Mini could not save a private revision approval check. No approval was sent.");
      }
    } finally {
      actionLock.current = false;
      if (next === version.current) setDeciding(false);
    }
  }
  async function checkCurrentRevisionApproval(expected: api.PartnerResultVersion, reviewed: number) {
    if (reviewed !== version.current || actionLock.current || !sameWorkspace() || revisionPending !== undefined ||
        expected.version !== 2 || seenRevision.current !== expected.resultDigest) return;
    const current = ++version.current;
    const here = () => current === version.current && sameWorkspace();
    const prior = confirmedRevision?.digest === expected.resultDigest && confirmedRevision.at >= expected.attachedAt
      ? confirmedRevision : undefined;
    actionLock.current = true;
    setDeciding(true); setProblem("");
    try {
      const reply = await api.readReceivedPartnerResultRevisionApproval(account, org, conversationId, messageId, expected.resultDigest);
      if (!here()) return;
      const saved = revisionApproval(reply, { resultDigest: expected.resultDigest, publishedAt: expected.attachedAt });
      if (prior && saved?.acceptedAt !== prior.at) throw new Error("Conflicting revised approval receipt");
      if (!saved) {
        if (expected.reviewState === "approved") throw new Error("Conflicting revised approval state");
        setProblem("No approval is recorded for this exact revision.");
        return;
      }
      setConfirmedRevision({ digest: expected.resultDigest, at: saved.acceptedAt });
      setRevised(previous => previous?.resultDigest === expected.resultDigest && previous.attachedAt === expected.attachedAt
        ? { ...previous, reviewState: "approved" } : previous);
    } catch (error) {
      if (!here()) return;
      if ([401, 403, 404, 409].includes(toPortalError(error).status)) {
        setConfirmedRevision(previous => previous?.digest === expected.resultDigest ? undefined : previous);
        setRevised(undefined); setRevisedOpen(undefined);
        setProblem("This approval receipt is no longer available. Check the attached result again.");
      } else setProblem("Portal could not verify approval for this exact revised result.");
    } finally {
      actionLock.current = false;
      if (current === version.current) setDeciding(false);
    }
  }
  function verifyDecision(reply: Awaited<ReturnType<typeof api.readReceivedPartnerResultDecision>>, expected?: string) {
    const d = reply?.decision;
    if (reply?.messageId !== messageId || (d !== null && (!d || d.agreement?.revision !== agreement.revision ||
        d.agreement.digest !== agreement.digest || d.accepted !== true || d.workStarted !== false ||
        !Number.isSafeInteger(d.acceptedAt) || d.acceptedAt <= 0 ||
        typeof d.resultDigest !== "string" || !/^[a-f0-9]{64}$/.test(d.resultDigest) ||
        (expected !== undefined && d.resultDigest !== expected)))) {
      throw new Error("Portal did not verify approval for this exact result.");
    }
    return d;
  }
  async function rememberDecision(verified: api.PartnerResultDecision, local: PendingPartnerResult | undefined, current: number) {
    if (current !== version.current || !inOpeningWorkspace()) return;
    setDecision(verified); setCanDismiss(false);
    if (!local || await receipt.clear(local).catch(() => false)) {
      if (current === version.current && inOpeningWorkspace()) setPending(undefined);
    }
  }
  async function approve(reviewed: number) {
    if (reviewed !== version.current || !opened || opened.resultAccepted || decision || changes || pending || actionLock.current || !sameWorkspace()) return;
    const expected = opened.resultDigest;
    const current = ++version.current;
    actionLock.current = true;
    setDeciding(true); setProblem("");
    let local: PendingPartnerResult | undefined;
    try {
      const confirm = await confirmDialog({ title: "Accept this reviewed result?", confirmLabel: "Confirm result acceptance",
        body: "This approves only the opened artifact. It does not change the agreement, grant access, or start work.", danger: false });
      if (!confirm || current !== version.current || !sameWorkspace()) return;
      local = await receipt.reserve(expected);
      if (current !== version.current || !sameWorkspace()) return;
      if (!local) {
        const previous = await receipt.read();
        if (current === version.current) setPending(previous ?? "unavailable");
        return;
      }
      setPending(local);
      const reply = await api.acceptReceivedPartnerResult(account, org, conversationId, messageId, expected);
      if (current !== version.current) return;
      const verified = verifyDecision(reply, expected);
      if (!verified) throw new Error("No matching approval");
      await rememberDecision(verified, local, current);
    } catch {
      if (current !== version.current) return;
      if (local) setProblem("Portal did not confirm acceptance. Check the recorded approval without submitting again.");
      else {
        setPending("unavailable");
        setProblem("Mini could not save a private approval check. No approval was sent. Retry the saved result check.");
      }
    } finally {
      actionLock.current = false;
      if (current === version.current) setDeciding(false);
    }
  }
  async function readDecision(dismiss = false) {
    if (!inOpeningWorkspace() || actionLock.current || pendingChanges || pending === "loading" || (dismiss && (!stored || !canDismiss || !sameWorkspace()))) return;
    const current = ++version.current;
    const here = () => current === version.current && inOpeningWorkspace();
    actionLock.current = true;
    setDeciding(true); setProblem(""); setCanDismiss(false);
    try {
      if (dismiss) {
        const confirmed = await confirmDialog({ title: "Dismiss this local approval check?", confirmLabel: "Confirm local dismissal",
          body: "Mini will check Portal again first. Dismissing does not cancel an approval that may still arrive or send a new one.", danger: false });
        if (!confirmed || !here() || !sameWorkspace()) {
          if (here()) setCanDismiss(true);
          return;
        }
      }
      const reply = await api.readReceivedPartnerResultDecision(account, org, conversationId, messageId);
      if (!here()) return;
      const verified = verifyDecision(reply, stored?.resultDigest ?? opened?.resultDigest);
      if (verified) {
        await rememberDecision(verified, stored, current);
      } else if (dismiss && stored && sameWorkspace()) {
        if (await receipt.clear(stored)) {
          if (!here()) return;
          setPending(undefined); setOpened(undefined);
          setProblem("Local approval check dismissed. No approval was sent.");
        } else if (here()) {
          const latest = await receipt.read();
          if (here()) {
            setPending(latest ?? "unavailable");
            setProblem("The local approval check changed. Check the recorded approval again.");
          }
        }
      } else {
        setProblem("No result approval is recorded. Nothing was submitted again.");
        setCanDismiss(!!stored);
      }
    } catch {
      if (here()) setProblem("Portal could not verify the result approval. Nothing was repeated.");
    } finally {
      actionLock.current = false;
      if (current === version.current) setDeciding(false);
    }
  }
  function verifyChanges(reply: Awaited<ReturnType<typeof api.readReceivedPartnerResultChanges>>, expected: string) {
    const d = reply?.changeRequest;
    if (reply?.messageId !== messageId || (d !== null && (!d || d.agreement?.revision !== agreement.revision ||
        d.agreement.digest !== agreement.digest || d.resultDigest !== expected || d.workStarted !== false ||
        !Number.isSafeInteger(d.requestedAt) || d.requestedAt <= 0 || !validPartnerChangeNote(d.note)))) {
      throw new Error("Portal did not verify changes for this exact result.");
    }
    return d;
  }
  async function readOriginalFeedback(expected: api.PartnerResultVersion, reviewed: number) {
    if (reviewed !== version.current || !inOpeningWorkspace() || busy || opening || deciding || actionLock.current || seenRevision.current !== expected.resultDigest) return;
    const current = ++version.current;
    setBusy(true); setProblem("");
    try {
      const reply = await api.readOriginalPartnerResultFeedback(account, org, conversationId, messageId, expected.resultDigest);
      if (current !== version.current || !inOpeningWorkspace()) return;
      const original = reply?.original;
      if (reply?.version !== 2 || reply.resultDigest !== expected.resultDigest ||
          typeof original?.resultDigest !== "string" || !/^[a-f0-9]{64}$/.test(original.resultDigest) ||
          original.resultDigest === expected.resultDigest) {
        throw new Error("Unverified original feedback");
      }
      const verified = verifyChanges({ messageId: reply.messageId, changeRequest: original }, original.resultDigest);
      if (!verified) throw new Error("No original feedback");
      setOriginalFeedback(verified);
    } catch {
      if (current === version.current && inOpeningWorkspace()) setProblem("Portal could not verify the original result feedback.");
    } finally {
      if (current === version.current) setBusy(false);
    }
  }
  async function requestChanges(draft: NonNullable<typeof changeDraft>) {
    if (liveChangeDraft.current !== draft) return;
    const note = draft.note.trim();
    if (!opened || opened.resultAccepted || decision || changes || pending || actionLock.current ||
        !sameWorkspace() || !validPartnerChangeNote(note)) return;
    const expected = opened.resultDigest, current = ++version.current;
    const here = () => current === version.current && sameWorkspace();
    actionLock.current = true; setDeciding(true); setProblem("");
    let local: PendingPartnerChanges | undefined;
    try {
      const ok = await confirmDialog({ title: "Send this change request?", confirmLabel: "Confirm change request",
        body: <>
          <p>Your note will be visible to the sender. This does not change the agreement or start work.</p>
          <fieldset aria-label="Note to the sender" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{note}</p>
          </fieldset>
        </>, danger: false });
      if (!ok || !here() || liveChangeDraft.current !== draft) return;
      const previous = verifyChanges(await api.readReceivedPartnerResultChanges(account, org, conversationId, messageId, expected), expected);
      if (!here() || liveChangeDraft.current !== draft) return;
      if (previous) {
        setChanges(previous); setChangeNote(undefined);
        setProblem(previous.note === note ? "This change request was already recorded. Nothing was sent again."
          : "Portal already recorded a different change request. Your note was not sent.");
        return;
      }
      local = await receipt.reserveChanges(expected, note);
      if (!here()) return;
      if (!local) {
        const saved = await receipt.read();
        if (here()) setPending(saved ?? "unavailable");
        return;
      }
      setPending(local);
      const saved = verifyChanges(await api.requestReceivedPartnerResultChanges(account, org, conversationId, messageId, expected, note), expected);
      if (!here()) return;
      if (!saved || saved.note !== note) throw new Error("No exact saved change request");
      setChanges(saved); setChangeNote(undefined);
      if (await receipt.clear(local).catch(() => false) && here()) setPending(undefined);
    } catch {
      if (here()) setProblem(local
        ? "Portal did not confirm the change request. Check recorded changes without submitting again."
        : "Mini could not check or save this request safely. No change request was sent.");
    } finally {
      actionLock.current = false;
      if (current === version.current) setDeciding(false);
    }
  }
  async function readChanges(dismiss = false) {
    const expected = pendingChanges?.resultDigest ?? opened?.resultDigest;
    if (!expected || actionLock.current || !sameWorkspace() ||
        (dismiss && (!pendingChanges || dismissibleChange !== pendingChanges.nonce))) return;
    const current = ++version.current;
    const here = () => current === version.current && sameWorkspace();
    actionLock.current = true; setDeciding(true); setProblem(""); setDismissibleChange(undefined);
    try {
      if (dismiss) {
        const ok = await confirmDialog({ title: "Dismiss this local change check?", confirmLabel: "Confirm local change dismissal",
          body: "Mini will check Portal again first. Dismissing clears only this device’s check. It does not cancel the request or send it again.", danger: false });
        if (!here()) return;
        if (!ok) { setDismissibleChange(pendingChanges?.nonce); return; }
      }
      const changed = verifyChanges(await api.readReceivedPartnerResultChanges(account, org, conversationId, messageId, expected), expected);
      if (!here()) return;
      if (changed) {
        if (pendingChanges && await partnerChangeNoteDigest(changed.note, pendingChanges.nonce) !== pendingChanges.noteDigest) {
          if (here()) setProblem("Portal recorded a different change request. Mini did not confirm your saved note or submit it again.");
          return;
        }
        if (!here()) return;
        setChanges(changed); setChangeNote(undefined);
      } else if (pendingChanges) {
        const approved = verifyDecision(await api.readReceivedPartnerResultDecision(account, org, conversationId, messageId), expected);
        if (!here()) return;
        if (!approved) {
          if (dismiss) {
            const cleared = await receipt.clear(pendingChanges);
            if (!here()) return;
            if (cleared) {
              setPending(undefined); setOpened(undefined); setChangeNote(undefined);
              setProblem("Local check dismissed. No change request was sent again.");
              return;
            }
            const latest = await receipt.read();
            if (!here()) return;
            setPending(latest ?? "unavailable");
            setProblem("The local change check changed. Check Portal again.");
          } else {
            setDismissibleChange(pendingChanges.nonce);
            setProblem("No change request is recorded. Mini kept the check and did not send it again.");
          }
          return;
        }
        setDecision(approved); setChangeNote(undefined);
        setProblem("The result was approved instead. No change request was recorded.");
      } else {
        setProblem("No change request is recorded.");
        return;
      }
      if (pendingChanges && await receipt.clear(pendingChanges).catch(() => false) && here()) setPending(undefined);
    } catch {
      if (here()) setProblem("Portal could not verify the change request. Nothing was repeated.");
    } finally {
      actionLock.current = false;
      if (current === version.current) setDeciding(false);
    }
  }
  // A verified receipt outlives a lagging summary, but only for the exact displayed publication.
  const openingWorkspace = inOpeningWorkspace();
  const confirmedDeviceCheck = openingWorkspace && typeof revisionPending === "object" &&
    confirmedRevision?.digest === revisionPending.resultDigest && confirmedRevision.localCheck?.nonce === revisionPending.nonce &&
    confirmedRevision.localCheck.publishedAt === revisionPending.publishedAt;
  const revisedApprovalShown = revised && (revised.reviewState === "approved" ||
    (openingWorkspace && confirmedRevision?.digest === revised.resultDigest && confirmedRevision.at >= revised.attachedAt));
  const shownFeedback = originalFeedback ?? changes;
  const reviewed = version.current;
  return <div>
    <span ref={checkControl}><Button size="sm" disabled={busy || opening || deciding} onClick={() => void check(reviewed)}>{busy ? "Checking attached result…" : "Check attached result"}</Button></span>{" "}
    {(busy || result || revised || problem) && <Button size="sm" disabled={deciding} onClick={clear}>Close result details</Button>}
    {!pendingChanges && (!seenRevision.current || stored) && <Button size="sm" disabled={busy || opening || deciding || pending === "loading"} onClick={() => void readDecision()}>{stored ? seenRevision.current ? "Check original result approval" : "Check recorded approval" : "Check result approval"}</Button>}
    {(pendingChanges || opened && !stored && !changes) && <Button size="sm" disabled={busy || opening || deciding} onClick={() => void readChanges()}>{seenRevision.current ? "Check changes to original result" : "Check recorded changes"}</Button>}
    {pendingChanges && !changes && !decision && <p role="status">A previous change request is unconfirmed. Check what Portal recorded before deciding again.</p>}
    {pendingChanges && dismissibleChange === pendingChanges.nonce && !changes && !decision &&
      <Button size="sm" disabled={busy || opening || deciding} onClick={() => void readChanges(true)}>Dismiss local change check</Button>}
    {shownFeedback && <Section title={seenRevision.current ? "Original feedback · Version 1" : "Change request recorded"} sub={fmtTime(shownFeedback.requestedAt)}>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shownFeedback.note}</p>
    </Section>}
    {stored && !decision && <p role="status">A previous result approval is unconfirmed. Check the recorded approval before deciding again.</p>}
    {pending === "unavailable" && !decision && <div role="status">
      The private approval check is unavailable.{" "}
      <Button size="sm" disabled={busy || opening || deciding || !sameWorkspace()} onClick={() => retryOriginal.current?.()}>Retry saved result check</Button>
    </div>}
    {stored && canDismiss && !decision && <Button size="sm" disabled={deciding || busy || opening} onClick={() => void readDecision(true)}>Dismiss local approval check</Button>}
    {problem && <p role="status">{problem}</p>}
    {decision && <p role="status">{seenRevision.current ? "Original result approval" : "Result approval"} recorded for agreement revision {decision.agreement.revision}. No work started.</p>}
    {revisionPending === "unavailable" && <div role="status">
      The private revision approval check is unavailable.{" "}
      <Button size="sm" disabled={busy || opening || deciding || !sameWorkspace()} onClick={() => retryRevision.current?.()}>Retry saved revised approval check</Button>
    </div>}
    {typeof revisionPending === "object" && <>
      <p role="status">{confirmedDeviceCheck
        ? "The approval is recorded. Mini hasn’t confirmed clearing the saved check on this device."
        : "A previous approval for version 2 is unconfirmed."}</p>
      <Button size="sm" disabled={deciding || busy || opening} onClick={() => void decideRevision(reviewed)}>Check revised result approval</Button>
      {dismissibleRevision === revisionPending.nonce && <Button size="sm" disabled={deciding || busy || opening}
        onClick={() => void decideRevision(reviewed, undefined, true)}>Dismiss local revision approval check</Button>}
    </>}
    {openingWorkspace && confirmedRevision && <p role="status">Version 2 approval recorded · {fmtTime(confirmedRevision.at)}. No work started.</p>}
    {openingWorkspace && revised && <Section title={`Revised result · Version 2 · Agreement revision ${revised.agreement.revision}`}
      sub={revisedApprovalShown ? "Approval recorded for this revision." : "This revision has not been approved."}>
      {revisionPending === undefined && <Button size="sm" disabled={deciding || busy || opening || !sameWorkspace()}
        onClick={() => void checkCurrentRevisionApproval(revised, reviewed)}>Check revised result approval</Button>}
      <Button size="sm" disabled={busy || opening || deciding} onClick={() => void readOriginalFeedback(revised, reviewed)}>Read original feedback</Button>
      {revised.artifact ? <>
        <KV rows={[[ "Title", revised.artifact.title ], [ "Kind", revised.artifact.kind ], [ "Expires", fmtTime(revised.artifact.expiresAt) ]]} />
        <Button size="sm" disabled={busy || opening || deciding} onClick={() => void openRevision(revised, reviewed)}>
          {opening ? "Opening revised artifact…" : "Open revised artifact"}
        </Button>
        {revisedOpen && <Section title="Read-only revised artifact" sub="Revocation stops future opens but cannot recall copies already made.">
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "32rem", overflow: "auto" }}>{revisedOpen.artifact.content}</pre>
          {!revisionPending && revised.reviewState === "awaitingReview" && !revisedOpen.resultAccepted &&
            confirmedRevision?.digest !== revised.resultDigest && <Button size="sm" kind="primary" disabled={busy || deciding || opening || !sameWorkspace()}
              onClick={() => void decideRevision(reviewed, revised)}>Review revised result approval</Button>}
        </Section>}
      </> : <p role="status">This revised artifact is no longer available. The agreement is unchanged.</p>}
    </Section>}
    {result?.state === "notAttached" && <p role="status">No result has been attached to this agreement.</p>}
    {result?.state === "unavailable" && <p role="status">The attached result is no longer available. The agreement is unchanged.</p>}
    {result?.state === "available" && <Section title={`Attached result · Agreement revision ${result.agreement.revision}`}
      sub={changes ? "Changes were requested for this result." : result.accepted || opened?.resultAccepted || decision ? "The recipient accepted the result." : "Result details only. This result has not been accepted."}>
      <KV rows={[["Title", result.artifact.title], ["Kind", result.artifact.kind], ["Expires", fmtTime(result.artifact.expiresAt)]]} />
      <Button size="sm" disabled={opening || deciding} onClick={() => void open(result, reviewed)}>{opening ? "Opening attached artifact…" : "Open attached artifact"}</Button>
      {opened && <Section title="Read-only attached artifact" sub="Revocation stops future opens but cannot recall copies already made.">
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "32rem", overflow: "auto" }}>{opened.artifact.content}</pre>
        {!opened.resultAccepted && !decision && !changes && !pending && (changeDraft === undefined ? <>
          <Button size="sm" kind="primary" disabled={deciding} onClick={() => void approve(reviewed)}>Review result acceptance</Button>
          <Button size="sm" disabled={deciding} onClick={() => setChangeNote("")}>Review change request</Button>
        </> : <>
          <label>Requested changes<textarea value={changeDraft.note} disabled={deciding} onInput={e => setChangeNote(e.currentTarget.value)} /></label>
          <p class="muted">Write up to 500 characters for the sender. Mini won’t send anything before you confirm.</p>
          <Button size="sm" disabled={deciding} onClick={() => {
            setChangeNote(undefined);
            setProblem(current => current === KEEP_CHANGE_DRAFT ? "" : current);
          }}>Cancel change request</Button>
          <Button size="sm" kind="primary" disabled={deciding || !validPartnerChangeNote(changeDraft.note.trim())}
            onClick={() => void requestChanges(changeDraft)}>Review and send changes</Button>
        </>)}
      </Section>}
    </Section>}
  </div>;
}
