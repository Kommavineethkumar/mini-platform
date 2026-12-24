// How a run of saved tests went, in one line under the answer, with a way to see it whole in Tests (core/testRuns.ts).
import { Icon, LinkButton } from "@mini/kit";
import { numbersMasked } from "../core/stain-number";
import { TESTS_APP, testRuns } from "../core/testRuns";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";

export function TestRuns({ run, c }: { run: Pick<Run, "steps">; c: Controller }) {
  return <>{testRuns(run).map((t) => (
    <p key={t.id} class="ag-tests">
      <Icon name={t.ok ? "check" : "warn"} size={14} color={t.ok ? "var(--ok-ink)" : "var(--danger-ink)"} />
      <span>{numbersMasked(t.says)}</span>
      <LinkButton onClick={() => openView(c, { app: TESTS_APP, view: "main", params: { collection: t.collection } })}>Open in Tests</LinkButton>
    </p>
  ))}</>;
}
