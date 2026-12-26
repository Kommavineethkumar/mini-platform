import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { PendingProposal, ProposalReceiptStore } from "./proposalPending";
import { explain, type Task } from "./core";
import type { ProposalApplyReceipt, ProposalApproval, ProposalChoice, ProposalMeta, ProposalPreview, ProposalTools } from "./portal";

const fields = ["title", "notes"] as const;
const label = (key: typeof fields[number]) => key === "title" ? "Title" : "Notes";

const scope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);

function transientProposalRead(e: unknown) {
  const failure = e as { code?: string; status?: number } | null;
  return !failure?.status && !failure?.code || failure?.code === "network_error" || failure?.code === "timeout" ||
    failure?.status === 429 || (failure?.status ?? 0) >= 500;
}

function choiceProof(preview: ProposalPreview) {
  const { taskId, left, right, mergeRevision, safePatch, conflicts } = preview;
  if (!safePatch || typeof safePatch !== "object" || Array.isArray(safePatch) || !Array.isArray(conflicts) ||
      Object.entries(safePatch).some(([k, v]) => !fields.some(field => field === k) || typeof v !== "string")) return;
  const cells = new Map<typeof fields[number], string[]>();
  for (const c of conflicts) {
    if (!c || !fields.includes(c.field) || cells.has(c.field) || safePatch[c.field] !== undefined ||
        Object.keys(c).length !== 4 || [c.current, c.left, c.right].some(text => typeof text !== "string")) return;
    cells.set(c.field, [c.current, c.left, c.right]);
  }
  const proposal = (p: ProposalMeta) => [p.id, p.createdBy.id, p.createdBy.name, p.createdAt] as const;
  return JSON.stringify([taskId, proposal(left), proposal(right), mergeRevision,
    fields.map(k => [safePatch[k] ?? null, cells.get(k) ?? null])]);
}

export function TaskProposals({ id, actor, tools, writable, receiptStore, onClose, onApplied }: {
  id: string; actor?: string; tools: ProposalTools; writable: boolean; receiptStore: ProposalReceiptStore | null;
  onClose: () => void; onApplied: (task: Task) => void;
}) {
  const startedIn = useRef(scope()).current;
  const alive = useRef(false);
  const canWrite = useRef(writable);
  canWrite.current = writable;
  const lock = useRef(false);
  const [items, setItems] = useState<ProposalMeta[]>([]);
  const [{ left, right }, paintPair] = useState({ left: "", right: "" });
  const currentPair = useRef({ left, right });
  const setPair = (next: typeof currentPair.current) => { currentPair.current = next; paintPair(next); };
  const [preview, paintPreview] = useState<ProposalPreview>();
  const currentPreview = useRef<ProposalPreview>();
  const setPreview = (next?: ProposalPreview) => { currentPreview.current = next; paintPreview(next); };
  const [choices, paintChoices] = useState<ProposalApproval["choices"]>({});
  const currentChoices = useRef(choices);
  const setChoices = (next: ProposalApproval["choices"]) => { currentChoices.current = next; paintChoices(next); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [supportsReceipts, setSupportsReceipts] = useState<boolean>();
  const [pending, setPending] = useState<PendingProposal>();
  const [absent, setAbsent] = useState(false);
  const [openCurrent, setOpenCurrent] = useState(false);
  const current = () => alive.current && scope() === startedIn;
  const choiceVisit = useRef(0);
  const previewVisit = useRef<number>();
  const heldChoices = useRef<{ visit:number; proof:string; choices:ProposalApproval["choices"] }>();
  const canKeepChoices = () => {
    const ctx = mini.context;
    return !!(actor && ctx?.account && ctx.org && ctx.workspace && ctx.project && canWrite.current);
  };
  useLayoutEffect(() => {
    let key = scope();
    const retire = () => { choiceVisit.current++; heldChoices.current = undefined; previewVisit.current = undefined; };
    const off = mini.on("context", () => {
      const next = scope();
      if (next !== key) { key = next; retire(); }
    });
    return () => { off(); retire(); };
  }, [id, actor, tools, writable, receiptStore]);

  const run = async (work: () => Promise<void>, onError?: () => void) => {
    if (!current() || lock.current) return;
    lock.current = true;
    setBusy(true); setError(undefined); setNotice(undefined);
    try { await work(); }
    catch (e) {
      if (current()) { onError?.(); setError(explain(e)); }
    } finally { lock.current = false; if (current()) setBusy(false); }
  };
  const reset = (keepHeldChoices = false) => {
    if (!keepHeldChoices) heldChoices.current = undefined;
    previewVisit.current = undefined;
    setPreview(undefined); setChoices({});
  };
  const captureChoices = (visit: number) => {
    const previous = currentPreview.current;
    const proof = previous && previewVisit.current === visit && canKeepChoices() &&
      Object.keys(currentChoices.current).length > 0 ? choiceProof(previous) : undefined;
    return proof ? { visit, proof, choices:{ ...currentChoices.current } } : undefined;
  };
  const reload = () => run(async () => {
    const visit = choiceVisit.current;
    const unsent = captureChoices(visit);
    reset(true);
    setSupportsReceipts(undefined);
    const held = await receiptStore?.read().catch((e: unknown) => {
      if (current()) {
        const code = (e as { code?: string } | null)?.code;
        const restorable = unsent ?? heldChoices.current;
        // A temporary local read failure is still unknown, never permission to compare or apply.
        heldChoices.current = (code === "timeout" || code === "network_error") &&
          restorable?.visit === visit && choiceVisit.current === visit && canKeepChoices() ? restorable : undefined;
      }
      throw e;
    });
    if (!current()) return;
    if (held) heldChoices.current = undefined;
    setPending(held);
    try {
      const found = await tools.list(id);
      if (!current()) return;
      if (!Array.isArray(found?.proposals)) {
        heldChoices.current = undefined;
        throw new Error("Portal did not return the proposals for this task.");
      }
      const choices = currentPair.current;
      const restorable = unsent ?? heldChoices.current;
      // A fresh list can retain the private choices, but only a matching explicit Compare can show them again.
      heldChoices.current = !held && restorable?.visit === choiceVisit.current && canKeepChoices() &&
        [choices.left, choices.right].every(pick => found.proposals.filter(p => p.id === pick).length === 1)
        ? restorable : undefined;
      const present = new Set(found.proposals.map(proposal => proposal.id));
      const next = { left: present.has(choices.left) ? choices.left : "", right: present.has(choices.right) ? choices.right : "" };
      const leftUnlisted = next.left !== choices.left, rightUnlisted = next.right !== choices.right;
      if (visit === choiceVisit.current && (leftUnlisted || rightUnlisted)) {
        setNotice(leftUnlisted && rightUnlisted ? "Neither selected proposal is still listed." : "A selected proposal is no longer listed.");
      }
      setPair(next);
      setItems(found.proposals);
      setSupportsReceipts(found.applyReceipts === true);
    } catch (e) {
      const failure = e as { code?: string; status?: number } | null;
      if (current() && (failure?.code === "forbidden" || failure?.code === "not_found" || failure?.status === 401 || failure?.status === 403 || failure?.status === 404)) {
        heldChoices.current = undefined;
        setItems([]);
        setPair({ left: "", right: "" });
      } else {
        const transient = transientProposalRead(e);
        if (transient && current() && unsent && !held && choiceVisit.current === visit && canKeepChoices()) heldChoices.current = unsent;
        else if (!transient) heldChoices.current = undefined;
      }
      throw e;
    }
  });
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, []);
  const a = items.find(item => item.id === left);
  const b = items.find(item => item.id === right);
  const compare = () => run(async () => {
    const pair = currentPair.current;
    const a = items.find(item => item.id === pair.left), b = items.find(item => item.id === pair.right);
    if (supportsReceipts === undefined || !a || !b || a.createdBy.id === b.createdBy.id || pending || openCurrent) return;
    const visit = choiceVisit.current;
    const unsent = captureChoices(visit) ?? heldChoices.current;
    reset(true);
    let result: ProposalPreview;
    try {
      result = await tools.preview(id, pair.left, pair.right);
    } catch (e) {
      if (!transientProposalRead(e)) heldChoices.current = undefined;
      throw e;
    }
    heldChoices.current = undefined;
    if (!current() || pair !== currentPair.current) return;
    if (result.taskId !== id || result.left.id !== pair.left || result.right.id !== pair.right || !/^[a-f0-9]{64}$/.test(result.mergeRevision)) {
      throw new Error("Portal did not return the selected proposal pair.");
    }
    setPreview(result);
    if (visit === choiceVisit.current && canKeepChoices()) {
      previewVisit.current = visit;
      if (unsent?.visit === visit && unsent.proof === choiceProof(result)) {
        setChoices(unsent.choices);
        setNotice("Your conflict choices were kept. Review them before applying.");
      }
    }
  });
  const choose = (field: typeof fields[number], value: ProposalChoice) => {
    if (!lock.current && currentPreview.current === preview && preview) setChoices({ ...currentChoices.current, [field]: value });
  };
  const resolve = (choice: ProposalApproval["choices"]) => {
    const resolved = { ...preview?.safePatch };
    let openConflicts = 0;
    for (const conflict of preview?.conflicts ?? []) {
      const pick = choice[conflict.field];
      if (pick === undefined) openConflicts++;
      else if (pick !== "keep_current") resolved[conflict.field] = conflict[pick];
    }
    return { resolved, openConflicts };
  };
  const { resolved, openConflicts } = resolve(choices);
  const canApply = (choice: ProposalApproval["choices"]) => {
    const result = resolve(choice);
    return canWrite.current && supportsReceipts !== undefined && !pending && !openCurrent && !!preview &&
      result.openConflicts === 0 && fields.some(key => result.resolved[key] !== undefined);
  };
  const latest = async () => {
    const task = await tools.current(id);
    if (task?.id !== id) throw new Error("Portal did not return the latest version of this task.");
    if (current()) onApplied(task);
  };
  const capture = async (record: PendingProposal, got: ProposalApplyReceipt | undefined, recover: boolean) => {
    if (got?.taskId !== id || got.requestId !== record.requestId || got.mergeRevision !== record.mergeRevision ||
        typeof got.applied !== "boolean" || !Number.isSafeInteger(got.recordedAt) || got.recordedAt <= 0) {
      throw new Error("Portal did not confirm this exact merge.");
    }
    const cleared = await receiptStore?.clear(record);
    if (!current()) return;
    if (!cleared) {
      const held = await receiptStore?.read();
      if (!current()) return;
      setPending(held);
    } else setPending(undefined);
    reset();
    setNotice(got.applied ? "Portal recorded this exact merge. Open the latest task to see its current contents."
      : "Portal recorded that this review made no changes.");
    if (got.applied) {
      setOpenCurrent(true);
      if (!recover) await latest();
    }
  };
  const apply = () => run(async () => {
    const chosen = currentChoices.current;
    if (!preview || currentPreview.current !== preview || !canApply(chosen)) return;
    const body = { leftId: preview.left.id, rightId: preview.right.id, mergeRevision: preview.mergeRevision, choices: { ...chosen } };
    if (!supportsReceipts) {
      // Older Portal can still apply its reviewed comparison, but never gets an automatic fallback or replay.
      try {
        const result = await tools.apply(id, body);
        if (!current()) return;
        reset();
        if (result.applied && result.task?.id === id) onApplied(result.task);
        else if (!result.applied) setNotice("No changes were applied.");
        else throw new Error("Portal did not confirm the applied task.");
      } catch (e) {
        if (current()) { reset(); setNotice("Check the latest proposals before reviewing again. The board did not retry."); }
        throw e;
      }
      return;
    }
    if (!receiptStore) throw new Error("Mini could not save a private merge check. Nothing was sent.");
    const record = { requestId: crypto.randomUUID(), mergeRevision: body.mergeRevision };
    let saved: boolean;
    try { saved = await receiptStore.save(record); }
    catch { throw new Error("Mini could not save a private merge check. Nothing was sent."); }
    if (!saved) {
      const held = await receiptStore.read();
      if (current()) setPending(held);
      throw new Error(held ? "Another view is checking a merge for this task." : "Mini could not save a private merge check. Nothing was sent.");
    }
    if (!current() || !canWrite.current) {
      const cleared = await receiptStore.clear(record);
      if (current()) {
        reset();
        if (!cleared) {
          const held = await receiptStore.read();
          if (!current()) return;
          setPending(held);
        }
        setNotice("Editing access changed before the merge was sent. Nothing was applied.");
      }
      return;
    }
    setPending(record); setAbsent(false);
    let result: Awaited<ReturnType<typeof tools.apply>>;
    try {
      result = await tools.apply(id, { ...body, requestId: record.requestId });
    } catch (e) {
      if (current()) { reset(); setNotice("Portal did not confirm this merge. Check the saved request without sending it again."); }
      throw e;
    }
    await capture(record, result.receipt, false);
  });
  const lookup = async (record: PendingProposal) => {
    try { return await tools.receipt(id, record.requestId); }
    catch (e) {
      const failure = e as { code?: string; message?: string } | undefined;
      if (failure?.code === "not_found" && failure.message === "No matching task proposal apply has been confirmed.") return null;
      throw e;
    }
  };
  const reconcile = (record: PendingProposal) => run(async () => {
    setAbsent(false);
    const receipt = await lookup(record);
    if (!current()) return;
    if (receipt === null) { setAbsent(true); setNotice("Portal has not confirmed this merge. Nothing was resent."); }
    else await capture(record, receipt, true);
  });
  const dismiss = (record: PendingProposal) => run(async () => {
    // The Portal can finish recording the original merge after the earlier missing reply.
    const receipt = await lookup(record);
    if (!current()) return;
    if (receipt !== null) { setAbsent(false); await capture(record, receipt, true); return; }
    if (!(await receiptStore?.clear(record))) throw new Error("The saved merge check changed. Open the task again.");
    if (current()) { setPending(undefined); setAbsent(false); reset(); setNotice("The local merge check was dismissed. Nothing was resent."); }
  });

  const options = [{ value: "", label: "Choose a proposal" }, ...items.map(p => ({
    value: p.id, label: `${p.createdBy.name} · ${new Date(p.createdAt).toLocaleString()}`,
  }))];
  const select = (n: "left" | "right", value: string) => {
    if (lock.current || supportsReceipts === undefined) return;
    reset(); setError(undefined); setNotice(undefined);
    setPair({ ...currentPair.current, [n]: value });
  };
  const close = () => {
    if (!alive.current || lock.current) return;
    alive.current = false;
    heldChoices.current = undefined;
    onClose();
  };
  return <Dialog title="Compare task proposals" width={640} onClose={close}
    sub="Pick two proposals from different people, then review exactly what will be saved."
    footer={<>
      <Button disabled={busy || !!pending || openCurrent} onClick={() => void reload()}>Refresh proposals</Button>
      <Button disabled={busy || supportsReceipts === undefined || !!pending || openCurrent || !a || !b || a.createdBy.id === b.createdBy.id} onClick={() => void compare()}>Compare</Button>
      {writable && <Button kind="primary" disabled={busy || !canApply(choices)} onClick={() => void apply()}>Apply compared edits</Button>}
    </>}>
    <div aria-busy={busy}>
      {error && <p role="alert">{error}{supportsReceipts === undefined && items.length > 0 ? " Showing the last confirmed picks; refresh before comparing." : ""}</p>}
      {notice && <p>{notice}</p>}
      {/* Always here: each of these lines comes with its words, which is not read out. */}
      <span class="sr-only" role="status">{notice ?? (a && b && a.createdBy.id === b.createdBy.id ? "Choose proposals from two different people."
        : preview ? `The comparison is below. ${openConflicts ? "Choose a value for each conflict before applying." : "There are no conflicts."}`
          : !busy && !error && items.length === 0 ? "No current proposals for this task." : "")}</span>
      {pending && <p>
        <Button disabled={busy} onClick={() => void reconcile(pending)}>Check this exact merge</Button>{" "}
        {absent && <Button disabled={busy} onClick={() => void dismiss(pending)}>Dismiss local merge check</Button>}
      </p>}
      {openCurrent && <Button disabled={busy} onClick={() => void run(latest)}>Open latest task</Button>}
      {!pending && writable && supportsReceipts === false && <p>This Portal can apply reviewed edits but cannot recover a lost confirmation.</p>}
      {!busy && !error && items.length === 0 && <p>No current proposals for this task.</p>}
      <div style={{ display: "grid", gap: "var(--sp-2)" }}>
        <Select label="First proposal" options={options} value={left} disabled={busy || supportsReceipts === undefined || !!pending || openCurrent} onChange={value => select("left", value)} />
        <Select label="Second proposal" options={options} value={right} disabled={busy || supportsReceipts === undefined || !!pending || openCurrent} onChange={value => select("right", value)} />
      </div>
      {a && b && a.createdBy.id === b.createdBy.id && <p>Choose proposals from two different people.</p>}
      {preview && !pending && !openCurrent && <>
        {preview.conflicts.map(c => <fieldset key={c.field} style={{ minWidth: 0, margin: "var(--sp-3) 0", borderColor: "var(--hair)" }}>
          <legend>{label(c.field)} conflict</legend>
          {([["left", preview.left.createdBy.name, c.left], ["right", preview.right.createdBy.name, c.right],
            ["keep_current", "Current task", c.current]] as const).map(([key, author, value]) =>
            <label key={key} style={{ display: "block", marginBottom: "var(--sp-15)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              <input type="radio" name={`proposal-${id}-${c.field}`} checked={choices[c.field] === key} disabled={busy} onChange={() => choose(c.field, key)} />
              {" "}{author}: {value || "(empty)"}
            </label>
          )}
        </fieldset>)}
        <section aria-label="Resolved edits" aria-live="polite">
          <h3>Changes to save</h3>
          {fields.map(key => resolved[key] !== undefined && <div key={key} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            <strong>{label(key)}:</strong> {resolved[key] || "(clear)"}
          </div>)}
          {openConflicts > 0 ? <p>Choose a value for each conflict before applying.</p>
            : !fields.some(key => resolved[key] !== undefined) ? <p>No changes to save.</p> : null}
        </section>
        {!writable && <p>Only people who can edit the task can apply a comparison.</p>}
      </>}
    </div>
  </Dialog>;
}
