import { useEffect, useRef, useState } from "preact/hooks";
import { mini, toPortalError } from "./host";
import { gatewayReviewClosure, gatewayUsageHoldBooking, gatewayUsageHoldRelease, gatewayUsageHoldReview, getAccount, type GatewayReviewClosure, type GatewayHoldBookingInput, type GatewayHoldBookingReceipt, type GatewayHoldReleaseInput, type GatewayHoldReleaseReceipt } from "./portal";

type Binding = { revision: number; hash: string; closing?: true };
type Pending = { witness: string; kind?: "booking"; binding?: Binding };
const hexDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const bindingHash = (revision: number, held: number, reference: string) => digest(["gateway-hold-review", revision, held, reference]);
type Input = GatewayHoldReleaseInput | GatewayHoldBookingInput;
type Receipt = GatewayHoldReleaseReceipt | GatewayHoldBookingReceipt;
const reviewValues = (r: Omit<GatewayHoldReleaseInput, "confirmedNoCharge">) =>
  [r.reviewedUpdatedAt, r.heldMicros, r.providerReference, r.evidenceReference];
const bookingValues = (r: Omit<GatewayHoldBookingInput, "confirmedUsageAndCost">) =>
  ["booking", ...reviewValues(r), r.costMicros, r.inputTokens, r.outputTokens];

async function digest(values: unknown[]): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(values)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export const validHoldCase = (value: string) => /^case_[A-Za-z0-9_-]{4,80}$/.test(value) && !/sk[-_]/i.test(value);

export function useGatewayHoldRelease(account: string, person: string, org: string, id: string) {
  const workspace = useRef(mini.context?.workspace).current;
  const version = useRef(0);
  const locked = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [missing, setMissing] = useState(false);
  const [closureMissing, setClosureMissing] = useState(false);
  const [closed, setClosed] = useState<GatewayReviewClosure>();
  const [error, setError] = useState("");
  const active = () => !!person && !!workspace && getAccount() === account && mini.context?.workspace === workspace;
  const current = (turn: number) => active() && version.current === turn;
  const key = async () => `gateway-hold-release:${await digest([account, person, org, workspace, id])}`;
  const read = async (address: string) => {
    const saved = await mini.kv.get<Pending>(address, workspace);
    if (saved != null && ((saved.kind !== undefined && saved.kind !== "booking") || !hexDigest(saved.witness) ||
      (saved.binding !== undefined && (!saved.binding || !Number.isSafeInteger(saved.binding.revision) ||
        saved.binding.revision < 0 || !hexDigest(saved.binding.hash) ||
        (saved.binding.closing !== undefined && saved.binding.closing !== true))))) throw new Error("Invalid saved receipt check.");
    return saved ?? undefined;
  };
  const swap = async (address: string, before: Pending | undefined, after: Pending | undefined) => {
    const changed = await mini.kv.compareExchange?.(address, before, after, workspace);
    if (typeof changed !== "boolean") throw new Error("Mini couldn’t safely save the receipt check.");
    return changed;
  };
  useEffect(() => {
    const load = async () => {
      const turn = ++version.current;
      setReady(false); setBusy(false); setPending(undefined); setReceipt(undefined); setMissing(false); setClosureMissing(false); setClosed(undefined); setError("");
      if (!active()) return;
      try {
        const saved = await read(await key());
        if (current(turn)) { setPending(saved); setReady(true); }
      } catch {
        if (current(turn)) setError("Mini couldn’t read the saved receipt check.");
      }
    };
    void load();
    const stop = mini.on?.("context", () => { void load(); });
    return () => { version.current++; stop?.(); };
  }, []);

  const perform = async (kind: "release" | "booking", input?: Input) => {
    const noun = kind === "booking" ? "booking" : "release";
    // Read an existing receipt even in a legacy/read-only host; a write needs guarded storage.
    if (locked.current || getAccount() !== account || (active() && !ready) || (input && (!active() || pending || !validHoldCase(input.evidenceReference)))) return;
    locked.current = true;
    const turn = version.current;
    const stillHere = () => getAccount() === account && version.current === turn;
    setBusy(true); setError(""); setMissing(false); setClosureMissing(false);
    try {
      const address = active() ? await key() : undefined;
      if (!stillHere()) return;
      let saved = pending;
      if (input) {
        const binding = { revision:input.reviewedUpdatedAt,
          hash:await bindingHash(input.reviewedUpdatedAt, input.heldMicros, input.providerReference) };
        saved = "confirmedUsageAndCost" in input
          ? { kind:"booking", witness:await digest(bookingValues(input)), binding }
          : { witness:await digest(reviewValues(input)), binding };
        if (!address || !current(turn)) return;
        if (!(await swap(address, undefined, saved))) {
          const existing = await read(address);
          if (current(turn)) { setPending(existing); setError("Another view saved a receipt check. Check that receipt before trying again."); }
          return;
        }
        if (!current(turn)) return;
        setPending(saved);
      }
      if (!stillHere() || (saved && !current(turn))) return;
      const result = kind === "booking"
        ? await gatewayUsageHoldBooking(account, org, id, input && "confirmedUsageAndCost" in input ? input : undefined)
        : await gatewayUsageHoldRelease(account, org, id, input && "confirmedNoCharge" in input ? input : undefined);
      if (!stillHere() || (saved && !current(turn))) return;
      if (saved) {
        const isBooking = "recordedBy" in result;
        const values = isBooking ? bookingValues(result) : reviewValues({ ...result, heldMicros:result.releasedMicros });
        if (isBooking !== (saved.kind === "booking") || (isBooking ? result.recordedBy : result.releasedBy) !== person ||
          await digest(values) !== saved.witness) throw new Error("Portal did not return your exact receipt.");
        if (!address || !current(turn)) return;
        if (!(await swap(address, saved, undefined))) {
          const existing = await read(address);
          if (current(turn)) setPending(existing);
          return;
        }
        if (!current(turn)) return;
        setPending(undefined);
      }
      if (stillHere()) { setReceipt(result); return result; }
    } catch (cause) {
      if (stillHere()) {
        setMissing(!input && !!pending?.binding && toPortalError(cause).status === 404);
        setError(`Mini couldn’t verify the ${noun}. Checking the receipt won’t submit it again.`);
      }
    } finally {
      locked.current = false;
      if (stillHere()) setBusy(false);
    }
  };
  const closeReview = async (action: "close" | "check" | "retry") => {
    const binding = pending?.binding;
    if (!pending || !binding || !active() || !ready || locked.current ||
      (action === "close" ? !missing || !!binding.closing : !binding.closing) ||
      (action === "retry" && !closureMissing)) return;
    const turn = version.current;
    locked.current = true;
    setBusy(true); setError(""); setClosureMissing(false);
    try {
      const address = await key();
      if (!current(turn)) return;
      let saved = pending;
      let body: Parameters<typeof gatewayReviewClosure>[4];
      if (action !== "check") {
        const review = await gatewayUsageHoldReview(account, org, id);
        if (!current(turn)) return;
        if (!review.supportsReviewClosure || review.updatedAt !== binding.revision || !review.providerReference ||
          await bindingHash(binding.revision, review.heldMicros, review.providerReference) !== binding.hash) {
          throw new Error("The saved review no longer matches the open hold.");
        }
        if (!current(turn)) return;
        // An explicit retry never changes the original closure binding, or resends a booking/release.
        saved = action === "retry" ? pending : { ...pending, binding:{ ...binding, closing:true } };
        if (!(await swap(address, pending, saved))) {
          const existing = await read(address);
          if (current(turn)) { setPending(existing); setMissing(false); }
          return;
        }
        if (!current(turn)) return;
        setPending(saved); setMissing(false);
        body = { heldMicros:review.heldMicros, providerReference:review.providerReference, confirmedCloseReview:true };
      }
      const result = await gatewayReviewClosure(account, org, id, binding.revision, body);
      if (!current(turn) || result.closedBy !== person ||
        await bindingHash(result.reviewedUpdatedAt, result.heldMicros, result.providerReference) !== binding.hash) {
        throw new Error("Portal did not return your exact review closure.");
      }
      if (!current(turn)) return;
      if (!(await swap(address, saved, undefined))) {
        const existing = await read(address);
        if (current(turn)) setPending(existing);
        return;
      }
      if (current(turn)) { setPending(undefined); setMissing(false); setClosed(result); }
    } catch (cause) {
      if (current(turn)) {
        const notRecorded = action === "check" && toPortalError(cause).status === 404;
        setClosureMissing(notRecorded);
        setError(notRecorded ? "No review closure was recorded yet. Nothing has been resent."
          : "Mini couldn’t verify that the review closed. Check for a recorded closure or the original resolution. Nothing is resent automatically.");
      }
    } finally {
      locked.current = false;
      if (current(turn)) setBusy(false);
    }
  };
  return { ready, canCheck: !active() || ready, busy, pending, receipt, error, missing, closureMissing, closed, closeReview, check: (terminal: "release" | "booking" = "release") => perform(pending ? (pending.kind ?? "release") : terminal),
    release: (input: GatewayHoldReleaseInput) => perform("release", input),
    book: (input: GatewayHoldBookingInput) => perform("booking", input) };
}
