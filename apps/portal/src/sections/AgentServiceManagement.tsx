import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, NumberField, Pill, TextArea } from "@mini/kit";
import { agentServices, getAccount, withFreshPortalReads, type ManagedAgentService, type ServiceListingDraft, type ServiceStewardship, type ServiceTransfer, type StewardshipAction } from "../portal";
import { PrepareRehearsalShare } from "./PrepareRehearsalShare";
import { mini, toPortalError } from "../host";
import { ownershipDecisionStore, type PendingOwnershipDecision } from "../serviceReceipt";

type Form = Omit<ServiceListingDraft, "leadTimeDays"> & { leadTime: string };
const empty = (): Form => ({ name: "", requiredInputs: "", output: "", excludes: "", leadTime: "2", requesterWorkspaceIds: [] });
const from = (listing: ManagedAgentService): Form => ({
  name: listing.name, requiredInputs: listing.requiredInputs, output: listing.output,
  excludes: listing.excludes, leadTime: String(listing.leadTimeDays), requesterWorkspaceIds: listing.requesterWorkspaceIds.slice(),
});

function LinkedWorkReview({ view }: { view: ServiceStewardship }) {
  const r = view.workReview;
  const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const checked = !!r && r.privateExecution === "not_observed" && r.acceptedChecked <= 100
    && [r.acceptedChecked,r.acceptedUnchecked,r.assignmentNeedsReview,r.knownExecutionNeedsReview].every(count)
    && r.acceptedChecked + r.acceptedUnchecked === view.impact.accepted
    && r.assignmentNeedsReview <= r.acceptedChecked && r.knownExecutionNeedsReview <= r.acceptedChecked;
  return <section aria-label="Linked work review">
    <h5>Linked work review</h5>
    {checked ? <>
      <ul>
        <li>Accepted orders checked: {r.acceptedChecked}</li>
        {!!r.acceptedUnchecked && <li>Older accepted orders not checked: {r.acceptedUnchecked}</li>}
        <li>Assignment review: {r.assignmentNeedsReview}</li>
        <li>Known execution review: {r.knownExecutionNeedsReview}</li>
      </ul>
      <p class="muted">An order can be in both review counts. Known execution covers registered Agents and unresolved test dispatches. Mini does not observe private Agent runs.</p>
    </> : <p class="muted">Linked work review is unavailable. Check individual work orders before deciding what can continue.</p>}
  </section>;
}

export function AgentServiceManagement({ account, person, workspace, rows, teams, reload, onBusy }: {
  account: string; person: string; workspace: string; rows: ManagedAgentService[];
  teams: { id: string; name: string }[]; reload: () => Promise<void>; onBusy: (busy: boolean) => void;
}) {
  const live = useRef(false);
  const lock = useRef(false);
  const [editor, setEditor] = useState<false | "new" | ManagedAgentService>(false);
  const [prepare, setPrepare] = useState<{ id: string; revision: number }>();
  const prepareRow = rows.find(row => row.id === prepare?.id && row.revision === prepare?.revision && row.canRevise && !row.retired);
  const [retiring, setRetiring] = useState<ManagedAgentService>();
  const [draft, paintDraft] = useState<Form>(empty);
  const latestDraft = useRef(draft);
  const updateDraft = (edit: (draft: Form) => Form) => {
    latestDraft.current = edit(latestDraft.current);
    paintDraft(latestDraft.current);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadRequired, setNeedsReload] = useState(false);
  useEffect(() => { live.current = true; return () => { live.current = false; onBusy(false); }; }, []);
  const [steward, setSteward] = useState<{ row: ManagedAgentService; view: ServiceStewardship }>();
  const [nominee, setNominee] = useState("");
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const identity = JSON.stringify([account, person, workspace, hostWorkspace]);
  const scope = useRef(identity);
  scope.current = identity;
  const current = () => live.current && scope.current === identity && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const [ownershipResult, setOwnershipResult] = useState<{ identity: string; transfer: Pick<ServiceTransfer, "state" | "serviceId" | "acceptedRevision"> }>();
  const confirmedOwnership = ownershipResult?.identity === identity && current() ? ownershipResult.transfer : undefined;
  const acceptedRevision = confirmedOwnership?.state === "accepted" ? confirmedOwnership.acceptedRevision : undefined;
  const needsReload = reloadRequired || (acceptedRevision != null &&
    rows.some(row => row.id === confirmedOwnership?.serviceId && row.revision < acceptedRevision));
  const receipts = ownershipDecisionStore(account, person, workspace, hostWorkspace);
  const [decision, setDecision] = useState<{ identity: string; pending?: PendingOwnershipDecision }>();
  const decisionReady = decision?.identity === identity;
  const pending = decisionReady ? decision.pending : undefined;
  const [retry, setRetry] = useState<{ pending: PendingOwnershipDecision; review: boolean }>();
  const eligible = pending && retry?.pending === pending ? retry : undefined;
  useEffect(() => {
    let active = true;
    receipts.read().then(value => {
      if (active && current()) setDecision({ identity, pending: value });
    }, e => {
      if (active && current()) setError(toPortalError(e).message);
    });
    return () => { active = false; };
  }, [identity]);
  const run = async (work: () => Promise<void>, preserveOwnership = false) => {
    if (lock.current || !current()) return;
    lock.current = true; setBusy(true); onBusy(true); setError(""); setNotice("");
    if (!preserveOwnership && !needsReload) setOwnershipResult(undefined);
    try { await work(); }
    catch (e) {
      if (current()) {
        const failure = toPortalError(e);
        setError(failure.message);
        // After an ambiguous reply or a stale revision, do not send a second write from this form.
        if (![400, 422].includes(failure.status) && failure.code !== "invalid_input") setNeedsReload(true);
      }
    } finally {
      lock.current = false;
      if (current()) { setBusy(false); onBusy(false); }
    }
  };
  const edit = (which: "new" | ManagedAgentService) => {
    setEditor(which); setRetiring(undefined); setError(""); setNotice("");
    updateDraft(() => which === "new" ? empty() : from(which));
  };
  const set = <K extends keyof Form>(key: K, value: Form[K]) => updateDraft(d => ({ ...d, [key]: value }));
  const value = (s: string, cap: number) => s.trim().length > 0 && Array.from(s.trim()).length <= cap;
  const known = new Set(teams.map(t => t.id));
  const listingFrom = (form: Form) => {
    const { leadTime, ...rest } = form;
    const leadTimeDays = /^\d+$/.test(leadTime) ? Number(leadTime) : 0;
    return value(rest.name, 120) && value(rest.requiredInputs, 2000) && value(rest.output, 2000) &&
      value(rest.excludes, 2000) && leadTimeDays >= 1 && leadTimeDays <= 90 &&
      rest.requesterWorkspaceIds.length > 0 && rest.requesterWorkspaceIds.length <= 12 &&
      rest.requesterWorkspaceIds.every(id => known.has(id)) ? { ...rest, leadTimeDays } : undefined;
  };
  const valid = !!listingFrom(draft);
  const publish = () => run(async () => {
    const listing = listingFrom(latestDraft.current);
    if (!editor || !listing || needsReload) return;
    const result = editor === "new"
      ? await agentServices.publish(account, workspace, listing)
      : await agentServices.revise(account, workspace, editor.id, editor.revision, listing);
    if (!current()) return;
    if (!result.listing?.id || result.listing.team.id !== workspace || result.listing.retired ||
        (editor !== "new" && (result.listing.id !== editor.id || result.listing.revision !== editor.revision + 1))) {
      throw new Error("Portal did not confirm the listing. Reload before trying again.");
    }
    setEditor(false);
    await reload();
    if (current()) setNotice("Listing published. No work was started.");
  });
  const retire = () => run(async () => {
    if (!retiring || needsReload) return;
    const result = await agentServices.retire(account, workspace, retiring.id, retiring.revision);
    if (!current()) return;
    if (!result.listing?.retired || result.listing.id !== retiring.id || result.listing.revision !== retiring.revision + 1) {
      throw new Error("Portal did not confirm retirement. Reload before trying again.");
    }
    setRetiring(undefined);
    await reload();
    if (current()) setNotice("Listing retired. Existing work orders were not changed.");
  });
  const openStewardship = (row: ManagedAgentService) => run(async () => {
    const view = await agentServices.stewardship(account, workspace, row.id);
    if (!current()) return;
    if (view.revision !== row.revision || view.impact?.existingWorkChanges !== false || !Array.isArray(view.nominees) ||
        (view.transfer && (view.transfer.serviceId !== row.id || view.transfer.workspaceId !== workspace))) {
      throw new Error("Could not confirm the listing. Reload before changing ownership.");
    }
    setNominee(""); setSteward({ row, view });
  });
  const offer = () => run(async () => {
    if (!steward || steward.view.transfer?.state === "offered" || needsReload ||
        !steward.view.nominees.some(n => n.id === nominee)) return;
    const { row } = steward;
    const { transfer } = await agentServices.offerStewardship(account, workspace, row.id, row.revision, nominee);
    if (!current()) return;
    if (!transfer?.id || transfer.serviceId !== row.id || transfer.workspaceId !== workspace ||
        transfer.listingRevision !== row.revision || transfer.toUserId !== nominee || transfer.state !== "offered") {
      throw new Error("Portal did not confirm the offer. Reload before trying again.");
    }
    setSteward(undefined);
    setNotice("Offer sent. Ownership won’t change until the teammate accepts.");
  });
  const reloadAfterDecision = async (transfer: ServiceTransfer) => {
    const { state, serviceId, acceptedRevision } = transfer;
    setOwnershipResult({ identity, transfer: { state, serviceId, acceptedRevision } });
    setNeedsReload(true);
    try { await withFreshPortalReads(reload); }
    catch {
      if (current()) setError("Mini couldn’t refresh the listings. Reload to check what’s current.");
      return;
    }
    if (current()) setNeedsReload(false);
  };
  const settle = (action: StewardshipAction) => run(async () => {
    if (!steward || needsReload || pending || !decisionReady) return;
    const { row, view } = steward;
    const offer = view.transfer;
    if (offer?.state !== "offered" || (action === "accept" && (!view.canAccept || offer.toUserId !== person)) ||
        (action === "decline" && offer.toUserId !== person)) return;
    const attempt: PendingOwnershipDecision | undefined = action === "cancel" ? undefined :
      { v: 1, service: row.id, offer: offer.id, revision: offer.listingRevision, action };
    if (attempt) {
      if (!await receipts.exchange(undefined, attempt)) {
        const existing = await receipts.read();
        if (current()) setDecision({ identity, pending: existing });
        return;
      }
      if (!current()) return;
      setDecision({ identity, pending: attempt });
    }
    const { transfer } = await agentServices.settleStewardship(account, workspace, row.id, offer.id, action);
    if (!current()) return;
    const state = action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
    if (transfer?.id !== offer.id || transfer.serviceId !== row.id || transfer.workspaceId !== workspace ||
        transfer.listingRevision !== offer.listingRevision || transfer.toUserId !== offer.toUserId || transfer.state !== state ||
        (action === "accept" && transfer.acceptedRevision !== offer.listingRevision + 1)) {
      throw new Error("Portal did not confirm the action. Reload before trying again.");
    }
    if (attempt) {
      const cleared = await receipts.exchange(attempt, undefined);
      const remaining = cleared ? undefined : await receipts.read();
      if (!current()) return;
      setDecision({ identity, pending: remaining });
    }
    setSteward(undefined);
    await reloadAfterDecision(transfer);
  });
  const matchesDecision = (transfer: ServiceTransfer | undefined, expected: PendingOwnershipDecision) =>
    transfer?.id === expected.offer && transfer.serviceId === expected.service &&
    transfer.workspaceId === workspace && transfer.toUserId === person && transfer.listingRevision === expected.revision &&
    ["offered", "accepted", "declined", "cancelled"].includes(transfer.state) &&
    (transfer.state !== "accepted" || transfer.acceptedRevision === expected.revision + 1);

  const exactDecision = async (expected: PendingOwnershipDecision) => {
    const { transfer } = await agentServices.stewardshipReceipt(account, workspace, expected.service, expected.offer);
    if (!matchesDecision(transfer, expected)) throw new Error("Portal did not confirm this exact ownership offer. Nothing was sent again.");
    return transfer;
  };
  const canRetry = async (expected: PendingOwnershipDecision) => {
    const view = await agentServices.stewardship(account, workspace, expected.service);
    const offer = view.transfer;
    return view.revision === expected.revision && view.stale === false && offer?.state === "offered" &&
      matchesDecision(offer, expected) && (expected.action === "decline" || view.canAccept === true);
  };
  const finishDecision = async (expected: PendingOwnershipDecision, transfer: ServiceTransfer) => {
    const cleared = await receipts.exchange(expected, undefined);
    const remaining = cleared ? undefined : await receipts.read();
    if (!current()) return;
    setDecision({ identity, pending: remaining });
    setSteward(undefined);
    setRetry(undefined);
    await reloadAfterDecision(transfer);
  };
  const checkDecision = () => run(async () => {
    if (!pending) return;
    setRetry(undefined);
    const transfer = await exactDecision(pending);
    if (!current()) return;
    if (transfer.state !== "offered") { await finishDecision(pending, transfer); return; }
    const allowed = await canRetry(pending);
    if (!current()) return;
    if (allowed) setRetry({ pending, review: false });
    setNotice(allowed
      ? "Portal still shows this offer as open. Your decision is not confirmed and was not sent again."
      : "The offer changed or is no longer available to you. Nothing was sent again.");
  });
  const retryDecision = () => run(async () => {
    if (!eligible?.review) return;
    const expected = eligible.pending;
    setRetry(undefined);
    const transfer = await exactDecision(expected);
    if (!current()) return;
    if (transfer.state !== "offered") { await finishDecision(expected, transfer); return; }
    if (!await canRetry(expected) || !current()) {
      if (current()) setNotice("The offer changed or is no longer available to you. Nothing was sent again.");
      return;
    }
    // The retry uses the original action and offer. Claim the exact saved state before sending;
    // a stale pane cannot send after another pane replaces or settles that receipt.
    const attempt = { ...expected, retryId: crypto.randomUUID() };
    if (!await receipts.exchange(expected, attempt)) {
      const remaining = await receipts.read();
      if (current()) setDecision({ identity, pending: remaining });
      return;
    }
    if (!current()) return;
    setDecision({ identity, pending: attempt });
    const reply = await agentServices.settleStewardship(account, workspace, attempt.service, attempt.offer, attempt.action);
    if (!current()) return;
    const state = attempt.action === "accept" ? "accepted" : "declined";
    if (!matchesDecision(reply.transfer, attempt) || reply.transfer.state !== state) {
      throw new Error("Portal did not confirm the original decision. Check the exact offer before proceeding.");
    }
    await finishDecision(attempt, reply.transfer);
  });
  const refresh = () => run(async () => {
    setEditor(false); setRetiring(undefined); setSteward(undefined);
    await withFreshPortalReads(reload);
    if (current()) setNeedsReload(false);
  }, true);

  return <section aria-label="Manage service listings" aria-busy={busy}>
    <h3>Manage your team’s listings</h3>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {confirmedOwnership && <p role="status">{confirmedOwnership.state === "accepted"
      ? "Portal recorded acceptance of this ownership offer. Existing work orders did not change."
      : confirmedOwnership.state === "declined" ? "Ownership offer declined." : "This ownership offer was cancelled."}</p>}
    {pending && <p>Mini has an ownership decision to check. Checking does not send it again.{" "}
      <Button size="sm" disabled={busy} onClick={() => void checkDecision()}>Check ownership decision</Button>
    </p>}
    {eligible && (eligible.review ? <section aria-label="Review original ownership decision">
      <p>{eligible.pending.action === "accept" ? "Accept" : "Decline"} the original ownership offer for {
        rows.find(row => row.id === eligible.pending.service)?.name ?? "this listing"} at revision {eligible.pending.revision}.
        This will not change any existing work orders.</p>
      <Button size="sm" disabled={busy} onClick={() => void retryDecision()}>
        {eligible.pending.action === "accept" ? "Confirm original acceptance" : "Confirm original decline"}
      </Button>{" "}
      <Button size="sm" disabled={busy} onClick={() => setRetry(undefined)}>Keep checking instead</Button>
    </section> : <Button size="sm" disabled={busy} onClick={() => setRetry({ pending: eligible.pending, review: true })}>Review original decision</Button>)}
    {needsReload && <p>Check the current listings before making another change. <Button disabled={busy} onClick={() => void refresh()}>Reload listings</Button></p>}
    {!editor && !retiring && !steward && !prepare && <>
      <Button kind="primary" disabled={busy || needsReload} onClick={() => edit("new")}>New service listing</Button>
      {rows.length === 0 && <p>No listings published by this team.</p>}
      {rows.map(row => <article key={row.id} style={{ borderTop: "1px solid var(--hair)", marginTop: "var(--sp-3)", paddingTop: "var(--sp-2)" }}>
        <h4>{row.name}</h4>
        <p>{row.owner.name} · revision {row.revision} {row.retired && <Pill kind="neutral">Retired</Pill>}</p>
        {!row.retired && <>
          {row.canRevise && <Button size="sm" disabled={busy || needsReload} onClick={() => edit(row)}>Edit {row.name}</Button>}
          {row.canRevise && <Button size="sm" disabled={busy || needsReload} onClick={() => setPrepare({ id: row.id, revision: row.revision })}>
            Prepare rehearsal: {row.name}
          </Button>}
          <Button size="sm" disabled={busy || needsReload} onClick={() => void openStewardship(row)}>Listing ownership: {row.name}</Button>
          <Button size="sm" disabled={busy || needsReload} onClick={() => setRetiring(row)}>Retire {row.name}</Button>
        </>}
      </article>)}
    </>}
    {prepare && (prepareRow
      ? <PrepareRehearsalShare key={JSON.stringify([account, person, workspace, prepareRow.id, prepareRow.revision])}
          account={account} person={person} workspace={workspace} service={prepareRow} teams={teams}
          onClose={() => setPrepare(undefined)} />
      : <p>The listing changed. <Button onClick={() => setPrepare(undefined)}>Back to listings</Button></p>)}
    {editor && <form onSubmit={e => { e.preventDefault(); void publish(); }} style={{ display: "grid", gap: "var(--sp-25)" }}>
      <h4>{editor === "new" ? "New listing" : `Edit revision ${editor.revision}`}</h4>
      <Field label="Service name" value={draft.name} disabled={busy || needsReload} onInput={v => set("name", v)} />
      <TextArea label="Required inputs" rows={2} value={draft.requiredInputs} disabled={busy || needsReload} onInput={v => set("requiredInputs", v)} />
      <TextArea label="Expected output" rows={2} value={draft.output} disabled={busy || needsReload} onInput={v => set("output", v)} />
      <NumberField label="Lead time in days" value={draft.leadTime === "" || draft.leadTime == null ? null : Number(draft.leadTime)} disabled={busy || needsReload} onInput={v => set("leadTime", v === null ? "" : String(v))} />
      <TextArea label="What this service does not take" rows={2} value={draft.excludes} disabled={busy || needsReload} onInput={v => set("excludes", v)} />
      <fieldset disabled={busy || needsReload}>
        <legend>Teams allowed to request this service</legend>
        {!teams.length && <p>No other teams are available.</p>}
        {teams.map(team => <label key={team.id} style={{ display: "block" }}>
          <input type="checkbox" checked={draft.requesterWorkspaceIds.includes(team.id)} onChange={e => {
            const choosing = e.currentTarget.checked;
            updateDraft(d => ({ ...d, requesterWorkspaceIds: choosing
              ? [...d.requesterWorkspaceIds, team.id] : d.requesterWorkspaceIds.filter(id => id !== team.id) }));
          }} /> {team.name}
        </label>)}
        {draft.requesterWorkspaceIds.filter(id => !known.has(id)).map(id => <label key={id} style={{ display: "block" }}>
          <input type="checkbox" checked onChange={() => updateDraft(d => ({ ...d, requesterWorkspaceIds: d.requesterWorkspaceIds.filter(x => x !== id) }))} /> Unavailable team (uncheck to remove)
        </label>)}
      </fieldset>
      <p>Only selected teams see this listing. Publishing does not submit a request or start an Agent.</p>
      <div style={{ display: "flex", gap: "var(--sp-2)" }}>
        <Button disabled={busy} onClick={() => setEditor(false)}>Cancel</Button>
        <Button kind="primary" type="submit" disabled={busy || needsReload || !valid}>{editor === "new" ? "Publish listing" : "Publish new revision"}</Button>
      </div>
    </form>}
    {steward && <section aria-label="Listing ownership">
      <h4>{steward.row.name} · revision {steward.row.revision}</h4>
      <p>Only the listing owner changes. Existing work orders, runs, approvals and permissions stay as they are.</p>
      <p>Linked work orders: {steward.view.impact.awaitingDecision} awaiting a decision, {steward.view.impact.accepted} accepted.</p>
      <LinkedWorkReview view={steward.view} />
      {steward.view.transfer?.state === "offered" ? <>
        <p>{steward.view.stale ? "This offer is for an older revision. It cannot be accepted." :
          steward.view.transfer.toUserId === person ? "This ownership offer is for you." : "Waiting for the nominated teammate to accept."}</p>
        {steward.view.canAccept && steward.view.transfer.toUserId === person &&
          <Button kind="primary" disabled={busy || needsReload || !decisionReady || !!pending} onClick={() => void settle("accept")}>Accept listing ownership</Button>}
        {steward.view.transfer.toUserId === person &&
          <Button disabled={busy || needsReload || !decisionReady || !!pending} onClick={() => void settle("decline")}>Decline offer</Button>}
        <Button disabled={busy || needsReload || !decisionReady || !!pending} onClick={() => void settle("cancel")}>Cancel offer</Button>
      </> : <>
        {steward.view.nominees.length === 0 ? <p>No other eligible team leads can receive this listing.</p> :
          <label>New listing owner <select value={nominee} disabled={busy || needsReload} onChange={e => setNominee(e.currentTarget.value)}>
            <option value="">Choose a team lead</option>
            {steward.view.nominees.map(n => <option key={n.id} value={n.id}>
              {n.name}{steward.view.nominees.filter(other => other.name === n.name).length > 1 ? ` (${n.id})` : ""}
            </option>)}
          </select></label>}
        <Button kind="primary" disabled={busy || needsReload || !nominee} onClick={() => void offer()}>Send ownership offer</Button>
      </>}
      <Button disabled={busy} onClick={() => setSteward(undefined)}>Back to listings</Button>
    </section>}
    {retiring && <section aria-label="Confirm retirement">
      <p>Retire {retiring.name}? Teammates cannot submit new requests from this listing. Existing orders stay as they are.</p>
      <Button disabled={busy} onClick={() => setRetiring(undefined)}>Cancel retirement</Button>
      <Button kind="danger" disabled={busy || needsReload} onClick={() => void retire()}>Confirm retirement</Button>
    </section>}
  </section>;
}
