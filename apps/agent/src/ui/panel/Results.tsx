// What a finished run left behind, as compact cards under its activity line: the files it changed, the sources it
// cited and the sub-agents it used. Each is a button to where that is shown in full. A plain reply has none.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { agentsLaunchParams } from "../../core/launch";
import type { Run, Source } from "../../core/types";
import { AgentFaceStack } from "../agents/AgentFace";
import { familyCounts, familyLine, flatFamily } from "../agents/family";
import { useFamily } from "../agents/view";
import type { Controller, UiState } from "../controller";
import { openRun, openView } from "../parts";

/** How many names a card spells out before it counts the rest. */
export const RESULT_NAMES = 3;

/**
 * The files a run changed, once each, in the order it touched them: the paths of its steps that carry a diff, then the
 * files it recorded writing that no diff names (the same reading as the inspector's Files tab).
 */
export function changedFiles(run: Pick<Run, "steps" | "files">): string[] {
  const out = new Set<string>();
  for (const st of run.steps) if (st.diff?.path) out.add(st.diff.path);
  for (const f of run.files ?? []) {
    const name = f.path ?? f.title;
    if (name) out.add(name);
  }
  return [...out];
}

/** A path's last part, as a card names the file. */
export const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** The sites a run cited, once each, as a person reads them ("example.com"). */
export function sourceHosts(sources: readonly Source[]): string[] {
  const out = new Set<string>();
  for (const src of sources) {
    try {
      out.add(new URL(src.url).hostname.replace(/^www\./, ""));
    } catch {
      out.add(src.url);
    }
  }
  return [...out];
}

/** "a, b, c and 2 more": the first names and how many are left. */
export function someOf(names: readonly string[], max = RESULT_NAMES): string {
  const shown = names.slice(0, max).join(", ");
  const more = names.length - Math.min(names.length, max);
  return more > 0 ? `${shown} and ${more} more` : shown;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Whether a run has ended, so what it left can be summed up. */
export const runEnded = (run: Pick<Run, "status">): boolean => run.status !== "running" && run.status !== "waiting";

function Card({ kind, lead, title, sub, hint, tip, onOpen }: { kind: string; lead: ComponentChildren; title: string; sub: string; hint: string; tip?: string; onOpen: () => void }) {
  return (
    <button type="button" class="pn-card" data-result={kind} title={tip} onClick={onOpen}>
      <span class="pn-card-lead" aria-hidden="true">{lead}</span>
      <span class="pn-card-t num">{title}</span>
      <span class="pn-card-s">{sub}</span>
      <span class="visually-hidden">. {hint}</span>
      <Icon name="right" size={9} />
    </button>
  );
}

/**
 * The outcome of an ended run. Files and sources open the run inspector, where the diffs and links are; sub-agents
 * open the full Agent view, where the Agents list is. Sources are counted as the sites the card names (one site may
 * have been cited more than once), so the number and the list agree. Nothing is drawn for a run that left none of these,
 * nor for one still going: the strip above the composer is the live view of its sub-agents. The card reads the family
 * itself (`useFamily` asks once for the child runs this view lacks), so it does not lean on the strip being drawn.
 */
export function ResultCards({ c, s, run }: { c: Controller; s: UiState; run: Run }) {
  const { tree } = useFamily(c, s, run);
  if (!runEnded(run)) return null;
  const files = changedFiles(run);
  const hosts = sourceHosts(run.sources ?? []);
  const agents = flatFamily(tree);
  if (!files.length && !hosts.length && !agents.length) return null;
  const inspect = () => openRun(c, run.id);
  const full = () => openView(c, { view: "main", slot: "full-page", params: agentsLaunchParams(run.conversationId, run.id) });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named set of presses in the transcript, not a form's fieldset
    <div class="pn-results" role="group" aria-label="What this run left">
      {files.length > 0 && (
        <Card kind="files" lead={<Icon name="file" size={13} />} title={`${count(files.length, "file")} changed`} sub={someOf(files.map(fileName))} tip={files.join("\n")} hint="Open the run inspector" onOpen={inspect} />
      )}
      {hosts.length > 0 && (
        <Card kind="sources" lead={<Icon name="book" size={13} />} title={`${count(hosts.length, "site")} cited`} sub={someOf(hosts)} tip={hosts.join("\n")} hint="Open the run inspector" onOpen={inspect} />
      )}
      {agents.length > 0 && (
        <Card kind="agents" lead={<AgentFaceStack s={s} agents={agents} size="xs" />} title={`${count(agents.length, "sub-agent")} used`} sub={familyLine(familyCounts(tree))} hint="Open the full Agent view" onOpen={full} />
      )}
    </div>
  );
}
