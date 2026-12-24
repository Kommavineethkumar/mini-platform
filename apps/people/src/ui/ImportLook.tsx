// What a contacts file, a pasted list, or everyone in Keep in touch would do before anything is written: one sentence, what is left out, and
// one button. Who is new and what the others gain is a press away, and any of them can be left out there.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Disclosure, ErrorNote, useAutoChunk } from "@mini/kit";
import type { Draft, Filled, FileRead, ImportPlan } from "../types";
import { explain } from "../client";
import { useFilePhotos } from "./filePhotos";
import { Face, FaceOf } from "./Photo";
import { connectedSaid, importButton, keptThere, leftSaid, peopleSaid, photosSaid, planSaid, readSaid, shownName, underName } from "./words";

const FACES = 7;

export function ImportLook({ fileName, read, plan, there, list, onDone, onImport, onClose, onOther, back }: {
  fileName: string; read: FileRead; plan: ImportPlan;
  /** They come from Keep in touch and not from a file: how many are there in all. */
  there?: number;
  /** They come from a pasted list of this many people. Who was read is in sight at once, since a line can be read wrong. */
  list?: number;
  /** Every one of them is here already. `onClose` when it is left out. */
  onDone?: () => void;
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
  const source = list !== undefined ? "this list" : there === undefined ? undefined : fileName;
  const photos = useFilePhotos(plan);
  const [sent, setSent] = useState<{ done: number; total: number } | null>(null);
  const left = useMemo(() => [...leftSaid({ ...read, left: { ...read.left, photo: (read.left.photo ?? 0) + photos.bad } }, plan, source), ...(there === undefined ? [] : keptThere(there))], [read, plan, there, photos.bad]);
  const named = [...plan.add.filter((_, i) => !skipAdd.has(i)), ...plan.fill.filter((_, i) => !skipFill.has(i)).map((f) => f.next)].filter((d) => d.related?.length).length;
  const run = async () => {
    if (busy || !(add + fill)) return;
    setBusy(true); setError(null);
    const chosen = plan.add.filter((_, i) => !skipAdd.has(i)), filled = plan.fill.filter((_, i) => !skipFill.has(i));
    try {
      const ready = await photos.send<Draft | Filled>([...chosen, ...filled.map((f) => f.next)], (done, total) => setSent({ done, total }));
      if (!ready) return;
      // Someone who would only have got a photo, which could not be read after all, stays as they are.
      const news = (ready.slice(chosen.length) as Filled[]).filter((next, i) => next.photo || !filled[i]?.next.picture || filled[i].gains.length > 1);
      if (!chosen.length && !news.length) throw new Error("None of these photos could be read, so there is nothing to add.");
      await onImport(ready.slice(0, chosen.length), news);
    } catch (e) { setError(explain(e)); setBusy(false); setSent(null); }
  };
  const flip = (set: ReadonlySet<number>, i: number, on: boolean) => { const next = new Set(set); if (on) next.delete(i); else next.add(i); return next; };
  const faces = plan.add.length + plan.fill.length, withPhotos = photosSaid(photos.done, photos.total, photos.total - photos.bad);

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
      <header class="pp-page-head">{back}<h1>{list !== undefined ? `Add ${peopleSaid(list)}` : source ? `Bring in from ${source}` : "Import contacts"}</h1></header>
      {!source && <p class="pp-quiet pp-import-file"><bdi>{fileName}</bdi></p>}
      {faces > 0 && (
        <div class="pp-faces" aria-hidden="true">
          {[...plan.add.slice(0, FACES), ...plan.fill.slice(0, FACES).map((f) => f.next)].slice(0, FACES).map((d, i) => <span key={i}>{d.photo ? <Face name={shownName(d)} size={40} photo={d.photo} /> : <FaceOf name={shownName(d)} size={40} src={photos.of(d)} />}</span>)}
          {faces > FACES && <span class="pp-faces-more num">+{faces - FACES}</span>}
        </div>
      )}
      <p class="pp-import-said">{planSaid(plan, source)}</p>
      {withPhotos && <p class="pp-quiet num">{withPhotos}</p>}
      {named > 0 && <p class="pp-quiet">{connectedSaid(named)}</p>}
      {left.map((s) => <p class="pp-quiet" key={s}>{s}</p>)}
      {plan.add.length > 0 && (
        <Disclosure defaultOpen={list !== undefined} title={skipAdd.size ? `New: ${add} of ${plan.add.length}` : `New: ${peopleSaid(plan.add.length)}`}>
          <Rows count={plan.add.length} row={(i) => {
            const d = plan.add[i] as Draft, under = list === undefined ? underName(d) : readSaid(d);
            return <Checkbox checked={!skipAdd.has(i)} disabled={busy} onChange={(on) => setSkipAdd(flip(skipAdd, i, on))} label={<bdi>{shownName(d)}</bdi>} sub={under ? <bdi>{under}</bdi> : undefined} />;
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
          ? <Button kind="primary" onClick={onDone ?? onClose}>Done</Button>
          : <><Button kind="primary" onClick={() => void run()} disabled={busy || !(add + fill)}>{busy ? (sent && sent.done < sent.total ? `Adding photos, ${sent.done} of ${sent.total}…` : "Adding…") : importButton(add, fill)}</Button><Button kind="ghost" onClick={onClose} disabled={busy}>Cancel</Button></>}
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
