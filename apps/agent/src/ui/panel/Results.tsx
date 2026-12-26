// What a finished run left behind: compact cards under its activity line for the files it changed and the sources it
// cited, and one quiet line for the sub-agents it used. Each is a button to where that is shown in full. A plain reply
// has none.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { agentsLaunchParams } from "../../core/launch";
import { PROJECT_ROLE } from "../../core/project-ask";
import { shownSources, sourceName } from "../../core/sources";
import type { Run, Source } from "../../core/types";
import { AgentFaceStack } from "../agents/AgentFace";
import { type AgentNode, familyCounts, familyLine, flatFamily } from "../agents/family";
import { useFamily } from "../agents/view";
import type { Controller, UiState } from "../controller";
import { MadeChips, useMade, useMadeInList } from "../MadeRow";
import { openRun, openView } from "../parts";

/** How many names a card spells out before it counts the rest. */
export const RESULT_NAMES = 3;

/**
 * A step keeps its proposed diff even if the write never happened or its outcome is not known. `opened`: ids of things that have a
 * chip of their own (MadeRow.tsx), so a note is not counted as a changed file as well.
 */
export function changedFiles(run: Pick<Run, "steps" | "files" | "dryRun">, opened: ReadonlySet<string> = new Set()): string[] {
  if (run.dryRun) return [];
  const out = new Set<string>();
  const unconfirmed = new Set<string>();
  for (const step of run.steps) {
    const path = step.diff?.path;
    if (!path || opened.has(path.replace(/^notes\//, ""))) continue;
    if (step.status === "ok" && !step.simulated && !step.blocked && !step.unsettled && step.check?.state !== "nothing") out.add(path);
    else unconfirmed.add(path);
  }
  for (const file of run.files ?? []) {
    // A path-only record can accompany the same unconfirmed step; it does not add evidence that the write took effect.
    if (file.path && unconfirmed.has(file.path)) continue;
    if (!file.path && file.id && opened.has(file.id)) continue;
    const name = file.path ?? file.title;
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
    if (!src.url) continue;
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
      <Icon name="right" size={12} />
    </button>
  );
}

/**
 * The outcome of an ended run: its files and sources, which open the run inspector, where the diffs and links are.
 * Sources are counted as the sites the card names (one site may have been cited more than once), so the number and the
 * list agree. What it made in an app is a row of chips over them, each opening that thing. Nothing is drawn for a run that
 * left none of these, nor for one still going. Its sub-agents are not a card: they are one quiet line in the reply (`AgentsUsed`).
 */
export function ResultCards({ c, run }: { c: Controller; run: Run }) {
  const all = useMade(c, run, runEnded(run)), inList = useMadeInList(c, run);
  if (!runEnded(run)) return null;
  const files = changedFiles(run, new Set(all.filter((t) => !t.key.startsWith("file:")).map((t) => t.ref)));
  // A file the card below names is not a chip as well, nor is what a list of changes has on a line of its own.
  const made = all.filter((t) => !files.includes(t.ref) && !inList.has(t.key));
  // What was read, not every link that came past: the same list the answer's chips start with.
  const read = shownSources(run).read;
  const docs = read.filter((s) => s.ref).map(sourceName);
  const hosts = [...sourceHosts(read), ...docs];
  if (!files.length && (!hosts.length || run.askedIn) && !made.length) return null;
  const inspect = () => openRun(c, run.id);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named set of presses in the transcript, not a form's fieldset
    <div class="pn-results" role="group" aria-label="What this run left">
      <MadeChips things={made} c={c} />
      {files.length > 0 && (
        <Card kind="files" lead={<Icon name="file" size={14} />} title={`${count(files.length, "file")} changed`} sub={someOf(files.map(fileName))} tip={files.join("\n")} hint="See the steps" onOpen={inspect} />
      )}
      {/* An answer about sources a person gathered names each of them under it, as something to open (PutBack.tsx). */}
      {hosts.length > 0 && !run.askedIn && (
        <Card kind="sources" lead={<Icon name="book" size={14} />} title={`${count(hosts.length, docs.length ? "source" : "site")} cited`} sub={someOf(hosts)} tip={hosts.join("\n")} hint="See the steps" onOpen={inspect} />
      )}
    </div>
  );
}

/** "1 sub-agent · 1 done": how many helped and how they stand, in the words of the Agents list (`familyLine`). */
export function agentsUsedLine(n: number, counts: string): string {
  const head = count(n, "helper");
  return counts ? `${head} · ${counts}` : head;
}

/** "Asked Budget" when all that helped were other projects answering (labs.projects) and all are done; else undefined. */
export function askedProjectsLine(agents: readonly Pick<AgentNode, "role" | "state">[]): string | undefined {
  if (!agents.every((a) => a.role?.startsWith(PROJECT_ROLE) && a.state === "done")) return undefined;
  const names = [...new Set(agents.map((a) => a.role?.slice(PROJECT_ROLE.length) ?? ""))];
  return names.length > 1 ? `Asked ${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `Asked ${names[0]}`;
}

/**
 * The sub-agents an ended run used, as one muted line like the activity line over it: no box, its faces, the count and
 * how they stand, and a chevron. It opens the full Agent view, where the Agents list is. It reads the family itself
 * (`useFamily` asks once for the child runs this view lacks), so it does not lean on the strip being drawn. Nothing is
 * drawn while the run is going (the strip above the composer is the live view). It stays when the run's steps are opened:
 * that list leaves the steps that started sub-agents out (`Activity`'s `omit`), so this line is where they are read.
 */
export function AgentsUsed({ c, s, run }: { c: Controller; s: UiState; run: Run }) {
  const { tree } = useFamily(c, s, run);
  if (!runEnded(run)) return null;
  const agents = flatFamily(tree);
  if (!agents.length) return null;
  const text = askedProjectsLine(agents) ?? agentsUsedLine(agents.length, familyLine(familyCounts(tree)));
  const full = () => openView(c, { view: "main", slot: "full-page", params: agentsLaunchParams(run.conversationId, run.id) });
  return (
    <button type="button" class="pn-agents" onClick={full}>
      <span class="pn-agents-lead" aria-hidden="true"><AgentFaceStack s={s} agents={agents} size="xs" /></span>
      <span class="pn-agents-t">{text}</span>
      <span class="visually-hidden">. Open the full Agent view</span>
      <Icon name="right" size={12} color="var(--faint)" />
    </button>
  );
}
