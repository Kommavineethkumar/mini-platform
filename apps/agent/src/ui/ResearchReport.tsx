// AGT-74 · Research mode's cited report: under a finished Research run's answer, its sources as a numbered list (title and
// site, each opening the page), with Copy report (the answer and its sources, to the clipboard) and Save to Notes (a new note
// through Notes' own `notes.create.v1`, as Stream saves one). Shown in place of the source chips for such a run only.
import { Button, Icon, Pill } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller } from "./controller";
import { toastError } from "./common";
import { copyText } from "./copy";
import { citedSources, reportText } from "./researchCite";
import { invokeAction } from "./stream/notes";

const SAVE_WORDS = {
  missing: "Notes is not installed here, so the report was not saved.",
  denied: "Mini did not let the Agent add the report to Notes.",
  failed: "The report could not be saved to Notes just now.",
} as const;

type ReportProps = { run: Run; reply: string; c: Controller };

export function ResearchReport(props: ReportProps) {
  return <ReportView key={props.run.id} {...props} />;
}

function ReportView({ run, reply, c }: ReportProps) {
  const sources = citedSources(run.sources);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<"idle" | "saving" | "waiting" | "saved">("idle");
  const saveClaimed = useRef(false);
  const text = reportText(reply, sources);
  const shown = open ? sources : sources.slice(0, 5);
  const save = async () => {
    if (saveClaimed.current) return;
    saveClaimed.current = true;
    setSaving("saving");
    const workspace = c.mini.context?.workspace;
    const r = await invokeAction(c.mini, "notes.create.v1", { text, app: "Agent", ...(workspace ? { expectedWorkspace: workspace } : {}) }, { onWaiting: () => setSaving("waiting") });
    if (r.kind === "ok") {
      setSaving("saved");
      try { c.mini.ui.toast("Saved the report to Notes"); } catch { /* outside the shell */ }
    } else {
      saveClaimed.current = false;
      setSaving("idle");
      toastError(c, SAVE_WORDS[r.kind]);
    }
  };
  const copy = async () => {
    if (await copyText(text)) {
      try { c.mini.ui.toast("Copied the report with its sources"); } catch { /* outside the shell */ }
    } else toastError(c, "The report could not be copied.");
  };
  const label = `research-report-${run.id}`;
  return (
    <section class="research-report" aria-labelledby={label}>
      <div class="research-report-head">
        <Icon name="book" size={14} />
        <h3 id={label} class="research-report-title">Report</h3>
        <Pill kind="ok">Cited · {sources.length} source{sources.length === 1 ? "" : "s"}</Pill>
      </div>
      <ol class="research-report-sources" aria-label="Sources">
        {shown.map((s) => (
          <li key={s.url} value={s.n}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.url}>{s.title}</a>
            {s.title !== s.host && <span class="muted"> · {s.host}</span>}
          </li>
        ))}
      </ol>
      <div class="research-report-acts">
        {sources.length > 5 && <Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer sources" : `Open all ${sources.length} sources`}</Button>}
        <Button size="sm" kind="ghost" icon="copy" onClick={() => void copy()}>Copy report</Button>
        <Button size="sm" kind="ghost" icon="note" disabled={saving !== "idle"} onClick={() => void save()}>
          {saving === "saving" ? "Saving…" : saving === "waiting" ? "Waiting for Mini…" : saving === "saved" ? "Saved to Notes" : "Save to Notes"}
        </Button>
      </div>
      <p class="muted research-report-note">Numbered in the order the run read them. The sources are the pages this run opened; the answer's own words are the model's.</p>
    </section>
  );
}
