import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Pill, TextArea } from "@mini/kit";
import { Failed } from "../kitx";
import { agentServices, getAccount, withFreshPortalReads, type AgentServiceDirectory, type AgentServiceListing, type ServiceOrder } from "../portal";
import { mini, toPortalError } from "../host";
import { privateReceiptStore, serviceRequestDigest, type PendingServiceReceipt } from "../serviceReceipt";
import { AgentServiceManagement } from "./AgentServiceManagement";

type Draft = { objective: string; acceptance: string; key: string };
type DiscardReview = { receipt: PendingServiceReceipt };
const emptyDraft = { objective: "", acceptance: "" };
const validDraft = (objective: string, acceptance: string) =>
  !!objective && !!acceptance && Array.from(objective).length <= 2000 && Array.from(acceptance).length <= 2000;

const sameListing = (a: AgentServiceListing, b: AgentServiceListing) =>
  a.id === b.id && a.revision === b.revision && a.team.id === b.team.id && !b.retired;

export function AgentServicesDirectory({ account, person, workspace, workspaceName, onClose }: {
  account: string; person: string; workspace: string; workspaceName: string; onClose: () => void;
}) {
  const live = useRef(false);
  const lock = useRef(false);
  const [offered, setOffered] = useState<AgentServiceListing[]>([]);
  const [directory, setDirectory] = useState<AgentServiceDirectory>();
  const [manage, setManage] = useState(false);
  const [managementBusy, setManagementBusy] = useState(false);
  const [view, setView] = useState<AgentServiceListing>();
  const [draft, showDraft] = useState(emptyDraft);
  const latestDraft = useRef(draft);
  const [draftReview, paintDraftReview] = useState<{ draft: typeof draft; action: "refresh" | "close" }>();
  const activeDraftReview = useRef<typeof draftReview>();
  const setDraftReview = (review?: typeof draftReview) => {
    activeDraftReview.current = review;
    paintDraftReview(review);
  };
  const setDraft = (value: typeof draft) => {
    setDraftReview();
    latestDraft.current = value;
    showDraft(value);
  };
  const editDraft = (field: keyof typeof draft, value: string) => {
    if (live.current && !lock.current) setDraft({ ...latestDraft.current, [field]: value });
  };
  const [pending, setPending] = useState<PendingServiceReceipt>();
  const [checked, setChecked] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [discard, showDiscard] = useState<DiscardReview>();
  const activeDiscard = useRef<DiscardReview>();
  const setDiscard = (review?: DiscardReview) => {
    activeDiscard.current = review;
    showDiscard(review);
  };
  const [note, setNote] = useState("");
  const [order, setOrder] = useState<ServiceOrder>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const hostWorkspace = useRef(mini.context?.workspace).current;
  const store = privateReceiptStore(account, person, workspace, hostWorkspace);
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const run = async (work: () => Promise<void>) => {
    if (lock.current || !current()) return;
    lock.current = true; setBusy(true); setError("");
    try { await work(); }
    catch (e) { if (current()) setError(toPortalError(e).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const load = async () => {
    const result = await agentServices.list(account, workspace);
    if (!Array.isArray(result?.offered)) throw new Error("Portal did not confirm the offered services.");
    if (current()) { setOffered(result.offered); setDirectory(result); }
  };
  const reload = (fresh = false) => run(async () => {
    setChecked(false); setCanRetry(false);
    setView(undefined); setOffered([]); setDirectory(undefined); setDraft(emptyDraft);
    const saved = await store.read();
    if (!current()) return;
    setPending(saved); setChecked(true);
    if (!saved) await (fresh ? withFreshPortalReads(load) : load());
  });
  useEffect(() => {
    live.current = true;
    void reload();
    return () => { live.current = false; };
  }, []);
  const preview = (entry: AgentServiceListing) => run(async () => {
    if (pending || !checked) return;
    setView(undefined); setDraft(emptyDraft);
    const opened = await agentServices.open(account, workspace, entry.id, entry.revision);
    if (!current()) return;
    if (!sameListing(entry, opened.listing)) throw new Error("This listing changed. Refresh the directory before requesting it.");
    setView(opened.listing);
  });
  const valid = validDraft(draft.objective.trim(), draft.acceptance.trim());
  const finish = async (receipt: PendingServiceReceipt, saved: ServiceOrder) => {
    if (!saved?.id || saved.service?.id !== receipt.id || saved.service.revision !== receipt.revision || saved.to?.id !== receipt.team) {
      throw new Error("The Portal did not confirm the requested service.");
    }
    setOrder(saved); setCanRetry(false);
    try {
      const cleared = await store.exchange(receipt, undefined);
      if (!cleared && current()) {
        const remaining = await store.read();
        if (remaining && current()) setNote("Another local receipt is still saved. Reopen the directory to check it.");
      }
    } catch { if (current()) setNote("The work order is recorded. Mini could not clear the local receipt yet."); }
    if (current()) setPending(undefined);
  };
  const checkReceipt = () => run(async () => {
    const receipt = pending;
    if (!receipt) return;
    setNote(""); setCanRetry(false); setDiscard();
    const result = await withFreshPortalReads(() => agentServices.receipt(account, workspace, receipt.id, receipt.revision, receipt.key));
    if (!current()) return;
    if (result.state === "recorded") await finish(receipt, result.order);
    else if (result.state === "unconfirmed") {
      setNote("No recorded order is visible yet. The original send could still arrive.");
      setCanRetry(true);
    } else throw new Error("This Portal could not check the request receipt.");
  });
  const openRetry = () => run(async () => {
    if (!pending || !canRetry) return;
    const result = await agentServices.open(account, workspace, pending.id, pending.revision);
    if (!current()) return;
    if (result.listing.id !== pending.id || result.listing.revision !== pending.revision ||
        result.listing.team.id !== pending.team || result.listing.retired) throw new Error("This service version is no longer available.");
    setView(result.listing); setDiscard();
  });
  const clearReceipt = (review: DiscardReview) => run(async () => {
    if (activeDiscard.current !== review || review.receipt !== pending) return;
    setDiscard();
    await store.exchange(review.receipt, undefined);
    if (!current()) return;
    const latest = await store.read();
    if (!current()) return;
    setPending(latest); setDiscard(); setCanRetry(false); setView(undefined); setDraft(emptyDraft);
    setNote(latest ? "A newer saved receipt is still present." : "Local receipt cleared. This does not cancel any work order.");
    if (!latest) await load();
  });
  const submit = () => run(async () => {
    const { objective: rawObjective, acceptance: rawAcceptance } = latestDraft.current;
    const objective = rawObjective.trim(), acceptance = rawAcceptance.trim();
    if (!view || !validDraft(objective, acceptance) || !checked || (pending && !canRetry)) return;
    const retry = !!pending;
    const key = pending?.key ?? crypto.randomUUID();
    const digest = await serviceRequestDigest(objective, acceptance, key);
    if (!current()) return;
    const receipt: PendingServiceReceipt = pending ?? { v: 1, id: view.id, revision: view.revision, team: view.team.id, key, digest };
    if (receipt.digest !== digest) throw new Error("Those details don’t match the original request. Enter the exact original text or check the receipt.");
    if (retry) {
      // Another pane may have confirmed, discarded or replaced this receipt since the retry was reviewed.
      const latest = await store.read();
      if (!current()) return;
      if (!latest || latest.key !== receipt.key || latest.digest !== receipt.digest ||
          latest.id !== receipt.id || latest.revision !== receipt.revision || latest.team !== receipt.team) {
        setPending(latest); setChecked(!!latest); setCanRetry(false); setDiscard();
        setView(undefined); setDraft(emptyDraft); setOffered([]); setDirectory(undefined);
        setNote("");
        throw new Error(latest
          ? "The saved request changed in another pane. Check the current receipt before retrying."
          : "The saved request changed in another pane. Check your work orders before starting a new request.");
      }
    } else {
      const saved = await store.exchange(undefined, receipt);
      if (!current()) return;
      if (!saved) {
        const existing = await store.read();
        if (current()) { setPending(existing); setView(undefined); }
        throw new Error("Another saved request needs checking first. No new request was sent.");
      }
      setPending(receipt);
    }
    if (!current()) return;
    setNote(""); setCanRetry(false);
    try {
      const body: Draft = { objective, acceptance, key };
      const result = await agentServices.request(account, workspace, receipt.id, receipt.revision, body);
      if (current()) await finish(receipt, result.order);
    } catch (e) {
      if (!current()) return;
      const failure = toPortalError(e);
      if (!retry && ([400, 401, 403, 404, 409, 422].includes(failure.status) ||
          ["invalid_input", "unauthenticated", "forbidden", "not_found", "conflict"].includes(failure.code))) {
        await store.exchange(receipt, undefined);
        if (!current()) return;
        setPending(undefined);
        if ([403, 404, 409].includes(failure.status) || ["forbidden", "not_found", "conflict"].includes(failure.code)) {
          setView(undefined); setOffered([]);
        }
        setError(failure.message);
      } else {
        setError("Portal did not confirm the request. Check the saved receipt before sending again.");
        setView(undefined);
      }
    }
  });

  const refresh = () => {
    if (!current() || lock.current || pending) return;
    const text = latestDraft.current;
    if (view && (text.objective !== "" || text.acceptance !== "")) {
      if (activeDraftReview.current?.action !== "refresh") setDraftReview({ draft: text, action: "refresh" });
      return;
    }
    void reload(true);
  };
  const finishClose = () => {
    live.current = false;
    onClose();
  };
  const discardDraft = (review: NonNullable<typeof draftReview>) => {
    if (!current() || lock.current || managementBusy || pending ||
        activeDraftReview.current !== review || latestDraft.current !== review.draft) return;
    setDraftReview();
    if (review.action === "close") finishClose();
    else void reload(true);
  };
  const close = () => {
    if (!live.current || lock.current || managementBusy) return;
    const text = latestDraft.current;
    if (!pending && !order && view && (text.objective !== "" || text.acceptance !== "")) {
      if (current() && activeDraftReview.current?.action !== "close") setDraftReview({ draft: text, action: "close" });
      return;
    }
    finishClose();
  };
  // Dialog's Escape listener retains its initial callback; read today's form and scope.
  const closeAction = useRef(close);
  closeAction.current = close;
  return <Dialog title="Agent service directory" sub={`Services offered to ${workspaceName}. The receiving team decides whether to accept each request.`}
    width={760} onClose={() => closeAction.current()} footer={<>
      <Button disabled={busy || managementBusy} onClick={close}>Close</Button>
      {directory?.canManage && !view && !order && !pending &&
        <Button disabled={busy || managementBusy} onClick={() => setManage(value => !value)}>{manage ? "Browse services" : "Manage services"}</Button>}
      {!manage && !order && !pending && <Button disabled={busy} onClick={refresh}>Refresh directory</Button>}
      {view && !order && <Button kind="primary" disabled={busy || draftReview?.action === "close" || !checked || !valid || !!pending && !canRetry} onClick={() => { if (activeDraftReview.current?.action !== "close") void submit(); }}>
        {pending ? "Retry exact request" : "Send work order"}
      </Button>}
    </>}>
    <div aria-busy={busy}>
      <Failed error={error} />
      {note && <p role="status">{note}</p>}
      {pending && !order && <section aria-label="Saved service receipt">
        <h3>Unconfirmed request saved on this device</h3>
        <p>Check Portal without sending another request.</p>
        <Button disabled={busy} onClick={() => void checkReceipt()}>Check request status</Button>
        {canRetry && !view && <Button disabled={busy} onClick={() => void openRetry()}>Review retry</Button>}
        {!discard ? <Button disabled={busy} kind="ghost" onClick={() => { if (current() && !lock.current) setDiscard({ receipt: pending }); }}>Discard local receipt</Button>
          : <><p>Discarding this receipt won’t cancel an order already sent or prevent a delayed send from arriving.</p>
            <Button disabled={busy} onClick={() => void clearReceipt(discard)}>Discard receipt</Button>
            <Button disabled={busy} onClick={() => setDiscard()}>Keep receipt</Button></>}
      </section>}
      {manage && directory?.canManage ? <AgentServiceManagement account={account} person={person} workspace={workspace} rows={directory.managed ?? []}
        teams={directory.requesterTeams ?? []} reload={load} onBusy={setManagementBusy} /> : order ? <div role="status">
        <p><strong>Work order recorded.</strong> Ref: <code>{order.id}</code></p>
        <p>{order.service.name} · version {order.service.revision} · {order.to.name}</p>
        <Pill kind="neutral">{order.status === "submitted" ? "Awaiting team acceptance" : order.status}</Pill>
      </div> : <>
        {!view && !pending && !error && !busy && !offered.length && <p>No Agent services are offered to this workspace.</p>}
        {!view && !pending && offered.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(225px,1fr))", gap: "var(--sp-3)" }}>
          {offered.map(s => <article key={s.id} style={{ padding: "var(--sp-3)", border: "1px solid var(--hair)", borderRadius: "var(--r-md)", minWidth: 0 }}>
            <ListingDetails listing={s} />
            <Button size="sm" disabled={busy} onClick={() => void preview(s)}>Review {s.name}</Button>
          </article>)}
        </div>}
        {view && <section aria-label="Selected service">
          <ListingDetails listing={view} />
          <p>Sending creates a work order from {workspaceName} to {view.team.name}. It does not start an Agent.</p>
          <TextArea label="Objective and required inputs" rows={4} value={draft.objective} disabled={busy || !!pending && !canRetry}
            onInput={value => editDraft("objective", value)} />
          <TextArea label="Acceptance criteria" rows={3} value={draft.acceptance} disabled={busy || !!pending && !canRetry}
            onInput={value => editDraft("acceptance", value)} />
          {draftReview && <div>
            <p role="status">{draftReview.action === "close" ? "Closing the directory would discard your unsent work order." : "Refreshing the directory would discard your unsent work order."}</p>
            <Button disabled={busy} onClick={() => { if (activeDraftReview.current === draftReview) setDraftReview(); }}>Keep editing</Button>
            <Button disabled={busy} onClick={() => discardDraft(draftReview)}>{draftReview.action === "close" ? "Discard draft and close" : "Discard draft and refresh"}</Button>
          </div>}
          {pending && <p>Enter the original objective and acceptance criteria exactly. Mini did not save their text.</p>}
        </section>}
      </>}
    </div>
  </Dialog>;
}

function ListingDetails({ listing: s }: { listing: AgentServiceListing }) {
  return <>
    <h3>{s.name}</h3>
    <p class="muted">{s.team.name} · {s.owner.name} · version {s.revision} · {s.leadTimeDays} {s.leadTimeDays === 1 ? "day" : "days"}</p>
    <dl style={{ overflowWrap: "anywhere" }}>
      <dt>Required inputs</dt><dd>{s.requiredInputs}</dd>
      <dt>Expected output</dt><dd>{s.output}</dd>
      <dt>Not offered</dt><dd>{s.excludes}</dd>
    </dl>
  </>;
}
