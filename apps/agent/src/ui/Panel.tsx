// A2 · Side panel: the current task's steps, what it was allowed for this task, and a compact composer to steer it. Its
// header switches between your bots and recent chats without opening the full Agent.
import { Card, Empty, EmptyPanel, Icon, IconButton, LinkButton, Pill } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConversationSummary } from "../core/types";
import { reviewRequest } from "./askBridge";
import { BotFace } from "./BotFace";
import { CommandPalette } from "./CommandPalette";
import { CustomsCarryingLine } from "./CustomsCarrying";
import { IMODE_INFO } from "./Composer";
import type { Controller, UiState } from "./controller";
import { lazyModule } from "./lazy";
import { Markdown } from "./markdown";

const LazyMemorySheet = lazyModule(() => import("./MemorySheet").then((m) => m.MemorySheet));
import { inShell } from "./common";
import { SurfaceCard } from "./SurfaceCard";
import { AgentBarDryRun } from "./BarDryRun";
import { AskCard, Composer, NoModels, RequestCard, StatusPill, StepsBlock, openRun, openView, useCtl } from "./parts";

const recent = (a: ConversationSummary, b: ConversationSummary) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt;

/** The header's switcher: the open chat or bot, and a menu of your bots (pinned first) and recent chats. */
export function PanelSwitcher({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cur = s.conv;
  const active = s.convs.filter((x) => !x.archived);
  const bots = active.filter((x) => x.bot).sort(recent).slice(0, 6);
  const chats = active.filter((x) => !x.bot).sort(recent).slice(0, 8);
  const imode = s.interactionMode ?? "act";
  useEffect(() => {
    if (!open) return;
    const el = menu.current;
    (el?.querySelector<HTMLButtonElement>('[aria-checked="true"], button') ?? null)?.focus();
    const items = () => [...(el?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      } else if (e.key === "Tab") {
        // A menu is one stop: Tab leaves it.
        setOpen(false);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
        const list = items();
        if (!list.length) return;
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const n = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
        list[n]?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  const pick = (id: string) => {
    setOpen(false);
    if (id !== cur?.id) void c.open(id);
  };
  const row = (x: ConversationSummary) => (
    <button key={x.id} type="button" role="menuitemradio" aria-checked={cur?.id === x.id} class="mrow" onClick={() => pick(x.id)}>
      <span class="l">
        {x.bot ? <BotFace s={s} bot={x} /> : <Icon name={x.pinned ? "pin" : "agent"} size={12} color={x.pinned ? "var(--muted)" : "var(--agent)"} />}
        <span class="t">{x.title}</span>
        {x.bot && x.pinned && <Icon name="pin" size={11} color="var(--muted)" />}
        {x.unread && cur?.id !== x.id && <span class="ubadge" role="img" aria-label="Unread" />}
      </span>
      {x.bot && x.botRole && <span class="s">{x.botRole}</span>}
    </button>
  );
  return (
    <span class="ag-switch">
      <button ref={trigger} type="button" class="ag-switch-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Switch chat or bot (now ${cur?.bot ? "bot " : ""}${cur?.title ?? "a new chat"})`} onClick={() => setOpen(!open)}>
        {cur?.bot ? <BotFace s={s} bot={cur} /> : <Icon name="agent" size={13} color="var(--agent)" />}
        <span class="t">{cur?.title ?? "New chat"}</span>
        <Icon name="down" size={11} />
      </button>
      {imode !== "act" && <Pill kind="agent" icon={IMODE_INFO[imode].icon}>{IMODE_INFO[imode].label}</Pill>}
      {open && (
        <>
          <div class="ag-switch-scrim" onClick={() => setOpen(false)} />
          <div ref={menu} role="menu" aria-label="Chats and bots" class="ag-switch-menu">
            <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); c.newChat(); }}><span class="l"><Icon name="plus" size={13} />New chat</span></button>
            {bots.length > 0 && <div class="menu-head">Bots</div>}
            {bots.map(row)}
            {chats.length > 0 && <div class="menu-head">Recent chats</div>}
            {chats.map(row)}
            {!bots.length && !chats.length && <EmptyPanel size="inline" icon={null} title="No chats yet." />}
            <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); openView(c, { view: "main", slot: "full-page", params: cur ? { conversationId: cur.id } : undefined }); }}><span class="l"><Icon name="popout" size={13} />Open in full view</span><span class="s">All chats, branches, the inspector and Bot Studio</span></button>
          </div>
        </>
      )}
    </span>
  );
}

export function Panel({ c }: { c: Controller }) {
  const s = useCtl(c);
  const runId = s.session.runId ?? s.conv?.lastRunId;
  const run = runId ? s.runs[runId] : undefined;
  const tools = run?.steps.filter((x) => x.kind === "tool") ?? [];
  const waiting = tools.find((x) => x.status === "waiting");
  const lastText = run?.segments.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("\n\n").trim();
  const noModels = s.modelsLoaded && !s.models.length;
  // The shell's panel header already names the app: hosted, the switcher alone says which chat or bot this is.
  const [hosted] = useState(inShell);
  const title = s.conv?.title || "Agent";
  useEffect(() => {
    if (!s.ready) return;
    try {
      c.mini.ui.setTitle(title, "Agent");
    } catch {
      // outside the shell
    }
  }, [s.ready, title]);

  return (
    <div class="ag-main ag-panel" style={{ height: "100%" }}>
      <header class={`ag-head${hosted ? " hosted" : ""}`} data-mini-region="header" data-mini-region-label="Header">
        {!hosted && (
          <>
            <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
            <span class="muted crumb-sep">/</span>
          </>
        )}
        <PanelSwitcher c={c} s={s} />
        <span style={{ flex: 1 }} />
        {run && <IconButton icon="history" label="Open run inspector" onClick={() => openRun(c, run.id)} />}
        <IconButton icon="note" label="Memory" onClick={() => void c.openMemory()} active={s.memory.open} pressed={s.memory.open} />
        <IconButton icon="popout" label="Open chat" onClick={() => openView(c, { view: "main", slot: "full-page", ...(s.conv ? { params: { conversationId: s.conv.id } } : {}) })} />
        <IconButton icon="edit" label="New chat" onClick={() => c.newChat()} />
      </header>
      <div class="ag-scroll" data-mini-region="thread" data-mini-region-label="Conversation">
        <div class="ag-thread">
          {noModels && !run ? (
            <NoModels c={c} />
          ) : !run ? (
            <Empty icon="agent" title={s.conv?.bot ? `${s.conv.title} is idle` : "Nothing running"} sub={s.conv?.bot ? "Ask it something, or switch to another bot or chat above." : "Ask the agent to do something. Its steps and what it may touch show here."} />
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={run.prompt}>{run.prompt}</span>
                <StatusPill status={run.status} />
              </div>
              {tools.length > 0 && <StepsBlock steps={tools} run={run} c={c} compact />}
              {tools.map((st) => (st.surface ? <SurfaceCard key={st.id} step={st} run={run} c={c} /> : null))}
              {waiting && (waiting.virtual === "ask" ? <AskCard key={waiting.id} step={waiting} c={c} /> : <RequestCard key={waiting.id} step={waiting} c={c} />)}
              <Card style={{ padding: "var(--sp-3)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
                <div class="cap">Allowed for this task</div>
                {run.grantsUsed.length ? (
                  <div class="chips">{run.grantsUsed.map((a) => <Pill kind="ok">{a.replace(/\.v\d+$/, "")}</Pill>)}</div>
                ) : (
                  <div class="muted" style={{ fontSize: 12.5 }}>Nothing extra yet. {run.mode === "read" ? "Read mode: it can only read." : "Anything external or destructive asks you first."}</div>
                )}
                <LinkButton style={{ alignSelf: "flex-start" }} onClick={() => reviewRequest(c, waiting?.request)}>Review requests</LinkButton>
              </Card>
              {lastText && (run.status !== "running" || !tools.length) && (
                <div class="msg-agent" style={{ fontSize: "var(--fs-body)" }}><Markdown text={lastText} caret={run.status === "running"} /></div>
              )}
              {run.status === "error" && <div style={{ color: "var(--danger-ink)", fontSize: 12.5 }}>{run.error}</div>}
            </>
          )}
        </div>
      </div>
      {s.customsLab && run && <CustomsCarryingLine run={run} onOpen={() => openRun(c, run.id)} />}
      <Composer key={s.conv?.id ?? `new-${s.newChatKey}`} c={c} s={s} compact placeholder={s.session.running ? (c.followUpDefault() === "steer" ? "Steer the agent" : c.followUpDefault() === "queue" ? "Ask a follow-up (queued)" : "Message while it works (steer or queue)") : s.conv?.bot ? `Message ${s.conv.title}` : "Ask the agent"} />
      {s.memory.open && <LazyMemorySheet c={c} s={s} />}
      <AgentBarDryRun c={c} />
      {typeof c.togglePalette === "function" && <CommandPalette c={c} s={s} />}
    </div>
  );
}
