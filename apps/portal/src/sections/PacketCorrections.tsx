import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Select, TextArea } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { getAccount, packetCorrections, packetHistory, type PacketCorrection, type PacketCorrectionAction, type PacketCorrectionFollowUp, type PacketCorrectionFollowUpView, type PacketCorrectionList, type PacketCorrectionReceipt, type PacketCorrectionResponse, type PacketCorrectionScope, type PacketFollowUpAttemptView } from "../portal";
import { bare } from "../util";
import type { PacketRevision } from "../packetHistory";

type Pending = { v: 1; requestId: string; noteHash: string };
type FollowTarget = Pick<PacketCorrectionFollowUp,"targetRevision" | "targetSnapshotId">;
type PendingFollowUp = { id:string; target:FollowTarget; attemptId?:string };
type Choices = { row:PacketCorrection; revisions:PacketRevision[]; before:number | null; selected?:FollowTarget };
const safeId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const sameTarget = (a: FollowTarget, b: FollowTarget) =>
  a.targetRevision === b.targetRevision && a.targetSnapshotId === b.targetSnapshotId;
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9-]{36}$/;
const identity = (scope: PacketCorrectionScope, row: PacketCorrectionScope) =>
  bare(row.projectId) === bare(scope.projectId) && row.packetId === scope.packetId &&
  row.revision === scope.revision && row.snapshotId === scope.snapshotId;
const fingerprint = async (text: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
};
const responseLabel = (action: PacketCorrectionAction) => action === "acknowledged" ? "Acknowledged" : "Declined";
const validResponse = (value: PacketCorrectionResponse) =>
  !!value && (value.action === "acknowledged" || value.action === "declined") &&
  Number.isSafeInteger(value.recordedAt) && value.recordedAt > 0;
const usable = (text: string) => [...text.trim()].length > 0 && [...text.trim()].length <= 500;

export function PacketCorrections(p: {
  account: string; person: string; author: string; authorName: string; scope: PacketCorrectionScope;
  title: string; expiresAt?: number | null; onOpen: (snapshotId: string) => void;
}) {
  const { account, person, author, scope } = p;
  const sender = bare(person) !== bare(author);
  const workspace = useRef(mini.context?.workspace).current;
  const project = useRef(mini.context?.project).current;
  const [list, setList] = useState<PacketCorrectionList>();
  const [pending, setPending] = useState<Pending>();
  const [journalReady, setJournalReady] = useState(false);
  const [journalReadFailed, setJournalReadFailed] = useState(false);
  const readingJournal = useRef(false);
  const [note, paintNote] = useState("");
  const [preview, paintPreview] = useState<string>();
  const currentNote = useRef("");
  const currentPreview = useRef<string>();
  const composingNote = useRef<HTMLTextAreaElement>();
  const [unfinishedNote, setUnfinishedNote] = useState(false);
  const setNote = (text: string) => { currentNote.current = text; paintNote(text); };
  const setPreview = (text: string | undefined) => { currentPreview.current = text; paintPreview(text); };
  const clearComposition = () => {
    if (!composingNote.current) return;
    composingNote.current = undefined;
    setUnfinishedNote(false);
    paintNote(currentNote.current);
  };
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [responseChoice, setResponseChoice] = useState<{ row:PacketCorrection; action:PacketCorrectionAction }>();
  const [responsePending, setResponsePending] = useState<PacketCorrection>();
  const [followUp, setFollowUp] = useState<{id:string; target:PacketCorrectionFollowUp}>();
  const [choices, setChoices] = useState<Choices>();
  const [pendingFollow, setPendingFollow] = useState<PendingFollowUp>();
  const [followReady, setFollowReady] = useState(false);
  const [followReadFailed, setFollowReadFailed] = useState(false);
  const [closeFollow, setCloseFollow] = useState<"available" | "review">();

  const alive = useRef(true);
  const lock = useRef(false);
  const generation = useRef(0);
  const inScope = () => alive.current && getAccount() === account && mini.context?.workspace === workspace && mini.context?.project === project &&
    (p.expiresAt == null || p.expiresAt > Date.now());
  const key = async () => {
    if (!workspace) throw new Error("Open a Mini workspace before sending a correction.");
    return `packet-correction:v1:${await fingerprint(JSON.stringify([account,person,workspace,scope.projectId,scope.packetId,scope.revision,scope.snapshotId]))}`;
  };
  const readPending = async () => {
    const saved = await mini.kv.get<Pending>(await key(), workspace);
    if (saved !== undefined && (saved?.v !== 1 || !uuid.test(saved.requestId) ||
      !hex.test(saved.noteHash) || Object.keys(saved).length !== 3)) throw new Error("Mini could not verify the private check.");
    return saved;
  };
  const exchange = async (before?: Pending, after?: Pending) => {
    if (typeof mini.kv.compareExchange !== "function") throw new Error("Update Mini to save a private check before sending.");
    return mini.kv.compareExchange(await key(), before, after, workspace);
  };
  const followKey = async () => {
    if (!workspace) throw new Error("Open a Mini workspace before recording a follow-up.");
    return `packet-correction-follow-up:v1:${await fingerprint(JSON.stringify([account,person,workspace,
      scope.projectId,scope.packetId,scope.revision,scope.snapshotId]))}`;
  };
  const validTarget = (value: FollowTarget | undefined): value is FollowTarget =>
    !!value && Number.isSafeInteger(value.targetRevision) && value.targetRevision > scope.revision &&
    safeId(value.targetSnapshotId) && value.targetSnapshotId !== scope.snapshotId;
  const exactFollowUp = (next: PacketCorrectionFollowUpView, id: string) => {
    if (!next || !identity(scope,next) || next.correctionId !== id) throw new Error("Mismatched correction.");
    const target = next.followUp;
    if (target !== null && (!validTarget(target) || !Number.isSafeInteger(target.recordedAt) || target.recordedAt <= 0))
      throw new Error("Mismatched follow-up.");
    return target;
  };
  const readPendingFollow = async () => {
    const saved = await mini.kv.get<PendingFollowUp>(await followKey(),workspace);
    if (saved !== undefined && (!saved || !safeId(saved.id) || !validTarget(saved.target) ||
      (saved.attemptId !== undefined && (typeof saved.attemptId !== "string" || !uuid.test(saved.attemptId)))))
      throw new Error("The private follow-up check is unavailable.");
    return saved;
  };
  const exchangeFollow = async (before?: PendingFollowUp, after?: PendingFollowUp) => {
    if (typeof mini.kv.compareExchange !== "function") throw new Error("Guarded storage is unavailable.");
    return mini.kv.compareExchange(await followKey(),before,after,workspace);
  };
  const readList = async () => {
    const next = await packetCorrections.list(account, scope);
    if (!next || !identity(scope, next) || typeof next.current !== "boolean" || typeof next.canRequest !== "boolean" ||
      typeof next.truncated !== "boolean" || !Array.isArray(next.corrections) || next.corrections.length > 50 ||
      next.corrections.some(row => !row || !identity(scope, row) || row.authorId !== bare(author) ||
        (sender && row.requesterId !== bare(person)) || typeof row.id !== "string" || typeof row.note !== "string" ||
        (row.response !== undefined && !validResponse(row.response)))) {
      throw new Error("Portal returned a different packet or audience.");
    }
    return next;
  };
  const verify = async (value: PacketCorrectionReceipt, marker: Pending) => {
    const row = value?.correction;
    return value?.requestId === marker.requestId && !!row && identity(scope, row) &&
      row.authorId === bare(author) && row.requesterId === bare(person) && typeof row.note === "string" &&
      await fingerprint(row.note) === marker.noteHash;
  };

  const loadPrivateCorrection = async () => {
    if (!sender || !workspace || !inScope() || readingJournal.current || journalReady) return;
    readingJournal.current = true;
    try {
      const saved = await readPending();
      if (inScope()) { setPending(saved); setJournalReady(true); setJournalReadFailed(false); }
    } catch {
      if (inScope()) setJournalReadFailed(true);
    } finally {
      readingJournal.current = false;
    }
  };
  const loadPrivateFollowUp = async () => {
    if (sender || !workspace || !inScope() || readingJournal.current || followReady) return;
    readingJournal.current = true;
    try {
      const saved = await readPendingFollow();
      if (inScope()) { setPendingFollow(saved); setFollowReady(true); setFollowReadFailed(false); }
    } catch {
      if (inScope()) setFollowReadFailed(true);
    } finally {
      readingJournal.current = false;
    }
  };
  useEffect(() => {
    alive.current = true;
    if (sender) void loadPrivateCorrection();
    else void loadPrivateFollowUp();
    const invalidate = (event: Event) => {
      const scopes = (event as CustomEvent<{ scopes?: string[] }>).detail?.scopes;
      if (scopes?.some(s => ["snapshots", "members", "tree", "policy"].includes(s))) {
        clearComposition();
        generation.current++; setList(undefined); setFollowUp(undefined); setChoices(undefined); setCloseFollow(undefined); setPreview(undefined); setResponseChoice(undefined);
      }
    };
    const context = () => {
      if (!inScope()) {
        clearComposition();
        generation.current++; setList(undefined); setFollowUp(undefined); setChoices(undefined); setCloseFollow(undefined); setPreview(undefined); setResponseChoice(undefined); setNote(""); setPending(undefined); setResponsePending(undefined); setJournalReady(false); setPendingFollow(undefined); setFollowReady(false); setFollowReadFailed(false);
      }
    };
    const expiry = p.expiresAt == null ? undefined : setTimeout(() => {
      if (p.expiresAt! <= Date.now()) { clearComposition(); setExpired(true); setList(undefined); setFollowUp(undefined); setChoices(undefined); setCloseFollow(undefined); setPreview(undefined); }
    }, Math.min(2_147_483_647, Math.max(0, p.expiresAt - Date.now())));
    const recheckOnReturn = () => { clearComposition(); generation.current++; setList(undefined); setFollowUp(undefined); setChoices(undefined); setCloseFollow(undefined); setPreview(undefined); setResponseChoice(undefined); };
    window.addEventListener("mini:portal.invalidate", invalidate);
    window.addEventListener("focus", recheckOnReturn);
    const off = mini.on?.("context", context);
    return () => {
      alive.current = false; composingNote.current = undefined; generation.current++; off?.();
      window.removeEventListener("mini:portal.invalidate", invalidate);
      window.removeEventListener("focus", recheckOnReturn);
      if (expiry !== undefined) clearTimeout(expiry);
    };
  }, []);

  const act = async (action: "list" | "check" | "send") => {
    if (!inScope() || lock.current) return;
    if (action === "list" && composingNote.current) return;
    if (action === "check" && !pending) return;
    if (action === "send" && (composingNote.current || !sender || !journalReady || pending || !list?.canRequest || !preview || currentPreview.current !== preview || !usable(preview))) return;
    const era = generation.current;
    const active = () => inScope() && generation.current === era;
    lock.current = true; setBusy(true); setNotice("");
    let marker = pending;
    let submitted = false;
    try {
      if (action === "list") {
        setList(undefined); setFollowUp(undefined); setChoices(undefined);
        const next = await readList();
        if (active()) setList(next);
        return;
      }
      if (action === "send") {
        const text = preview!;
        marker = { v: 1, requestId: crypto.randomUUID(), noteHash: await fingerprint(text) };
        if (!active()) return;
        if (!(await exchange(undefined, marker))) {
          const saved = await readPending();
          if (active()) { setPending(saved); setNotice("Another view already saved a check. Nothing was sent here."); }
          return;
        }
        if (!active()) {
          await exchange(marker, undefined).catch(() => false);
          return;
        }
        setPending(marker); setPreview(undefined);
        submitted = true;
        const saved = await packetCorrections.send(account, scope, marker.requestId, text);
        if (!(await verify(saved, marker))) throw new Error("Portal returned a different correction.");
      } else {
        const saved = await packetCorrections.receipt(account, scope, marker!.requestId);
        if (!(await verify(saved, marker!))) throw new Error("Portal returned a different correction.");
      }
      if (!active()) return;
      if (!(await exchange(marker, undefined))) throw new Error("Mini could not clear the exact private check.");
      if (!active()) return;
      setPending(undefined); setNote(""); setNotice("Correction request saved. The packet is unchanged.");
      try {
        const next = await readList();
        if (active()) setList(next);
      } catch { if (active()) { setList(undefined); setFollowUp(undefined); setChoices(undefined); } }
    } catch (e) {
      if (!active()) return;
      const status = toPortalError(e).status;
      if (action === "list") {
        setList(undefined); setFollowUp(undefined); setChoices(undefined); setNotice("Could not confirm correction requests for this exact revision.");
      } else if (submitted && status === 400 && await exchange(marker, undefined).catch(() => false)) {
        if (active()) { setPending(undefined); setNotice("Portal refused the note. It was not sent."); }
      } else if (action === "check" || submitted) {
        setNotice(action === "check" && status === 404
          ? "No matching request is available. The private check is kept; nothing was sent."
          : "Mini could not confirm the request. Check the saved correction before sending again.");
      } else setNotice("Could not save the private check. Nothing was sent.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const review = async (action: "write" | "check") => {
    const expected = action === "write" ? responseChoice?.row : responsePending;
    const choice = responseChoice?.action;
    if (!inScope() || lock.current || sender || !expected ||
      (action === "write" && (!choice || responsePending || !list?.current || !list.canRespond ||
        !list.corrections.some(row => row.id === expected.id && !row.response)))) return;
    const epoch = generation.current;
    const active = () => inScope() && epoch === generation.current;
    lock.current = true; setBusy(true); setNotice(""); setResponseChoice(undefined); setResponsePending(expected);
    try {
      const recorded = action === "write"
        ? await packetCorrections.respond(account, scope, expected.id, choice!)
        : await packetCorrections.response(account, scope, expected.id);
      if (!active()) return;
      const row = recorded?.correction, decision = recorded?.response;
      if (!row || !identity(scope, row) || row.id !== expected.id || row.authorId !== expected.authorId ||
        row.requesterId !== expected.requesterId || row.note !== expected.note || row.createdAt !== expected.createdAt ||
        (decision !== null && !validResponse(decision)) || (action === "write" && (!decision || decision.action !== choice))) {
        throw new Error("Portal returned a different response.");
      }
      const latest = await readList();
      if (!active()) return;
      setList(latest); setResponsePending(undefined);
      setNotice(decision ? "Response recorded. The packet is unchanged." : "No response is recorded. Review the request before trying again.");
    } catch {
      if (active()) setNotice("Mini could not confirm the response. Check the saved response before trying again.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const readFollowUp = async (row: PacketCorrection, open = false) => {
    if (!inScope() || lock.current || row.response?.action !== "acknowledged" || !list?.corrections.includes(row)) return;
    const expected = open && followUp?.id === row.id ? followUp.target : undefined;
    if (open && !expected) return;
    const era = generation.current;
    const active = () => inScope() && generation.current === era;
    lock.current = true; setBusy(true); setNotice(""); setFollowUp(undefined);
    try {
      const next = await packetCorrections.followUp(account,scope,row.id);
      if (!active()) return;
      const target = exactFollowUp(next,row.id);
      if (target === null && !open) { setNotice("No follow-up revision has been recorded."); return; }
      if (!target || (expected && (!sameTarget(target,expected) || target.recordedAt !== expected.recordedAt)))
        throw new Error("Mismatched follow-up.");
      if (open) p.onOpen(target.targetSnapshotId);
      else setFollowUp({id:row.id,target});
    } catch {
      if (active()) setNotice("This follow-up is unavailable or could not be verified.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const loadFollowChoices = async (row: PacketCorrection, before?: number) => {
    if (!inScope() || lock.current || sender || !followReady || pendingFollow || !list?.canFollowUp ||
      row.response?.action !== "acknowledged" || !list.corrections.includes(row)) return;
    const previous = before === undefined ? undefined : choices;
    if (before !== undefined && (previous?.row !== row || previous.before !== before)) return;
    const era = generation.current;
    const active = () => inScope() && generation.current === era;
    lock.current = true; setBusy(true); setNotice("");
    try {
      if (before === undefined) {
        setChoices(undefined); setFollowUp(undefined);
        const saved = exactFollowUp(await packetCorrections.followUp(account,scope,row.id),row.id);
        if (!active()) return;
        if (saved) { setFollowUp({id:row.id,target:saved}); return; }
      }
      const page = await packetHistory(account,scope.projectId,scope.packetId,before);
      if (!active()) return;
      const earlier = previous?.revisions ?? [];
      const revisions = page.revisions.filter(r => r.readable && r.revision > scope.revision && safeId(r.snapshotId) &&
        !earlier.some(existing => existing.revision === r.revision));
      setChoices({row,revisions:[...earlier,...revisions],selected:previous?.selected,before:page.nextBefore !== null && page.nextBefore > scope.revision
        ? page.nextBefore : null});
    } catch { if (active()) setNotice("Could not verify later published revisions for this correction."); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };

  const attemptState = (reply: PacketFollowUpAttemptView, marker: PendingFollowUp, target: PacketCorrectionFollowUp | null) => {
    const a = reply.attempt;
    if (!a || a.id !== marker.attemptId || !sameTarget(a,marker.target)) throw new Error("Mismatched follow-up attempt.");
    if (a.state === "closed" && target === null && Number.isSafeInteger(a.closedAt) && (a.closedAt ?? 0) > 0) return a.state;
    if (a.state === "unknown" && target === null && a.closedAt === null) return a.state;
    if (a.state === "recorded" && target && sameTarget(target,marker.target) && a.closedAt === null) return a.state;
    throw new Error("Unverified follow-up attempt result.");
  };

  const saveFollowUp = async (mode: "confirm" | "check" | "close") => {
    const marker: PendingFollowUp | undefined = mode !== "confirm" ? pendingFollow :
      choices?.selected && {id:choices.row.id,target:choices.selected,
        ...(list?.followUpAttemptsVersion === 1 ? {attemptId:crypto.randomUUID()} : {})};
    if (!marker || !inScope() || sender || !followReady || lock.current) return;
    if (mode === "confirm" && (pendingFollow || !list?.canFollowUp || !choices || !list.corrections.includes(choices.row))) return;
    if (mode === "close" && (closeFollow !== "review" || !marker.attemptId)) return;
    const era = generation.current;
    const active = () => inScope() && generation.current === era;
    lock.current = true; setBusy(true); setNotice(""); setCloseFollow(undefined);
    try {
      if (mode === "confirm") {
        if (!(await exchangeFollow(undefined,marker))) {
          const saved = await readPendingFollow();
          if (active()) { setPendingFollow(saved); setChoices(undefined); setNotice("Another view may be checking this follow-up. Nothing was sent here."); }
          return;
        }
        if (!active()) { await exchangeFollow(marker,undefined).catch(() => false); return; }
        setChoices(undefined); setPendingFollow(marker);
      }
      const attempt = mode !== "confirm" && marker.attemptId
        ? await packetCorrections.followUpAttempt(account,scope,marker.id,marker.attemptId,marker.target,mode === "close")
        : undefined;
      const next = attempt ?? (mode === "confirm"
        ? await packetCorrections.recordFollowUp(account,scope,marker.id,marker.target,marker.attemptId)
        : await packetCorrections.followUp(account,scope,marker.id));
      if (!active()) return;
      const target = exactFollowUp(next,marker.id);
      const state = attempt ? attemptState(attempt,marker,target) : undefined;
      if (state === "unknown" || (!target && state !== "closed")) {
        if (state === "unknown" && mode === "check") setCloseFollow("available");
        setNotice("No follow-up is recorded for this correction. Mini didn’t send again.");
        return;
      }
      if ((target && !sameTarget(target,marker.target)) || !(await exchangeFollow(marker,undefined)))
        throw new Error("The saved check differs from the reviewed target.");
      if (!active()) return;
      setPendingFollow(undefined);
      if (state === "closed") {
        setNotice("Follow-up attempt closed. You can review a new choice.");
      } else if (target) {
        setFollowUp({id:marker.id,target});
        setNotice("Follow-up saved. The packet is unchanged.");
      }
    } catch {
      if (active()) setNotice("Mini could not confirm your exact follow-up. Check the saved follow-up before trying again.");
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  };

  if (expired) return <p class="muted">This revision expired. Correction requests are not shown.</p>;
  return <section aria-label="Private packet correction requests">
    <h3>Correction requests</h3>
    <p class="muted">Only the packet author and the teammate who requested a change can see the request.</p>
    <Button size="sm" disabled={busy || unfinishedNote} onClick={() => void act("list")}>Read correction requests</Button>
    {journalReadFailed && <div><p role="status">Mini could not load your private correction check.</p>
      <Button size="sm" onClick={() => void loadPrivateCorrection()}>Retry private correction check</Button>
    </div>}
    {pending && <Button size="sm" disabled={busy} onClick={() => void act("check")}>Check saved correction</Button>}
    {responsePending && <Button size="sm" disabled={busy} onClick={() => void review("check")}>Check saved response</Button>}
    {followReadFailed && <div><p role="status">Mini could not load the private follow-up check.</p>
      <Button size="sm" onClick={() => void loadPrivateFollowUp()}>Retry private follow-up check</Button>
    </div>}
    {pendingFollow && <Button size="sm" disabled={busy} onClick={() => void saveFollowUp("check")}>Check saved follow-up</Button>}
    {pendingFollow?.attemptId && closeFollow === "available" &&
      <Button size="sm" disabled={busy} onClick={() => setCloseFollow("review")}>Close pending follow-up</Button>}
    {pendingFollow?.attemptId && closeFollow === "review" && <fieldset class="portal-fieldset" aria-label="Review follow-up closure">
      <p>Close the pending choice of revision {pendingFollow.target.targetRevision} for this correction on revision {scope.revision}? If the link was already saved, it stays available.</p>
      <Button size="sm" disabled={busy} onClick={() => void saveFollowUp("close")}>Confirm close follow-up</Button>
      <Button size="sm" disabled={busy} onClick={() => setCloseFollow("available")}>Keep checking</Button>
    </fieldset>}
    {notice && <p role="status">{notice}</p>}
    {list && <>
      {!list.current && <p>This is an earlier revision. New requests stay with the latest packet.</p>}
      {list.corrections.length > 0 && <ul>{list.corrections.map(row => <li key={row.id}>
        <p>{row.note}</p>
        {row.response && <p>{responseLabel(row.response.action)}. This response did not edit the packet.</p>}
        {row.response?.action === "acknowledged" && <>
          <Button size="sm" disabled={busy} onClick={() => void readFollowUp(row)}>Read saved follow-up</Button>
          {!sender && followReady && list.canFollowUp && !pendingFollow && followUp?.id !== row.id && choices?.row.id !== row.id &&
            <Button size="sm" disabled={busy} onClick={() => void loadFollowChoices(row)}>Choose follow-up revision</Button>}
          {choices?.row.id === row.id && !pendingFollow && <fieldset class="portal-fieldset" aria-label="Review follow-up revision">
            {choices.revisions.length > 0 ? <Select label="Later published revision" value={choices.selected?.targetSnapshotId ?? ""} disabled={busy}
              options={[{value:"",label:"Choose a revision"},...choices.revisions.map(r => ({value:r.snapshotId,label:`Revision ${r.revision}`}))]}
              onChange={value => {
                const target = choices.revisions.find(r => r.snapshotId === value);
                setChoices({...choices,selected:target && {targetRevision:target.revision,targetSnapshotId:target.snapshotId}});
              }} /> : <p>No later readable revisions on this page.</p>}
            {choices.before !== null && <Button size="sm" disabled={busy}
              onClick={() => void loadFollowChoices(row,choices.before!)}>Show older follow-up choices</Button>}
            {choices.selected && <p>Point this private correction on revision {scope.revision} to revision {choices.selected.targetRevision} for review? This won’t edit or republish the packet.</p>}
            <Button size="sm" disabled={busy || !choices.selected} onClick={() => void saveFollowUp("confirm")}>Confirm follow-up</Button>
            <Button size="sm" disabled={busy} onClick={() => setChoices(undefined)}>Cancel follow-up</Button>
          </fieldset>}
          {followUp?.id === row.id && <>
            <p>The author pointed to revision {followUp.target.targetRevision} for review. This does not confirm the correction was applied.</p>
            <Button size="sm" disabled={busy} onClick={() => void readFollowUp(row,true)}>Open follow-up revision {followUp.target.targetRevision}</Button>
          </>}
        </>}
        {!sender && list.current && list.canRespond && !row.response && !responsePending && <>
          <Button size="sm" disabled={busy} onClick={() => setResponseChoice({row, action:"acknowledged"})}>Acknowledge request</Button>
          <Button size="sm" disabled={busy} onClick={() => setResponseChoice({row, action:"declined"})}>Decline request</Button>
        </>}
        {responseChoice?.row.id === row.id && <fieldset class="portal-fieldset" aria-label="Confirm correction response">
          <p>{responseChoice.action === "acknowledged" ? "Acknowledge" : "Decline"} this request on revision {scope.revision}? This records your response without changing the packet.</p>
          <Button size="sm" disabled={busy} onClick={() => void review("write")}>{responseChoice.action === "acknowledged" ? "Confirm acknowledgment" : "Confirm decline"}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => setResponseChoice(undefined)}>Cancel response</Button>
        </fieldset>}
      </li>)}</ul>}
      {list.corrections.length === 0 && <p>No correction requests on this revision.</p>}
      {list.truncated && <p>Showing the 50 most recent requests you can read.</p>}
    </>}
    {sender && !pending && list?.canRequest && journalReady && <>
      <div onCompositionStart={event => {
        if (!inScope() || lock.current || !(event.target instanceof HTMLTextAreaElement)) return;
        composingNote.current = event.target;
        setUnfinishedNote(true);
        setPreview(undefined);
      }} onCompositionEnd={event => {
        const field = composingNote.current;
        if (!field || field !== event.target) return;
        const finished = field.value;
        clearComposition();
        if (inScope() && !lock.current) setNote(finished);
      }}>
        <TextArea label="Correction note" value={note} maxLength={500} disabled={busy}
          onInput={text => { if (composingNote.current) paintNote(text); else setNote(text); setPreview(undefined); }} />
      </div>
      <Button size="sm" disabled={busy || unfinishedNote || !usable(note)} onClick={() => {
        if (inScope() && !lock.current && !composingNote.current && usable(currentNote.current)) setPreview(currentNote.current.trim());
      }}>Review correction request</Button>
      {preview && <fieldset class="portal-fieldset" aria-label="Confirm packet correction">
        <p>Send only to {p.authorName}, about revision {scope.revision} of “{p.title}”. This does not edit or republish the packet.</p>
        <p>{preview}</p>
        <Button size="sm" disabled={busy} onClick={() => void act("send")}>Send correction request</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</Button>
      </fieldset>}
    </>}
  </section>;
}
