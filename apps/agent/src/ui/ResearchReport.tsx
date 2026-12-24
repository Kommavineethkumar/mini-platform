// AGT-74 · Research mode's cited report: under a finished Research run's answer, its sources as a numbered list (title and
// site, each opening the page), with Copy report (the answer and its sources, to the clipboard) and Save to Notes (Notes'
// "Save to Notes" sheet with the report and its sources, citing this chat: notesFromChat.ts). Shown in place of the source
// chips for such a run only.
import { Button, Icon, Pill } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import { pagesRead } from "../core/sources";
import { runWasPrivate } from "../core/run-card";
import { SourceLink } from "./AnswerSources";
import type { Controller } from "./controller";
import { toastError } from "./common";
import { copyText } from "./copy";
import { SAVE_TO_NOTES_LABEL, openSaveToNotes, selectionIn } from "./notesFromChat";
import { citedSources, readOnes, reportText, textKept } from "./researchCite";

type ReportProps = { run: Run; reply: string; c: Controller };

// Several reports can be visible in one chat. Only the latest copy may fall back to writing the clipboard.
let reportCopy = 0;

export function ResearchReport(props: ReportProps) {
  return <ReportView key={props.run.id} {...props} />;
}

function ReportView({ run, reply, c }: ReportProps) {
  const sources = citedSources(run.sources, run.steps);
  const pages = pagesRead(run.steps);
  const [open, setOpen] = useState(false);
  const alive = useRef(true);
  useLayoutEffect(() => () => { alive.current = false; }, []);
  const text = reportText(reply, sources);
  const payload = useRef({ c, conversationId: run.conversationId, text });
  if (payload.current.c !== c || payload.current.conversationId !== run.conversationId || payload.current.text !== text) {
    payload.current = { c, conversationId: run.conversationId, text };
  }
  const displayed = payload.current;
  const shown = open ? sources : sources.slice(0, 5);
  // The sheet keeps the whole report, or the part of the answer the person selected before pressing; the chat is cited.
  const save = (e: MouseEvent) => {
    const chat = c.state.convs.find((cv) => cv.id === run.conversationId);
    const picked = selectionIn((e.currentTarget as HTMLElement | null)?.closest("[data-item]"));
    const problem = openSaveToNotes(c, { id: run.conversationId, title: chat?.title ?? run.title }, reply, picked, runWasPrivate(run) ? [] : readOnes(sources).map((x) => x.source));
    if (problem) toastError(c, problem);
  };
  const copy = async () => {
    if (!alive.current || payload.current !== displayed) return;
    const attempt = ++reportCopy;
    const current = () => alive.current && payload.current === displayed && attempt === reportCopy;
    const ok = await copyText(text, current).catch(() => false);
    if (!current()) return;
    if (ok) {
      try { c.mini.ui.toast("Copied the report with its sources"); } catch { /* outside the shell */ }
    } else toastError(c, "The report could not be copied.");
  };
  const label = `research-report-${run.id}`;
  return (
    <section class="research-report" aria-labelledby={label}>
      <div class="research-report-head">
        <Icon name="book" size={14} />
        <h3 id={label} class="research-report-title">Report</h3>
        <Pill>{sources.length} recorded source{sources.length === 1 ? "" : "s"}</Pill>
      </div>
      <ol class="research-report-sources" aria-label="Sources">
        {shown.map((s) => (
          <li key={s.url ?? s.title} value={s.n}>
            <SourceLink s={s.source} c={c} class="sources-row">{s.title}</SourceLink>
            {s.host && s.title !== s.host && <span class="muted"> · {s.host}</span>}
            <span class="muted"> · {textKept(s.source, pages)}</span>
          </li>
        ))}
      </ol>
      <div class="research-report-acts">
        {sources.length > 5 && <Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer sources" : `Open all ${sources.length} sources`}</Button>}
        <Button size="sm" kind="ghost" icon="copy" onClick={() => void copy()}>Copy report</Button>
        <Button size="sm" kind="ghost" icon="note" onClick={save}>{SAVE_TO_NOTES_LABEL}</Button>
      </div>
      <p class="muted research-report-note">Sources that were read come first. Saved page text does not verify the answer.</p>
    </section>
  );
}
