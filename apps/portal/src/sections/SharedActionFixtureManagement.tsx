import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Select } from "@mini/kit";
import { Failed } from "../kitx";
import { mini, toPortalError } from "../host";
import { getAccount, sharedActionFixtures, withFreshPortalReads, type SharedActionManaged, type SharedActionManagement, type SharedActionPreview } from "../portal";

type Review = { row: SharedActionManaged; audience: { id: string; name: string | null; slug?: string }; action: "publish" | "retire" };
const sameContract = (a: SharedActionPreview, b: SharedActionPreview) =>
  a.grantsAccess === false && b.grantsAccess === false && a.reference.actionId === b.reference.actionId &&
  a.reference.ownerTeamId === b.reference.ownerTeamId && a.reference.revision === b.reference.revision &&
  a.contract.input === b.contract.input && a.contract.output === b.contract.output && a.contract.scope === b.contract.scope &&
  a.contract.sideEffect === b.contract.sideEffect && a.contract.description === b.contract.description;

export function SharedActionFixtureManagement({ account, workspace, workspaceName, onBack, onClose }: {
  account: string; workspace: string; workspaceName: string; onBack: () => void; onClose: () => void;
}) {
  const [data, setData] = useState<SharedActionManagement>();
  const [audienceId, setAudienceId] = useState("");
  const [review, paintReview] = useState<Review>();
  const activeReview = useRef<Review>();
  const setReview = (next?: Review) => { activeReview.current = next; paintReview(next); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const live = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const perform = async (operation: () => Promise<void>) => {
    if (lock.current || !current()) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await operation(); }
    catch (err) { if (current()) setError(toPortalError(err).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const refresh = () => perform(async () => {
    setData(undefined); setReview(undefined); setAudienceId("");
    const fresh = await withFreshPortalReads(() => sharedActionFixtures.management(account, workspace));
    if (current()) setData(fresh);
  });
  useEffect(() => {
    live.current = true; void refresh();
    return () => { live.current = false; };
  }, []);

  const confirm = (selected: Review) => activeReview.current !== selected ? undefined : perform(async () => {
    const { row, audience, action } = selected;
    const { revision } = row.reference;
    setReview(undefined); setData(undefined); setAudienceId("");
    {
      const before = await withFreshPortalReads(() => sharedActionFixtures.management(account, workspace));
      if (!current()) return;
      const latest = before.managed.find(item => item.reference.revision === revision);
      const visible = action === "publish" ? before.audiences.find(t => t.id === audience.id) : latest?.audience;
      if (!latest || latest.state !== row.state || !sameContract(row, latest) || visible?.id !== audience.id || visible.name !== audience.name) {
        setData(before);
        setError("The version or receiving team changed. Review it again before confirming.");
        return;
      }
    }
    try {
      if (action === "publish") {
        const saved = await sharedActionFixtures.publish(account, workspace, revision, audience.id);
        if (!sameContract(row, saved)) throw new Error("Portal did not confirm the selected action contract.");
      } else if (!(await sharedActionFixtures.retire(account, workspace, revision))?.retired) {
        throw new Error("Portal did not confirm retirement.");
      }
      if (!current()) return;
      const fresh = await withFreshPortalReads(() => sharedActionFixtures.management(account, workspace));
      if (!current()) return;
      const confirmed = fresh.managed.find(item => item.reference.revision === revision);
      if (!confirmed || !sameContract(row, confirmed) || confirmed.audience?.id !== audience.id ||
          confirmed.state !== (action === "publish" ? "published" : "retired")) {
        throw new Error("Portal did not confirm the expected version and receiving team.");
      }
      setData(fresh);
      setNotice(action === "publish" ? `Version ${revision} shared with ${audience.name}.` : `Version ${revision} retired.`);
    } catch (err) {
      throw new Error(`${toPortalError(err).message} Refresh management to check the current state before trying again.`);
    }
  });

  const selectedAudience = data?.audiences.find(team => team.id === audienceId);
  const contract = review?.row.contract;
  return <Dialog title="Manage shared Agent actions" sub={`Publish only built-in synthetic action contracts from ${workspaceName}.`} width={680}
    onClose={() => { if (!busy) onClose(); }} footer={<>
      <Button disabled={busy} onClick={onBack}>Back to shared actions</Button>
      <Button disabled={busy} onClick={() => void refresh()}>Refresh management</Button>
      <Button disabled={busy} onClick={onClose}>Close</Button>
    </>}>
    <p>Sharing lets the receiving workspace review one version. It grants no execution permission.</p>
    {busy && <p role="status">Checking Portal…</p>}
    {notice && <p role="status">{notice}</p>}
    <Failed error={error} />
    {review && contract ? <section aria-label="Review sharing change">
      <h4>{review.action === "publish" ? "Share" : "Retire"} version {review.row.reference.revision}</h4>
      <p>Receiving workspace: <strong>{review.audience.name ?? "Removed workspace"}</strong>{review.audience.slug ? ` (${review.audience.slug})` : ""}</p>
      <p>{contract.description} Input: {contract.input}. Output: {contract.output}. Side effect: {contract.sideEffect}. Required permission: {contract.scope}.</p>
      {review.action === "retire" && <p>The receiving team will no longer be able to open this version. Other versions stay available.</p>}
      <Button disabled={busy} onClick={() => { if (!lock.current && activeReview.current === review) setReview(undefined); }}>Cancel review</Button>
      <Button kind={review.action === "retire" ? "danger" : "primary"} disabled={busy} onClick={() => void confirm(review)}>
        {review.action === "publish" ? "Confirm sharing" : "Confirm retirement"}
      </Button>
    </section> : data && <>
      <Select label="Receiving workspace" value={audienceId} disabled={busy} onChange={setAudienceId}
        options={[{ value: "", label: "Select a workspace" }, ...data.audiences.map(team => ({ value: team.id, label: data.audiences.filter(candidate => candidate.name === team.name).length > 1 ? `${team.name} (${team.slug})` : team.name }))]} />
      <ul class="portal-list gap" aria-label="Managed action versions">
        {data.managed.map(row => <li key={row.reference.revision}>
          <strong>Version {row.reference.revision}</strong> · {row.state}
          {row.audience && <> · {row.audience.name ?? "Removed workspace"}</>}
          {row.state === "unpublished" && <Button disabled={busy || !selectedAudience} onClick={() => {
            if (selectedAudience) setReview({ row, audience: selectedAudience, action: "publish" });
          }}>Review sharing version {row.reference.revision}</Button>}
          {row.state === "published" && row.audience && <Button disabled={busy} onClick={() => {
            if (row.audience) setReview({ row, audience: row.audience, action: "retire" });
          }}>Review retirement of version {row.reference.revision}</Button>}
        </li>)}
      </ul>
    </>}
  </Dialog>;
}
