// The Agents list: every sub-agent of a run as a tree, each one openable in place to read what it did.
import { Button, EmptyPanel, Icon, IconButton, LinkButton, Pill } from "@mini/kit";
import { useCallback, useContext, useEffect, useMemo, useRef } from "preact/hooks";
import type { Run } from "../../core/types";
import { kTokens, openRun } from "../common";
import type { Controller, UiState } from "../controller";
import { replyText } from "../copy";
import { Markdown } from "../markdown";
import { NumbersMasked, agentMasked, shownMasked } from "../numbersShown";
import { StepList } from "../parts";
import { AgentFace } from "./AgentFace";
import { HelperStory } from "./HelperStory";
import { agentGoing, agentStateWord, familyCounts, familyLine, flatFamily, roleName, rolePill, sortFamily, type AgentNode } from "./family";
import { helperStoryOn } from "./story";
import { AgentTime, AgentViewContext, agentElapsed, agentPath, useFamily } from "./view";
import { firstControl, useKeepFocusRef } from "../keyFocus";

const LOST = "The run that started it ended before it reported back.";
const STATE_KIND: Record<AgentNode["state"], "agent" | "ok" | "neutral" | "danger"> = { running: "agent", waiting: "agent", done: "ok", failed: "danger", stopped: "neutral", interrupted: "danger", lost: "danger" };
const KIND_WORD: Record<AgentNode["kind"], string> = { "sub-task": "Sub-agent", "hand-off": "Hand-off", helper: "Background helper" };

/** What a piece is, in a word: its role's name, "Bot" for a bot, or the kind of piece it is. */
const roleWord = (node: AgentNode): string => roleName(node.role) ?? (node.botId ? "Bot" : KIND_WORD[node.kind]);

/**
 * The row's second line: what it is doing now while going, why it failed, otherwise the task it was given. The model's
 * id is not a word a person reads: it is in the opened piece's technical details, not on every row.
 */
function rowLine(node: AgentNode): string {
  const said = node.state === "failed" || agentGoing(node) ? node.preview : undefined;
  return said ?? node.task;
}

interface RowProps { c: Controller; s: UiState; node: AgentNode; onOpen: (id: string) => void }

/**
 * One sub-agent: its face, name, state and time, then its model and task; Stop while it is going, and its trace. With
 * `waitSaid` the list's summary already says "1 waiting for you": a row that waits keeps its face's mark and its time,
 * and its word is read aloud only. Stop and the trace stand beside the state on hover or focus, in room kept for them.
 */
function AgentRow({ c, s, node: given, onOpen, waitSaid }: RowProps & { waitSaid?: boolean }) {
  // Where numbers are masked (`NumbersMasked`: the Inspector, where this list sits), its task and its line are too, as the
  // fan-out's child card under the same step shows them; the piece is unchanged. Its line while it works is read against
  // its own run, and a piece with no line yet reads the parallel step's line whole through the runs the view holds.
  const node = useContext(NumbersMasked) ? agentMasked(given, given.runId ? s.runs[given.runId] : undefined, s.runs) : given;
  const going = agentGoing(node);
  const runId = node.runId;
  const quietWait = !!waitSaid && node.state === "waiting" && !node.queued;
  return (
    <div class="ag-agent-row" data-state={node.state} data-queued={node.queued ? "" : undefined} data-going={going ? "" : undefined}>
      <button type="button" class="ag-agent-open" data-agent-id={node.id} title={node.task} onClick={() => onOpen(node.id)}>
        <AgentFace s={s} role={node.role} botId={node.botId} id={node.id} kind={node.kind} state={node.state} queued={node.queued} size="md" />
        <span class="ag-agent-text">
          <span class="ag-agent-l1">
            <span class="ag-agent-name">{node.name}</span>
            <span class="ag-agent-end">
              <span class={quietWait ? "ag-agent-state visually-hidden" : "ag-agent-state"}>{agentStateWord(node)}</span>
              <AgentTime node={node} class="ag-agent-time" />
            </span>
          </span>
          <span class="ag-agent-l2">{rowLine(node)}</span>
        </span>
      </button>
      {runId && (
        <span class="ag-agent-acts">
          {going && <IconButton icon="stop" size={14} label={`Stop ${node.name}`} onClick={() => void c.requestStop(runId)} />}
          <IconButton icon="history" size={14} label={`See steps of ${node.name}`} onClick={() => openRun(c, runId)} />
        </span>
      )}
    </div>
  );
}

/** Rows as a tree: what a sub-agent started sits under it, indented, on a line down from it. */
function AgentTree({ nodes, label, ...row }: Omit<RowProps, "node"> & { nodes: readonly AgentNode[]; label?: string; waitSaid?: boolean }) {
  return (
    <ul class="ag-agents-list" aria-label={label}>
      {nodes.map((n) => (
        <li key={n.id}>
          <AgentRow {...row} node={n} />
          {n.children.length > 0 && <AgentTree {...row} nodes={n.children} />}
        </li>
      ))}
    </ul>
  );
}

/** One sub-agent opened in place: who it is and how it went, the steps it took, what it reported, and whom it started. */
function AgentDetail({ c, s, node: given, above, onOpen, onBack, stepsUnavailable, onRetrySteps }: RowProps & {
  above: AgentNode[]; onBack: () => void; stepsUnavailable: boolean; onRetrySteps: () => void;
}) {
  // Where numbers are masked (the Inspector), its task, its failed reason and its report are too, as its steps below already
  // are (round two hundred and forty-two); the piece, its run and its reply are unchanged.
  const masked = useContext(NumbersMasked);
  const node = masked ? agentMasked(given, given.runId ? s.runs[given.runId] : undefined, s.runs) : given;
  const own = node.runId ? s.runs[node.runId] : undefined;
  const tools = useMemo(() => (own?.steps ?? []).filter((x) => x.kind === "tool"), [own]);
  const going = agentGoing(node);
  const timed = agentElapsed(node, node.startedAt) !== undefined;
  // The trace is drawn again only when what it shows changes: this run, or a run one of its steps started (a step's
  // card reads that run). A press inside it reaches the newest `onOpen` through the ref.
  const stepsHead = useRef<HTMLDivElement>(null);
  const openNow = useRef(onOpen);
  openNow.current = onOpen;
  const viewHere = useCallback((_runId: string, id: string) => openNow.current(id), []);
  const started = tools.flatMap((x) => [x.subRunId, ...(x.children ?? []).map((k) => k.subRunId)]).map((id) => (id ? s.runs[id] : undefined));
  const trace = useMemo(
    () => (tools.length ? <AgentViewContext.Provider value={viewHere}><div class="steps ag-agent-steps"><StepList steps={tools} run={own} c={c} trace /></div></AgentViewContext.Provider> : null),
    [tools, c, s.convs, ...started],
  );
  const reply = own ? (masked ? shownMasked(replyText(own)) : replyText(own)) : "";
  const report = reply || (going || node.state === "failed" ? "" : node.preview ?? "");
  const runId = node.runId;
  const role = rolePill(node.name, roleWord(node));
  // The state is the pill beside the name, with its time right after it ("Waiting for you 5s"; the time's tooltip names
  // it: "Waiting for 5s"), not a fact as well. A queued piece has no time (its pill says Queued).
  // How many steps it took is said once, by the Steps heading ("Steps · 2", or "It took no steps.").
  // Tokens and the model's id are not the words a person reads first: they wait in a closed "Technical details".
  const tech: [string, string][] = [];
  if (node.tokens) tech.push(["Tokens", kTokens(node.tokens)]);
  if (node.model) tech.push(["Model", node.model]);
  return (
    <section class="ag-agent-detail" aria-label={`Sub-agent: ${node.name}`} data-state={node.state} data-queued={node.queued ? "" : undefined} data-going={going ? "" : undefined}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onBack(); } }}>
      <div class="ag-agent-back"><Button size="sm" kind="ghost" icon="left" onClick={onBack}>Back to all agents</Button></div>
      {above.length > 0 && (
        <nav class="ag-agent-crumbs" aria-label="Started by">
          {above.map((a) => (
            <span key={a.id} class="ag-agent-crumb">
              <LinkButton onClick={() => onOpen(a.id)}>{a.name}</LinkButton>
              <Icon name="right" size={12} />
            </span>
          ))}
          <span aria-current="page">{node.name}</span>
        </nav>
      )}
      <div class="ag-agent-who">
        <AgentFace s={s} role={node.role} botId={node.botId} id={node.id} kind={node.kind} state={node.state} queued={node.queued} size="lg" />
        <span class="ag-agent-text">
          <b class="ag-agent-name">{node.name}</b>
          <span class="ag-agent-pills">
            {role && <Pill kind="neutral">{role}</Pill>}
            <Pill kind={STATE_KIND[node.state]} dot={going}>{agentStateWord(node)}</Pill>
            {timed && <AgentTime node={node} class="ag-agent-time" />}
          </span>
        </span>
      </div>
      <div class="ag-agent-task">{node.task}</div>
      {node.state === "lost" && <div class="ag-agent-note">{LOST}</div>}
      {node.state === "failed" && node.preview && <div class="ag-agent-note" data-tone="danger">{node.preview}</div>}
      {tech.length > 0 && (
        <details class="ag-fold ag-agent-tech">
          <summary>Technical details</summary>
          <dl class="ag-agent-facts">
            {tech.map(([k, v]) => <div key={k}><dt>{k}</dt><dd class="num">{v}</dd></div>)}
          </dl>
        </details>
      )}
      {runId && (
        <div class="ag-agent-detail-acts" data-lead={going ? "stop" : "trace"}>
          {going && <Button size="sm" icon="stop" onClick={() => void c.requestStop(runId)}>Stop</Button>}
          <Button size="sm" kind="ghost" icon="history" label={`See steps of ${node.name}`} onClick={() => openRun(c, runId)}>See steps</Button>
        </div>
      )}
      <section class="ag-agent-sec" aria-label="Steps">
        <div ref={stepsHead} class="cap" tabIndex={-1}>Steps{tools.length ? ` · ${tools.length}` : ""}</div>
        {trace ?? (!own && stepsUnavailable
          ? <div class="ag-agent-none">
            <span role="status">Couldn’t read this sub-agent’s steps.</span>{" "}
            <Button size="sm" kind="ghost" onClick={(event) => {
              const heading = stepsHead.current;
              if (heading && heading.ownerDocument.activeElement === event.currentTarget) heading.focus({ preventScroll: true });
              onRetrySteps();
            }}>Retry steps</Button>
          </div>
          : <div class="ag-agent-none">{!runId ? "Its steps were not recorded." : !own ? "Loading its steps…" : going ? "No steps yet." : "It took no steps."}</div>)}
      </section>
      {report && (
        <section class="ag-agent-sec" aria-label="Report">
          <div class="cap">{going ? "So far" : "Report"}</div>
          <div class="msg-agent ag-agent-reply"><Markdown text={report} /></div>
        </section>
      )}
      {node.children.length > 0 && (
        <section class="ag-agent-sec" aria-label="Sub-agents it started">
          <div class="cap">Started · {node.children.length}</div>
          <AgentTree c={c} s={s} nodes={node.children} onOpen={onOpen} />
        </section>
      )}
    </section>
  );
}

/**
 * The Agents tab: the run's sub-agents as a tree, going ones first. Choosing one opens it in place; Back or Escape
 * returns to the list with focus on the row that was opened. What is open is `agentFocus`, so a chip above the
 * composer or a card's View lands on the same piece.
 */
export function AgentsPanel({ c, s, run }: { c: Controller; s: UiState; run: Run | undefined }) {
  const { tree, stepsUnavailable, retrySteps } = useFamily(c, s, run);
  const sorted = sortFamily(tree);
  const focus = run && s.agentFocus?.runId === run.id ? s.agentFocus.id : undefined;
  const path = focus ? agentPath(sorted, focus) : undefined;
  const opened = path?.at(-1);
  const openId = opened?.id;
  const box = useRef<HTMLDivElement | null>(null);
  // Stop goes once the sub-agent has stopped: the keyboard stays on its row, or on what the opened one still offers.
  const keep = useKeepFocusRef<HTMLDivElement>(({ gone, row }) => (!/^Stop\b/.test(gone.getAttribute("aria-label") ?? gone.textContent?.trim() ?? "") ? null
    : firstControl([row, box.current?.querySelector(".ag-agent-detail-acts")])), { rows: ".ag-agent-row" });
  const attach = useCallback((el: HTMLDivElement | null) => { box.current = el; keep(el); }, [keep]);
  const runId = run?.id;
  const last = useRef<{ c: Controller; runId: string; id: string }>();
  useEffect(() => {
    const panel = box.current;
    if (openId && runId) {
      last.current = { c, runId, id: openId };
      // The arrows that turn to the next helper stay under the keyboard as the helper changes (Labs: HelperStory).
      const at = panel?.ownerDocument.activeElement;
      if (at && panel?.contains(at) && at.closest("[data-keep]")) return;
      panel?.querySelector<HTMLElement>(".ag-agent-back button")?.focus();
    } else {
      const previous = last.current;
      last.current = undefined;
      if (!panel || !previous || previous.c !== c || previous.runId !== runId) return;
      const doc = panel.ownerDocument;
      // Only return focus left behind by the closing detail, never from newer work or to a reused row in another run.
      if (!doc.hasFocus() || (doc.activeElement && doc.activeElement !== doc.body)) return;
      [...panel.querySelectorAll<HTMLElement>("[data-agent-id]")].find((el) => el.dataset.agentId === previous.id)?.focus({ preventScroll: true });
    }
  }, [c, openId, runId]);
  if (!run) return <EmptyPanel size="compact" icon="users" title="No run yet." body="Send a message. The sub-agents its run starts are listed here." />;
  const open = (id?: string) => c.set({ agentFocus: { runId: run.id, ...(id ? { id } : {}) } });
  if (!sorted.length) return <EmptyPanel size="compact" icon="users" title="This run started no sub-agents." body="When a run hands part of its work to a sub-agent, a bot or a background helper, each one is listed here." />;
  const counts = familyCounts(sorted);
  // A list with a bot in it is not all sub-agents: its heading is the tab's own word, true of both.
  const everyone = flatFamily(sorted);
  const heading = everyone.some((n) => !!n.botId) ? "Agents" : "Sub-agents";
  // Room kept at each row's end for its actions (Stop and the trace while going, the trace after), so they come in
  // beside the state and the time on hover or focus and nothing moves: the most any row of this list shows.
  const acts = everyone.some((n) => !!n.runId && agentGoing(n)) ? "2" : everyone.some((n) => !!n.runId) ? "1" : undefined;
  if (opened && path && helperStoryOn(c.mini?.settings)) {
    return (
      <div class="ag-agents" ref={attach}>
        <HelperStory c={c} s={s} node={opened} above={path.slice(0, -1)} order={everyone} conversationId={run.conversationId} onOpen={open} onBack={() => open()}
          stepsUnavailable={!!opened.runId && stepsUnavailable(opened.runId)} onRetrySteps={() => { if (opened.runId) retrySteps(opened.runId); }}>
          {opened.children.length > 0 && (
            <section class="ag-agent-sec" aria-label="Sub-agents it started">
              <div class="cap">Started · {opened.children.length}</div>
              <AgentTree c={c} s={s} nodes={opened.children} onOpen={open} />
            </section>
          )}
        </HelperStory>
      </div>
    );
  }
  return (
    <div class="ag-agents" ref={attach} data-acts={acts}>
      {path && opened
        ? <AgentDetail c={c} s={s} node={opened} above={path.slice(0, -1)} onOpen={open} onBack={() => open()}
            stepsUnavailable={!!opened.runId && stepsUnavailable(opened.runId)} onRetrySteps={() => { if (opened.runId) retrySteps(opened.runId); }} />
        : (
          <>
            <div class="ag-agents-head">
              <span class="cap">{heading}</span>
              <span class="ag-agents-sum num" role="status">{familyLine(counts)}</span>
            </div>
            <AgentTree c={c} s={s} nodes={sorted} onOpen={open} label={`${heading} of this run`} waitSaid={counts.waiting > 0} />
          </>
        )}
    </div>
  );
}
