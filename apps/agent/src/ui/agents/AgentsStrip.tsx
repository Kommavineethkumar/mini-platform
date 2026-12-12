// The strip above the composer: the sub-agents of the current run at a glance, and the way to the full list.
import { Icon } from "@mini/kit";
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { AgentFace, AgentFaceStack } from "./AgentFace";
import { agentGoing, agentStateWord, familyCounts, familyLine, flatFamily, sortFamily } from "./family";
import { AgentTime, useFamily } from "./view";

/** How many going sub-agents get a chip of their own before the rest are counted. */
const CHIPS = 4;

/**
 * Who is working for this run: the faces and the count, which open the Agents list, and a chip for each sub-agent
 * still going, which opens that one. A host with no inspector of its own (the side panel) gives `onOpen`, called with
 * no id for the list and with the sub-agent's id for a chip. Renders nothing when the run started no one.
 */
export function AgentsStrip({ c, s, run, onOpen }: { c: Controller; s: UiState; run: Run | undefined; onOpen?: ((focusId?: string) => void) | undefined }) {
  const { tree } = useFamily(c, s, run);
  if (!run || !tree.length) return null;
  const all = flatFamily(sortFamily(tree));
  const line = familyLine(familyCounts(tree));
  const going = all.filter(agentGoing);
  const open = (id?: string) => {
    if (onOpen) onOpen(id);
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
            {going.slice(0, CHIPS).map((n) => (
              // The label names the piece and its state only: the time beside it ticks, and a label that changed each second would be read out each second.
              <button key={n.id} type="button" class="ag-strip-chip" data-state={n.queued ? "queued" : n.state} title={n.task} aria-label={`${n.name}: ${agentStateWord(n).toLowerCase()}. Open it`} onClick={() => open(n.id)}>
                <AgentFace s={s} role={n.role} botId={n.botId} id={n.id} kind={n.kind} state={n.state} queued={n.queued} size="xs" />
                <span class="ag-strip-name">{n.name}</span>
                {n.state === "waiting" && <span class="ag-strip-state">{agentStateWord(n)}</span>}
                <AgentTime node={n} class="ag-strip-time" />
              </button>
            ))}
            {going.length > CHIPS && <span class="ag-strip-more num">+{going.length - CHIPS}</span>}
          </span>
        )}
      </div>
    </div>
  );
}
