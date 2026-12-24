// "If step 2 fails" under a step in the editor (Labs, `labsStepRetry`; the rules are in ../stepFail.ts). "Try again" is
// offered only for a step that is known to just read (`mayRetry`). One saved before the list knew better stays with the recipe, but shows
// as what a run would really do.
import { Select } from "@mini/kit";
import type { OnFail } from "../core";
import { type ListedAction, listedOf } from "../practice";
import { mayRetry } from "../stepFail";

const SAYS: Record<"stop" | OnFail, string> = {
  stop: "The run stops at this step.",
  retry: "Up to 2 more times, after 2 and then 10 seconds. If it still fails, the run stops.",
  carry: "The run goes on and ends as partly done. A later step that needs this one’s result is skipped.",
};

export function StepFail({ n, action, actions, value, onChange }: { n: number; action: string; actions: readonly ListedAction[]; value: OnFail | undefined; onChange: (v: OnFail | undefined) => void }) {
  const listed = listedOf(actions).get(action);
  const again = listed ? mayRetry(action, listed) : value === "retry";
  const now = value === "retry" && !again ? "stop" : value ?? "stop";
  const why = !again && listed && now === "stop" ? " Trying again is only for steps Mini has checked just read, because repeating a change could do it twice." : "";
  return (
    <Select<"stop" | OnFail> label={`If step ${n} fails`} value={now} hint={`${SAYS[now]}${why}`} onChange={(v) => onChange(v === "stop" ? undefined : v)}
      options={[{ value: "stop", label: "Stop" }, ...(again ? [{ value: "retry" as const, label: "Try again" }] : []), { value: "carry", label: "Carry on without it" }]} />
  );
}
