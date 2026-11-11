// A2 · Side panel: the current task's steps, what it was allowed for this task, and a compact composer to steer it.
import { Card, Empty, Icon, IconButton, Pill } from "@mini/kit";
import type { Controller } from "./controller";
import { MemorySheet } from "./MemorySheet";
import { Markdown } from "./markdown";
import { AskCard, Composer, NoModels, RequestCard, StatusPill, StepsBlock, openRequests, openRun, openView, useCtl } from "./parts";

export function Panel({ c }: { c: Controller }) {
  const s = useCtl(c);
  const runId = s.session.runId ?? s.conv?.lastRunId;
  const run = runId ? s.runs[runId] : undefined;
  const tools = run?.steps.filter((x) => x.kind === "tool") ?? [];
  const waiting = tools.find((x) => x.status === "waiting");
  const lastText = run?.segments.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("\n\n").trim();
  const noModels = s.modelsLoaded && !s.models.length;

  return (
    <div class="ag-main ag-panel" style={{ height: "100%" }}>
      <header class="ag-head">
        <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
        <span class="muted">/</span>
        <span class="title">Side panel</span>
        <span style={{ flex: 1 }} />
        {run && <IconButton icon="list" label="Open run inspector" onClick={() => openRun(c, run.id)} />}
        <IconButton icon="note" label="Memory" onClick={() => void c.openMemory()} active={s.memory.open} pressed={s.memory.open} />
        <IconButton icon="popout" label="Open chat" onClick={() => openView(c, { view: "main", slot: "full-page" })} />
        <IconButton icon="edit" label="New chat" onClick={() => c.newChat()} />
      </header>
      <div class="ag-scroll">
        <div class="ag-thread">
          {noModels && !run ? (
            <NoModels c={c} />
          ) : !run ? (
            <Empty icon="agent" title="Nothing running" sub="Ask the agent to do something. Its steps and what it may touch show here." />
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={run.prompt}>{run.prompt}</span>
                <StatusPill status={run.status} />
              </div>
              {tools.length > 0 && <StepsBlock steps={tools} run={run} c={c} compact />}
              {waiting && (waiting.virtual === "ask" ? <AskCard step={waiting} c={c} /> : <RequestCard step={waiting} c={c} />)}
              <Card style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                <div class="cap">Allowed for this task</div>
                {run.grantsUsed.length ? (
                  <div class="chips">{run.grantsUsed.map((a) => <Pill kind="ok">{a.replace(/\.v\d+$/, "")}</Pill>)}</div>
                ) : (
                  <div class="muted" style={{ fontSize: 12.5 }}>Nothing extra yet. {run.mode === "read" ? "Read mode: it can only read." : "Anything external or destructive asks you first."}</div>
                )}
                <button type="button" class="lnk" style={{ alignSelf: "flex-start" }} onClick={() => openRequests(c)}>Review requests</button>
              </Card>
              {lastText && (run.status !== "running" || !tools.length) && (
                <div class="msg-agent" style={{ fontSize: 13 }}><Markdown text={lastText} caret={run.status === "running"} /></div>
              )}
              {run.status === "error" && <div style={{ color: "var(--danger-ink)", fontSize: 12.5 }}>{run.error}</div>}
            </>
          )}
        </div>
      </div>
      <Composer key={s.conv?.id ?? "new"} c={c} s={s} compact placeholder={s.session.running ? (c.followUpDefault() === "steer" ? "Steer the agent" : "Ask a follow-up (queued)") : "Ask the agent"} />
      <MemorySheet c={c} s={s} />
    </div>
  );
}
