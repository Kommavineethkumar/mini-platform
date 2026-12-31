import { Button, Checkbox, Icon, LinkButton, Pill, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FileSnapshot, RewindConflict, RunCheckpoint } from "../core/types";
import type { ReapplyResult } from "../core/replay";
import { allUndone, runReceipt } from "../core/rewind-files";
import type { Controller, RestoreFilesResult } from "./controller";
import { planName } from "./GoBack";
import { useScrollStop } from "./keyFocus";
import { shownMasked } from "./numbersShown";
import { pathName } from "@mini/kit/src/nativePath";

const REWIND_OP: Record<string, [string, "agent" | "warn" | "neutral"]> = { restore: ["Goes back", "agent"], delete: ["Is removed", "warn"], skip: ["Stays", "neutral"] };

/** What undoing a run's changes would do, checked without changing anything, and the button that does it. */
function RewindPanel({ c, cp, locked, active }: { c: Controller; cp: RunCheckpoint; locked: boolean; active(writing?: boolean): boolean }) {
  type FileCheck = { status: "checking" } | { status: "done"; plan: RestoreFilesResult } | { status: "failed"; message: string };
  const [check, paintCheck] = useState<FileCheck>({ status: "checking" });
  const currentCheck = useRef<FileCheck>();
  const setCheck = (value: FileCheck) => { currentCheck.current = value; paintCheck(value); };
  const [force, setForce] = useState(false);
  const overwrite = useRef(false);
  const flight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  // Named as the receipt names them: "1 note was changed after this run", "Put back 2 notes."
  const words = useMemo(() => receiptWords(cp.files, runReceipt(cp.files).files), [cp.files]);
  const thing = (m: number) => (words.since === "Anything" ? `item${m === 1 ? "" : "s"}` : words.noun(m));
  const checkFiles = async () => {
    if (!active() || flight.current || currentCheck.current?.status === "checking") return;
    const checking = { status: "checking" } as const;
    setCheck(checking);
    overwrite.current = false;
    setForce(false);
    setNote("");
    const current = () => currentCheck.current === checking && active();
    try {
      const result = await c.restoreCheckpointFiles(cp.id, { dryRun: true });
      if (current()) setCheck({ status: "done", plan: result });
    } catch (e) {
      if (current()) setCheck({ status: "failed", message: (e instanceof Error ? e.message : String(e)) || "Could not check the files." });
    }
  };
  useLayoutEffect(() => {
    void checkFiles();
    return () => { currentCheck.current = undefined; };
  }, [c, cp.id]);
  const plan = check.status === "done" ? check.plan : undefined;
  const steps = plan?.steps ?? [];
  const list = useRef<HTMLUListElement>(null);
  useScrollStop(list, {}, plan);
  const checkError = check.status === "failed" ? check.message : plan?.errors.length
    ? steps.length ? "Some files could not be checked. Unchecked files will be left alone." : plan.errors.join(" ")
    : "";
  const changed = (plan?.conflicts ?? []).filter((x) => x.reason === "modified_since_run");
  const other = (plan?.conflicts ?? []).length - changed.length;
  const reviewed = plan?.reviewedFiles ?? [];
  const safe = steps.filter((x) => x.op !== "skip");
  const doable = safe.length + (force ? reviewed.length : 0);
  const run = async () => {
    const confirmed = overwrite.current ? reviewed : [];
    // A skipped entry can become readable or look unchanged later; that does not add it to this review.
    const targets = [...safe, ...confirmed].map(({ path, action }) => ({ path, action }));
    if (!active(true) || check !== currentCheck.current || !plan || locked || !targets.length || flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      const r = await c.restoreCheckpointFiles(cp.id, { targets, ...(confirmed.length ? { reviewed: confirmed } : {}) });
      setNote(undoNote(r, words.noun));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
    flight.current = false;
    setBusy(false);
  };
  return (
    <div class="ag-rewind">
      <div><b>Undo these changes</b> <span class="muted">The chat stays as it is</span></div>
      {check.status === "checking" && <div class="muted" role="status">Checking the files…</div>}
      {checkError && <>
        <div role="alert" style={{ color: "var(--danger-ink)" }}>{checkError}</div>
        <Button size="sm" disabled={busy} onClick={() => { if (currentCheck.current === check) void checkFiles(); }}>Retry file check</Button>
      </>}
      {plan && steps.length > 0 && (
        <>
          <ul ref={list} aria-label="What undoing would do">
            {steps.map((st) => {
              const [label, kind] = REWIND_OP[st.op] ?? [st.op, "neutral"];
              return <li key={st.path} title={st.reason}><Pill kind={kind}>{label}</Pill><span class="p">{shownMasked(planName(st))}</span>{st.reason && <span class="muted ag-rewind-why">{st.reason}</span>}</li>;
            })}
          </ul>
          {changed.length > 0 && (
            <div class="ag-rewind-conflict" role="alert">
              <Icon name="warn" size={14} />
              <span>{changed.length} {thing(changed.length)} {changed.length === 1 ? "was" : "were"} changed later and {changed.length === 1 ? "is" : "are"} left alone, so that work is not lost.</span>
            </div>
          )}
          {reviewed.length > 0 && <Checkbox checked={force} onChange={(on) => {
            if (currentCheck.current !== check) return;
            overwrite.current = on; setForce(on);
          }} label={`Replace the ${thing(2)} changed since too`} sub="Redo brings the later version back" />}
          {other > 0 && <div class="muted">{other} {thing(other)} cannot be put back here.</div>}
        </>
      )}
      {note && <div role="status">{note}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", justifyContent: "flex-end" }}>
        <Button size="sm" kind="primary" disabled={!plan || busy || locked || doable === 0} onClick={() => void run()}>{busy ? "Undoing…" : "Undo"}</Button>
      </div>
      {locked && <div class="muted">Wait for the agent to finish first.</div>}
    </div>
  );
}

/** What Redo did, in one line. */
const redoNote = (r: ReapplyResult, noun: (m: number) => string): string =>
  [r.changed.length ? `Changed ${r.changed.length} ${noun(r.changed.length)} again.` : r.errors.length ? "" : "Nothing was changed again.", ...r.skipped.map((x) => `${x.path}: ${x.reason}`), ...r.errors].filter(Boolean).join(" ");

/** Keep confirmed restores and left-alone items visible even when another restore or the chat record fails. */
export const undoNote = (r: RestoreFilesResult, noun: (m: number) => string, alreadyLeft: readonly RewindConflict[] = []): string => {
  const left = new Map<string, RewindConflict["reason"]>();
  for (const { path, action, reason } of [...alreadyLeft, ...(r.conflicts ?? [])]) left.set(JSON.stringify([path, action]), reason);
  const edited = [...left.values()].filter((reason) => reason === "modified_since_run").length;
  const unavailable = left.size - edited;
  const put = r.restored ? `Put back ${r.restored} ${noun(r.restored)}.`
    : r.errors.length ? "No restores were confirmed."
      : `No ${noun(2)} were put back.`;
  const kept = edited ? `${edited} changed since and ${edited === 1 ? "was" : "were"} left alone.` : "";
  const skipped = unavailable ? `${unavailable} ${noun(unavailable)} could not be restored and ${unavailable === 1 ? "was" : "were"} left alone.` : "";
  return [put, kept, skipped, ...r.errors, r.recordWarning].filter(Boolean).join(" ");
};

/**
 * What a checkpoint's snapshots changed, by kind, for the receipt's words: a path is a file, a Notes record a note, anything
 * else an item. Each thing counted once, as `runReceipt` groups them. "1 note", "2 files", "1 file and 1 note".
 */
export function receiptWhat(files: readonly FileSnapshot[]): string {
  const parts = receiptKinds(files).map(([k, m]) => `${m} ${k}${m === 1 ? "" : "s"}`);
  return parts.length < 2 ? parts.join("") || "0 files" : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

type ReceiptKind = "file" | "note" | "item";

/** How many of each kind of thing a checkpoint's snapshots changed, in receipt order, kinds with none left out. */
function receiptKinds(files: readonly FileSnapshot[]): (readonly [ReceiptKind, number])[] {
  const kinds = new Map<string, ReceiptKind>();
  for (const f of files) {
    if (!f.id && !f.path) continue;
    kinds.set(`${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`, f.path ? "file" : /^notes\./.test(f.action) ? "note" : "item");
  }
  const all = [...kinds.values()];
  return (["file", "note", "item"] as const).map((k) => [k, all.filter((x) => x === k).length] as const).filter(([, m]) => m > 0);
}

/**
 * The words Undo's question and labels use for what a run changed, named as `receiptWhat` names them: "this note",
 * `counted(n)` is "1 note", "2 files", or for a mix "3 (1 file and 2 notes)";
 * `noun(m)` names a count of them alone ("notes", or "changes" for a mix); `since` is what "edited since" is said of ("Notes", "Files", or "Anything" for a mix).
 */
export function receiptWords(files: readonly FileSnapshot[], n: number): { counted: (m: number) => string; noun: (m: number) => string; since: string } {
  const kinds = receiptKinds(files);
  const one: ReceiptKind | undefined = kinds.length === 1 ? kinds[0]?.[0] : kinds.length === 0 ? "file" : undefined;
  if (!one) return { counted: () => `${n} (${receiptWhat(files)})`, noun: (m) => `change${m === 1 ? "" : "s"}`, since: "Anything" };
  const noun = (m: number) => `${one}${m === 1 ? "" : "s"}`;
  return {
    counted: (m) => `${m} ${noun(m)}`,
    noun,
    since: `${one.charAt(0).toUpperCase()}${one.slice(1)}s`,
  };
}

/**
 * Under a run that changed files or notes: a receipt of what it did ("1 note · Undo · Review", "3 files +12 −4 · Undo ·
 * Review"), set as the run footer is (muted meta text, quiet links, middle dots). Undo asks once, naming what it will put
 * back as the receipt names it ("this note"); Review shows the plan item by item first. Things edited since are left alone.
 * Once undone, Redo changes them again (`Controller.redoCheckpointFiles`), also after a reload.
 */
export function Rewind({ c, cp, locked, listed, see, after }: { c: Controller; cp: RunCheckpoint; locked: boolean; /** What was changed is named just before it: the count is only for a screen reader. */ listed?: boolean; /** One more link, and a line below, both gone once the changes are undone (afterChanges.tsx). */ see?: ComponentChildren; after?: ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number; id: string; controller: Controller; key: number } | null>(null);
  const openAt = useRef<typeof at>(null);
  const openNumber = useRef(0);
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
  // Undone here though the chat could not note it (the result says so): never offered again as if nothing had happened.
  const [unnoted, setUnnoted] = useState<string>();
  const undone = allUndone(cp) || unnoted === cp.id;
  // A result belongs to one open confirmation, not just to a checkpoint ID.
  type Check = { review: NonNullable<typeof review>; retried: boolean; result?: RestoreFilesResult; error?: string };
  const [check, paintCheck] = useState<Check>();
  const currentCheck = useRef<Check>();
  const setCheck = (next: Check) => { currentCheck.current = next; paintCheck(next); };
  const plan = check?.review === review ? check?.result : undefined;
  const checkError = check?.review === review ? check?.error : undefined;
  const confirmation = useRef<HTMLSpanElement>(null);
  const checkFiles = async (target: NonNullable<typeof review>, retryFrom?: EventTarget | null) => {
    const prior = currentCheck.current;
    if (consent.current !== target || (prior?.review === target && !prior.error)) return;
    if (retryFrom instanceof HTMLButtonElement && retryFrom.ownerDocument.activeElement === retryFrom) {
      confirmation.current?.querySelector<HTMLButtonElement>(".ag-quick-undo-keep")?.focus({ preventScroll: true });
    }
    const checking = { review: target, retried: !!retryFrom };
    setCheck(checking);
    try {
      const result = await target.controller.restoreCheckpointFiles(target.id, { dryRun: true });
      if (consent.current !== target) return;
      setCheck(result.errors.length ? { ...checking, error: result.errors.join(" ") } : { ...checking, result });
    } catch (e) {
      if (consent.current === target) setCheck({ ...checking, error: (e instanceof Error ? e.message : String(e)) || "Could not check the files." });
    }
  };
  const row = useRef<HTMLDivElement>(null);
  const receipt = useMemo(() => runReceipt(cp.files), [cp.files]);
  const n = receipt.files;
  const what = useMemo(() => receiptWhat(cp.files), [cp.files]);
  const words = useMemo(() => receiptWords(cp.files, n), [cp.files, n]);
  useEffect(() => {
    if (!armed || !review) return;
    confirmation.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    void checkFiles(review);
  }, [armed, review, cp.id, c]);
  // The first check can focus Yes. A read-only retry must not move focus to the write action.
  useLayoutEffect(() => {
    const box = confirmation.current;
    if (!armed || !plan || !box || check?.retried) return;
    const at = document.activeElement;
    if (at && at !== document.body && !box.contains(at)) return;
    box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [armed, plan, check?.retried]);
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
    const checked = currentCheck.current.result;
    // A file left out of the confirmation cannot be added by a later check.
    const targets = (checked.steps ?? []).filter((step) => step.op !== "skip").map(({ path, action }) => ({ path, action }));
    if (!targets.length) return;
    consent.current = null;
    restoring.current = true;
    setBusy(true);
    try {
      const r = await c.restoreCheckpointFiles(cp.id, { targets });
      setNote(undoNote(r, words.noun, checked.conflicts));
      if (r.recordWarning && r.restored === targets.length) setUnnoted(cp.id);
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
    restoring.current = false;
    setBusy(false);
    setReview(null);
  };
  const redo = async () => {
    if (restoring.current || active.current.locked || !cp.undone) return;
    restoring.current = true;
    setBusy(true);
    setNote("");
    const r = await c.redoCheckpointFiles(cp.id).catch((e: unknown): ReapplyResult => ({ changed: [], skipped: [], errors: [e instanceof Error ? e.message : String(e)] }));
    restoring.current = false;
    setBusy(false);
    setNote(redoNote(r, words.noun));
  };
  /** Some of it is back, the rest is as the run left it: which, by its last name when it is one (the Editor's review puts back one at a time). */
  const some = !undone && !armed ? cp.undone?.files ?? [] : [];
  const redoLink = cp.undone && !armed ? (
    <>
      <span class="ag-receipt-dot" aria-hidden="true">·</span>
      <LinkButton tone="muted" class="ag-receipt-act" disabled={busy || locked} label={`Redo this reply's changes to ${what}: ${cp.label}`} onClick={() => void redo()}>Redo</LinkButton>
    </>
  ) : null;
  const doable = (plan?.steps ?? []).filter((x) => x.op !== "skip").length;
  const edited = (plan?.conflicts ?? []).filter((x) => x.reason === "modified_since_run").length;
  const leftAlone = edited ? ` ${edited} edited since ${edited === 1 ? "is" : "are"} left alone.` : "";
  // What somebody else wrote between two of its changes goes with them: said before the yes, and Redo has it.
  const between = (plan?.steps ?? []).filter((x) => x.op !== "skip" && x.between);
  const mixed = between.length ? ` ${between.length === 1 ? `You or something else changed ${planName(between[0] as (typeof between)[number])} in between too` : `${between.length} of them were changed in between too, by you or something else`}, and that goes as well.` : "";
  const question = !doable ? `Nothing can be put back.${leftAlone}`
    : edited ? `Put back ${doable} of ${words.counted(n)}?${leftAlone}${mixed}`
      : `Undo what this reply changed?${mixed}`;
  return <>
    <div class="ag-rewind-row" ref={row} data-listed={listed && !receipt.lines ? "" : undefined}>
      <span class="ag-receipt">
        {listed && !receipt.lines ? <span class="visually-hidden">{what}</span> : what}
        {receipt.lines && <> <span class="add">+{receipt.lines.added}</span> <span class="del">−{receipt.lines.removed}</span></>}
      </span>
      {some.length > 0 && <><span class="ag-receipt-dot" aria-hidden="true">·</span><span title={shownMasked(some.join(", "))}>{some.length === 1 ? shownMasked(pathName(some[0] ?? "")) : some.length} put back</span></>}
      {undone ? <><span class="ag-receipt-dot" aria-hidden="true">·</span><span>Undone</span></> : armed ? (
        <span class="ag-receipt-confirm" ref={confirmation}>
          {checkError ? <span role="alert">{checkError}</span> : plan ? <span role={!doable ? "status" : undefined}>{shownMasked(question)}</span> : <span role="status">Checking the files…</span>}
          {checkError && review && <Button size="sm" onClick={(event) => void checkFiles(review, event.currentTarget)}>Retry file check</Button>}
          <Button size="sm" kind="primary" disabled={busy || locked || !doable} onClick={() => void undo()}>{busy ? "Undoing…" : "Yes, undo"}</Button>
          <Button class="ag-quick-undo-keep" size="sm" kind="ghost" disabled={busy} onClick={disarm}>Keep changes</Button>
        </span>
      ) : (
        <>
          <span class="ag-receipt-dot" aria-hidden="true">·</span>
          <LinkButton tone="muted" class="ag-receipt-act" disabled={busy || locked} label={`Undo this reply's changes to ${what}: ${cp.label}`} onClick={() => {
            if (active.current.locked || active.current.id !== cp.id || active.current.controller !== c || consent.current || restoring.current) return;
            const next = { id: cp.id, controller: c };
            consent.current = next; setNote(""); closeReview(); setReview(next);
          }}>Undo</LinkButton>
          <span class="ag-receipt-dot" aria-hidden="true">·</span>
          <LinkButton tone="muted" class="ag-receipt-act" haspopup="dialog" label={`Review what undoing would do: ${cp.label}`}
            onClick={(e: MouseEvent) => {
              if (openAt.current) { closeReview(); return; }
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const next = { x: r.left, y: r.bottom + 4, id: cp.id, controller: c, key: ++openNumber.current };
              openAt.current = next; setAt(next);
            }}>Review</LinkButton>
          {see}
        </>
      )}
      {redoLink}
      {/* All of it undone: the row says so already, so the count is only for a screen reader. */}
      {note && <span class={undone && !note.includes(". ") ? "visually-hidden" : "muted"} role="status">{shownMasked(note)}</span>}
      {at && at.id === cp.id && at.controller === c && !undone && <Popover x={at.x} y={at.y} width={360} label="Undo these changes" role="dialog" modal onClose={closeReview}>
        <RewindPanel key={at.key} c={c} cp={cp} locked={locked}
          active={(writing = false) => openAt.current === at && (!writing || !active.current.locked)} />
      </Popover>}
    </div>
    {!undone && after}
  </>;
}
