// Pick several files (Labs): what sits under the list. While rows are picked, what can be done with them; while a job
// runs, how far it is; once it ends, one line about it with one Undo.
import { Button, Icon, IconButton, ProgressLine, RollingTally } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { formatBytes } from "../core";
import { failedWords, progressWords, resultWords, undoLabel, type JobKind, type JobResult } from "./job";
import { leafName, type Picks } from "./usePicks";

export interface Running { kind: JobKind; undo: boolean; finished: number; total: number; stopping: boolean; share?: number; doing?: string; tag?: string }

/** "4 picked", with how much the picked files hold. */
export const pickedWords = (rows: readonly { kind: string; size: number }[]) => {
  const files = rows.filter((row) => row.kind !== "dir");
  const bytes = files.reduce((sum, row) => sum + Math.max(0, row.size), 0);
  return { count: `${rows.length} picked`, size: files.length ? formatBytes(bytes) : "" };
};

export function PickBar({ picks, busy, onMove, onCopy, onRename, onTrash, onCopyNames, onSend, onClear, onCompare, onReady, onZip, onPapers, onTable, onMark, onCollect, pages, smaller, project = [], share, runOn = [] }: {
  picks: Picks; busy: boolean; onMove: () => void; onCopy: () => void; onRename: () => void; onTrash: () => void; onCopyNames: () => void; onSend: () => void; onClear: () => void; onCompare?: () => void; onReady?: () => void; onZip?: () => void; onPapers?: () => void; /** One row for each file (filestable/). */ onTable?: () => void; onMark?: () => void; onCollect?: () => void; /** Their pages in one PDF (pdfpages/). */ pages?: { label: string; open: () => void }; /** Make the picked PDFs smaller (smallpdf/). */ smaller?: { label: string; open: () => void }; project?: MoreRow[]; share?: { label: string; open: () => void }; /** "Run a recipe on these…" */ runOn?: MoreRow[];
}) {
  const { count, size } = pickedWords(picks.picked);
  return <fieldset class="pick-bar" aria-label="Picked items" data-mini-region="file-column/picked" data-mini-region-label="Picked items"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClear(); } }}>
    <div class="pick-head">
      <strong><RollingTally value={count} /></strong>{size && <span class="muted">{size}</span>}
      <span class="toolbar-grow" />
      {onCompare && <Button size="sm" onClick={onCompare}>Compare</Button>}
      <MoreMenu label="More for picked items" menuLabel="Picked items" groups={[[
        { key: "copy-names", label: "Copy names", icon: "copy", onSelect: onCopyNames },
        ...(onTable ? [{ key: "files-table", label: "Make a table from these…", icon: "grid", disabled: busy, onSelect: onTable }] : []),
        ...(pages ? [{ key: "pdf-pages", label: pages.label, icon: "layers", disabled: busy, onSelect: pages.open }] : []),
        ...(smaller ? [{ key: "smaller-pdf", label: smaller.label, icon: "sliders", disabled: busy, onSelect: smaller.open }] : []),
        ...(onMark ? [{ key: "mark", label: "Mark…", icon: "flag", onSelect: onMark }] : []),
        ...(onCollect ? [{ key: "collect", label: "Add to a collection…", icon: "layers", onSelect: onCollect }] : []),
        { key: "send-names", label: SEND_TO, sub: "Their names, as a list", icon: "send", onSelect: onSend },
        ...(onZip ? [{ key: "zip", label: "Make a zip", icon: "box", disabled: busy, onSelect: onZip }] : []),
        ...runOn,
        ...project,
        { key: "pick-all", label: "Pick all shown", icon: "list", onSelect: picks.all },
      ]]} />
      <IconButton icon="x" label="Let go of picked items" onClick={onClear} />
    </div>
    {picks.note && <p class="pick-note">{picks.note}</p>}
    <div class="pick-acts">
      <Button size="sm" disabled={busy} onClick={onMove}>Move to…</Button>
      <Button size="sm" disabled={busy} onClick={onCopy}>Copy to…</Button>
      <Button size="sm" disabled={busy} onClick={onRename}>Rename…</Button>
      <Button size="sm" disabled={busy} onClick={onTrash}>Move to Trash</Button>
      {/* What pictures can become: side by side when both are offered, else the whole width. */}
      {onPapers && <Button size="sm" class={onReady ? undefined : "pick-wide"} disabled={busy} onClick={onPapers}>Make a PDF…</Button>}
      {onReady && <Button size="sm" class={onPapers ? undefined : "pick-wide"} disabled={busy} title="Get ready to send…" onClick={onReady}>{onPapers ? "Ready to send…" : "Get ready to send…"}</Button>}
      {share && <Button size="sm" class="pick-share" disabled={busy} haspopup="dialog" title={share.label} onClick={share.open}><span>{share.label}</span></Button>}
    </div>
  </fieldset>;
}

export function JobProgress({ job, onStop }: { job: Running; onStop: () => void }) {
  const now = progressWords(job.kind, job.undo, job.finished, job.total, job.doing);
  return <div class="pick-bar" data-mini-region="file-column/job" data-mini-region-label="Progress">
    <div class="pick-head">
      <span class="pick-grow">{job.stopping ? "Stopping after this item…" : `${now}…`}</span>
      <Button size="sm" disabled={job.stopping} onClick={onStop}>Stop</Button>
    </div>
    <ProgressLine value={job.share ?? (job.total ? job.finished / job.total : 0)} label={now} color="var(--ink2)" />
  </div>;
}

export function JobLine({ job, busy, onUndo, onDismiss, onShow, onPick }: { job: JobResult; busy: boolean; onUndo: () => void; onDismiss: () => void; onShow?: () => void; /** Pick the ones that did not work, to try them again. */ onPick?: () => void }) {
  const wrong = job.failed.length > 0, undo = undoLabel(job);
  return <div class="pick-bar" data-mini-region="file-column/job-result" data-mini-region-label="What happened">
    <div class={`pick-head pick-result${onShow ? " wide" : ""}`}>
      <Icon name={wrong ? "warn" : "check"} size={14} />
      <span class="pick-grow">{resultWords(job)}</span>
      {onShow && <Button size="sm" onClick={onShow}>{job.done.length === 1 ? "Show it" : "Show them"}</Button>}
      {undo && <Button size="sm" disabled={busy} onClick={onUndo}>{undo}</Button>}
      <IconButton icon="x" label="Dismiss" onClick={onDismiss} />
    </div>
    {wrong && <details class="pick-failed" open={job.failed.length < 3}>
      <summary>{failedWords(job)}</summary>
      {onPick && <Button size="sm" disabled={busy} onClick={onPick}>{job.failed.length === 1 ? "Pick it again" : "Pick them again"}</Button>}
      <ul>{job.failed.map((f) => <li key={f.path}><strong>{leafName(f.path)}</strong> <span>{f.why}</span></li>)}</ul>
    </details>}
  </div>;
}
