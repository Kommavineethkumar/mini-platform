import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { mini } from "../mini";
import type { DraftPreparation } from "../packetDraftJournal";
import { checkOwnedPreparation, findOwnedPreparation, findOwnedPacketCheck, settleOwnedPacketCheck, type OwnedPacketCheck } from "../packetChecks";
import { useOcclusion } from "../tabActions";
import type { PacketAddress } from "../portalShare";

export function PacketSendChecks({ onClose, expectedAddress }: { onClose?: () => void; expectedAddress?: PacketAddress }) {
  useOcclusion(!!onClose, "packet-checks");
  const context = useRef({
    account: mini.context?.account, org: mini.context?.org,
    workspace: mini.context?.workspace, project: mini.context?.project,
  }).current;
  // The standalone pane opened from Dashboard follows its project. The Browser menu is a workspace-wide recovery path.
  const project = onClose ? undefined : context.project;
  const live = useRef(true), checking = useRef(false);
  const dismissible = useRef(true);
  const close = useRef<HTMLButtonElement>(null);
  const retryCheck = useRef<HTMLButtonElement>(null);
  const confirmed = useRef<HTMLParagraphElement>(null);
  const retryDiscovery = useRef<HTMLButtonElement>(null);
  const preparationCheck = useRef<HTMLButtonElement>(null);
  const noSavedCheck = useRef<HTMLParagraphElement>(null);
  const focusDiscovery = useRef(false);
  const focusClose = useRef(false);
  const focusRetry = useRef(false);
  const [pending, setPending] = useState<OwnedPacketCheck>();
  const [preparation, setPreparation] = useState<DraftPreparation>();
  const [prepared, setPrepared] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const retry = useRef<(trigger?: EventTarget | null) => void>();
  const [operation, setOperation] = useState<"check" | "close" | "preparation">();
  const busy = operation !== undefined;
  const checkingSend = operation === "check";
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState<number>();
  const [closed, setClosed] = useState(false);
  const [reviewClosure, paintReviewClosure] = useState<symbol>();
  const activeClosure = useRef<symbol>();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const reviewFocus = useRef<{ from: HTMLButtonElement; check: OwnedPacketCheck; token?: symbol }>();
  const setReviewClosure = (review: boolean, trigger?: HTMLButtonElement) => {
    activeClosure.current = review ? Symbol() : undefined;
    reviewFocus.current = pending && trigger && document.activeElement === trigger
      ? { from: trigger, check: pending, token: activeClosure.current } : undefined;
    paintReviewClosure(activeClosure.current);
  };
  const [mustCheck, setMustCheck] = useState(false);
  const current = () => live.current && context.account === mini.context?.account && context.org === mini.context?.org
    && context.workspace === mini.context?.workspace && context.project === mini.context?.project;

  useLayoutEffect(() => {
    const focus = reviewFocus.current;
    reviewFocus.current = undefined;
    const active = document.activeElement;
    if (!focus || busy || !current() || focus.check !== pending || focus.token !== reviewClosure ||
        focus.token !== activeClosure.current || (active !== focus.from && active !== document.body)) return;
    (reviewClosure ? keepButton.current : reviewButton.current)?.focus({ preventScroll: true });
  }, [busy, pending, reviewClosure]);

  useEffect(() => {
    if (busy) return;
    if (focusRetry.current) {
      focusRetry.current = false;
      if (document.activeElement === document.body) retryCheck.current?.focus();
      return;
    }
    if (!focusClose.current || (revision === undefined && !closed)) return;
    focusClose.current = false;
    (close.current ?? confirmed.current)?.focus();
  }, [busy, revision, closed]);

  useEffect(() => {
    if (loading || !focusDiscovery.current) return;
    focusDiscovery.current = false;
    if (current() && document.activeElement === document.body) {
      (retryDiscovery.current ?? retryCheck.current ?? preparationCheck.current ?? close.current ?? noSavedCheck.current)?.focus();
    }
  }, [loading, loadFailed, pending, preparation]);

  useEffect(() => {
    live.current = true;
    const off = mini.on("context", () => {
      if (current()) return;
      live.current = false;
      setPending(undefined); setPreparation(undefined); setPrepared(false); setRevision(undefined); setClosed(false); setReviewClosure(false); setLoading(false); setLoadFailed(false); setOperation(undefined);
      setStatus("The Browser workspace or project changed. Reopen packet send checks.");
    });
    const { account, workspace, org } = context;
    let reading = false;
    const load = async (trigger?: EventTarget | null) => {
      if (!current() || reading) return;
      if (!account || !workspace) { setLoading(false); return; }
      reading = true;
      focusDiscovery.current = !!trigger && document.activeElement === trigger;
      setLoading(true); setLoadFailed(false); setStatus("");
      const scope = { account, workspace, project, org };
      try {
        const send = await findOwnedPacketCheck(mini, scope, current, expectedAddress);
        if (!current()) return;
        if (expectedAddress && !send) {
          setStatus("This saved packet send check is no longer available. Reopen packet send checks to see what’s current.");
          return;
        }
        const prep = send ? undefined : await findOwnedPreparation(mini, scope, current);
        if (current()) { setPending(send); setPreparation(prep); }
      } catch {
        if (current()) { setStatus("Mini couldn’t load packet send checks."); setLoadFailed(true); }
      } finally { reading = false; if (current()) setLoading(false); }
    };
    retry.current = load;
    void load();
    return () => { live.current = false; dismissible.current = false; retry.current = undefined; off(); };
  }, [context, project, expectedAddress]);

  async function check(trigger: EventTarget | null, action: "check" | "close", reviewed?: symbol) {
    const { account, workspace } = context;
    if (!account || !workspace || !pending || !current() || checking.current
      || (action === "close" && (!reviewed || reviewed !== activeClosure.current || !pending.canClose || mustCheck))) return;
    const focused = trigger !== null && document.activeElement === trigger;
    checking.current = true;
    setOperation(action); setStatus(""); setReviewClosure(false);
    try {
      const proof = await settleOwnedPacketCheck(mini, { account, workspace, project }, pending, current, action);
      if (current()) {
        focusClose.current = focused && (document.activeElement === trigger || document.activeElement === document.body);
        setPending(undefined);
        if (proof.state === "published") setRevision(proof.receipt.revision);
        else setClosed(true);
      }
    } catch (error) {
      if (current()) {
        const absent = (error as { status?: number } | null)?.status === 404;
        if (action === "close") {
          focusRetry.current = focused;
          setMustCheck(true);
          setStatus("Portal didn’t confirm closure. Check the saved send before trying to close it again. Nothing was sent again.");
        } else {
          if (absent) setMustCheck(false);
          setStatus(absent ? "Portal couldn’t confirm this packet. The saved check is still here. Nothing was sent again."
            : "Mini couldn’t check this packet. Nothing was sent again.");
        }
      }
    } finally { checking.current = false; if (current()) setOperation(undefined); }
  }

  async function checkPreparation() {
    const { account, workspace, org } = context;
    if (!account || !workspace || !preparation || !current() || checking.current) return;
    checking.current = true;
    setOperation("preparation"); setStatus("Checking preparation…"); setPrepared(false);
    try {
      await checkOwnedPreparation(mini, { account, workspace, project, org }, preparation, current);
      if (current()) { setStatus(""); setPrepared(true); }
    } catch {
      if (current()) setStatus("Portal couldn’t confirm this preparation. Nothing was sent.");
    } finally { checking.current = false; if (current()) setOperation(undefined); }
  }

  const dismiss = () => {
    if (!dismissible.current || (checking.current && current())) return;
    dismissible.current = false;
    live.current = false;
    setReviewClosure(false);
    onClose?.();
  };
  const actions = preparation ? <button ref={preparationCheck} type="button" class="btn primary" disabled={busy} onClick={() => void checkPreparation()}>Check preparation</button> : pending && <>
    <button ref={retryCheck} type="button" class="btn primary" disabled={busy && !checkingSend}
      aria-disabled={checkingSend || undefined} onClick={e => void check(e.currentTarget, "check")}>Check packet send</button>
    {pending.canClose && !mustCheck && (reviewClosure ? <>
      <button ref={keepButton} type="button" class="btn" disabled={busy} onClick={e => setReviewClosure(false, e.currentTarget)}>Keep send check</button>
      <Button disabled={busy} onClick={e => void check(e.currentTarget, "close", reviewClosure)}>Confirm closing send</Button>
    </> : <button ref={reviewButton} type="button" class="btn" disabled={busy} onClick={e => setReviewClosure(true, e.currentTarget)}>Review closing send</button>)}
  </>;
  const content = <>
    <p>Check a saved packet send or preparation from this {project ? "project" : "workspace"} without opening the composer or sending it again.</p>
    {loading && <p role="status">Looking for a saved packet check…</p>}
    {!loading && !status && !pending && !preparation && revision === undefined && !closed && <p ref={noSavedCheck} tabIndex={-1}>No saved packet send to check here.</p>}
    {preparation && <p>{!prepared && "A saved packet preparation needs a check. "}To review the private draft, reopen the packet composer in its original project.</p>}
    {prepared && <p role="status">Portal confirmed the preparation. Nothing was sent.</p>}
    {revision !== undefined && <p ref={confirmed} tabIndex={-1} role="status">Portal confirmed packet revision {revision}. Nothing was sent again.</p>}
    {closed && <p ref={confirmed} tabIndex={-1} role="status">Portal closed this send without publishing it. Your saved draft was kept.</p>}
    {reviewClosure && <p role="status">Portal can close only this send, and only after its confirmation window ends. An already published packet stays shared. Your private draft stays on this device.</p>}
    <div role="status">{checkingSend ? <p>Checking packet send…</p> : status && <p>{status}</p>}</div>
    {loadFailed && <button ref={retryDiscovery} type="button" class="btn sm" onClick={e => retry.current?.(e.currentTarget)}>Retry packet send checks</button>}
  </>;
  if (!onClose) return <section aria-label="Browser packet send checks" style={{ padding: "var(--sp-4)", overflow: "auto" }}>
    <h1>Browser packet send checks</h1>
    {content}{actions}
  </section>;
  return <Dialog title="Browser packet send checks" width={460} {...(busy ? {} : { onClose: dismiss })}
    footer={<><button ref={close} type="button" class="btn" disabled={busy} onClick={dismiss}>Close</button>{actions}</>}>
    {content}
  </Dialog>;
}
