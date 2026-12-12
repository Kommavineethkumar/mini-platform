import { Button, Checkbox, Icon, Pill, Popover } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FileSnapshot, RunCheckpoint } from "../core/types";
import { runReceipt } from "../core/rewind-files";
import type { Controller, RestoreFilesResult } from "./controller";

const REWIND_OP: Record<string, [string, "agent" | "warn" | "neutral"]> = { restore: ["Restore", "agent"], delete: ["Remove", "warn"], skip: ["Skip", "neutral"] };

/** What rewinding a run's files would do, checked without changing anything, and the button that does it. */
function RewindPanel({ c, cp, locked, active }: { c: Controller; cp: RunCheckpoint; locked: boolean; active(): boolean }) {
  const [plan, setPlan] = useState<RestoreFilesResult | undefined>(undefined);
  const [force, setForce] = useState(false);
  const overwrite = useRef(false);
  const flight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    void c.restoreCheckpointFiles(cp.id, { dryRun: true }).then((r) => { if (live) setPlan(r); });
    return () => { live = false; };
  }, [cp.id]);
  const steps = plan?.steps ?? [];
  const changed = (plan?.conflicts ?? []).filter((x) => x.reason === "modified_since_run");
  const other = (plan?.conflicts ?? []).length - changed.length;
  const reviewed = plan?.reviewedFiles ?? [];
  const safeCount = steps.filter((x) => x.op !== "skip").length;
  const doable = safeCount + (force ? reviewed.length : 0);
  const run = async () => {
    const confirmed = overwrite.current ? reviewed : [];
    if (!active() || !plan || locked || (!safeCount && !confirmed.length) || flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      const r = await c.restoreCheckpointFiles(cp.id, confirmed.length ? { reviewed: confirmed } : {});
      setNote(r.errors.length ? `Put back ${r.restored}; ${r.errors.join(" ")}` : r.restored ? `Put back ${r.restored} file${r.restored === 1 ? "" : "s"}.` : "Nothing needed putting back.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
    flight.current = false;
    setBusy(false);
  };
  return (
    <div class="ag-rewind">
      <div><b>Rewind files</b> <span class="muted">to before “{cp.label}”</span></div>
      {!plan ? <div class="muted" role="status">Checking the files…</div> : plan.errors.length > 0 && !steps.length ? <div role="alert" style={{ color: "var(--danger-ink)" }}>{plan.errors.join(" ")}</div> : (
        <>
          <ul aria-label="What rewinding would do">
            {steps.map((st) => {
              const [label, kind] = REWIND_OP[st.op] ?? [st.op, "neutral"];
              return <li key={st.path} title={st.reason}><Pill kind={kind}>{label}</Pill><span class="p">{st.path}</span>{st.reason && <span class="muted">{st.reason}</span>}</li>;
            })}
          </ul>
          {changed.length > 0 && (
            <div class="ag-rewind-conflict" role="alert">
              <Icon name="warn" size={13} />
              <span>{changed.length} file{changed.length === 1 ? " was" : "s were"} changed after this run and {changed.length === 1 ? "is" : "are"} left alone, so that work is not lost.</span>
            </div>
          )}
          {reviewed.length > 0 && <Checkbox checked={force} onChange={(on) => { overwrite.current = on; setForce(on); }} label="Overwrite the files changed since" />}
          {other > 0 && <div class="muted">{other} file{other === 1 ? "" : "s"} cannot be put back here.</div>}
        </>
      )}
      {note && <div role="status">{note}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", justifyContent: "flex-end" }}>
        <Button size="sm" kind="primary" disabled={!plan || busy || locked || doable === 0} onClick={() => void run()}>{busy ? "Restoring…" : "Restore files"}</Button>
      </div>
      {locked && <div class="muted">Wait for the run to finish first.</div>}
    </div>
  );
}

/** The one-line outcome of an undo: what was put back and what was left alone because it changed since. */
const undoNote = (r: RestoreFilesResult): string => {
  const left = (r.conflicts ?? []).length;
  const put = r.restored ? `Put back ${r.restored} file${r.restored === 1 ? "" : "s"}.` : "Nothing needed putting back.";
  const kept = left ? ` ${left} changed since and ${left === 1 ? "was" : "were"} left alone.` : "";
  return r.errors.length ? `${put} ${r.errors.join(" ")}` : put + kept;
};

/**
 * What a checkpoint's snapshots changed, by kind, for the receipt's words: a path is a file, a Notes record a note, anything
 * else an item. Each thing counted once, as `runReceipt` groups them. "1 note", "2 files", "1 file and 1 note".
 */
export function receiptWhat(files: readonly FileSnapshot[]): string {
  const kinds = new Map<string, "file" | "note" | "item">();
  for (const f of files) {
    if (!f.id && !f.path) continue;
    kinds.set(`${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`, f.path ? "file" : /^notes\./.test(f.action) ? "note" : "item");
  }
  const all = [...kinds.values()];
  const parts = (["file", "note", "item"] as const).map((k) => [k, all.filter((x) => x === k).length] as const)
    .filter(([, m]) => m > 0).map(([k, m]) => `${m} ${k}${m === 1 ? "" : "s"}`);
  return parts.length < 2 ? parts.join("") || "0 files" : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * Under a run that changed files: a receipt of what it did ("3 files +12 −4") with Undo, which asks once, naming how
 * many files it will put back, and Review, which shows the file-by-file plan first. Files edited since are left alone.
 */
export function Rewind({ c, cp, locked }: { c: Controller; cp: RunCheckpoint; locked: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; id: string; controller: Controller } | null>(null);
  const openAt = useRef<typeof at>(null);
  const closeReview = () => { openAt.current = null; setAt(null); };
  const [review, setReview] = useState<{ id: string; controller: Controller } | null>(null);
  const consent = useRef<typeof review>(null);
  const active = useRef({ id: cp.id, controller: c, locked });
  active.current = { id: cp.id, controller: c, locked };
  const restoring = useRef(false);
  useLayoutEffect(() => () => { consent.current = null; openAt.current = null; }, [cp.id, c]);
  const armed = review?.id === cp.id && review.controller === c;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [undone, setUndone] = useState(false);
  // A result belongs to one open confirmation, not just to a checkpoint ID.
  type Check = { review: NonNullable<typeof review>; result?: RestoreFilesResult; error?: string };
  const [check, paintCheck] = useState<Check>();
  const currentCheck = useRef<Check>();
  const setCheck = (next: Check) => { currentCheck.current = next; paintCheck(next); };
  const plan = check?.review === review ? check?.result : undefined;
  const checkError = check?.review === review ? check?.error : undefined;
  const confirmation = useRef<HTMLSpanElement>(null);
  const checkFiles = async (target: NonNullable<typeof review>) => {
    const prior = currentCheck.current;
    if (consent.current !== target || (prior?.review === target && !prior.error)) return;
    setCheck({ review: target });
    try {
      const result = await target.controller.restoreCheckpointFiles(target.id, { dryRun: true });
      if (consent.current !== target) return;
      setCheck(result.errors.length ? { review: target, error: result.errors.join(" ") } : { review: target, result });
    } catch (e) {
      if (consent.current === target) setCheck({ review: target, error: (e instanceof Error ? e.message : String(e)) || "Could not check the files." });
    }
  };
  const row = useRef<HTMLDivElement>(null);
  const receipt = useMemo(() => runReceipt(cp.files), [cp.files]);
  const n = receipt.files;
  const what = useMemo(() => receiptWhat(cp.files), [cp.files]);
  useEffect(() => {
    if (!armed || !review) return;
    confirmation.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    void checkFiles(review);
  }, [armed, review, cp.id, c]);
  // "Yes, undo" waits for the file check; once it is ready, focus moves onto it, unless focus has left the question.
  useLayoutEffect(() => {
    const box = confirmation.current;
    if (!armed || !plan || !box) return;
    const at = document.activeElement;
    if (at && at !== document.body && !box.contains(at)) return;
    box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [armed, plan]);
  const disarm = () => {
    if (!review || consent.current !== review) return;
    consent.current = null;
    setReview(null);
    // Back to where the question was asked from.
    queueMicrotask(() => row.current?.querySelector<HTMLElement>("button")?.focus());
  };
  const undo = async () => {
    if (!review || consent.current !== review || currentCheck.current?.review !== review ||
      !currentCheck.current.result || restoring.current || active.current.locked
      || active.current.id !== review.id || active.current.controller !== review.controller) return;
    consent.current = null;
    restoring.current = true;
    setBusy(true);
    try {
      const r = await c.restoreCheckpointFiles(cp.id);
      setNote(undoNote(r));
      if (r.restored && !r.errors.length) setUndone(true);
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
    restoring.current = false;
    setBusy(false);
    setReview(null);
  };
  const doable = (plan?.steps ?? []).filter((x) => x.op !== "skip").length;
  const edited = (plan?.conflicts ?? []).filter((x) => x.reason === "modified_since_run").length;
  const question = !plan || plan.errors.length > 0
    ? `Put ${n === 1 ? "this file" : `these ${n} files`} back to before this turn? Files edited since are left alone.`
    : edited
      ? `Put back ${doable} of ${n} file${n === 1 ? "" : "s"}? ${edited} edited since ${edited === 1 ? "is" : "are"} left alone.`
      : `Put ${n === 1 ? "this file" : `these ${n} files`} back to before this turn?`;
  return (
    <div class="ag-rewind-row" ref={row}>
      <span class="ag-receipt">
        {what}
        {receipt.lines && <> <span class="add">+{receipt.lines.added}</span> <span class="del">−{receipt.lines.removed}</span></>}
      </span>
      {undone ? null : armed ? (
        <span class="ag-receipt-confirm" ref={confirmation}>
          {checkError ? <span role="alert">{checkError}</span> : plan ? <span>{question}</span> : <span role="status">Checking the files…</span>}
          {checkError && review && <Button size="sm" onClick={() => void checkFiles(review)}>Retry file check</Button>}
          <Button size="sm" kind="primary" disabled={busy || locked || !plan} onClick={() => void undo()}>{busy ? "Undoing…" : "Yes, undo"}</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={disarm}>Keep changes</Button>
        </span>
      ) : (
        <>
          <Button size="sm" kind="ghost" icon="history" disabled={busy || locked} label={`Undo this turn's changes to ${n} file${n === 1 ? "" : "s"}: ${cp.label}`} onClick={() => {
            if (active.current.locked || active.current.id !== cp.id || active.current.controller !== c || consent.current || restoring.current) return;
            const next = { id: cp.id, controller: c };
            consent.current = next; setNote(""); closeReview(); setReview(next);
          }}>Undo</Button>
          <Button size="sm" kind="ghost" haspopup="dialog" label={`Review what undoing would do: ${cp.label}`}
            onClick={(e) => {
              if (openAt.current) { closeReview(); return; }
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const next = { x: r.left, y: r.bottom + 4, id: cp.id, controller: c };
              openAt.current = next; setAt(next);
            }}>Review</Button>
        </>
      )}
      {note && <span class="muted" role="status">{note}</span>}
      {at && at.id === cp.id && at.controller === c && !undone && <Popover x={at.x} y={at.y} width={360} label="Rewind files" onClose={closeReview}>
        <RewindPanel c={c} cp={cp} locked={locked} active={() => openAt.current === at && !active.current.locked} />
      </Popover>}
    </div>
  );
}
