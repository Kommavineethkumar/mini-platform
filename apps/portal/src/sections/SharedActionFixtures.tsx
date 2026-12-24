import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { Failed } from "../kitx";
import { mini, toPortalError } from "../host";
import { getAccount, sharedActionFixtures, withFreshPortalReads, type SharedActionCursor, type SharedActionPreview, type SharedActionSummary } from "../portal";

import { SharedActionFixtureManagement } from "./SharedActionFixtureManagement";

type Page = Awaited<ReturnType<typeof sharedActionFixtures.list>>;
type View = { row: SharedActionSummary; data: SharedActionPreview };

export function SharedActionFixtures({ account, workspace, workspaceName, canManage = false, onClose }: {
  account: string; workspace: string; workspaceName: string; canManage?: boolean; onClose: () => void;
}) {
  const [managing, setManaging] = useState(false);
  const [page, setPage] = useState<Page>();
  const [history, setHistory] = useState<(SharedActionCursor | undefined)[]>([undefined]);
  const [failedPage, setFailedPage] = useState<typeof history>();
  const [view, setView] = useState<View>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const live = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;

  const perform = async (operation: () => Promise<void>) => {
    if (lock.current || !current()) return;
    lock.current = true; setBusy(true); setError(""); setView(undefined);
    try { await operation(); }
    catch (err) { if (current()) setError(toPortalError(err).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };

  const load = (trail: (SharedActionCursor | undefined)[], fresh = false) => perform(async () => {
    setPage(undefined);
    setFailedPage(undefined);
    try {
      const getPage = () => sharedActionFixtures.list(account, workspace, trail.at(-1));
      const found = await (fresh ? withFreshPortalReads(getPage) : getPage());
      if (current()) { setPage(found); setHistory(trail); }
    } catch (err) {
      if (current()) setFailedPage(trail);
      throw err;
    }
  });

  const open = (row: SharedActionSummary) => perform(async () => {
    const data = await withFreshPortalReads(() => sharedActionFixtures.preview(account, workspace, row));
    if (!current()) return;
    if (data?.reference?.ownerTeamId !== row.ownerTeamId || data.reference.revision !== row.revision || data.grantsAccess !== false) {
      throw new Error("Portal did not return the selected action version.");
    }
    const detail = [data.reference.actionId, data.contract?.input, data.contract?.output, data.contract?.sideEffect,
      data.contract?.scope, data.contract?.description];
    if (detail.some(value => typeof value !== "string" || !value.trim())) {
      throw new Error("Portal did not return a complete action contract. Preview this version again.");
    }
    setView({ row, data });
  });

  useEffect(() => {
    live.current = true;
    void load([undefined]);
    return () => { live.current = false; };
  }, []);

  if (managing && canManage) return <SharedActionFixtureManagement account={account} workspace={workspace}
    workspaceName={workspaceName} onBack={() => { setManaging(false); void load([undefined]); }} onClose={onClose} />;

  const next = page?.next;
  return <Dialog title="Shared Agent actions" sub={`Action previews shared with ${workspaceName}.`} width={680} onClose={onClose}
    footer={<><Button onClick={onClose}>Close</Button>
      {canManage && <Button disabled={busy} onClick={() => { setView(undefined); setManaging(true); }}>Manage shared actions</Button>}
      <Button disabled={busy} onClick={() => void load([undefined], true)}>Refresh actions</Button></>}>
    <p>These synthetic actions are for review only. Opening a contract does not give anyone permission to run it.</p>
    {busy && <p role="status">Checking Portal…</p>}
    <Failed error={error} />
    {failedPage && <Button disabled={busy} onClick={() => void load(failedPage)}>Retry action page</Button>}
    {page && <>
      {page.offered.length === 0 ? <p>No action versions are shared with this workspace.</p> :
        <ul class="portal-list gap" aria-label="Offered action versions">
          {page.offered.map(row => <li key={JSON.stringify([row.ownerTeamId, row.revision])}>
            <Button disabled={busy} onClick={() => void open(row)}>
              Preview {row.ownerTeamName} · version {row.revision}
            </Button>
          </li>)}
        </ul>}
      <div class="portal-row">
        {history.length > 1 && <Button disabled={busy} onClick={() => void load(history.slice(0, -1))}>Previous page</Button>}
        {next && <Button disabled={busy} onClick={() => void load([...history, next])}>Next page</Button>}
      </div>
    </>}
    {view && <section aria-label="Exact action contract">
      <h4>{view.row.ownerTeamName} · version {view.data.reference.revision}</h4>
      <p>{view.data.contract.description}</p>
      <dl>
        <dt>Action</dt><dd>{view.data.reference.actionId}</dd>
        <dt>Input field</dt><dd>{view.data.contract.input}</dd>
        <dt>Output field</dt><dd>{view.data.contract.output}</dd>
        <dt>Side effect</dt><dd>{view.data.contract.sideEffect}</dd>
        <dt>Required permission</dt><dd>{view.data.contract.scope}</dd>
      </dl>
    </section>}
  </Dialog>;
}
