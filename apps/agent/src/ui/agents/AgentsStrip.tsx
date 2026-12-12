// The strip above the composer: the sub-agents of the current run at a glance, and the way to the full list.
import { Icon } from "@mini/kit";
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { AgentFace, AgentFaceStack } from "./AgentFace";
import { AGENT_STATE_WORD, agentGoing, familyCounts, familyLine, flatFamily, sortFamily } from "./family";
import { agentElapsed, useFamily } from "./view";

/** How many going sub-agents get a chip of their own before the rest are counted. */
const CHIPS = 4;

/**
 * Who is working for this run: the faces and the count, which open the Agents list, and a chip for each sub-agent
 * still going, which opens that one. Renders nothing when the run started no one.
 */
export function AgentsStrip({ c, s, run, onOpen }: { c: Controller; s: UiState; run: Run | undefined; onOpen?: (() => void) | undefined }) {
  const { tree, now } = useFamily(c, s, run);
  if (!run || !tree.length) return null;
  const all = flatFamily(sortFamily(tree));
  const line = familyLine(familyCounts(tree));
  const going = all.filter(agentGoing);
  const open = (id?: string) => {
    if (onOpen) onOpen();
    else if (typeof c.openAgents === "function") c.openAgents({ runId: run.id, ...(id ? { id } : {}) });
    else c.toggleInspector(true, "agents");
  };
  return (
    <div class="ag-strip-wrap">
      {/* biome-ignore lint/a11y/useSemanticElements: a named row of presses beside the composer, not a form; a fieldset brings a form's box and disabled semantics */}
      <div class="ag-strip" role="group" aria-label="Sub-agents of this run" data-going={going.length ? "" : undefined}>
        <button type="button" class="ag-strip-open" aria-label={`Sub-agents: ${line}. Show all agents`} onClick={() => open()}>
          <AgentFaceStack s={s} agents={all} />
          <span class="ag-strip-line num">{line}</span>
          <Icon name="right" size={10} />
        </button>
        {going.length > 0 && (
          <span class="ag-strip-chips">
            {going.slice(0, CHIPS).map((n) => {
              const time = agentElapsed(n, now);
              return (
                <button key={n.id} type="button" class="ag-strip-chip" title={n.task} aria-label={`${n.name}: ${AGENT_STATE_WORD[n.state].toLowerCase()}${time ? `, ${time}` : ""}. Open it`} onClick={() => open(n.id)}>
                  <AgentFace s={s} role={n.role} botId={n.botId} id={n.id} kind={n.kind} state={n.state} size="xs" />
                  <span class="ag-strip-name">{n.name}</span>
                  {time && <span class="ag-strip-time num">{time}</span>}
                </button>
              );
            })}
            {going.length > CHIPS && <span class="ag-strip-more num">+{going.length - CHIPS}</span>}
          </span>
        )}
      </div>
    </div>
  );
}
