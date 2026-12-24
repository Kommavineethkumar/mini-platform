// The strip above the composer: the sub-agents of the current run at a glance, and the way to the full list.
import { Icon } from "@mini/kit";
import { useMemo } from "preact/hooks";
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { shownMasked } from "../numbersShown";
import { AgentFace, AgentFaceStack } from "./AgentFace";
import { agentDoes, agentGoing, agentStateWord, familyCounts, familyLine, flatFamily, sortFamily, type AgentNode } from "./family";
import { planChoice } from "./planChoice";
import { helperStoryOn, planIn, storyOf } from "./story";
import { AgentTime, useFamily } from "./view";

/** How many going sub-agents get a chip of their own before the rest are counted. */
const CHIPS = 4;
/** The same with the lab "A helper's work, told in order": finished ones keep their chip, as it is the way back into their work. */
const STORY_CHIPS = 6;

/** Whether the strip shows chips for this many going pieces; the face stack is drawn only when it does not. */
export const stripChipsShown = (going: number): boolean => going > 0;

/** How a finished helper's chip ends (lab only): the steps it suggests, how it went wrong, or nothing more than its name. */
function ChipEnd({ s, node, conversationId }: { s: UiState; node: AgentNode; conversationId: string }) {
  const own = node.runId ? s.runs[node.runId] : undefined;
  const plan = useMemo(() => (own && node.state === "done" ? planIn(storyOf(own).answer, node.role) : undefined), [own, node.state, node.role]);
  if (plan && !planChoice(s, conversationId, node, plan)) return <span class="ag-strip-state">{plan.steps.length} steps to look at</span>;
  return node.state === "done" ? <Icon name="check" size={12} /> : <span class="ag-strip-state">{agentStateWord(node)}</span>;
}

/**
 * Who is working for this run: the count (and the faces, once no chip shows them), which open the Agents list, and a chip for each sub-agent
 * still going, which opens that one. A host with no inspector of its own (the side panel) gives `onOpen`, called with
 * no id for the list and with the sub-agent's id for a chip. Renders nothing when the run started no one.
 */
export function AgentsStrip({ c, s, run, onOpen }: { c: Controller; s: UiState; run: Run | undefined; onOpen?: ((focusId?: string) => void) | undefined }) {
  const { tree } = useFamily(c, s, run);
  if (!run || !tree.length) return null;
  const all = flatFamily(sortFamily(tree));
  const counts = familyCounts(tree);
  const line = familyLine(counts);
  const going = all.filter(agentGoing);
  // The faces stand for the family only where no chip shows them: with a going piece its chip carries its face, and a
  // stack beside it repeated the same face ("one working" drew one sub-agent twice). The count and the chevron stay.
  const story = helperStoryOn(c.mini?.settings);
  const chips = story ? all : going;
  const most = story ? STORY_CHIPS : CHIPS;
  const stacked = !stripChipsShown(chips.length);
  /** The piece open beside the chat now, so its chip reads as the one being looked at. */
  const looking = story && !onOpen && s.inspectorOpen && s.inspectorTab === "agents" && s.agentFocus?.runId === run.id ? s.agentFocus.id : undefined;
  const open = (id?: string) => {
    if (onOpen) onOpen(id);
    else if (typeof c.openAgents === "function") c.openAgents({ runId: run.id, ...(id ? { id } : {}) });
    else c.toggleInspector(true, "agents");
  };
  return (
    <div class="ag-strip-wrap">
      {/* biome-ignore lint/a11y/useSemanticElements: a named row of presses beside the composer, not a form; a fieldset brings a form's box and disabled semantics */}
      <div class="ag-strip" role="group" aria-label="Helpers of this run" data-going={going.length ? "" : undefined}>
        <button type="button" class="ag-strip-open" aria-label={`Helpers: ${line}. Show all agents`} onClick={() => open()}>
          {stacked && <AgentFaceStack s={s} agents={all} />}
          {counts.waiting > 0 && <span class="ag-attn-dot" data-attn="" aria-hidden="true" />}
          <span class="ag-strip-line num">{line}</span>
          <Icon name="right" size={12} />
        </button>
        {chips.length > 0 && (
          <span class="ag-strip-chips">
            {chips.slice(0, most).map((n) => (
              // The label names the piece and its state only: the time beside it ticks, and a label that changed each second would be read out each second.
              // Its title shows the task with a card or routing number masked, as the thread beside it does (round two hundred and forty-two).
              <button key={n.id} type="button" class="ag-strip-chip" data-state={n.queued ? "queued" : n.state} data-looking={looking === n.id ? "" : undefined} aria-current={looking === n.id ? "true" : undefined} title={shownMasked(n.task)} aria-label={`${shownMasked(agentDoes(n))}: ${agentStateWord(n).toLowerCase()}. Open it`} onClick={() => open(n.id)}>
                <AgentFace s={s} role={n.role} botId={n.botId} id={n.id} kind={n.kind} state={n.state} queued={n.queued} size="xs" />
                <span class="ag-strip-name">{shownMasked(agentDoes(n))}</span>
                {/* "Waiting for you" is the summary's words already ("1 waiting for you"): the chip leaves them to it and shows the face, its badge, the name and the time. */}
                {n.state === "waiting" && (n.queued || !counts.waiting) && <span class="ag-strip-state">{agentStateWord(n)}</span>}
                {story && !agentGoing(n) ? <ChipEnd s={s} node={n} conversationId={run.conversationId} /> : <AgentTime node={n} class="ag-strip-time" />}
              </button>
            ))}
            {chips.length > most && <span class="ag-strip-more num">+{chips.length - most}</span>}
          </span>
        )}
      </div>
    </div>
  );
}
