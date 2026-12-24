import { Icon } from "@mini/kit";
import { Glyph } from "./AppFace";
import {
  type BuildStep,
  changeWords,
  INK_LINES,
  inkLines,
  pressLine,
  pressRows,
  type PressRow,
  type PressView,
  STATE_WORDS,
  type StepsRead,
} from "../core/planSteps";

// Steps made for each build (Labs, Builder setting `labsPlanSteps`; design: docs/design/builder-plan-steps.md). The press: a
// dark slot like a printer's, out of which each step the model planned feeds as a sheet, printed with its name; lines of ink
// draw in on it as the model really writes (one more line per 600 characters streamed), and a finished step settles onto
// the list below with a tick. Mini's own last step, Try it out, is printed in the accent ink: it is where the model's plan
// ends and Mini's own check begins. Only real markers and real streamed text move anything (core/planSteps.ts).
//
// Two shapes: `PressStage` for a first build (in the stage's place) and `PressPill`, a compact pill over a live app while a
// change runs. Motion is transform and opacity on kit tokens; reduced motion keeps only fades (press.css).

/** The slot's glyph: a small printer with a sheet that feeds once each time `feed` changes. */
function PaperGlyph({ feed, running }: { feed: string; running: boolean }) {
  return (
    <span class="bd-press-glyph" data-running={running ? "" : undefined} aria-hidden="true">
      <span key={feed} class="bd-press-glyph-sheet" />
      <span class="bd-press-glyph-body" />
    </span>
  );
}

/** Which sheet is out: the step in progress, all of them together, or none yet. A new key feeds a new sheet. */
function sheetOf(view: PressView): { key: string; row?: PressRow; together: number } {
  const together = view.rows.filter((r) => r.state === "together").length;
  if (together) return { key: "together", together };
  const i = view.rows.findIndex((r) => r.state === "now");
  return i >= 0 ? { key: `${view.planned ? "plan" : "base"}-${i}`, row: view.rows[i], together: 0 } : { key: "wait", together: 0 };
}

function RowMark({ row }: { row: PressRow }) {
  return (
    <span key={row.state} class="bd-press-mark" aria-hidden="true">
      {row.state === "done" ? <Icon name="check" size={12} /> : <span class="bd-press-dot" />}
    </span>
  );
}

/** The press on the stage, while the first version of an app is made. */
export function PressStage({ read, step, detail }: { read: StepsRead; step?: BuildStep; detail?: string }) {
  const view = pressRows(read, step);
  const plan = read.plan;
  const sheet = sheetOf(view);
  const line = pressLine(view);
  const writing = step === "writing";
  const lines = writing ? inkLines(read.ink) : 0;
  const fixing = step === "fixing" && detail;
  const title = plan?.name ?? "Making your app";
  const said = `${plan?.name ? `Making ${plan.name}. ` : "Making your app. "}${line ? `${line}.` : "Getting ready."}`;
  return (
    <div class="bd-press" data-planned={view.planned ? "" : undefined}>
      <p class="sr" role="status" aria-live="polite">{said}</p>
      <div class="bd-press-out" aria-hidden="true">
        <div key={sheet.key} class="bd-press-sheet" data-mine={sheet.row?.mine ? "" : undefined}>
          <span class="bd-press-kicker num">
            {sheet.together ? `Steps 1 to ${sheet.together}` : sheet.row && view.counter ? `Step ${view.counter.at}` : ""}
          </span>
          <span class="bd-press-label">{sheet.together ? "Written together" : (sheet.row?.label ?? "Getting ready")}</span>
          <span class="bd-press-ink">
            {Array.from({ length: INK_LINES }, (_, i) => <span key={i} class="bd-press-line" data-on={i < lines ? "" : undefined} />)}
          </span>
        </div>
      </div>
      {/* After the sheet in the page so it is drawn over it; `order` shows it first (press.css). */}
      <div class="bd-press-slot">
        <PaperGlyph feed={sheet.key} running={writing} />
        {plan?.icon && <Glyph name={plan.icon} size={14} />}
        <span key={title} class="bd-press-name mini-settle-sm" aria-hidden="true">{title}</span>
        {view.counter && (
          <span class="bd-press-count num" aria-hidden="true">{view.counter.at} of {view.counter.of}</span>
        )}
      </div>
      {plan?.for && <p class="bd-press-for muted small">{plan.for}</p>}
      <ol class="bd-press-rows" aria-label="Steps">
        {view.rows.map((row, i) => (
          <li key={`${view.planned}-${i}`} class="bd-press-row" data-state={row.state} data-mine={row.mine ? "" : undefined}
            aria-current={row.state === "now" ? "step" : undefined}>
            <RowMark row={row} />
            <span class="bd-press-row-label">
              {row.label}
              <span class="sr">{STATE_WORDS[row.state]}</span>
            </span>
            {row.state === "now" && row.mine && fixing && <span class="bd-press-detail muted small">{detail}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The compact press over a live app while a change to it runs. The app below stays usable. */
/** `watching`: Watch it work (Labs) marks the parts being changed in the app below, so the note says that instead. */
export function PressPill({ read, step, watching }: { read: StepsRead; step?: BuildStep; watching?: boolean }) {
  const view = pressRows(read, step);
  const sheet = sheetOf(view);
  const words = (view.planned ? pressLine(view) : undefined) ?? changeWords(step);
  return (
    <div class="bd-press-busy" role="status" aria-live="polite">
      <span class="bd-press-pill">
        <PaperGlyph feed={sheet.key} running={step === "writing"} />
        <span key={words} class="bd-press-pill-words">{words}</span>
        {view.planned && (
          <span class="bd-press-ticks" aria-hidden="true">
            {view.rows.map((row, i) => <span key={i} class="bd-press-tick" data-state={row.state} data-mine={row.mine ? "" : undefined} />)}
          </span>
        )}
      </span>
      <span class="bd-press-busy-note muted small">
        {watching ? "Builder marks each part it is changing below. Leave it keeps one as it is." : "The app below is the last version until the change is ready."}
      </span>
    </div>
  );
}
