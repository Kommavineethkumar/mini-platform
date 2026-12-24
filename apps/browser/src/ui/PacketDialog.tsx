// "Send research packet…": pick pages (open tabs and saved bookmarks), say where they go, read exactly what will be sent and what
// was left out, then send a new project-scoped research packet. Nothing is sent before the person presses Send.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Select, useListMotion } from "@mini/kit";
import { packetShare, PACKET_MAX_ENTRIES, type PacketCandidate, type ResearchPacket } from "../core/share";
import { isManagedPacketId, lookupPacket, lookupPacketPreparation, requestPacketPreparation, projectChoices, publishPacket, sendPacket, type PacketAddress, type PreparedPacketReservation, type ProjectChoice, type Sent } from "../portalShare";
import { mini } from "../mini";
import { loadPacketBase, type PacketRevisionLink } from "../packetRevisionLink";
import { clearPacketSend, readPacketSend, reservePacketSend, type PacketSendScope } from "../packetSendJournal";
import { beginDraftPreparation, discardDraftPreparation, draftPreparationMatchesScope, hasDraftPreparation, hasPacketDraftSendHold, holdPreparedDraftSend, readDraftPreparation, makePacketDraft, readPacketDraft, readPacketDraftSendHold, releasePacketDraftSend,
  replacePacketDraft, reservePacketDraftSend, resolvePacketDraft, type DraftPreparation, type PacketDraft, type PacketDraftScope } from "../packetDraftJournal";
import { bookmarks, tabs } from "../state";
import { copyAndToast, copyText, useOcclusion } from "../tabActions";
import { PacketSendChecks } from "./PacketSendChecks";
import "./PacketDialog.css";

type Row = PacketCandidate & { id: string; source: "tab" | "bookmark" | "saved" };
type PickedPage = Pick<Row, "id" | "url" | "title" | "note" | "private" | "excerpt">;
const pageKey = (page: PickedPage) => JSON.stringify([page.id, page.url, !!page.private]);
const pinPage = ({ id, url, title, note, private: isPrivate, excerpt }: Row): PickedPage => ({ id, url, title, note, private: isPrivate, excerpt });
type Saved = { projectName?: string; revision?: number; readable: boolean; legacy?: Sent };
type DialogProps = { revisionLink?: PacketRevisionLink; excerptOf: (tabId: string) => string | undefined; onClose: () => void };

function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : 0;
}
function staleBase(error: unknown): boolean {
  const e = error as { detail?: { code?: string } } | null;
  return statusOf(error) === 409 && e?.detail?.code === "stale_packet_revision";
}
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The Portal did not take the pack.";
}

export function PacketDialog(props: DialogProps) {
  useOcclusion(true, "packet");
  const [context, setContext] = useState(() => mini.context);
  useEffect(() => mini.on("context", setContext), []);
  const scope = context?.account && context.workspace ? { account: context.account, workspace: context.workspace } : null;
  const contextProject = context?.project, contextOrg = context?.org;
  return <PacketForm key={JSON.stringify([scope, contextOrg, contextProject, props.revisionLink ?? null])}
    {...props} scope={scope} contextProject={contextProject} contextOrg={contextOrg} />;
}

function PacketForm({ excerptOf, onClose, revisionLink, scope, contextProject, contextOrg }: DialogProps & {
  scope: PacketSendScope | null; contextProject?: string; contextOrg?: string;
}) {
  const account = scope?.account;
  const workspace = scope?.workspace;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrent = () => mounted.current && mini.context?.account === account && mini.context?.workspace === workspace
    && mini.context?.project === contextProject && mini.context?.org === contextOrg;
  const [destinations, setDestinations] = useState<{ account: string; choices: ProjectChoice[] } | null>(null);
  const choices = destinations && destinations.account === account ? destinations.choices : null;
  /** Where a new pack can go. */
  const mayTake = choices?.filter((c) => !c.guest);
  const [destinationError, setDestinationError] = useState<string | null>(null);
  const retryDestinations = useRef<() => void>(() => {});
  const [project, setProject] = useState("");
  const [title, setTitle] = useState("Research pack");
  const [base, setBase] = useState<ResearchPacket | null>(null);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [baseCanRetry, setBaseCanRetry] = useState(false);
  const retryBase = useRef<() => void>(() => {});
  const [stale, setStale] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [excerpts, setExcerpts] = useState(true);
  const [picked, setPicked] = useState<PickedPage[]>([]);
  type PacketNotes = Record<string, string>;
  const [notes, paintNotes] = useState<PacketNotes>({});
  const latestNotes = useRef(notes);
  const setNotes = (update: PacketNotes | ((current: PacketNotes) => PacketNotes)) => {
    const next = typeof update === "function" ? update(latestNotes.current) : update;
    latestNotes.current = next;
    paintNotes(next);
  };
  const omittedNotes = useRef(new Map<string, { excerpt?: string; note: string }>());
  const [sent, setSaved] = useState<Saved | null>(null);
  const [checking, setPending] = useState<PacketAddress | null>(null);
  const [journalReady, setJournalReady] = useState(false);
  const [journalFailed, setJournalFailed] = useState(false);
  const retryJournal = useRef<() => void>(() => {});
  const [preparation, setPreparation] = useState<DraftPreparation>();
  const [prepareReady, setPrepareReady] = useState(false);
  const [prepareFailed, setPrepareFailed] = useState(false);
  const retryPreparation = useRef<() => void>(() => {});
  const [otherPreparation, setOtherPreparation] = useState(false);
  const [prepareReceipt, setPrepareReceipt] = useState<PreparedPacketReservation>();
  const [discardReview, setDiscardReview] = useState<{ key: string }>();
  const currentDiscardReview = useRef<typeof discardReview>();
  const reviewDiscard = (key?: string) => {
    currentDiscardReview.current = key ? { key } : undefined;
    setDiscardReview(currentDiscardReview.current);
  };
  const [notFound, setNotFound] = useState(false);
  const [confirmForget, paintConfirmForget] = useState<symbol>();
  const activeForget = useRef<symbol>();
  const setConfirmForget = (open: boolean) => {
    activeForget.current = open ? Symbol() : undefined;
    paintConfirmForget(activeForget.current);
  };
  const submitting = useRef(false);
  const draftRevision = useRef(0);
  const inComposition = useRef(false);
  const [composing, setComposing] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const compose = (next: boolean) => {
    inComposition.current = next;
    setComposing(next);
    if (!next) setCloseBlocked(false);
  };
  const editPacket = (apply: () => void) => {
    if (submitting.current || !isCurrent()) return;
    draftRevision.current++;
    setCopyStatus("");
    apply();
  };
  const [draft, setDraft] = useState<{ key: string; record: PacketDraft }>();
  const [draftStatus, setDraftStatus] = useState<{ key: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [openedAt] = useState(Date.now);
  const [error, setError] = useState<string | null>(null);

  const readRows = (): Row[] => [
    ...(base?.entries ?? []).map((entry, i) => ({ ...entry, id: `s:${i}`, source: "saved" as const })),
    ...tabs.value.tabs.map((t) => ({ id: `t:${t.id}`, source: "tab" as const, url: t.url, title: t.title, private: t.private, excerpt: excerptOf(t.id) })),
    ...bookmarks.value.items.map((b) => ({ id: `b:${b.id}`, source: "bookmark" as const, url: b.url, title: b.title, addedAt: b.addedAt })),
  ];
  const rows = readRows();

  useEffect(() => {
    if (!account) return;
    let live = true, reading = false, failed = false;
    const load = async () => {
      if (!live || reading || !isCurrent()) return;
      reading = true;
      failed = false;
      setDestinationError(null);
      try {
        const c = await projectChoices(mini.portal, account);
        if (!live || !isCurrent()) return;
        setDestinations({ account, choices: c });
        setProject(p => { const to = c.filter(choice => !choice.guest); return to.some(choice => choice.projectId === p) ? p : to[0]?.projectId ?? ""; });
      } catch (e) {
        if (live && isCurrent()) { failed = true; setDestinationError(messageOf(e)); }
      } finally { reading = false; }
    };
    const retry = () => { if (failed) void load(); };
    retryDestinations.current = retry;
    void load();
    return () => {
      live = false;
      if (retryDestinations.current === retry) retryDestinations.current = () => {};
    };
  }, [account]);

  useEffect(() => {
    if (!account || !workspace) return;
    let live = true, reading = false, failed = false;
    const load = async () => {
      if (!live || reading || !isCurrent()) return;
      reading = true;
      try {
        const address = await readPacketSend(mini.kv, { account, workspace });
        if (!live || !isCurrent()) return;
        failed = false;
        setJournalFailed(false);
        setPending(address ?? null);
        setJournalReady(true);
      } catch {
        if (live && isCurrent()) { failed = true; setJournalFailed(true); }
      } finally { reading = false; }
    };
    const retry = () => { if (failed) void load(); };
    retryJournal.current = retry;
    void load();
    return () => {
      live = false;
      if (retryJournal.current === retry) retryJournal.current = () => {};
    };
  }, [account, workspace]);

  useEffect(() => {
    if (!revisionLink) return;
    if (account !== revisionLink.account) {
      setBaseError("Open the pack from Portal in its original account.");
      return;
    }
    let live = true, reading = false, retryable = false;
    const load = async () => {
      if (!live || reading || !isCurrent()) return;
      reading = true;
      setBaseError(null);
      try {
        const packet = await loadPacketBase(mini.portal, revisionLink);
        if (!live || !isCurrent()) return;
        retryable = false;
        setBaseCanRetry(false);
        setTitle(packet.title);
        setPicked(packet.entries.map((entry, i) => pinPage({ ...entry, id: `s:${i}`, source: "saved" })));
        setBase(packet);
      } catch (e) {
        if (!live || !isCurrent()) return;
        const status = statusOf(e);
        retryable = status === 408 || status === 429 || status >= 500;
        setBaseCanRetry(retryable);
        setBaseError(messageOf(e));
      } finally { reading = false; }
    };
    const retry = () => { if (retryable) void load(); };
    retryBase.current = retry;
    void load();
    return () => {
      live = false;
      if (retryBase.current === retry) retryBase.current = () => {};
    };
  }, [account, revisionLink]);

  const target = choices?.find((c) => c.projectId === (revisionLink?.projectId ?? project));
  const checkedProject = choices?.find((c) => c.projectId === checking?.projectId)?.projectName;

  const draftScopeFor = (choice: ProjectChoice | undefined): PacketDraftScope | null => scope && choice?.draftOwner ? {
    ...scope, author: choice.draftOwner, projectId: choice.projectId,
    base: revisionLink ? { packetId: revisionLink.packetId, snapshotId: revisionLink.snapshotId, revision: revisionLink.revision } : null,
  } : null;
  const draftScope = draftScopeFor(target);
  const draftKey = JSON.stringify(draftScope);
  const currentDraftScope = useRef(draftKey);
  currentDraftScope.current = draftKey;
  const savedDraft = draft?.key === draftKey ? draft.record : undefined;
  const draftAllowed = draftScope && journalReady && !checking;

  const prepareAuthor = choices?.find(choice => choice.draftOwner)?.draftOwner;
  useEffect(() => {
    if (!scope || !choices) return;
    let live = true, reading = false, failed = false;
    const load = async () => {
      if (!live || reading || !isCurrent()) return;
      reading = true;
      setPrepareReady(false);
      try {
        const owned = prepareAuthor ? await readDraftPreparation(mini.kv, { ...scope, author: prepareAuthor }) : undefined;
        const foreign = !owned && await hasDraftPreparation(mini.kv, scope);
        if (!live || !isCurrent()) return;
        failed = false;
        setPrepareFailed(false);
        setPreparation(owned); setOtherPreparation(foreign); setPrepareReady(true);
      } catch {
        if (live && isCurrent()) { failed = true; setPrepareFailed(true); }
      } finally { reading = false; }
    };
    const retry = () => { if (failed) void load(); };
    retryPreparation.current = retry;
    void load();
    return () => {
      live = false;
      if (retryPreparation.current === retry) retryPreparation.current = () => {};
    };
  }, [account, workspace, Boolean(choices), prepareAuthor]);
  const activePreparation = preparation && draftScope && draftPreparationMatchesScope(preparation, draftScope) ? preparation : undefined;
  const receiptForActive = activePreparation && prepareReceipt?.prepareKey === activePreparation.request.prepareKey ? prepareReceipt : undefined;

  async function recoverPreparation(action: "check" | "discard", reviewed?: typeof discardReview) {
    if (!activePreparation || !draftScope || submitting.current || !isCurrent()) return;
    if (action === "discard" && (!reviewed || reviewed !== currentDiscardReview.current || reviewed.key !== activePreparation.request.prepareKey)) return;
    const owning = activePreparation;
    const stillHere = () => isCurrent() && currentDraftScope.current === draftKey;
    submitting.current = true; setBusy(true); setError(null); setPrepareReceipt(undefined); reviewDiscard();
    try {
      const latest = await projectChoices(mini.portal, draftScope.account);
      if (!stillHere()) return;
      const actual = latest.find(choice => choice.projectId === owning.scope.projectId);
      if (actual?.draftOwner !== owning.scope.author || actual.workspaceId !== target?.workspaceId || actual.orgId !== target?.orgId) {
        throw new Error("Mini couldn't verify the original account and project. Your draft is still saved.");
      }
      if (action === "discard") {
        if (!await discardDraftPreparation(mini, draftScope, owning)) throw new Error("The preparation already changed. Reopen the composer to check it.");
        if (stillHere()) setPreparation(undefined);
        return;
      }
      if (!actual.recoverablePacketPrepare) throw new Error("This Portal cannot check the preparation. Your draft is still saved.");
      const receipt = await lookupPacketPreparation(mini.portal, draftScope.account, owning.request);
      if (stillHere()) setPrepareReceipt(receipt);
    } catch (e) {
      if (stillHere()) setError(action === "check" ? "Portal couldn't confirm this preparation. Nothing was sent. Your private draft is still here." : messageOf(e));
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  async function draftAction(fn: (binding: PacketDraftScope, current: () => boolean) => Promise<void>) {
    if (inComposition.current || !draftScope || !draftAllowed || submitting.current || !isCurrent()) return;
    if (draftRevision.current !== renderedDraftRevision) {
      setDraftStatus({ key: draftKey, message: "The draft just changed. Choose the draft action again." });
      return;
    }
    const binding = draftScope;
    const current = () => isCurrent() && currentDraftScope.current === draftKey;
    const status = (message: string) => { if (current()) setDraftStatus({ key: draftKey, message }); };
    submitting.current = true; setBusy(true); setDraftStatus(undefined);
    try {
      const unresolved = await readPacketSend(mini.kv, binding);
      if (!current()) return;
      if (unresolved) { setPending(unresolved); return; }
      const self = await mini.portal.request<{ user?: { id?: string } }>(binding.account, "GET", "/me");
      if (!current()) return;
      if (self?.user?.id !== binding.author) throw new Error("The Portal account changed. Reopen Browser to recover its own draft.");
      await fn(binding, current);
    }
    catch (error) { status(messageOf(error)); }
    finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  async function findDraft(binding: PacketDraftScope, current: () => boolean) {
    const row = await readPacketDraft(mini.kv, binding);
    if (!current()) return;
    setDraft(row ? { key: draftKey, record: row } : undefined);
    setDraftStatus({ key: draftKey, message: row ? "Found a private draft for this project and revision." : "No private draft for this project and revision." });
  }
  async function saveDraft(binding: PacketDraftScope, current: () => boolean) {
    if (stale || (revisionLink && !base)) return;
    const value = await makePacketDraft(binding, title, picked.map(page => ({
      url: page.url, private: page.private, note: notes[pageKey(page)] ?? page.note,
    })));
    if (!current()) return;
    if (!await replacePacketDraft(mini.kv, binding, savedDraft, value)) {
      if (current()) setDraftStatus({ key: draftKey, message: "The saved draft changed in another view. Find it again before replacing it." });
      return;
    }
    if (!current()) return;
    setDraft({ key: draftKey, record: value });
    setDraftStatus({ key: draftKey, message: "Draft saved on this device. Nothing was sent." });
  }
  async function restoreDraft(binding: PacketDraftScope, current: () => boolean) {
    if (!savedDraft || stale || (revisionLink && !base)) return;
    const latestChoices = await projectChoices(mini.portal, binding.account);
    if (!current()) return;
    if (!latestChoices.some(choice => choice.projectId === binding.projectId && choice.draftOwner === binding.author)) {
      throw new Error("The original project is no longer available. The draft was not restored; copy its notes or discard it.");
    }
    if (revisionLink) await loadPacketBase(mini.portal, revisionLink);
    if (!current()) return;
    const original = await readPacketDraft(mini.kv, binding);
    if (JSON.stringify(original) !== JSON.stringify(savedDraft)) throw new Error("The saved draft changed. Find it again.");
    const matches = await resolvePacketDraft(binding, savedDraft, readRows());
    if (!current()) return;
    const latest = readRows();
    const found = matches.flatMap(m => m.page ? [{ page: m.page, note: m.note }] : []);
    if (found.length !== matches.length || found.some(({ page }) => !latest.some(r => pageKey(r) === pageKey(page)))) {
      setDraftStatus({ key: draftKey, message: "Some original pages changed or are ambiguous. The draft was not restored; copy its notes or discard it." });
      return;
    }
    const restored = found.map(({ page, note }) => ({ page: pinPage(page), note }));
    setTitle(savedDraft.title); setExcerpts(false);
    omittedNotes.current.clear();
    setPicked(restored.map(r => r.page)); setNotes(Object.fromEntries(restored.map(r => [pageKey(r.page), r.note])));
    setDraftStatus({ key: draftKey, message: "Private draft restored without excerpts. Review it before sending." });
  }
  async function copySavedNotes(binding: PacketDraftScope, current: () => boolean) {
    if (!savedDraft) return;
    const exact = await readPacketDraft(mini.kv, binding);
    if (!current()) return;
    if (JSON.stringify(exact) !== JSON.stringify(savedDraft)) {
      setDraft(undefined);
      setDraftStatus({ key: draftKey, message: "The saved draft changed. Find it again before copying its notes." });
      return;
    }
    const copied = await copyText(savedDraft.pages.map(p => p.note).filter(Boolean).join("\n\n"), current);
    if (current()) setDraftStatus({ key: draftKey, message: copied ? "Private notes copied." : "Could not copy private notes." });
  }

  async function removeSavedDraft(binding: PacketDraftScope, current: () => boolean) {
    if (!savedDraft) return;
    if (!await replacePacketDraft(mini.kv, binding, savedDraft, undefined)) {
      if (current()) setDraftStatus({ key: draftKey, message: "The saved draft changed. Find it again before removing it." });
      return;
    }
    if (!current()) return;
    setDraft(undefined);
    setDraftStatus({ key: draftKey, message: "Saved copy removed. Your current edits are still in this window." });
  }

  // A missing capture can fall back to the existing link-only review, but a different capture is not this selection.
  const findPage = (source: Row[], page: PickedPage) => source.find(r => pageKey(r) === pageKey(page)
    && (!excerpts || !r.excerpt || r.excerpt === page.excerpt));
  const missing = picked.filter(page => !findPage(rows, page));
  const planFor = (source: Row[]) => {
    if (!target || (revisionLink && (!target.versionedPackets || !base))) return null;
    const selected: Row[] = [];
    for (const page of picked) {
      const row = findPage(source, page);
      if (!row) return null; // Do not replace a selected page or silently drop it from a reviewed send.
      selected.push({ ...row, note: notes[pageKey(page)] ?? row.note });
    }
    return packetShare(selected, target, { title, excerpts, now: openedAt, revision: revisionLink ? revisionLink.revision + 1 : undefined });
  };
  const renderedDraftRevision = draftRevision.current;
  const plan = planFor(rows);
  const isPicked = (row: PickedPage) => picked.some(page => pageKey(page) === pageKey(row));
  const removePage = (row: PickedPage) => {
    const key = pageKey(row);
    omittedNotes.current.delete(key);
    setPicked(previous => previous.filter(page => pageKey(page) !== key));
    setNotes(previous => {
      const { [key]: _removed, ...rest } = previous;
      return rest;
    });
  };
  const choosePage = (row: Row, checked: boolean) => {
    const key = pageKey(row);
    if (!checked) {
      const old = picked.find(page => pageKey(page) === key);
      const note = latestNotes.current[key];
      removePage(row);
      // A temporarily unchecked page is not sent or saved with the draft. Keep its edited note only in this review.
      if (old && note !== undefined) omittedNotes.current.set(key, { excerpt: old.excerpt, note });
      return;
    }
    const omitted = omittedNotes.current.get(key);
    omittedNotes.current.delete(key);
    if (omitted && omitted.excerpt === row.excerpt) setNotes(previous => ({ ...previous, [key]: omitted.note }));
    setPicked(previous => previous.some(page => pageKey(page) === key) ? previous : [...previous, pinPage(row)]);
  };

  const updateDestinations = (c: ProjectChoice[]) => {
    if (!account) return;
    setDestinations({ account, choices: c });
    // Losing a project must not silently redirect the reviewed draft to the first remaining project.
    setProject(id => c.some(choice => choice.projectId === id && !choice.guest) ? id : "");
  };

  async function refreshRevisionSupport() {
    if (!scope || submitting.current || !isCurrent()) return;
    submitting.current = true; setBusy(true); setError(null);
    try {
      const c = await projectChoices(mini.portal, scope.account);
      if (isCurrent()) updateDestinations(c);
    } catch {
      if (isCurrent()) setError("Couldn’t check Portal. Your draft is still here.");
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  async function send() {
    if (inComposition.current || !plan || !target || !scope || !journalReady || !prepareReady || otherPreparation || (preparation && !receiptForActive) || stale || submitting.current || checking) return;
    // Recheck the reviewed selection at the click and again after the local reservation.
    const unchanged = () => !inComposition.current && isCurrent() && draftRevision.current === renderedDraftRevision
      && currentDraftScope.current === draftKey && planFor(readRows())?.request.content === plan.request.content;
    const changed = "A source or workspace changed. Review the updated preview before sending.";
    if (!unchanged()) { setError(changed); return; }
    submitting.current = true; setBusy(true); setError(null);
    let attempt: PacketAddress | undefined;
    let heldDraftScope: PacketDraftScope | undefined;
    let proposedHold: PacketAddress | undefined;
    let posted = false;
    const releaseWithoutPublication = async (address: PacketAddress) => {
      if (!heldDraftScope) return clearPacketSend(mini.kv, scope, address);
      if (!await releasePacketDraftSend(mini, heldDraftScope, address, "not-posted")) {
        throw new Error("Mini couldn’t release the saved draft check. Your private draft is still saved.");
      }
    };
    try {
      // The same open app may now be connected to a different Portal version.
      let liveChoices: ProjectChoice[];
      try { liveChoices = await projectChoices(mini.portal, scope.account); }
      catch {
        if (isCurrent()) setError("Couldn’t check the destination in Portal. Nothing was sent.");
        return;
      }
      if (!isCurrent()) return;
      const latest = liveChoices.find(c => c.projectId === target.projectId);
      if (!latest || latest.orgId !== target.orgId || latest.workspaceId !== target.workspaceId ||
          latest.projectName !== target.projectName || latest.orgName !== target.orgName || latest.workspaceName !== target.workspaceName ||
          latest.versionedPackets !== target.versionedPackets || latest.recoverablePacketPrepare !== target.recoverablePacketPrepare || latest.draftOwner !== target.draftOwner) {
        updateDestinations(liveChoices);
        setError(!latest ? "The reviewed project is no longer available. Nothing was sent." :
          "The Portal destination or sharing mode changed. Review the updated preview before sending.");
        return;
      }
      const privateScope = draftScopeFor(latest);
      const noSavedCopy = async () => {
        const active = privateScope && await readPacketDraft(mini.kv, privateScope);
        if (!isCurrent()) return false;
        if (!active) return true;
        setDraft({ key: draftKey, record: active });
        setError("Remove the saved copy before sending. Your current edits will stay in this window.");
        return false;
      };
      const activeDraft = privateScope && await readPacketDraft(mini.kv, privateScope);
      if (!isCurrent()) return;
      if (!unchanged()) { setError(changed); return; }
      const priorPrepare = privateScope && await readDraftPreparation(mini.kv, privateScope);
      const hasPreparation = priorPrepare || await hasDraftPreparation(mini.kv, scope);
      if (!unchanged()) { if (isCurrent()) setError(changed); return; }
      if (hasPreparation && (!priorPrepare || !activePreparation || !receiptForActive ||
          priorPrepare.request.prepareKey !== activePreparation.request.prepareKey || !latest.recoverablePacketPrepare)) {
        if (priorPrepare) setPreparation(priorPrepare); else setOtherPreparation(true);
        setError("Check the existing pack preparation first. Nothing was sent.");
        return;
      }
      if (target.versionedPackets) {
        let address: PacketAddress = {
          projectId: target.projectId, packetId: revisionLink?.packetId ?? crypto.randomUUID(),
          submissionId: crypto.randomUUID(), baseRevision: revisionLink?.revision ?? 0,
        };
        let reserved: boolean;
        if (activeDraft && privateScope) {
          setDraft({ key: draftKey, record: activeDraft });
          const liveRows = readRows();
          const reviewed = picked.map(page => findPage(liveRows, page));
          const matches = await resolvePacketDraft(privateScope, activeDraft, reviewed.flatMap(page => page ? [page] : []));
          if (!unchanged()) { if (isCurrent()) setError(changed); return; }
          if (activeDraft.title !== title || matches.length !== picked.length || plan.packet.entries.length !== picked.length ||
              matches.some(({ page, note }, i) => !page || page !== reviewed[i] || note !== (notes[pageKey(page)] ?? page.note ?? ""))) {
            setError("Your saved draft differs from this review. Save the updated draft before sending, or restore the saved one.");
            return;
          }
          if (latest.recoverablePacketPrepare && !priorPrepare) {
            const request = { projectId: address.projectId, packetId: address.packetId, baseRevision: address.baseRevision, prepareKey: crypto.randomUUID() };
            const marker = await beginDraftPreparation(mini, privateScope, activeDraft, request);
            if (!marker) {
              if (isCurrent()) {
                setPreparation(await readDraftPreparation(mini.kv, privateScope));
                setError("The private draft or send check changed. Nothing was sent.");
              }
              return;
            }
            if (!unchanged()) return;
            setPreparation(marker); setPrepareReceipt(undefined);
            const self = await mini.portal.request<{ user?: { id?: string } }>(scope.account, "GET", "/me");
            if (self?.user?.id !== privateScope.author || !unchanged()) return;
            const receipt = await requestPacketPreparation(mini.portal, scope.account, request);
            if (unchanged()) setPrepareReceipt(receipt);
            return; // Preparation, including a recovered receipt, never publishes.
          }
          heldDraftScope = privateScope;
          if (priorPrepare && receiptForActive) {
            address = receiptForActive.address;
            proposedHold = address;
            reserved = await holdPreparedDraftSend(mini, privateScope, priorPrepare, activeDraft, receiptForActive);
            if (!reserved) {
              if (isCurrent()) setError("The preparation or saved draft changed. Check it again, or discard only the old preparation.");
              return;
            }
            if (isCurrent()) { setPreparation(undefined); setPrepareReceipt(undefined); }
          } else {
            proposedHold = address;
            reserved = await reservePacketDraftSend(mini, privateScope, activeDraft, address);
          }
        } else {
          if (hasPreparation) { setError("Restore the saved draft before sending. Nothing was sent."); return; }
          reserved = await reservePacketSend(mini.kv, scope, address);
        }
        if (!reserved) {
          const previous = await readPacketSend(mini.kv, scope);
          if (isCurrent()) {
            setPending(previous ?? null);
            setError(previous ? "Another Browser view already has a send to check." : "The previous check changed. Try Send again.");
          }
          return;
        }
        attempt = address;
        if (heldDraftScope && unchanged()) {
          const self = await mini.portal.request<{ user?: { id?: string } }>(scope.account, "GET", "/me");
          if (self?.user?.id !== heldDraftScope.author) {
            if (isCurrent()) setError("The Portal account changed. The private draft is still saved and nothing was sent.");
            await releaseWithoutPublication(address);
            return;
          }
        }
        if (!heldDraftScope && (await hasDraftPreparation(mini.kv, scope) || !await noSavedCopy())) {
          await releaseWithoutPublication(address);
          return;
        }
        if (!unchanged()) {
          if (isCurrent()) setError(changed);
          await releaseWithoutPublication(address);
          return;
        }
        posted = true;
        const receipt = await publishPacket(mini.portal, scope.account, address, plan.packet);
        if (isCurrent()) {
          setPending(address);
          setSaved({ projectName: target.projectName, revision: receipt.revision, readable: receipt.readable });
        }
      } else {
        if (await hasDraftPreparation(mini.kv, scope) || !await noSavedCopy() || !unchanged()) return;
        const legacy = await sendPacket(mini.portal, scope.account, target.orgId, plan.request);
        if (isCurrent()) setSaved({ projectName: target.projectName, legacy, readable: true });
      }
    } catch (e) {
      const status = statusOf(e);
      if (!attempt && !proposedHold && target.recoverablePacketPrepare && isCurrent()) {
        const owner = draftScopeFor(target);
        const marker = owner && await readDraftPreparation(mini.kv, owner).catch(() => undefined);
        if (marker && isCurrent()) {
          setPreparation(marker);
          setError("Mini didn’t get a preparation confirmation. Check the preparation before sending. Nothing was sent.");
          return;
        }
      }
      if (!attempt && proposedHold && isCurrent()) {
        // The local transaction may have committed before its response was lost. Do not send or discard it.
        const pending = await readPacketSend(mini.kv, scope).catch(() => undefined);
        if (pending && isCurrent()) setPending(pending);
      }
      // The versioned Portal's specific stale-revision reply proves this review was refused, not merely unconfirmed.
      const refusedStaleRevision = !!revisionLink && staleBase(e);
      if (attempt && posted && !refusedStaleRevision && (heldDraftScope || status < 400 || status === 408 || status >= 500)) {
        if (isCurrent()) {
          setPending(attempt);
          setError("Mini didn’t get a confirmation. Check what Portal saved before sending another pack.");
        }
      } else {
        // A definite refusal releases this reservation. A failed local clear never releases a different send.
        if (attempt) {
          try { await releaseWithoutPublication(attempt); }
          catch { if (isCurrent()) setPending(attempt); }
        }
        if (isCurrent()) {
          if (refusedStaleRevision) {
            setStale(true);
            setError("Portal did not save this revision. Your draft is still here. Review the latest copy in Shared before trying again.");
          } else setError(messageOf(e));
        }
      }
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  async function currentHeldDraftOwner(binding: PacketSendScope, address: PacketAddress) {
    const self = await mini.portal.request<{ user?: { id?: string } }>(binding.account, "GET", "/me");
    if (!isCurrent()) throw new Error("The Browser workspace changed.");
    const owner = self?.user?.id && { ...binding, author: self.user.id };
    if (!owner || !await readPacketDraftSendHold(mini.kv, owner, address) || !isCurrent()) {
      throw new Error("Mini couldn’t verify the original owner of this saved draft.");
    }
    return owner;
  }

  async function checkSend() {
    if (!scope || !checking || submitting.current || !isCurrent()) return;
    submitting.current = true; setBusy(true); setError(null); setNotFound(false); setConfirmForget(false);
    let mayForget = false;
    try {
      const held = await hasPacketDraftSendHold(mini.kv, scope, checking);
      if (!isCurrent()) return;
      if (held) await currentHeldDraftOwner(scope, checking);
      else mayForget = true;
      if (!isCurrent()) return;
      const receipt = await lookupPacket(mini.portal, scope.account, checking);
      if (isCurrent()) setSaved({ projectName: checkedProject, revision: receipt.revision, readable: receipt.readable });
    } catch (e) {
      if (!isCurrent()) return;
      const absent = statusOf(e) === 404;
      setNotFound(absent && mayForget);
      setError(absent
        ? "Portal couldn’t confirm this send. It may not have saved yet, or you may no longer have access. Nothing was sent again."
        : "Mini couldn’t check with Portal. You can check again without sending the pack.");
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  async function finishCheck() {
    if (submitting.current) return;
    if (!scope || !checking) { onClose(); return; }
    if (!isCurrent()) return;
    submitting.current = true; setBusy(true); setError(null);
    try {
      const held = await hasPacketDraftSendHold(mini.kv, scope, checking);
      if (!isCurrent()) return;
      if (held) {
        if (!sent) throw new Error("The draft is still held until Portal confirms the send.");
        const owner = await currentHeldDraftOwner(scope, checking);
        if (!await releasePacketDraftSend(mini, owner, checking, "confirmed")) {
          throw new Error("The saved draft or send check changed.");
        }
      } else await clearPacketSend(mini.kv, scope, checking);
      if (isCurrent()) onClose();
    } catch {
      if (isCurrent()) setError("Mini couldn't clear the local check. You can close and check again later.");
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  if (sent) {
    const legacy = sent.legacy;
    const projectLabel = sent.projectName ? `“${sent.projectName}”` : "the project";
    return (
      <Dialog title={sent.readable ? "Pack sent" : "Pack was saved"} sub={sent.readable
        ? `Everyone who can view ${projectLabel} can open it, read-only, from Shared in the Portal.`
        : `Portal confirmed the send to ${projectLabel}, but that revision is no longer available.`} width={480} {...(busy ? {} : { onClose })}
        footer={<>{legacy && <Button onClick={async () => await copyAndToast(legacy.url ?? legacy.path, "Link copied", "Couldn't copy the link")}>Copy link</Button>}<Button kind="primary" disabled={busy} onClick={() => void finishCheck()}>Done</Button></>}>
        <div style={{ fontSize: "var(--fs-sm)" }}>{sent.revision === undefined
          ? "This standalone pack can’t be edited. It stays as it was until it expires or you revoke it in Shared."
          : `This is revision ${sent.revision}. The copy saved in Shared can’t be edited.`}</div>
        {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)", marginTop: "var(--sp-15)" }}>{error}</div>}
      </Dialog>
    );
  }

  if (checking && isManagedPacketId(checking.submissionId)) return <PacketSendChecks onClose={onClose} />;

  const pagesBox = useRef<HTMLFieldSetElement>(null);
  // Ticking a page opens a line for its note: the pages under it move down to make room, and back.
  useListMotion(pagesBox, rows.filter((r) => r.url).map(pageKey), { layout: picked.map(pageKey).join("\u0001") });
  if (checking) return (
    <Dialog title="Check pack send" sub={checkedProject ? `Check what Portal saved for “${checkedProject}”.` : "Check what Portal saved for the previous send."}
      width={480} footer={<><Button onClick={onClose} disabled={busy}>Close</Button><Button kind="primary" disabled={busy} onClick={() => void checkSend()}>{busy ? "Checking…" : "Check Portal"}</Button></>}>
      <div style={{ fontSize: "var(--fs-sm)" }}>Checking never sends the pack again. You can close this and check again in this workspace later.</div>
      {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)", marginTop: "var(--sp-15)" }}>{error}</div>}
      {notFound && <div class="pkt-acts">
        {confirmForget && <div role="status">Forgetting removes only Mini’s local check. It does not cancel the earlier send or prove that nothing was saved.</div>}
        <Button disabled={busy} onClick={() => {
          if (confirmForget !== activeForget.current || !isCurrent() || submitting.current) return;
          if (!confirmForget) { setConfirmForget(true); return; }
          setConfirmForget(false);
          void finishCheck();
        }}>{confirmForget ? "Forget local check" : "Forget this check…"}</Button>
        {confirmForget && <Button disabled={busy} onClick={() => setConfirmForget(false)}>Keep check</Button>}
      </div>}
    </Dialog>
  );

  // Copy only the note and page reference from the visible review, never captured page text.
  const draftNotes = stale ? plan?.packet.entries.flatMap(entry => entry.note
    ? [[entry.title, entry.url, entry.note].join("\n")] : []).join("\n\n") : undefined;
  async function copyDraftNotes() {
    const reviewed = () => !inComposition.current && isCurrent() && draftRevision.current === renderedDraftRevision;
    if (!draftNotes || !reviewed()) return;
    const copied = await copyText(draftNotes);
    if (reviewed()) setCopyStatus(copied ? "Draft notes copied. Open the latest revision in Portal Shared to apply them."
      : "Couldn’t copy the draft notes. Your notes are still visible below.");
  }

  const editingDisabled = busy || (!!revisionLink && !base);
  const dismiss = () => {
    if (!mounted.current || submitting.current) return;
    if (inComposition.current) { setCloseBlocked(true); return; }
    mounted.current = false;
    onClose();
  };
  return (
    <Dialog title={revisionLink ? "Revise a pack of pages" : "Send a pack of pages"} sub="A reading list for a Portal project: links, with your notes." width={560} class="pkt" {...(busy ? {} : { onClose: dismiss })}
      footer={<><Button onClick={dismiss} disabled={busy}>Cancel</Button><Button kind="primary" disabled={composing || !plan || !journalReady || !prepareReady || busy || stale || otherPreparation || (!!preparation && !receiptForActive)} onClick={() => void send()}>{busy ? "Sending…" : receiptForActive ? "Send reviewed pack" : target?.recoverablePacketPrepare && savedDraft ? "Prepare saved pack"
        : revisionLink ? "Send revised pack" : target?.versionedPackets ? "Send new pack" : "Send"}</Button></>}>
      {closeBlocked && <p role="status">Finish typing before closing the pack.</p>}
      {journalFailed && <div class="pkt-acts">
        <p role="alert">Mini couldn't read the previous pack check. Nothing was sent.</p>
        <Button size="sm" onClick={() => retryJournal.current()}>Retry previous pack check</Button>
      </div>}
      {prepareFailed && <div class="pkt-acts">
        <p role="alert">Mini couldn't verify a previous pack preparation. Nothing was sent.</p>
        <Button size="sm" onClick={() => retryPreparation.current()}>Retry previous preparation check</Button>
      </div>}
      {(otherPreparation || (preparation && !activePreparation)) && <p role="status">A previous pack preparation needs to be checked in its original account and project.</p>}
      {activePreparation && <div class="pkt-acts">
        <p role="status">{receiptForActive ? "Preparation confirmed. Review the saved draft before sending." : "A saved preparation needs a check. Checking Portal will not send the pack."}</p>
        <Button size="sm" disabled={busy} onClick={() => void recoverPreparation("check")}>Check preparation</Button>
        {discardReview && discardReview.key === activePreparation.request.prepareKey ? <>
          <Button size="sm" disabled={busy} onClick={() => reviewDiscard()}>Keep preparation</Button>
          <Button size="sm" disabled={busy} onClick={() => void recoverPreparation("discard", discardReview)}>Discard preparation only</Button>
          <p role="status">This removes only the local preparation. Your saved draft stays on this device.</p>
        </> : <Button size="sm" disabled={busy} onClick={() => reviewDiscard(activePreparation.request.prepareKey)}>Review discarding preparation</Button>}
      </div>}
      {stale && draftNotes && <div class="pkt-acts">
        <p>Copy the notes and page links before you close this draft. This won’t copy excerpts or send anything to Portal.</p>
        <Button size="sm" disabled={composing} onClick={() => void copyDraftNotes()}>Copy draft notes</Button>
        {copyStatus && <div role="status">{copyStatus}</div>}
      </div>}
      {!account && <div role="status" style={{ fontSize: "var(--fs-sm)" }}>Sign in to a Portal account (Portal app) to send a pack.</div>}
      {account && !choices && (destinationError ? <div class="pkt-acts">
        <p role="alert">Couldn’t load Portal projects. {destinationError}</p>
        <Button size="sm" onClick={() => retryDestinations.current()}>Retry loading projects</Button>
      </div> : <p role="status">Loading Portal projects…</p>)}
      {account && choices && !(revisionLink ? choices : mayTake)?.length && !error && <div role="status" style={{ fontSize: "var(--fs-sm)" }}>{choices.length ? "You are a guest in your Portal projects. You can open the packs sent to you there, but not send one." : "You are not in any Portal project yet."}</div>}
      {revisionLink && !base && <div class="pkt-acts">
        {baseError ? <p role="alert">{baseError}</p> : <p role="status">Checking the pack you opened in Portal…</p>}
        {baseCanRetry && <button type="button" class="btn sm" aria-disabled={!baseError || undefined}
          onClick={() => { if (baseError) retryBase.current(); }}>Retry loading this revision</button>}
      </div>}
      {revisionLink && base && !target?.versionedPackets && <div class="pkt-acts">
        <p role="status">This destination cannot accept pack revisions right now. Your draft is still here.</p>
        <Button size="sm" disabled={busy} onClick={() => void refreshRevisionSupport()}>Check Portal again</Button>
      </div>}
      {revisionLink && base && target?.versionedPackets && <div role="status">Based on revision {revisionLink.revision}. This sends a new copy to {target?.projectName ?? "the original project"} without changing the earlier one.</div>}
      {!revisionLink && mayTake && mayTake.length > 0 && (
        <Select label="Project" value={project} disabled={busy} options={[...(!project ? [{ value: "", label: "Choose a project" }] : []), ...mayTake.map((c) => ({ value: c.projectId, label: `${c.projectName} · ${c.orgName} / ${c.workspaceName}` }))]} onChange={value => editPacket(() => setProject(value))} />
      )}
      {draftAllowed && <section aria-label="Private pack draft" class="pkt-acts">
        <Button size="sm" disabled={composing || busy || stale || (!!revisionLink && !base)} onClick={() => void draftAction(saveDraft)}>Save draft on this device</Button>
        <Button size="sm" disabled={composing || busy} onClick={() => void draftAction(findDraft)}>Find saved draft</Button>
        {savedDraft && <>
          <Button size="sm" disabled={composing || busy || stale || (!!revisionLink && !base)} onClick={() => void draftAction(restoreDraft)}>Restore saved draft</Button>
          <Button size="sm" disabled={composing || busy} onClick={() => void draftAction(removeSavedDraft)}>Remove saved copy</Button>
          <Button size="sm" disabled={composing || busy || !savedDraft.pages.some(p => !!p.note)} onClick={() => void draftAction(copySavedNotes)}>Copy saved notes</Button>
        </>}
        {draftStatus?.key === draftKey && <div role="status">{draftStatus.message}</div>}
      </section>}
      <Field label="Title" value={title} disabled={editingDisabled} onInput={value => editPacket(() => setTitle(value))} onCompositionStart={() => compose(true)}
        onCompositionEnd={value => { compose(false); editPacket(() => setTitle(value)); }} />
      <Checkbox checked={excerpts} disabled={editingDisabled} onChange={value => editPacket(() => setExcerpts(value))} label="Save a short excerpt from each page" sub="Off: links and your notes only. The pages themselves are never copied." />
      {missing.length > 0 && <section aria-label="Selected pages that changed" class="pkt-gone">
        <p role="status">A selected page changed, closed, or has a different excerpt. To send, remove it or return to what you picked.</p>
        {missing.map(page => <div key={pageKey(page)} class="pkt-gone-page">
          <strong>{page.title || page.url}</strong><div>{page.url}</div>
          {(notes[pageKey(page)] ?? page.note) && <div>Note: {notes[pageKey(page)] ?? page.note}</div>}
          <Button size="sm" disabled={editingDisabled} onClick={() => editPacket(() => removePage(page))}>Remove {page.title || "changed page"} from pack</Button>
        </div>)}
      </section>}
      <fieldset ref={pagesBox} aria-label="Pages to include" class="pkt-pages" style={{ maxHeight: 220 }}>
        {rows.filter((r) => r.url).map((r) => (
          <div key={pageKey(r)} data-flip-key={pageKey(r)} class="pkt-page">
            <Checkbox checked={isPicked(r)} disabled={editingDisabled} onChange={checked => editPacket(() => choosePage(r, checked))} label={`${r.title || r.url}`} sub={`${r.source === "tab" ? (r.private ? "Private tab" : "Open tab") : r.source === "saved" ? "From the saved pack" : "Bookmark"} · ${r.url}`} />
            {isPicked(r) && !missing.some(page => pageKey(page) === pageKey(r)) && <Field ariaLabel={`Note for ${r.title || r.url}`} value={notes[pageKey(r)] ?? r.note ?? ""} disabled={editingDisabled} onInput={(v) => editPacket(() => setNotes((n) => ({ ...n, [pageKey(r)]: v })))}
              onCompositionStart={() => compose(true)} onCompositionEnd={v => { compose(false); editPacket(() => setNotes(n => ({ ...n, [pageKey(r)]: v }))); }} placeholder="Why it matters (optional)" />}
          </div>
        ))}
      </fieldset>
      {plan?.excluded.some(page => page.reason === "over-limit") && <div role="status" style={{ fontSize: "var(--fs-sm)" }}>
        Only the first {PACKET_MAX_ENTRIES} eligible pages go in this pack. The review below shows what was left out.
      </div>}
      {plan ? (
        <section aria-label="What will be sent" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>
          {plan.confirm.slice(0, -1).map((l, i) => <div key={i} style={{ paddingTop: "var(--sp-05)" }}>{l}</div>)}
          <div style={{ paddingTop: "var(--sp-05)" }}>{revisionLink ? "The earlier revision will stay exactly as it was." : target?.versionedPackets ? "This starts a new pack, even if another has the same title." : "This Portal shares a standalone copy, not a revision history."}</div>
          <ol style={{ paddingInlineStart: "var(--sp-5)" }}>
            {plan.packet.entries.map((entry, i) => (
              <li key={i} style={{ marginBlock: "var(--sp-2)", overflowWrap: "anywhere" }}>
                <strong>{entry.title}</strong>
                <div>{entry.url}</div>
                {entry.note && <div>Note: {entry.note}</div>}
                {entry.excerpt ? <blockquote style={{ marginInline: "var(--sp-3)" }}>Saved excerpt: {entry.excerpt}</blockquote> : <div>Link only. No excerpt saved.</div>}
              </li>
            ))}
          </ol>
        </section>
      ) : picked.length > 0 && missing.length === 0 && target ? <div role="status" style={{ fontSize: "var(--fs-sm)" }}>Nothing is left to send: every page you picked was left out (private, not a web page, or it looks like it carries a secret).</div> : null}
      {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)", marginTop: "var(--sp-15)" }}>{error}</div>}
    </Dialog>
  );
}
