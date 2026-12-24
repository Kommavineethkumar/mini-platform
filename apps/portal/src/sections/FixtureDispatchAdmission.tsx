import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { fixtureAdmission, getAccount, type FixtureAdmissionReceipt, type FixtureAdmissionReview,
  type FixturePool, type WorkOrderTeam } from "../portal";

type Pending = { poolId: string; requestId: string; reviewBinding: string };
const id = /^[A-Za-z0-9_-]{1,128}$/;
const hash = /^[a-f0-9]{64}$/;
const scope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);

export function FixtureDispatchAdmission({ account, viewer, order, receiving, canQueue, onRecorded }: {
  account: string; viewer: string; order: string; receiving: WorkOrderTeam; canQueue: boolean;
  onRecorded: (message: string) => void;
}) {
  const startedIn = useRef(scope()).current;
  const workspace = useRef(mini.context?.workspace).current;
  const active = useRef(false);
  const lock = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ pools: FixturePool[]; more: boolean }>();
  const [chosen, paintChoice] = useState("");
  const currentChoice = useRef("");
  const choose = (value: string) => { currentChoice.current = value; paintChoice(value); };
  const [preview, setPreview] = useState<FixtureAdmissionReview>();
  const [pending, setPending] = useState<Pending>();
  const [absent, setAbsent] = useState(false);
  const [message, setMessage] = useState("");
  const current = () => active.current && getAccount() === account && scope() === startedIn;
  const key = async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account, viewer, order, startedIn])));
    return `fixture-admission:v1:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")}`;
  };
  const read = async () => {
    if (!workspace) throw new Error("Open a Mini workspace to save a private receipt check.");
    const raw = await mini.kv.get<Pending>(await key(), workspace);
    if (raw == null) return undefined;
    if (typeof raw.poolId !== "string" || !id.test(raw.poolId) || typeof raw.requestId !== "string" || !id.test(raw.requestId) ||
        typeof raw.reviewBinding !== "string" || !hash.test(raw.reviewBinding) || Object.keys(raw).length !== 3) {
      throw new Error("Mini could not read the saved queue confirmation.");
    }
    return raw;
  };
  const exchange = async (expected: Pending | undefined, next: Pending | undefined) => {
    if (!workspace) throw new Error("Open a Mini workspace to save a private receipt check.");
    const saved = await mini.kv.compareExchange?.(await key(), expected, next, workspace);
    if (typeof saved !== "boolean") throw new Error("Update Mini to save a private receipt check.");
    return saved;
  };
  useEffect(() => {
    active.current = true;
    void read().then(raw => { if (current()) { setPending(raw); setReady(true); } },
      e => { if (current()) setMessage(toPortalError(e).message); });
    return () => { active.current = false; };
  }, []);
  const run = async (work: () => Promise<void>) => {
    if (!current() || lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try { await work(); }
    catch (e) { if (current()) setMessage(toPortalError(e).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const load = () => run(async () => {
    setList(undefined); choose(""); setPreview(undefined);
    const got = await fixtureAdmission.choices(account, order);
    if (!current()) return;
    if (got?.workOrderId !== order || got.fixtureId !== "three-counts-v1" || !Array.isArray(got.pools) ||
        typeof got.more !== "boolean" || got.pools.length > 50 || got.pools.some(p => typeof p?.id !== "string" || !id.test(p.id) || typeof p.name !== "string") ||
        new Set(got.pools.map(p => p.id)).size !== got.pools.length) {
      throw new Error("Portal did not return test pools for this work order.");
    }
    setList(got);
  });
  const review = () => run(async () => {
    const pool = list?.pools.find(item => item.id === currentChoice.current);
    if (!canQueue || !pool) return;
    const got = await fixtureAdmission.preview(account, order, pool.id);
    if (!current()) return;
    if (got?.workOrderId !== order || got.receivingWorkspaceId !== receiving.id || got.pool?.id !== pool.id ||
        got.pool.name !== pool.name || !hash.test(got.reviewBinding) || got.dispatchState !== "not_queued" ||
        got.grantsAccess !== false || got.goalReview !== null || got.fixture?.id !== "three-counts-v1" ||
        got.fixture.kind !== "data.summarize" || got.fixture.input?.op !== "sum" ||
        JSON.stringify(got.fixture.input.values) !== "[2,3,5]") {
      throw new Error("Portal returned a different test dispatch review.");
    }
    setPreview(got);
  });
  const applyReceipt = async (record: Pending, receipt: FixtureAdmissionReceipt) => {
    if (receipt?.workOrderId !== order || receipt.requestId !== record.requestId || receipt.reviewBinding !== record.reviewBinding ||
        !/^fd_[a-f0-9]{64}$/.test(receipt.dispatchId) || receipt.admissionState !== "queued" || receipt.grantsAccess !== false ||
        !Number.isSafeInteger(receipt.queuedAt)) throw new Error("Portal did not confirm this exact queue request.");
    await exchange(record, undefined);
    if (current()) onRecorded("Portal recorded the queue request.");
  };
  const submit = () => {
    if (!ready || !canQueue || !preview || pending || preview.pool.id !== currentChoice.current) return;
    const reviewed = preview;
    return run(async () => {
      setPreview(undefined);
      const record = {poolId:reviewed.pool.id, requestId:crypto.randomUUID(), reviewBinding:reviewed.reviewBinding};
      let saved: boolean;
      try { saved = await exchange(undefined, record); }
      catch { throw new Error("Mini could not save the confirmation check on this device. Nothing was sent."); }
      if (!saved) {
        const previous = await read();
        if (current()) setPending(previous);
        throw new Error("Another view is checking a queue request for this order.");
      }
      if (!current()) { await exchange(record, undefined); return; }
      setPending(record);
      try { await applyReceipt(record, await fixtureAdmission.confirm(account, order, record.poolId, record.reviewBinding, record.requestId)); }
      catch (e) {
        if (current()) setMessage(`${toPortalError(e).message} Check Portal for this queue request. Mini will not send it again automatically.`);
      }
    });
  };
  const check = (record: Pending) => run(async () => {
    setAbsent(false);
    try { await applyReceipt(record, await fixtureAdmission.receipt(account, order, record.requestId)); }
    catch (e) {
      const failure = toPortalError(e);
      if (current() && failure.status === 404 && failure.message === "No matching fixture dispatch has been confirmed.") {
        setAbsent(true); setMessage("Portal has not confirmed this queue request. Nothing was resent.");
      } else throw e;
    }
  });
  const dismiss = (record: Pending) => run(async () => {
    if (!(await exchange(record, undefined))) throw new Error("The saved check changed. Reopen this work order.");
    if (current()) onRecorded("Mini stopped checking. Nothing was sent again.");
  });
  if (!canQueue && !pending && !message) return null;
  return <>
    {message && <p role="status">{message}</p>}
    {pending ? <>
      <Button size="sm" disabled={busy} onClick={() => void check(pending)}>Check Portal for this queue request</Button>{" "}
      {absent && <Button size="sm" disabled={busy} onClick={() => void dismiss(pending)}>Stop checking this place in the queue</Button>}
    </> : canQueue && ready && (preview ? <>
      <p>Queue the fixed test to add 2, 3 and 5 in {preview.pool.name}? A test runner can start it once queued. This grants no new access.</p>
      <Button size="sm" disabled={busy} onClick={() => setPreview(undefined)}>Cancel queue review</Button>{" "}
      <Button size="sm" kind="primary" disabled={busy} onClick={() => void submit()}>Confirm test job queue</Button>
    </> : list ? <>
      {list.pools.length === 0 ? <p>No open local pool is granted for this test.</p> :
        <label>Local test pool{" "}<select aria-label="Local test pool" value={chosen} disabled={busy}
          onChange={e => { if (!lock.current) choose(e.currentTarget.value); }}>
          <option value="">Choose a pool</option>
          {list.pools.map(pool => <option key={pool.id} value={pool.id}>{pool.name}
            {list.pools.filter(candidate => candidate.name === pool.name).length > 1 ? ` (${pool.id.slice(-8)})` : ""}
          </option>)}
        </select></label>}
      {list.more && <p>Showing the first 50 open local pools.</p>}
      <Button size="sm" disabled={busy} onClick={() => void load()}>Refresh local pools</Button>{" "}
      <Button size="sm" disabled={busy || !chosen} onClick={() => void review()}>Review test job queue</Button>
    </> : <Button size="sm" disabled={busy} onClick={() => void load()}>Choose a local test pool</Button>)}
  </>;
}
