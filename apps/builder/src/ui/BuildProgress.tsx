import { Button, Empty, Icon, Skeleton, Spinner } from "@mini/kit";
import { useRef } from "preact/hooks";
import { QUIET_LINE } from "../core/app/noAnswer";
import { planForPeople } from "../core/app/planread";
import type { CutWords } from "../core/app/unfinished";
import { BUILD_STEPS, type BuildStep, changeWords, type StepsRead } from "../core/planSteps";
import { useFirstLook, useTicked } from "./motion";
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
  if (line.startsWith("Fixing") || line.endsWith("Asking once more…")) return "fixing";
  return undefined;
}

const rank = (s: BuildStep | undefined): number => (s === undefined ? 0 : s === "fixing" ? 2 : BUILD_STEPS.findIndex((x) => x.id === s));

/** The steps of the turn in flight: done ones ticked, the current one with a spinner, the rest waiting. Words say each state. */
export function BuildSteps({ step, detail }: { step?: BuildStep; detail?: string }) {
  const at = rank(step);
  const ticked = useTicked(at);
  return (
    <ol class="bd-steps" aria-label="Progress">
      {BUILD_STEPS.map((s, i) => {
        const state = i < at ? "done" : i === at ? "now" : "todo";
        return (
          <li key={s.id} class="bd-step" data-state={state} data-ticked={ticked(i) ? "" : undefined} aria-current={state === "now" ? "step" : undefined}>
            <span class="bd-step-mark" aria-hidden="true">
              {state === "done" ? <Icon name="check" size={14} /> : state === "now" ? <Spinner size={12} /> : <span class="bd-step-dot" />}
            </span>
            <span>
              {s.label}
              <span class="sr">{state === "done" ? ", done" : state === "now" ? ", in progress" : ", not started"}</span>
            </span>
            {state === "now" && detail && step === "fixing" && <span class="bd-step-detail muted small">{detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** How many of the plan's own lines the stage shows while the app is made: enough to see it was understood. */
const PLAN_LINES = 5;

/** What the plan says a person will be able to do, for the stage while the app is made. Empty until the plan is known. */
export function planLines(plan: string | undefined): string[] {
  return (planForPeople(plan).find((p) => p.label === "What you can do")?.lines ?? []).slice(0, PLAN_LINES);
}

/**
 * The stage while the first version is being made: the honest checklist and, once Builder has worked it out, what the app will
 * do, so a wrong turn is seen before the wait is over. `quiet`: the AI model has not answered yet, said here where the chat is not in sight. With `press` (Labs, Steps made for each build) the checklist is the
 * press: the model's own steps printing out one by one (Press.tsx).
 */
export function BuildStage({ step, detail, plan, press, quiet }: { step?: BuildStep; detail?: string; plan?: string; press?: StepsRead; quiet?: boolean }) {
  const lines = planLines(plan);
  const stage = useRef<HTMLElement>(null);
  useFirstLook(stage);
  return (
    <section ref={stage} class="bd-build" aria-label="Your app" aria-busy="true">
      {press
        ? <PressStage read={press} step={step} detail={detail} />
        : (
          <div class="bd-build-card" role="status">
            <p class="bd-build-h">Making your app</p>
            <BuildSteps step={step} detail={detail} />
          </div>
        )}
      {quiet && <p class="bd-build-quiet muted" role="status">{QUIET_LINE}</p>}
      {lines.length > 0 ? (
        <div class="bd-build-plan">
          <p class="bd-build-plan-h">What it will do</p>
          <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      ) : (
        <div class="bd-build-ghost" aria-hidden="true">
          <Skeleton width="40%" height={18} />
          <Skeleton width="70%" height={10} />
          <div class="bd-build-rows">
            <Skeleton height={36} />
            <Skeleton height={36} />
            <Skeleton height={36} />
          </div>
        </div>
      )}
    </section>
  );
}

/** The stage with nothing to show yet and nothing running. `asked`: Builder is waiting for an answer first. `stopped`: the person stopped the first version. `docked`: the box to ask is under the app, not in a chat beside it. */
export function EmptyStage({ asked, stopped, docked }: { asked?: number; stopped?: boolean; docked?: boolean }) {
  const where = docked ? "below" : "in the chat";
  if (stopped && !asked) {
    return (
      <section class="bd-build" aria-label="Your app">
        <Empty icon="window" title="You stopped before there was an app" sub="Your words are back in the box. Send them again, or change them first." />
      </section>
    );
  }
  return (
    <section class="bd-build" aria-label="Your app">
      <Empty icon="window" title="Your app will show here" sub={asked ? `Builder has ${asked > 1 ? "two questions" : "one question"} first. Answer ${asked > 1 ? "them" : "it"} ${where}, or let Builder choose.` : `Describe it ${where}. The first version appears in this space, ready to try.`} />
    </section>
  );
}

/**
 * What went wrong with a request, in words a person can act on. The engine's own reasons for a reply it could not read name
 * documents and edits; the person can only ask again or say it another way. Anything else (a limit, a model that did not
 * answer) already comes as a sentence and is passed on.
 */
export function plainFailure(message: string): string {
  if (/html document|SEARCH\/REPLACE|did not match the app|matched more than one place|does not exist yet/i.test(message)) {
    return "The AI's answer could not be used. Trying again often works. Saying it another way helps too.";
  }
  return message;
}

/** The first version could not be made. `retry` sends the same ask again; `edit` puts its words back in the box. */
export function FailedStage({ message, retry, edit }: { message: string; retry: () => void; edit?: () => void }) {
  return (
    <section class="bd-build" aria-label="Your app">
      <div class="bd-build-card bd-failed" role="alert">
        <span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={20} /></span>
        <p class="bd-build-h">Builder couldn't make your app</p>
        <p class="muted">{plainFailure(message)}</p>
        <div class="bd-turn-foot">
          <Button kind="primary" onClick={retry}>Try again</Button>
          {edit && <Button onClick={edit}>Change what I asked</Button>}
        </div>
      </div>
    </section>
  );
}

/** The first version was cut off with something of it there: what happened, what is kept, and one press to go on. */
export function CutStage({ words, failed, goOn, startOver, edit }: { words: CutWords; failed?: boolean; goOn: () => void; startOver?: () => void; edit?: () => void }) {
  return (
    <section class="bd-build" aria-label="Your app">
      <div class="bd-build-card bd-failed" role={failed ? "alert" : "status"}>
        <span class={`bd-turn-mark${failed ? " warn" : ""}`} aria-hidden="true"><Icon name={failed ? "warn" : "info"} size={20} /></span>
        <p class="bd-build-h">{words.head}</p>
        <p class="muted">{words.body}</p>
        <div class="bd-turn-foot">
          <Button kind="primary" onClick={goOn}>Go on</Button>
          {startOver && <Button onClick={startOver}>Start over</Button>}
          {edit && <Button onClick={edit}>Change what I asked</Button>}
        </div>
      </div>
    </section>
  );
}

/**
 * The line over a live app while a change to it runs: the app stays usable, the line says what is happening. With `press`
 * (Labs, Steps made for each build) it is the compact press: the change's own steps, one at a time (Press.tsx).
 */
export function StageBusy({ step, watching, press, quiet }: { step?: BuildStep; watching?: boolean; press?: StepsRead; quiet?: boolean }) {
  if (press) return <PressPill read={press} step={step} {...(watching ? { watching } : {})} />;
  const words = changeWords(step);
  return (
    <p class="bd-stage-busy" role="status">
      <Spinner size={12} />
      <span>{words}. {quiet ? QUIET_LINE : watching ? "Builder marks each part it is changing below. Leave it keeps one as it is." : "The app below is the last version until the change is ready."}</span>
    </p>
  );
}
