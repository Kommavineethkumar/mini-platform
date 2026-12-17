import { Empty, Icon, Skeleton, Spinner, StatePanel } from "@mini/kit";
import { BUILD_STEPS, type BuildStep, changeWords, type StepsRead } from "../core/planSteps";
import { PressPill, PressStage } from "./Press";

// The working screen's stage before there is an app to show, and the line over it while a change runs. The steps are only
// the ones the engine really reports (core/app/engine.ts PROGRESS, and the smoke run App.tsx sees start): nothing here
// invents progress the code cannot know.

// The step type and the three rows live in core/planSteps.ts (pure), so the planned steps can use them; re-exported here.
export { BUILD_STEPS, type BuildStep };

/** The step a progress line from the engine's `emit` belongs to, or undefined for a line that is not a step ("Done"). */
export function stepOf(line: string): BuildStep | undefined {
  if (line.startsWith("Reading")) return "reading";
  if (line.startsWith("Writing")) return "writing";
  if (line.startsWith("Checking")) return "checking";
  if (line.startsWith("Fixing")) return "fixing";
  return undefined;
}

const rank = (s: BuildStep | undefined): number => (s === undefined ? 0 : s === "fixing" ? 2 : BUILD_STEPS.findIndex((x) => x.id === s));

/** The steps of the turn in flight: done ones ticked, the current one with a spinner, the rest waiting. Words say each state. */
export function BuildSteps({ step, detail }: { step?: BuildStep; detail?: string }) {
  const at = rank(step);
  return (
    <ol class="bd-steps" aria-label="Progress">
      {BUILD_STEPS.map((s, i) => {
        const state = i < at ? "done" : i === at ? "now" : "todo";
        return (
          <li key={s.id} class="bd-step" data-state={state} aria-current={state === "now" ? "step" : undefined}>
            <span class="bd-step-mark" aria-hidden="true">
              {state === "done" ? <Icon name="check" size={14} /> : state === "now" ? <Spinner size={12} /> : <span class="bd-step-dot" />}
            </span>
            <span>
              {s.label}
              <span class="sr">{state === "done" ? ", done" : state === "now" ? ", in progress" : ", not started"}</span>
            </span>
            {state === "now" && detail && (step === "fixing" || step === "writing") && <span class="bd-step-detail muted small">{detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The stage while the first version is being made: the honest checklist over a calm outline of an app. With `press` (Labs,
 * Steps made for each build) the checklist is the press: the model's own steps printing out one by one (Press.tsx).
 */
export function BuildStage({ step, detail, press }: { step?: BuildStep; detail?: string; press?: StepsRead }) {
  return (
    <section class="bd-build" aria-label="Your app" aria-busy="true">
      {press
        ? <PressStage read={press} step={step} detail={detail} />
        : (
          <div class="bd-build-card" role="status">
            <p class="bd-build-h">Making your app</p>
            <BuildSteps step={step} detail={detail} />
          </div>
        )}
      <div class="bd-build-ghost" aria-hidden="true">
        <Skeleton width="40%" height={18} />
        <Skeleton width="70%" height={10} />
        <div class="bd-build-rows">
          <Skeleton height={36} />
          <Skeleton height={36} />
          <Skeleton height={36} />
        </div>
      </div>
    </section>
  );
}

/** The stage with nothing to show yet and nothing running. */
export function EmptyStage() {
  return (
    <section class="bd-build" aria-label="Your app">
      <Empty icon="window" title="Your app will show here" sub="Describe it in the chat. The first version appears in this space, ready to try." />
    </section>
  );
}

/** The first version could not be made. `retry` sends the same ask again. */
export function FailedStage({ message, retry }: { message: string; retry: () => void }) {
  return (
    <section class="bd-build" aria-label="Your app">
      <StatePanel kind="error" title="Builder couldn't make your app" message={message} action={{ label: "Try again", onClick: retry }} />
    </section>
  );
}

/**
 * The line over a live app while a change to it runs: the app stays usable, the line says what is happening. With `press`
 * (Labs, Steps made for each build) it is the compact press: the change's own steps, one at a time (Press.tsx).
 */
export function StageBusy({ step, watching, press }: { step?: BuildStep; watching?: boolean; press?: StepsRead }) {
  if (press) return <PressPill read={press} step={step} {...(watching ? { watching } : {})} />;
  const words = changeWords(step);
  return (
    <p class="bd-stage-busy" role="status">
      <Spinner size={12} />
      <span>{words}. {watching ? "Builder marks each part it is changing below. Leave it keeps one as it is." : "The app below is the last version until the change is ready."}</span>
    </p>
  );
}
