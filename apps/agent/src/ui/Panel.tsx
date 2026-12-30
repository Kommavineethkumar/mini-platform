// A2 · Side panel: the chat as a calm transcript (earlier turns folded, the latest whole, one activity line per run), a
// handoff card when the task waits on the person, and a compact composer to steer it. Its header switches between your
// bots and recent chats without opening the full Agent.
import { Button, Empty, EmptyPanel, Icon, IconButton, MenuItem, Pill, Popover, ago } from "@mini/kit";
import { Fragment } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AnswersLine, hasOpenAnswers, OpenAnswers } from "./AnswerCompareSlots";
import { agentsLaunchParams } from "../core/launch";
import type { ConversationSummary, Run } from "../core/types";
import { AgentsStrip } from "./agents/AgentsStrip";
import { agentGoing, flatFamily, runFamily } from "./agents/family";
import { BotFace } from "./BotFace";
import { botRowsInRosterOrder } from "./bots/roster";
import { childRequest } from "./childRequests";
import { CommandPalette } from "./CommandPalette";
import { CustomsCarryingLine } from "./CustomsCarrying";
import { IMODE_INFO } from "./Composer";
import { PanelIdeas } from "./Ideas";
import type { Controller, UiState } from "./controller";
import { lazyModule } from "./lazy";
import { UndoNote } from "./UndoNote";

const LazyMemorySheet = lazyModule(() => import("./MemorySheet").then((m) => m.MemorySheet));
const LazyAnswerPick = lazyModule(() => import("./AnswerCompare").then((m) => m.AnswerPickSheet));
const LazyModelCheck = lazyModule(() => import("./ModelCheck").then((m) => m.ModelCheckSheet));
const LazyDiagnose = lazyModule(() => import("./Diagnose").then((m) => m.DiagnoseSheet));
const LazyBotStudioModal = lazyModule(() => import("./BotStudio").then((m) => m.BotStudioModal));
const LazyIdeasSheet = lazyModule(() => import("./Ideas").then((m) => m.IdeasSheet));
const LazySkillsSheet = lazyModule(() => import("./SkillsSheet").then((m) => m.SkillsSheet));
const LazyPromptWindows = lazyModule(() => import("./prompts/PromptWindows").then((m) => m.PromptWindows));
const LazySetupsSheet = lazyModule(() => import("./Setups").then((m) => m.SetupsSheet));
const LazyHooksSheet = lazyModule(() => import("./Hooks").then((m) => m.HooksSheet));
import { inShell } from "./common";
import { useFollowLatest } from "./panel/follow";
import { runEnded } from "./panel/Results";
import { botName } from "./bots/Thread";
import { RunAnnouncer } from "./RunAnnouncer";
import { PanelThread } from "./panel/Thread";
import { RunPreview } from "./Porthole";
import { AgentBarDryRun } from "./BarDryRun";
import { Composer, NoModels, openRun, openView, useCtl } from "./parts";
import { relayPlaneDrag } from "./planeDrag";
import { WorksIn } from "./WorksIn";
import { runningWords } from "./steerAskModel";

const PANEL_MORE_WIDTH = 220;
const recent = (a: ConversationSummary, b: ConversationSummary) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt;

/** Recent chats in groups the menu heads: Pinned, then Today, Yesterday and Earlier by last activity. Empty groups are left out. */
export function chatDayGroups<T extends { pinned?: boolean; updatedAt: number }>(chats: readonly T[], now = Date.now()): { label: string; rows: T[] }[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = [
    { label: "Pinned", rows: chats.filter((x) => x.pinned) },
    { label: "Today", rows: chats.filter((x) => !x.pinned && x.updatedAt >= today) },
    { label: "Yesterday", rows: chats.filter((x) => !x.pinned && x.updatedAt < today && x.updatedAt >= yesterday.getTime()) },
    { label: "Earlier", rows: chats.filter((x) => !x.pinned && x.updatedAt < yesterday.getTime()) },
  ];
  return groups.filter((g) => g.rows.length);
}

/** The header's switcher: the open chat or bot, and a menu of your bots (in the Bots page's order) and recent chats. */
export function PanelSwitcher({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cur = s.conv;
  const active = s.convs.filter((x) => !x.archived);
  const bots = botRowsInRosterOrder(s, active).slice(0, 6);
  const chats = active.filter((x) => !x.bot).sort(recent).slice(0, 8);
  const listRead = s.convs.length === 0 ? s.chatListRead : undefined;
  const imode = s.interactionMode ?? "act";
  useEffect(() => {
    if (!open) return;
    const el = menu.current;
    (el?.querySelector<HTMLButtonElement>('[aria-checked="true"]:not(:disabled)') ?? el?.querySelector<HTMLButtonElement>("button:not(:disabled)"))?.focus();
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
        const step = e.key === "ArrowUp" ? -1 : 1;
        const n = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1
          : i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length;
        list[n]?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  // A row that was picked goes with the menu: the keyboard is back on the button.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open && (!document.activeElement || document.activeElement === document.body)) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const pick = (id: string) => {
    setOpen(false);
    if (id !== cur?.id) void c.open(id);
  };
  const row = (x: ConversationSummary) => (
    <button key={x.id} type="button" role="menuitemradio" aria-checked={cur?.id === x.id} class="mrow" onClick={() => pick(x.id)}>
      <span class="l">
        {x.bot ? <BotFace s={s} bot={x} /> : <Icon name={x.pinned ? "pin" : "agent"} size={14} color="var(--muted)" />}
        <span class="t">{x.title}</span>
        {x.bot && x.pinned && <Icon name="pin" size={12} color="var(--muted)" />}
        {x.unread && cur?.id !== x.id && <span class="ubadge" role="img" aria-label="Unread" />}
        {!x.bot && x.updatedAt > 0 && <span class="ag-switch-when" title={new Date(x.updatedAt).toLocaleString()}>{ago(x.updatedAt)}</span>}
      </span>
      {x.bot && x.botRole && <span class="s">{x.botRole}</span>}
    </button>
  );
  return (
    <span class="ag-switch">
      <button ref={trigger} type="button" class="ag-switch-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Switch chat or bot (now ${cur?.bot ? "bot " : ""}${cur?.title ?? "a new chat"})`} onClick={() => setOpen(!open)}>
        {cur?.bot ? <BotFace s={s} bot={cur} /> : <Icon name="agent" size={14} color="var(--muted)" />}
        <span class="t">{cur?.title ?? "New chat"}</span>
        <Icon name="down" size={12} />
      </button>
      {imode !== "act" && <Pill kind="agent" icon={IMODE_INFO[imode].icon}>{IMODE_INFO[imode].label}</Pill>}
      {open && (
        <>
          <div class="ag-switch-scrim" onClick={() => setOpen(false)} />
          <div ref={menu} role="menu" aria-label="Chats and bots" class="ag-switch-menu">
            {/* "New chat" and "Open in full view" are held at the menu's two ends; only the list between them scrolls. */}
            <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); c.newChat(); }}><span class="l"><Icon name="plus" size={14} />New chat</span></button>
            <div class="ag-switch-list" role="none">
              {bots.length > 0 && <div class="menu-head">Bots</div>}
              {bots.map(row)}
              {chatDayGroups(chats).map((g) => <Fragment key={g.label}>
                <div class="menu-head">{g.label}</div>
                {g.rows.map(row)}
              </Fragment>)}
              {listRead?.phase === "checking" ? <div class="menu-head" role="status">Reading saved chats…</div>
                : listRead?.phase === "unavailable" ? <>
                  <div class="menu-head" role="alert">Could not read saved chats.</div>
                  <button type="button" role="menuitem" class="mrow" onClick={(event) => {
                    if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) trigger.current?.focus();
                    void c.retryChatList(listRead);
                  }}><span class="l"><Icon name="refresh" size={14} />Retry chat list</span></button>
                </> : !bots.length && !chats.length && <EmptyPanel size="inline" icon={null} title="No chats yet" />}
            </div>
            <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); openView(c, { view: "main", slot: "full-page", params: cur ? { conversationId: cur.id } : undefined }); }}><span class="l"><Icon name="popout" size={14} />Open in full view</span><span class="s">Every chat, the details of this one, and your bots</span></button>
          </div>
        </>
      )}
    </span>
  );
}

/**
 * The run the strip above the composer speaks for. The strip is the live view of who is working: once the run has
 * ended its sub-agents are summed up on the run's own result card in the thread, so the strip steps back and the same
 * faces and counts are not drawn twice. It stays for an ended run only while something that run started is still going.
 */
export function stripRun(s: UiState, run: Run | undefined, now = Date.now()): Run | undefined {
  if (!run || !runEnded(run)) return run;
  return flatFamily(runFamily(s, run, now)).some(agentGoing) ? run : undefined;
}

export function Panel({ c }: { c: Controller }) {
  const s = useCtl(c);
  const runId = s.session.runId ?? s.conv?.lastRunId;
  const run = runId ? s.runs[runId] : undefined;
  const noModels = s.modelsLoaded && !s.models.length;
  // The shell's panel header already names the app: hosted, the switcher alone says which chat or bot this is.
  const [hosted] = useState(inShell);
  const title = s.conv?.title || "Agent";
  // As the side column the shell draws no header of its own: this row is the panel's only one and carries its More and Close.
  const [merged, setMerged] = useState(false);
  // The shell says when this panel sits clear on the plane (the rightmost column, design brief D5); the document then drops its ground.
  useEffect(() => {
    const root = document.documentElement;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: unknown; on?: unknown; merged?: unknown } | null;
      if (e.source !== window.parent || d?.type !== "mini:plane") return;
      if (d.on === true) root.dataset.plane = ""; else delete root.dataset.plane;
      // Merged, the shell draws the header strip under this frame: the document stays clear over it (agent.css `data-merged`).
      if (d.merged === true) root.dataset.merged = ""; else delete root.dataset.merged;
      setMerged(d.merged === true);
    };
    window.addEventListener("message", onMessage);
    // Say the listener is attached: the shell may have spoken before this mounted, and answers with the current state.
    if (window.parent !== window) window.parent.postMessage({ type: "mini:plane-ready" }, "*");
    return () => { window.removeEventListener("message", onMessage); delete root.dataset.plane; delete root.dataset.merged; };
  }, []);
  // The header's More menu: Memory, the run's inspector and (merged) the pane's View options. `more` holds the More
  // button's rect, in this document's coordinates.
  const [more, setMore] = useState<DOMRect | null>(null);
  // The pane's View options, opened by the shell under the More button.
  const viewOptions = (r: DOMRect) => window.parent.postMessage({ type: "mini:plane-menu", x: r.right, y: r.bottom }, "*");
  useEffect(() => {
    if (!s.ready) return;
    try {
      c.mini.ui.setTitle(title, "Agent");
    } catch {
      // outside the shell
    }
  }, [s.ready, title]);

  // The thread follows what is new while the reader is at its end; one who scrolled up is offered the way back.
  const chat = s.conv?.id ?? `new-${s.newChatKey}`;
  // A sub-agent's request held on the person is new at the thread's foot too (its handoff card).
  const heldChild = childRequest(s, run);
  const tick = `${s.conv?.items.length ?? 0}:${Object.keys(s.runs).length}:${run ? `${run.id}:${run.status}:${run.steps.length}:${run.segments.length}` : ""}:${heldChild ? heldChild.step.id : ""}`;
  const follow = useFollowLatest({ chat, tick, live: run?.status === "running", sent: s.conv?.items.reduce((n, it) => n + (it.kind === "user" ? 1 : 0), 0) ?? 0 });
  const box = useRef<HTMLDivElement | null>(null);
  const thread = useCallback((node: HTMLDivElement | null) => { box.current = node; follow.attach(node); }, [follow.attach]);
  const threadBox = useCallback(() => box.current, []);
  const jump = (e: MouseEvent) => {
    // The button goes away once pressed: a keyboard press hands focus to the composer instead of losing it.
    const held = e.currentTarget instanceof HTMLElement && e.currentTarget.contains(document.activeElement);
    follow.jump();
    if (held) document.getElementById("ag-input")?.focus({ preventScroll: true });
  };

  const openFull = () => openView(c, { view: "main", slot: "full-page", ...(s.conv ? { params: { conversationId: s.conv.id } } : {}) });
  // The panel has no inspector: the strip opens the full view of this chat on its Agents tab, at this run's list or at the chip's sub-agent.
  const openAgents = (focusId?: string) => (s.conv ? openView(c, { view: "main", slot: "full-page", params: agentsLaunchParams(s.conv.id, run?.id, focusId) }) : openFull());

  return (
    <div class="ag-main ag-panel" style={{ height: "100%" }}>
      {/* Merged, the row's empty part drags the pane, as the shell's header did (planeDrag.ts). */}
      <header class={`ag-head${hosted ? " hosted" : ""}${merged ? " merged" : ""}`} data-mini-region="header" data-mini-region-label="Header" onPointerDown={merged ? (e) => relayPlaneDrag(e, e.currentTarget as HTMLElement) : undefined}>
        {!hosted && (
          <>
            <span class="crumb"><Icon name="agent" size={14} color="var(--muted)" />Agent</span>
            <span class="muted crumb-sep">/</span>
          </>
        )}
        <PanelSwitcher c={c} s={s} />
        <WorksIn c={c} chat={s.conv} />
        <span style={{ flex: 1 }} />
        <IconButton icon="popout" label="Open chat" onClick={openFull} />
        <IconButton icon="plus" label="New chat" onClick={() => c.newChat()} />
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!more} active={s.memory.open}
          onClick={(e) => setMore(more ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())} />
        {more && (
          <Popover x={Math.max(0, more.right - PANEL_MORE_WIDTH)} y={more.bottom + 4} width={PANEL_MORE_WIDTH} label="More" onClose={() => setMore(null)}>
            <MenuItem icon="note" check={s.memory.open} onClick={() => { setMore(null); void c.openMemory(); }}>Memory</MenuItem>
            <MenuItem icon="chat" onClick={() => { setMore(null); void c.prompts.open(); }}>Prompts</MenuItem>
            {run && <MenuItem icon="eye" onClick={() => { setMore(null); openRun(c, run.id); }}>See steps</MenuItem>}
            {merged && <MenuItem icon="more" onClick={() => { setMore(null); viewOptions(more); }}>View options…</MenuItem>}
          </Popover>
        )}
        {merged && <IconButton icon="x" label="Close agent panel" onClick={() => c.mini.ui.close()} />}
      </header>
      <h1 class="visually-hidden">{s.conv?.title || "New chat"}</h1>
      <RunAnnouncer s={s} conv={s.conv} run={run} name={s.conv?.bot ? botName(s.conv) : undefined} />
      <div class="ag-scroll" ref={thread} data-mini-region="thread" data-mini-region-label="Conversation">
        <div class="ag-thread">
          {noModels && !run ? (
            <NoModels c={c} />
          ) : !run && !s.conv?.items.length ? (
            s.conv?.bot
              ? <Empty icon="agent" title={<h2 style={{ font: "inherit", margin: 0 }}>{`${s.conv.title} is idle`}</h2>} sub="Ask it something, or switch to another bot or chat above." />
              : hasOpenAnswers(s) ? null : <PanelIdeas c={c} s={s} />
          ) : (
            <>
              <PanelThread c={c} s={s} run={run} />
              <RunPreview c={c} s={s} scroller={threadBox} />
              {run && s.conv && <AnswersLine c={c} s={s} conv={s.conv} runId={run.id} last={s.conv.items.at(-1)?.kind === "run"} />}
            </>
          )}
          {s.conv && !s.conv.bot && <OpenAnswers c={c} s={s} conv={s.conv} />}
        </div>
      </div>
      {/* More of the thread lies below: its foot fades out (the strip's own ::before) and a small pill floats over it. */}
      {follow.away && !(noModels && !run) && (
        <div class="pn-jump">
          <Button size="sm" icon="down" class="pn-jump-btn" onClick={jump}>Jump to latest</Button>
        </div>
      )}
      {s.customsLab && run && <CustomsCarryingLine run={run} onOpen={() => openRun(c, run.id)} />}
      <AgentsStrip c={c} s={s} run={stripRun(s, run)} onOpen={openAgents} />
      <Composer key={s.conv?.id ?? `new-${s.newChatKey}`} c={c} s={s} compact placeholder={s.session.running ? (c.followUpDefault() === "steer" ? "Steer the agent" : c.followUpDefault() === "queue" ? "Ask a follow-up (queued)" : runningWords("ask").placeholder) : s.conv?.bot ? `Message ${s.conv.title}` : "Ask the agent"} />
      {s.memory.open && <LazyMemorySheet c={c} s={s} />}
      {s.skillsSheet.open && <LazySkillsSheet c={c} s={s} />}
      {s.ideas?.open && <LazyIdeasSheet c={c} />}
      {s.setupsSheet?.open && <LazySetupsSheet c={c} s={s} />}
      {s.hooksOpen && <LazyHooksSheet c={c} s={s} />}
      {s.modelCheck && <LazyModelCheck c={c} s={s} />}
      {s.answerPick && <LazyAnswerPick c={c} s={s} />}
      {s.diagnose && <LazyDiagnose c={c} s={s} composer />}
      {s.studioOpen && <LazyBotStudioModal c={c} s={s} />}
      <UndoNote c={c} s={s} />
      {(s.promptLibrary || s.promptFill) && <LazyPromptWindows c={c} s={s} />}
      <AgentBarDryRun c={c} />
      {typeof c.togglePalette === "function" && <CommandPalette c={c} s={s} />}
    </div>
  );
}
