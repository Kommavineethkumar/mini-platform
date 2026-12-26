// The person's buttons along the bar: those of the app in front beside its own actions, and any page from the bar's More.
import { Icon } from "@mini/kit";
import { FeedbackIcon } from "../ui/bits";
import type { RemoteCtl } from "../ui/state";
import { runWords } from "./ButtonGrid";
import { buttonAsks, buttonProblem, type PageButton } from "./model";
import { isLive, type Runs } from "./runs";
import type { Pages } from "./usePages";

export function StripButton({ ctl, runs, b }: { ctl: RemoteCtl; runs: Runs; b: PageButton }) {
  const run = runs.of(b.id), problem = buttonProblem(b, ctl.snapshot.apps), live = isLive(run);
  const state = !run ? undefined : live ? (run.state === "run" ? "run" : undefined) : run.state === "done" ? "ok" : run.state === "failed" ? "err" : undefined;
  const said = run ? runWords(run) : null;
  return (
    <button type="button" class="tb-btn act pg-strip pg-hue" data-tone={b.tone} title={problem ?? b.steps.map((s) => (s.kind === "open" ? `Open ${s.appName}` : s.title)).join(", then ")}
      onClick={() => (live ? runs.stop(b.id) : runs.press(b, { aloud: true }))} aria-label={live ? `${b.label}, ${said}. Press to stop` : b.label}>
      <FeedbackIcon state={state} icon={problem ? "warn" : live ? "bell" : b.icon} size={14} />
      <span>{b.label}</span>{live && b.steps.length > 1 ? <span class="muted num">{said}</span> : !run && buttonAsks(b, ctl.snapshot.apps) && <span class="more" aria-hidden="true">…</span>}
    </button>
  );
}

export function PagesStrip({ ctl, pages }: { ctl: RemoteCtl; pages: Pages }) {
  const { page, doc } = pages;
  if (!page) return null;
  return (
    <>
      {doc.pages.length > 1 && (
        <select aria-label="Page" value={page.id} onChange={(e) => pages.pick(e.currentTarget.value)}>
          {doc.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {doc.pages.length === 1 && <span class="group-label"><Icon name={page.icon} size={12} /> {page.name}</span>}
      {page.buttons.map((b) => <StripButton key={b.id} ctl={ctl} runs={pages.runs} b={b} />)}
      {!page.buttons.length && <span class="muted">No buttons on this page yet.</span>}
    </>
  );
}
