import { Empty, Spinner, watchMakeApp } from "@mini/kit";
import { CABLE_IN, CABLE_UNDO } from "./core/cable";
import { PALETTE_SKILL, PALETTE_SKILLS, PALETTE_SKILLS_BROWSE, skillNameOf, skillRunOf, skillsForPalette } from "./core/paletteSkills";
import { mini } from "@mini/sdk";
import "./ui/agent.css";
import "./ui/look.css";
import "./ui/agents/agents.css";
import "./ui/panel.css";
import { render } from "preact";
import { Chat } from "./ui/Chat";
import { hasLaunch, parseLaunch } from "./core/launch";
import { keptMemoryParam } from "./core/kept";
import { installShortcuts } from "./ui/shortcuts";
import { Controller } from "./ui/controller";
import { bindViewLifecycle } from "./ui/lifecycle";
import { installLinkOpen } from "./ui/openLink";
import { installItemOpen } from "./ui/ItemRefLink";
import { installFileOpen } from "./ui/openPlace";
import { installPieces } from "./ui/pieces/host";
import { installToTerminal } from "./ui/toTerminal";
import { installPageWatch } from "./ui/pageafter/watch";
import { publishSidebar } from "./ui/sidebar";
import { watchKinMoved } from "./ui/kinMovedHeard";
import { offerSelectionWords } from "./ui/selectionWords";
import { offerWhereFrom } from "./ui/whereFromAsk";
import { answerSeams, placeChatSeams, watchSeams } from "./seams";
import { watchPageDrops } from "./ui/pageDrop";
import { watchFileDrops } from "./ui/fileDrop";
import { watchPointParts } from "./pointParts";
import { answerDuplicates } from "./duplicate";
import { takeChats } from "./ui/takeChats";
import { answerChanges } from "./changesLink";
import { watchCopyCall } from "./ui/copyCall";
import { watchGravity } from "./ui/gravity";
import { watchProjectNames } from "./ui/projectNames";
import { watchLook } from "./ui/look";
import { seamItemOf } from "./ui/chatPlace";

/** The views whose component is, or holds, a <main> element (the chat beside its list, and two that are one). */
const OWN_MAIN: ReadonlySet<string> = new Set(["main", "handoff-preview", "task-proposal"]);

const root = document.getElementById("app")!;
document.documentElement.classList.add("mini");

async function boot() {
  render(<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}><Spinner size={16} /></div>, root);
  const viewParam = new URLSearchParams(location.search).get("view");
  let init: Awaited<ReturnType<typeof mini.ready>>;
  try {
    init = await mini.ready();
  } catch (e) {
    render(<Empty icon="agent" title="Open the Agent inside Mini" sub={`This page talks to Mini through the shell. ${(e as Error)?.message ?? ""}`} />, root);
    return;
  }
  // Copy as call (labs): the shell says whether to show a tool step's `mini call` line. Listen before anything awaits, so its
  // word right after `init` is not missed.
  watchCopyCall(mini);
  // Make an app from this (labs): whether an answer's menu offers it (ui/makeAppFrom.ts).
  watchMakeApp(mini);
  // Gravity (labs): the shell says whether the lab is on; with it on, the sidebar tells it where pinned chats' spots are.
  watchGravity(mini);
  // Projects (labs): the shell says whether there are projects whose names the Agent may look up.
  watchProjectNames(mini);
  // The look (settings `look*`): on the root before any view draws, and followed from then on.
  watchLook(mini, init.settings);
  const view = init.view?.id ?? viewParam ?? "main";
  // A page for a screen reader to jump to: the views that draw no <main> of their own are one.
  if (!OWN_MAIN.has(view)) root.setAttribute("role", "main");
  // Change it by pointing: name the parts every view may show (the Run, Tasks and Stream views return early below).
  watchPointParts();
  // A deliberately inert view: opening an accepted handoff never initializes a chat/controller or starts any work.
  if (view === "handoff-preview") {
    const { HandoffPreview } = await import("./ui/HandoffPreview");
    render(<HandoffPreview mini={mini} params={init.view?.params} />, root);
    return;
  }
  // Labs · Stream: the workspace's notes as one timeline, with its companions. It reads and writes through the Notes app's
  // actions and the Agent's own bot actions, so it needs no chat controller either.
  if (view === "stream") {
    const { StreamWithCompanions } = await import("./ui/stream/Companions");
    render(<StreamWithCompanions mini={mini} />, root);
    return;
  }
  if (view === "agent-send-checks") {
    const { AgentSendChecks } = await import("./ui/AssignedTaskPlan");
    render(<AgentSendChecks mini={mini} />, root);
    return;
  }
  if (view === "playbook-checks") {
    const { AgentPlaybookChecks } = await import("./ui/Playbooks");
    render(<AgentPlaybookChecks mini={mini} />, root);
    return;
  }
  if (view === "assigned-task-plan") {
    const { AssignedTaskPlan } = await import("./ui/AssignedTaskPlan");
    render(<AssignedTaskPlan mini={mini} params={init.view?.params} />, root);
    return;
  }
  if (view === "task-proposal") {
    const { TaskProposalDraft } = await import("./ui/TaskProposalDraft");
    render(<TaskProposalDraft mini={mini} params={init.view?.params} />, root);
    return;
  }
  const c = new Controller(mini, init);
  // Every view writes what it has unsent when hidden and lets go of it when the page goes (reload, close, a pane removed).
  bindViewLifecycle(c);
  // A link in an answer, a source chip or a tool result opens in the Browser (Shift: as a preview), in every view that has a chat.
  installLinkOpen(c);
  // A file named in an answer opens in the Editor at its line, and a command can be put at a terminal's prompt.
  const runShown = view === "run" ? (init.view?.params as { runId?: string } | undefined)?.runId : undefined;
  installFileOpen(c, runShown);
  // So does an item of the team, in its own app.
  installItemOpen(c);
  installToTerminal(c, runShown);
  // A table in an answer can be opened in Tables.
  installPieces(c);
  installPageWatch(c);
  // Stain (labs): Mini's window tells of a file the person renamed in Files, so the memory sheet opens it where it is now.
  // Listen before anything awaits: a view that gets ready is told at once the renames it missed (round one hundred and
  // twenty-two), and the SDK keeps no command for a listener that comes later. It answers whether it followed each, so the
  // window marks a rename told only once a chat view followed it (round one hundred and twenty-five); the views above, which
  // have no chat controller, do not answer it and leave it for the next view.
  c.watchStainMoved();
  // Round one hundred and ninety-four: Mini's window says a Forget or its Undo went through in What Stain kept, so the open
  // memory sheet reads its list again at once.
  c.watchStainShellForgot();
  // Kin (labs, round two hundred and thirty-seven): Mini's window tells of a file the person renamed in Files, so the sidebar's
  // found rows name and open it where it is now. Kept in memory only; listen before anything awaits, as for Stain above.
  const kinMoves = watchKinMoved(mini).heard;
  const params = (init.view?.params ?? {}) as { runId?: string; conversationId?: string; studio?: boolean };
  const launch = parseLaunch(init.view?.params);
  if (view === "run") {
    const { RunView } = await import("./ui/RunView");
    render(<RunView c={c} runId={params.runId ?? new URLSearchParams(location.search).get("runId") ?? undefined} />, root);
    await c.load();
    return;
  }
  // Labs · The night crew: its board and standup. Nothing runs until the person presses Run the night there; with the lab
  // off the view only says how to turn it on.
  if (view === "nightcrew") {
    const { nightCrewOn } = await import("./core/nightcrew");
    if (!nightCrewOn(init.settings)) {
      render(<Empty icon="kanban" title="Overnight tasks are off" sub="Turn it on in Settings › Advanced › Labs › Overnight tasks for helpers." />, root);
      return;
    }
    const { NightCrew } = await import("./ui/NightCrew");
    const openChat = (conversationId: string) => {
      try {
        mini.ui.openView({ view: "main", slot: "pane", params: { conversationId } } as never);
      } catch {
        // outside the shell
      }
    };
    // Only what a crew run needs: the model list (the person's chosen model) and nothing that starts work on its own.
    await c.loadModels().catch(() => undefined);
    render(<div class="ag-main" style={{ height: "100%" }}><NightCrew host={c.nightCrewHost()} view={{ openChat }} /></div>, root);
    return;
  }
  if (view === "tasks") {
    // The Tasks view on its own: opening a chat from it goes to the chat view.
    const openChat = () => {
      try {
        mini.ui.openView({ view: "main", slot: "full-page", params: { conversationId: c.state.conv?.id } } as never);
      } catch {
        // outside the shell
      }
    };
    const { Tasks } = await import("./ui/Tasks");
    render(<div class="ag-main" style={{ height: "100%" }}><Tasks c={c} onOpenChat={openChat} /></div>, root);
    await c.load();
    return;
  }
  if (view === "background-ai") {
    const { BackgroundSettingsPage } = await import("./ui/BackgroundAi");
    render(<BackgroundSettingsPage c={c} />, root);
    return;
  }
  if (view === "panel") {
    const { Panel } = await import("./ui/Panel");
    render(<Panel c={c} />, root);
  } else {
    render(<Chat c={c} />, root);
  }
  // Living seams (labs): what lands in the message box from another pane, by kind only, with a token so the seam's ledger
  // can take it back out; a quote from the pane beside this one waits there as a draft. Only the shell sends these.
  watchSeams(undefined, answerSeams(mini, c).landing);
  // Round seventy: a copy or drag out of a chat names the chat and the message (ids only), so the seam's ledger can lead back.
  placeChatSeams(c);
  // Words selected in an answer that read something can be asked where they come from, on the shell's card beside them.
  offerWhereFrom(mini);
  // And "Send to…" there sends them as the answer keeps them, with the way back to it.
  offerSelectionWords(mini);
  // A Browser tab dropped on the chat waits on the message as a chip, as its "@" pick does. Nothing is sent.
  watchPageDrops(c, mini.pages);
  // So does a file dragged out of Files, as a file picked by its path does.
  watchFileDrops(c, mini.files);
  // ⌘K palette, ⌘/ shortcuts, ⌘I inspector, ⌘⇧B Bot Studio, ⌘⇧M memory, ⌘. stop. All need ⌘ or Ctrl, so typing is never taken.
  installShortcuts(c);
  // Opened by another view with a prompt or context (Browser "Ask the agent", Terminal hand-off, the palette): start a fresh chat for it.
  // Customs (labs), round fifty-nine: a crossing from another Room is used once, so a Room reopened later does not put the
  // question back; a fresh start from there opens an empty new chat.
  const handed = await c.claimArrival(launch);
  // "Tell the Agent it still fails", from Terminal: in the chat that worked on it.
  const ownChat = params.conversationId ?? (await c.chatOfLaunch(handed));
  await c.load({ conversationId: ownChat, openLast: !hasLaunch(handed) || !!params.conversationId });
  if (handed.elsewhere) await c.takeElsewhere(handed);
  else if (handed.chat && ownChat) c.applyResult(handed); else c.applyLaunch(handed);
  if (!ownChat) c.sayNewChat(handed);
  c.showAnswer(init.view?.params);
  // Replay (labs): opened from a step of the run inspector's trace, at that step of this chat. It only looks.
  c.applyReplayParams(init.view?.params);
  // Replay (labs): opened from a rewind tick in the Trust ledger, at that run's chat and turn. It only looks.
  void c.openReplayRun(init.view?.params);
  // Opened from the side panel's sub-agent strip or card: the inspector's Agents tab, over that chat. The panel has none.
  if (view !== "panel") void c.applyAgentsParams(init.view?.params);
  // Opened to manage a bot (Stream's companions): its Bot Studio, over its chat.
  if (params.studio === true && params.conversationId && c.state.conv?.id === params.conversationId && c.state.conv.bot) c.openBotStudio(params.conversationId);
  // Opened from a memory row on Notes' shelf (`kept.items`, view param `memory`): the Memory sheet, at that note.
  const keptNote = keptMemoryParam(init.view?.params);
  if (keptNote) void c.openMemory(keptNote);
  // Opened by the bar's "Browse skills" when no Agent was open (view param `skills`): the Skills sheet.
  if ((init.view?.params as { skills?: unknown } | undefined)?.skills === true) void c.openSkills();
  // Opened for "What the Agent can do", or for one idea of it: the sheet, or that idea in the message box, never sent.
  c.ideas.fromParams(init.view?.params);
  // Opened from what "Send to…" sent on (ui/sendTo.ts), with no Agent open yet: the chat is shown, now at that answer.
  const sentFrom = seamItemOf(init.view?.params);
  if (sentFrom) void c.seamGoBack(sentFrom.convId, sentFrom.item);
  c.watchHandoffs();
  // The Editor's review of what a run changed can have one file put back, on the person's press there (ui/RunReceipt.tsx says so here).
  answerChanges(c);
  publishSidebar(mini, c, { kinMoves });
  // Top-bar action "New chat" (AK17).
  mini.handle("agent.chat.new.v1", async () => { c.newChat(); return { started: true }; });
  // Skills as palette rows (SRC-21, core/paletteSkills.ts): only the shell sends these. The list is what "/" lists here;
  // starting one puts `/name ` at the start of the message box, as "/" does. Nothing is sent.
  mini.handle(PALETTE_SKILLS, async () => skillsForPalette(await c.paletteSkills()));
  mini.handle(PALETTE_SKILL, async (input: unknown) => c.runSkillFromPalette(skillNameOf(input), skillRunOf(input)));
  // "Browse skills" in the shell's bar: the Skills sheet, where each skill can be tried on the page being viewed.
  mini.handle(PALETTE_SKILLS_BROWSE, async () => { await c.openSkills(); return { ok: true }; });
  // Patch cables (labs, core/cable.ts): only the shell sends these; a cable's text is a draft in the message box, never sent.
  mini.handle(CABLE_IN, async (input: unknown) => c.cableIn(input));
  mini.handle(CABLE_UNDO, async (input: unknown) => c.cableUndo(input));
  // Passing paper (labs, src/duplicate.ts): only on the person's press of Copy does the shell ask for a copy of the chat in front;
  // it is a new chat with the thread up to now, and no run starts. Only their second press after Undo asks to delete it.
  answerDuplicates(mini, c);
  // "Bring something in" (the shell): an export of chats opens the import window with it. Nothing is added before the press there.
  takeChats(mini, c);
}

void boot();
