// What a contacts file, or everyone in Keep in touch, would do before anything is written: one sentence, what is left out, and
// one button. Who is new and what the others gain is a press away, and any of them can be left out there.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Checkbox, Disclosure, ErrorNote, useAutoChunk } from "@mini/kit";
import type { Draft, Filled, FileRead, ImportPlan } from "../types";
import { explain } from "../client";
import { connectedSaid, importButton, keptThere, leftSaid, peopleSaid, planSaid, shownName, underName } from "./words";

const FACES = 7;

export function ImportLook({ fileName, read, plan, there, onImport, onClose, onOther, back }: {
  fileName: string; read: FileRead; plan: ImportPlan;
  /** They come from Keep in touch and not from a file: how many are there in all. */
  there?: number;
  onImport: (add: Draft[], fill: Filled[]) => Promise<void>;
  onClose: () => void; onOther: () => void; back?: ComponentChildren;
}) {
  const [skipAdd, setSkipAdd] = useState<ReadonlySet<number>>(new Set());
  const [skipFill, setSkipFill] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const add = plan.add.length - skipAdd.size, fill = plan.fill.length - skipFill.size;
  const nothing = !plan.add.length && !plan.fill.length;
  useEffect(() => { root.current?.querySelector<HTMLElement>(".pp-import-acts button")?.focus(); }, []);
  const source = there === undefined ? undefined : fileName;
  const left = useMemo(() => [...leftSaid(read, plan, source), ...(there === undefined ? [] : keptThere(there))], [read, plan, there]);
  const named = [...plan.add.filter((_, i) => !skipAdd.has(i)), ...plan.fill.filter((_, i) => !skipFill.has(i)).map((f) => f.next)].filter((d) => d.related?.length).length;
  const run = async () => {
    if (busy || !(add + fill)) return;
    setBusy(true); setError(null);
    try { await onImport(plan.add.filter((_, i) => !skipAdd.has(i)), plan.fill.filter((_, i) => !skipFill.has(i)).map((f) => f.next)); }
    catch (e) { setError(explain(e)); setBusy(false); }
  };
  const flip = (set: ReadonlySet<number>, i: number, on: boolean) => { const next = new Set(set); if (on) next.delete(i); else next.add(i); return next; };
  const faces = [...plan.add.map(shownName), ...plan.fill.map((f) => f.name)];

  if (read.problem) return (
    <div class="pp-page pp-import" ref={root}>
      <header class="pp-page-head">{back}<h1>This file could not be read</h1></header>
      <p class="pp-import-said" role="alert">{read.problem}</p>
      <p class="pp-quiet">People reads contact files ending in .vcf or .csv, as saved by Google Contacts, Outlook, iCloud and most phones.</p>
      <div class="pp-import-acts"><Button kind="primary" onClick={onOther}>Choose another file…</Button><Button kind="ghost" onClick={onClose}>Close</Button></div>
    </div>
  );
  return (
    <div class="pp-page pp-import" ref={root}>
      <header class="pp-page-head">{back}<h1>{source ? `Bring in from ${source}` : "Import contacts"}</h1></header>
      {!source && <p class="pp-quiet pp-import-file"><bdi>{fileName}</bdi></p>}
      {faces.length > 0 && (
        <div class="pp-faces" aria-hidden="true">
          {faces.slice(0, FACES).map((n, i) => <span key={i}><Avatar name={n} size={40} /></span>)}
          {faces.length > FACES && <span class="pp-faces-more num">+{faces.length - FACES}</span>}
        </div>
      )}
      <p class="pp-import-said">{planSaid(plan, source)}</p>
      {named > 0 && <p class="pp-quiet">{connectedSaid(named)}</p>}
      {left.map((s) => <p class="pp-quiet" key={s}>{s}</p>)}
      {plan.add.length > 0 && (
        <Disclosure title={skipAdd.size ? `New: ${add} of ${plan.add.length}` : `New: ${peopleSaid(plan.add.length)}`}>
          <Rows count={plan.add.length} row={(i) => {
            const d = plan.add[i] as Draft;
            return <Checkbox checked={!skipAdd.has(i)} disabled={busy} onChange={(on) => setSkipAdd(flip(skipAdd, i, on))} label={<bdi>{shownName(d)}</bdi>} sub={underName(d) ? <bdi>{underName(d)}</bdi> : undefined} />;
          }} />
        </Disclosure>
      )}
      {plan.fill.length > 0 && (
        <Disclosure title={skipFill.size ? `Something new for ${fill} of ${plan.fill.length}` : `Something new for ${peopleSaid(plan.fill.length)}`}>
          <Rows count={plan.fill.length} row={(i) => {
            const f = plan.fill[i] as ImportPlan["fill"][number];
            return <Checkbox checked={!skipFill.has(i)} disabled={busy} onChange={(on) => setSkipFill(flip(skipFill, i, on))} label={<bdi>{f.name}</bdi>} sub={<bdi>{f.gains.join(", ")}</bdi>} />;
          }} />
        </Disclosure>
      )}
      {error && <ErrorNote error={error} />}
      <div class="pp-import-acts">
        {nothing
          ? <Button kind="primary" onClick={onClose}>Done</Button>
          : <><Button kind="primary" onClick={() => void run()} disabled={busy || !(add + fill)}>{busy ? "Adding…" : importButton(add, fill)}</Button><Button kind="ghost" onClick={onClose} disabled={busy}>Cancel</Button></>}
      </div>
    </div>
  );
}

function Rows({ count, row }: { count: number; row: (i: number) => ComponentChildren }) {
  const { shown, hasMore, sentinelRef } = useAutoChunk(count);
  return (
    <ul class="pp-import-rows">
      {Array.from({ length: shown }, (_, i) => <li key={i}>{row(i)}</li>)}
      {hasMore && <li ref={sentinelRef} aria-hidden="true" class="pp-import-end" />}
    </ul>
  );
}
