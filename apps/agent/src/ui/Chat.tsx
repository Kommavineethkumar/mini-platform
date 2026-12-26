// A1 · Agent chat (full page / pane): conversation list, thread, composer.
import { tidyPath } from "@mini/kit/src/nativePath";
import { AgentBarDryRun } from "./BarDryRun";
import { AnswersLine, OpenAnswers } from "./AnswerCompareSlots";
import { UseAnswer } from "./answerBack";
import { CheckAgain, SeeChanges, latestChange } from "./afterChanges";
import { PageAfter } from "./pageafter/PageAfter";
import { AutoChunkSentinel, Button, Chip, FailureCard, Icon, IconButton, LinkButton, MenuItem, MenuSep, Pill, Popover, Segmented, Skeleton, ZoomControl, ZoomRegion, useScrollEdges, Waiting, } from "@mini/kit";
import { memo } from "preact/compat";
import type { ComponentChild } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { sourceLabel, sourceOpenLabel, sourceView } from "@mini/sdk";
import { runMayShare, runWasPrivate } from "../core/run-card";
import { keptSources } from "../core/sources";
import { onlyInGroups } from "../core/together";
import type { Conversation, ConvItem, Run } from "../core/types";
import { MAIN_BRANCH_ID } from "../core/branch";
import { folderRivals } from "../core/folder-collision";
import { UNSAVED_MOVE_NOTE } from "../core/worktree";
import type { Controller, UiState } from "./controller";
import { pageStarters, type PageStarter } from "./composerAdd";
import { firstIdeas } from "@mini/types";
import { IDEAS_TITLE, IdeasNow, useIdeasNow } from "./Ideas";
import { foreignRunWords } from "./uiState";
import { pickRunPause, runPauseState, runPauseWords } from "./runPause";
import { UnreadReply } from "./UnreadReply";
import { useChatZoom } from "./Zoom";
import { BotWorking } from "./bots/Working";
import { LookOffer, LookSheet, LookThread, useBotLooks } from "./bots/Looks";
import { BotTurn, BotWelcome, botActor, botName } from "./bots/Thread";
import { type ChecklistHelp, inShell, openView, PlanHelp, toast } from "./common";
import { UndoNote } from "./UndoNote";
import { IMODE_INFO, type HeroStarter } from "./Composer";
import { AskedHere } from "./AskElsewhere";
import { planActions } from "./planActions";
import { CustomsArrivalLine, CustomsCarryingLine } from "./CustomsCarrying";
import { useAskAbout } from "./AskAbout";
import { AnswerNext } from "./AnswerNext";
import { useLiveCards } from "./liveCards";
import { MessageMenu } from "./MessageMenu";
import { waitingSkills } from "../core/skillChoices";
import { keepSteps } from "./keepSteps";
import { makeRoutine } from "./routineFromChat";
import { justSent, useSentMotion, useSwapRoom, useThreadSettle } from "./motion";
import { DitherBackdrop } from "./DitherBackdrop";
import { messageBox, useDrawerKeys, } from "./keyFocus";
import { useLook } from "./look";
import { ColumnResizer, LookPanel } from "./LookPanel";
import { SideChat } from "./SideChat";
import { imageSrc } from "./images";
import { SentPictures } from "./Pictures";
import { useTypeToBox } from "./typeToBox";
import { BroughtThread } from "./BroughtThread";
import { lazyModule } from "./lazy";
import { workingSetupOf } from "../core/setups";
import { useSide } from "./work/deck/side";
import { RuleOffer } from "./RuleOffer";
import { REVEAL_ITEM, scrollToItem } from "./scrollItem";
import { LATEST, mountedOf, withBetween, withEarlier, withItem, type ThreadWindow } from "./threadWindow";
import { JumpToLatest } from "./JumpToLatest";
import { RunPreview } from "./Porthole";
import { FindInChat, openFindInChat, threadTexts } from "./FindInChat";
import { keptWords } from "./keptWords";
import { LongText } from "./LongText";
import { SentAt } from "./SentAt";
import { TURN_RAIL_MAX, TURN_RAIL_PANE_MIN, TurnRail, longEnoughForRail } from "./TurnRail";
import { attention, ConvList } from "./ChatList";
import { useThreadPlace, WENT_THERE } from "./chatPlace";
import { CheckpointPicker } from "./Checkpoints";
import { GoBack } from "./GoBack";
import { GoBackNote } from "./Replay";
import { ReplayBranchPeek } from "./ReplayBranchPeek";
import { replayLocked } from "./replayModel";
import { ReplayScrubber, replayLaterProps } from "./ReplayScrubber";
import { RunAnnouncer } from "./RunAnnouncer";
import { RunSummaryCard } from "./RunSummaryCard";
import { Rewind } from "./RunReceipt";
import { AgentsStrip } from "./agents/AgentsStrip";
import { AgentViewContext } from "./agents/view";
import { shownRunStatus } from "./childRequests";
import { Composer, LiveRunBody, NoModels, PRIVATE_CHIP, StatusPill, attIcon, chipIcon, chipLock, openRun, useCtl } from "./parts";
import { turnBranches, type TurnBranches } from "./run/branches";
import { compareChoices } from "./run/compare";
import { WorktreeDoneCard, showsWorktreeDone } from "./WorktreeDoneCard";
import { WorksIn } from "./WorksIn";
import { TeamDoor, useChatShown, useShares, useTeamDoor } from "./team/door";
import { guideCovers } from "../core/team/guide";
import { reachesOf } from "../core/team/reach";
import { kindRefusal, ownLines } from "../core/team/shared";

// The bot pages, sheets and header carry the bot catalog, pack and test code; a plain chat never needs them.
const LazyDeck = lazyModule(() => import("./work/deck/Deck").then((m) => m.DeckPage));
const BotCreateSheet = lazyModule(() => import("./bots/Create").then((m) => m.BotCreateSheet));
const BotsHome = lazyModule(() => import("./bots/Home").then((m) => m.BotsHome));
const HeroBots = lazyModule(() => import("./bots/Home").then((m) => m.HeroBots));
const BotHeader = lazyModule(() => import("./bots/Header").then((m) => m.BotHeader));
const BotProfileModal = lazyModule(() => import("./bots/ProfileSheet").then((m) => m.BotProfileModal));
const CommandPalette = lazyModule(() => import("./CommandPalette").then((m) => m.CommandPalette));
const LazyBotSettingsSheet = lazyModule(() => import("./BotStudio").then((m) => m.BotSettingsSheet));
const LazyBotStudioModal = lazyModule(() => import("./BotStudio").then((m) => m.BotStudioModal));
const LazyQuietChecks = lazyModule(() => import("./BotStudio").then((m) => m.QuietChecks));
const LazyRecoveryBanner = lazyModule(() => import("./BotStudio").then((m) => m.RecoveryBanner));
const LazyResponsibilities = lazyModule(() => import("./BotStudio").then((m) => m.Responsibilities));
const LazyInspector = lazyModule(() => import("./Inspector").then((m) => m.Inspector));
const LazyMemorySheet = lazyModule(() => import("./MemorySheet").then((m) => m.MemorySheet));
const LazyIdeasSheet = lazyModule(() => import("./Ideas").then((m) => m.IdeasSheet));
const LazySkillsSheet = lazyModule(() => import("./SkillsSheet").then((m) => m.SkillsSheet));
const LazyWorkDone = lazyModule(() => import("./work/WorkDone").then((m) => m.WorkDone));
const LazySaidSearch = lazyModule(() => import("./said/SaidSearch").then((m) => m.SaidSearch));
const LazyPromptWindows = lazyModule(() => import("./prompts/PromptWindows").then((m) => m.PromptWindows));
const LazySetupsSheet = lazyModule(() => import("./Setups").then((m) => m.SetupsSheet));
const LazyHooksSheet = lazyModule(() => import("./Hooks").then((m) => m.HooksSheet));
const LazyAnswerPick = lazyModule(() => import("./AnswerCompare").then((m) => m.AnswerPickSheet));
const LazyModelCheck = lazyModule(() => import("./ModelCheck").then((m) => m.ModelCheckSheet));
const LazyDiagnose = lazyModule(() => import("./Diagnose").then((m) => m.DiagnoseSheet));
const LazyPlaybooksPage = lazyModule(() => import("./Playbooks").then((m) => m.PlaybooksPage));
const LazyTasks = lazyModule(() => import("./Tasks").then((m) => m.Tasks));
const LazyMailView = lazyModule(() => import("./MailView").then((m) => m.MailView));
const LazyBeacon = lazyModule(() => import("./team/Beacon").then((m) => m.Beacon));
const LazyAnswerLine = lazyModule(() => import("./team/AnswerLine").then((m) => m.AnswerLine));
const LazyReachLine = lazyModule(() => import("./team/ReachLine").then((m) => m.ReachLine));
const LazyTeamNews = lazyModule(() => import("./team/TeamNews").then((m) => m.TeamNews));
const LazyTipLine = lazyModule(() => import("./team/TipLine").then((m) => m.TipLine));
const LazyTeamGuide = lazyModule(() => import("./team/TeamGuide").then((m) => m.TeamGuide));
const LazyGuideLine = lazyModule(() => import("./team/GuideLine").then((m) => m.GuideLine));
const LazyTeamPrompts = lazyModule(() => import("./team/TeamPrompts").then((m) => m.TeamPrompts));
const LazyTeamChats = lazyModule(() => import("./team/TeamChats").then((m) => m.TeamChats));
const LazyWorkView = lazyModule(() => import("./WorkView").then((m) => m.WorkView));
const LazyAnswerMarks = lazyModule(() => import("./marks/AnswerMarks").then((m) => m.AnswerMarks));
const LazyPinStrip = lazyModule(() => import("./marks/PinStrip").then((m) => m.PinStrip));
const LazyHighlights = lazyModule(() => import("./marks/HighlightsPage").then((m) => m.HighlightsPage));
const LazyExportChat = lazyModule(() => import("./takeout/ExportChat").then((m) => m.ExportChatDialog));
const LazyImportChats = lazyModule(() => import("./ImportChats").then((m) => m.ImportChatsDialog));
const LazyWorktreeDialog = lazyModule(() => import("./WorktreeDialog").then((m) => m.WorktreeDialog));
const LazyBranchCompare = lazyModule(() => import("./BranchCompare").then((m) => m.BranchCompare));

/** "◀ 1/2 ▶" on a message that exists in more than one version: step between the branches that start here. */
function TurnVersions({ c, v, busy }: { c: Controller; v: TurnBranches; busy: boolean }) {
  const go = (d: 1 | -1) => { const to = v.members[v.index + d]; if (to) void c.switchChatBranch(to.id); };
  const why = busy ? "Wait for the run to finish before switching versions" : undefined;
  return (
    <span class="turn-branch" role="group" aria-label={`Version ${v.index + 1} of ${v.members.length} of this message`}>
      <button type="button" aria-label="Previous version" title={why ?? v.members[v.index - 1]?.label ?? "Previous version"} disabled={busy || v.index <= 0} onClick={() => go(-1)}><Icon name="left" size={12} /></button>
      <span class="num">{v.index + 1}/{v.members.length}</span>
      <button type="button" aria-label="Next version" title={why ?? v.members[v.index + 1]?.label ?? "Next version"} disabled={busy || v.index >= v.members.length - 1} onClick={() => go(1)}><Icon name="right" size={12} /></button>
    </span>
  );
}

/** Edits closed before they were sent, by chat and message. */
const unsentEdits = keptWords<string>();
/** What a sent message carried. One that says where it came from opens that place again. */
function SentChip({ c, a }: { c: Controller; a: NonNullable<Extract<ConvItem, { kind: "user" }>["attachments"]>[number] }) {
  const from = a.from;
  return from
    ? <Chip size="sm" icon={chipIcon(a)} title={`${sourceLabel(from)}\n${sourceOpenLabel(from)}${a.private ? `\n${PRIVATE_CHIP}` : ""}`} onClick={() => openView(c, sourceView(from, c.mini.context))} {...chipLock(a)}>{a.label}</Chip>
    : <Chip size="sm" icon={attIcon(a.kind)} {...(a.private ? { title: PRIVATE_CHIP } : {})} {...chipLock(a)}>{a.label}</Chip>;
}

/** One of your messages: its images as thumbnails, its other attachments as chips, and Edit & resend while the chat is idle. */
const UserMessage = memo(function UserMessage({ c, it, canEdit, versions, busy: running, menu, forkBlocked }: { c: Controller; it: Extract<ConvItem, { kind: "user" }>; canEdit: boolean; versions?: TurnBranches; busy?: boolean; /** The ⋯ menu (Copy, Fork from here) is offered. */ menu?: boolean; /** Why Fork from here waits, when it does. */ forkBlocked?: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(it.text);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const editKey = `${c.state?.conv?.id ?? ""}/${it.id}`;
  // Cancel, Escape, or a run that starts closes the box; what was changed in it is there when it opens again.
  const [restored, setRestored] = useState(false);
  const noteId = useId();
  const write = (value: string) => { setText(value); unsentEdits.set(c, editKey, value === it.text || !value.trim() ? undefined : value); };
  const edit = () => {
    const kept = unsentEdits.get(c, editKey);
    setText(kept ?? it.text);
    setRestored(kept !== undefined);
    setEditing(true);
  };
  useEffect(() => {
    if (!editing) return;
    const el = ta.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      // The box is taller than the bubble it replaces: its buttons come into view with it.
      el.form?.scrollIntoView?.({ block: "nearest" });
    }
  }, [editing]);
  // The box opens as tall as the message (agent.css caps it), so a long one is not edited through three lines.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!editing || !el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
  }, [editing, text]);
  useEffect(() => { if (!canEdit && !busy) setEditing(false); }, [canEdit, busy]);
  // Cancel and Escape take the box away: the keyboard goes back to the pencil that opened it. A resend goes on in the message box.
  const shown = useRef<HTMLDivElement>(null);
  useSentMotion(shown, it.at);
  const form = useRef<HTMLFormElement>(null);
  useSwapRoom(() => form.current ?? shown.current, editing ? "edit" : "said", ":scope > :is(.msg-user-edit, .msg-user-row)");
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    const closed = wasEditing.current && !editing;
    wasEditing.current = editing;
    const at = document.activeElement;
    if (closed && (!at || at === document.body)) (shown.current?.querySelector<HTMLElement>(".msg-user-acts > [aria-label^=\"Edit\"]") ?? messageBox())?.focus({ preventScroll: true });
  }, [editing]);
  const all = it.attachments ?? [];
  const images = all.filter((a) => !!imageSrc(a));
  const others = all.filter((a) => !imageSrc(a));
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await c.editAndResend(it.id, text);
    setBusy(false);
    if (ok) { unsentEdits.set(c, editKey, undefined); messageBox()?.focus({ preventScroll: true }); setEditing(false); }
  };
  if (editing) {
    return (
      <form ref={form} class="msg-user-edit" aria-label="Edit your message" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <SentPictures attachments={images} />
        {others.length > 0 && <div class="att">{others.map((a) => <Chip size="sm" icon={chipIcon(a)} {...chipLock(a)}>{a.label}</Chip>)}</div>}
        <textarea ref={ta} class="inp" autoCorrect="off" aria-label="Edit your message" aria-describedby={noteId} rows={3} value={text} disabled={busy}
          onInput={(e) => write(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") { e.preventDefault(); setEditing(false); }
            else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!e.repeat) void save(); }
          }} />
        <div class="msg-edit-acts">
          <span id={noteId} class="muted">{restored && "Your unsent edit is back. "}Sends it again from here and replaces the replies after it. Files they changed stay; Go back undoes those too.</span>
          {restored && <LinkButton disabled={busy} onClick={() => { write(it.text); setRestored(false); ta.current?.focus(); }}>Undo my edit</LinkButton>}
          <span style={{ flex: 1 }} />
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
          <Button size="sm" kind="primary" type="submit" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Save & resend"}</Button>
        </div>
      </form>
    );
  }
  return (
    <div ref={shown} class="msg-user-row">
      {versions && <TurnVersions c={c} v={versions} busy={!!running} />}
      {(canEdit || menu) && (
        <span class="msg-user-acts">
          {canEdit && typeof c.branchChatFromItem === "function" && (
            <span class="ag-turn-actions" role="group" aria-label="Branch from this message">
              <IconButton icon="branch" size={14} label="Branch from this message: try it another way and keep this thread" onClick={() => void c.branchChatFromItem(it.id, { edit: true })} />
            </span>
          )}
          {canEdit && <IconButton icon="edit" size={14} label="Edit and resend this message" onClick={edit} />}
          {menu && <MessageMenu c={c} itemId={it.id} text={it.text} what="message" {...(forkBlocked ? { forkBlocked } : {})} />}
        </span>
      )}
      <div class="msg-user">
        <SentPictures attachments={images} />
        {others.length > 0 && (
          <div class="att">{others.map((a) => <SentChip c={c} a={a} />)}</div>
        )}
        <LongText text={it.text} />
      </div>
      <SentAt at={it.at} />
    </div>
  );
}, (prev, next) =>
  prev.c === next.c &&
  prev.it === next.it &&
  prev.canEdit === next.canEdit &&
  prev.busy === next.busy &&
  prev.menu === next.menu &&
  prev.forkBlocked === next.forkBlocked &&
  prev.versions?.index === next.versions?.index &&
  prev.versions?.members.length === next.versions?.members.length &&
  (prev.versions === next.versions || !!prev.versions?.members.every((m, i) => m.id === next.versions?.members[i]?.id && m.label === next.versions?.members[i]?.label)),
);

/** The checkpoint of a run that changed files, if one is kept. */
const rewindable = (conv: Conversation, runId: string) => conv.checkpoints?.find((cp) => cp.runId === runId && cp.files.length > 0);

/** Why "Fork from here" waits: a fork copies the chat as it stands, so not while a run is adding to it. */
const forkBlock = (s: UiState, conv: Conversation): string | undefined =>
  s.sessions[conv.id]?.running || s.sessions[conv.id]?.queue.length || conv.lastStatus === "running" || conv.lastStatus === "waiting" ? "Wait for the run to finish first." : undefined;

/** A message can be edited and sent again only while nothing runs or waits in its chat. */
const editable = (c: Controller, s: UiState, conv: Conversation) =>
  typeof c.editAndResend === "function" && !s.sessions[conv.id]?.running && !s.sessions[conv.id]?.queue.length && conv.lastStatus !== "running" && conv.lastStatus !== "waiting" && !s.failedSend && s.models.length > 0;

function useWide(min: number) {
  const [wide, setWide] = useState(() => {
    if (typeof window.matchMedia === "function") return window.matchMedia(`(min-width: ${min}px)`).matches;
    return window.innerWidth >= min;
  });
  useEffect(() => {
    if (typeof window.matchMedia === "function") {
      const mql = window.matchMedia(`(min-width: ${min}px)`);
      setWide(mql.matches);
      const on = (e: MediaQueryListEvent) => setWide(e.matches);
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", on);
        return () => mql.removeEventListener("change", on);
      }
      mql.addListener(on);
      return () => mql.removeListener(on);
    }
    const on = () => setWide(window.innerWidth >= min);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

/** At this width of the chat's column and below, the header keeps its essentials and puts the rest under More. */
export const HEADER_COMPACT_MAX = 520;

/**
 * Whether the chat's column is narrow enough that the header's buttons would wrap to a second row (a phone, a third-width
 * pane): measured on the column itself, since the chat list and the inspector take their share of the window. Where the
 * column cannot be measured (no layout), the window's width stands in.
 */
function useCompactBar(el: { current: HTMLElement | null }): boolean {
  const [compact, setCompact] = useState(() => window.innerWidth <= HEADER_COMPACT_MAX);
  useLayoutEffect(() => {
    const node = el.current;
    const measure = () => setCompact((node?.clientWidth || window.innerWidth) <= HEADER_COMPACT_MAX);
    measure();
    if (!node || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return compact;
}

/** One entry of the header's More menu, under the name its button had. `extra`: kept behind the menu's own "More…" row. */
export interface BarItem { icon: string; label: string; onPick: () => void; on?: boolean; disabled?: boolean; sep?: boolean; extra?: boolean }

const MORE_WIDTH = 260;
/** What the top band calls each page, in the words of the row of More that opens it. */
const PAGE_TITLE = { tasks: "Tasks", mail: "Bot mail", playbooks: "Playbooks", bots: "Bots", work: "Bot work", shared: "Shared chats", highlights: "Highlights", search: "Search chats" } as const;
/**
 * The header's More button, at every width: the daily pages and tools as a menu (the kit's Popover), each under its own
 * name, and the rarer ones behind a "More…" row that shows them in place. `attention`: a quiet dot on the button, and its
 * tooltip says why.
 */
export function HeaderMore({ items, color, attention }: { items: readonly BarItem[]; color?: string | undefined; attention?: string | undefined }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [more, setMore] = useState(false);
  const daily = items.filter((it) => !it.extra);
  const extra = items.filter((it) => it.extra);
  // "More…" swaps itself for the rows it was hiding, so focus moves to the first of them rather than being lost.
  useEffect(() => {
    if (!more || !at) return;
    const rows = document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]');
    rows[daily.length]?.focus();
  }, [more]);
  if (!items.length) return null;
  const close = () => { setAt(null); setMore(false); };
  const row = (it: BarItem) => [
    it.sep ? <MenuSep key={`sep-${it.label}`} /> : null,
    <MenuItem key={it.label} icon={it.icon} check={it.on} disabled={it.disabled} onClick={() => { close(); it.onPick(); }}>{it.label}</MenuItem>,
  ];
  return (
    <span class="ag-more-wrap">
      <IconButton icon="more" label="More" title={attention ? `More (${attention})` : undefined} haspopup="menu" expanded={!!at} color={color}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          if (at) close(); else setAt({ x: r.right - MORE_WIDTH, y: r.bottom + 4 });
        }} />
      {attention && <span class="ag-attn-dot ag-more-dot" data-attn="" aria-hidden="true" />}
      {at && (
        <Popover x={at.x} y={at.y} width={MORE_WIDTH} label="More" onClose={close}>
          {daily.map(row)}
          {extra.length > 0 && (more ? extra.map(row) : <MenuItem key="more…" icon="more" onClick={() => setMore(true)}>More…</MenuItem>)}
        </Popover>
      )}
    </span>
  );
}

/** How long after a press, a key or a turn of the wheel a scroll is still taken for the person's. */
const HANDS_OFF_MS = 1000;

/** Keep the thread pinned to the bottom while new content streams in, unless the person scrolled up. A message of their own
 *  (`sent` counts them, in the chat `chatId`) brings it back down, so what they just sent is on screen. */
export function useStickToBottom(dep: unknown, chatId: string | undefined, sent: number) {
  const el = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  // Where the thread stood when it was last seen or put at its end: only a person goes up from there.
  const top = useRef(0);
  const toEnd = (node: HTMLElement) => { node.scrollTop = node.scrollHeight; top.current = node.scrollTop; };
  const detach = useRef<(() => void) | undefined>(undefined);
  // A callback ref, not a mount effect: the thread element unmounts whenever the person visits Tasks, Mail or a branch compare and
  // returns as a new node, so the listener and observer must follow whichever element is live.
  const attach = useCallback((node: HTMLDivElement | null) => {
    detach.current?.();
    detach.current = undefined;
    el.current = node;
    if (!node) return;
    pinned.current = true;
    // The height when the last scroll was told, and the least since then; how high the thread and its view were when last looked at.
    let raf = 0, last = node.scrollHeight, low = last, high = last, box = node.clientHeight;
    const look = () => { high = node.scrollHeight; box = node.clientHeight; };
    // When the person last touched anything here, whether they hold on (a scroll bar), and when a move of the browser's own was let go by.
    let touched = Number.NEGATIVE_INFINITY, held = false, excused = Number.NEGATIVE_INFINITY;
    const pinNow = () => {
      raf = 0;
      if (pinned.current) toEnd(node);
      look();
    };
    const schedulePin = () => {
      low = Math.min(low, node.scrollHeight);
      if (!pinned.current || raf) return;
      if (typeof requestAnimationFrame === "function") raf = requestAnimationFrame(pinNow);
      else pinNow();
    };
    // A thread that got shorter (an approval card goes once it is answered) scrolls by itself, and may have grown again by the time that
    // is told. It was at its end then, so it is not a person who went up. When both happen in one go, or the line under the chat goes
    // away, nothing tells that it was shorter: the view just went up while the sizes changed and nobody touched anything. Nor is it a
    // person when the thread grew before its own last move down was told (a question that comes right after a message was sent): it
    // stands no higher than it did.
    const on = (e: Event) => {
      const now = performance.now(), foot = node.scrollTop + node.clientHeight, end = node.scrollHeight - foot < 80;
      const told = (low < last && low - foot < 80) || (top.current > 0 && node.scrollTop >= top.current);
      const byItself = told || ((node.scrollHeight !== high || node.clientHeight !== box) && !held && now - touched > HANDS_OFF_MS && now - excused > HANDS_OFF_MS);
      if (!end && pinned.current && byItself && (e as CustomEvent).detail !== WENT_THERE) { if (!told) excused = now; schedulePin(); }
      else pinned.current = end;
      last = low = node.scrollHeight;
      top.current = node.scrollTop;
      look();
    };
    const touch = (e: Event) => {
      touched = performance.now();
      if (e.type === "pointerdown") held = true;
      else if (e.type === "pointerup" || e.type === "pointercancel" || (e.type === "pointermove" && !(e as PointerEvent).buttons)) held = false;
    };
    const moved = (e: Event) => { if (held) touch(e); };
    const hands = ["wheel", "touchmove", "keydown", "pointerdown", "pointerup", "pointercancel"] as const;
    for (const h of hands) document.addEventListener(h, touch, { passive: true, capture: true });
    document.addEventListener("pointermove", moved, { passive: true, capture: true });
    node.addEventListener("scroll", on, { passive: true });
    // Follow thread growth once per frame via ResizeObserver on direct children (avoids synchronous reflow on every DOM charData mutation).
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedulePin);
    const observed = new Set<Element>();
    const syncObserved = () => {
      if (!ro) return;
      // A region without a box of its own (`display: contents`) never tells its size: what stands in it does.
      const kids = new Set<Element>(Array.from(node.children).flatMap((k) => (getComputedStyle(k).display === "contents" ? [...k.children] : [k])));
      for (const k of node.children) if (!kids.has(k)) mo?.observe(k, { childList: true });
      for (const prev of observed) if (!kids.has(prev)) { ro.unobserve(prev); observed.delete(prev); }
      for (const c of kids) if (!observed.has(c)) { ro.observe(c); observed.add(c); }
    };
    // Without resize notifications, text inside an existing reply can still grow the thread.
    const mo = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(() => { syncObserved(); schedulePin(); });
    syncObserved();
    // Its own box too: a line that comes over the message box, or a longer message in it, takes the thread's last lines away.
    ro?.observe(node);
    mo?.observe(node, { childList: true, subtree: !ro, characterData: !ro });
    detach.current = () => {
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      node.removeEventListener("scroll", on);
      for (const h of hands) document.removeEventListener(h, touch, { capture: true });
      document.removeEventListener("pointermove", moved, { capture: true });
      ro?.disconnect();
      mo?.disconnect();
    };
  }, []);
  // Another chat opens at its end from the first frame, wherever the one before it was scrolled to: drawn at its top first, it
  // showed old messages for a moment and mounted still earlier ones.
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || chatId === undefined) return;
    pinned.current = true;
    toEnd(node);
  }, [chatId]);
  const said = useRef({ chatId, sent });
  useEffect(() => {
    if (said.current.chatId === chatId && sent === said.current.sent + 1) pinned.current = true;
    said.current = { chatId, sent };
    const node = el.current;
    if (node && pinned.current) toEnd(node);
  }, [dep]);
  return { attach, el };
}

export { attention, ConvList, matchesFilter } from "./ChatList";

/**
 * The prompts offered under the hero card, for what the installed apps let the agent do: a few of the ideas every place in Mini
 * shares (@mini/types agentIdeas.ts), those the person has not used yet first. One ending in a space is for the person to finish.
 * Starters for the page being viewed (`page`) come first.
 */
function heroStarters(s: UiState, page: readonly PageStarter[] = []): HeroStarter[] {
  // "Sort your new receipt" says it already.
  const skip = s.ideas?.now.some((i) => i.key.startsWith("receipt:")) ? ["sort-receipt"] : [];
  const ideas = firstIdeas(s.actions.map((a) => a.appId ?? ""), 8, { used: s.ideas?.kept.used, skip });
  const out: HeroStarter[] = [...page, ...ideas.map((i) => ({ slug: i.id, label: i.title, prompt: i.prompt, idea: i }))];
  out.push({ slug: "workspace-brief", label: "What's going on here?", prompt: "Give me a brief of this workspace and open apps" });
  // Last, so it never takes a place from what most people came for. It stays one "/" away as a skill.
  if (s.actions.some((a) => /^terminal\./.test(a.id))) out.push({ slug: "explain-error", label: "Explain the last error", prompt: "Explain the last terminal error and suggest a fix" });
  return out;
}

/**
 * Starters for the page the person is viewing, asked for each time the hero card shows: the same read-only tab list the "@"
 * menu uses, with nothing read from any page. They appear late when the list is slow; a failed or empty list leaves none.
 */
function usePageStarters(c: Controller, show: boolean): PageStarter[] {
  const [found, setFound] = useState<PageStarter[]>([]);
  useEffect(() => {
    // Hidden: forget the last page, so a later hero never shows a page that has since changed.
    if (!show || typeof c.openTabs !== "function") { setFound((f) => (f.length ? [] : f)); return; }
    let stale = false;
    c.openTabs().then((tabs) => { if (!stale) setFound(pageStarters(tabs)); }, () => { if (!stale) setFound([]); });
    return () => { stale = true; };
  }, [c, show]);
  return show ? found : [];
}

/** What the hero card of a new chat says under the agent's name: how many apps it can work through. */
function heroTagline(s: UiState): string {
  const apps = new Set(s.actions.filter((a) => a.appId !== "dev.mini.agent").map((a) => a.appId)).size;
  return apps ? `works through ${apps} ${apps === 1 ? "app" : "apps"}` : "works through your apps";
}

/** Another chat is running in the folder this one works in: say so, and offer a worktree thread, which has a folder of its own. */
export function FolderCollisionNote({ conv, s, onWorktree, onMove }: { conv: Conversation; s: UiState; onWorktree(): void; /** Take this chat itself into a worktree of its own; absent: not offered. */ onMove?(): void }) {
  const rivals = folderRivals(conv, s.convs, (id) => !!s.sessions[id]?.running);
  if (!rivals.length) return null;
  // A chat never saved cannot hold a worktree yet; say so beside the button rather than after a click.
  const saved = s.convs.some((x) => x.id === conv.id);
  const who = rivals.length === 1 ? `\u201c${rivals[0]?.title}\u201d is` : `${rivals.length} other chats are`;
  return (
    <div class="ag-folder-note" role="status" data-folder-collision="">
      <span>{who} working in this folder, so edits may collide. A new chat with its own branch and folder keeps them apart. This chat and its draft stay here.</span>
      <Button size="sm" kind="ghost" onClick={onWorktree}>Start one</Button>
      {onMove && <Button size="sm" kind="ghost" disabled={!saved || !!s.sessions[conv.id]?.running} onClick={onMove}>Move to a worktree</Button>}
      {onMove && !saved && <span class="muted" data-folder-unsaved="">{UNSAVED_MOVE_NOTE}</span>}
    </div>
  );
}

/** The chat's branches (when it has more than one) and where it was forked from. */
export function BranchBar({ c, s, conv, onCompare }: { c: Controller; s: UiState; conv: Conversation; /** Open Compare branches; absent: not offered. */ onCompare?: () => void }) {
  const branches = conv.branches ?? [];
  if (branches.length < 2 && !conv.forkOf) return null;
  const canCompare = !!onCompare && compareChoices(conv, s.convs).length > 0;
  const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
  const busy = !!s.sessions[conv.id]?.running;
  const origin = conv.forkOf;
  // Replay (labs): look at a branch set aside without switching to it (ReplayBranchPeek); absent while the lab is off.
  const look = typeof c.replayEnabled === "function" && c.replayEnabled() && typeof c.openReplayPeek === "function";
  return (
    <div class="ag-branch-bar" role="group" aria-label="Branches of this chat" data-mini-region="branch-bar" data-mini-region-label="Branches">
      {origin && (
        <button type="button" class="ag-fork-badge" title={`Open the chat this was forked from: ${origin.title}`} disabled={!s.convs.some((x) => x.id === origin.conversationId)} onClick={() => void c.open(origin.conversationId)}>
          <Icon name="split" size={12} />Forked from <span class="ag-fork-name">{origin.title}</span>{conv.worktree && " · shares worktree"}
        </button>
      )}
      {branches.length > 1 && <Icon name="branch" size={12} color="var(--muted)" />}
      {branches.length > 1 && branches.flatMap((b) => [
        <button key={b.id} type="button" aria-pressed={b.id === activeId} disabled={busy && b.id !== activeId} title={busy && b.id !== activeId ? "Wait for the run to finish before switching branches" : b.id === activeId ? "The branch you are on" : `Switch to ${b.label}`}
          onClick={() => { if (b.id !== activeId) void c.switchChatBranch(b.id); }}>
          {b.label}
        </button>,
        ...(look && b.id !== activeId ? [<IconButton key={`look-${b.id}`} icon="eye" size={12} label={`Look at ${b.label} in Replay without switching`} onClick={() => void c.openReplayPeek(b.id)} />] : []),
      ])}
      {canCompare && (
        <>
          <span style={{ flex: 1 }} />
          <button type="button" class="ag-compare-open" title="See this thread beside another one, from where they split" onClick={onCompare}><Icon name="columns" size={12} />Compare branches</button>
        </>
      )}
    </div>
  );
}

export function Chat({ c }: { c: Controller }) {
  const s = useCtl(c);
  // A long chat mounts its latest turns only; "Show earlier messages" mounts more, and the count resets with the chat.
  const [earlier, setEarlier] = useState<{ id?: string; at: ThreadWindow; reveal?: string }>({ at: LATEST });
  const items = s.conv?.items;
  const count = items?.length ?? 0;
  // Away and back again starts at the latest turns, however far back was read before.
  useEffect(() => setEarlier((x) => (x.id !== undefined && x.id !== s.conv?.id ? { at: LATEST } : x)), [s.conv?.id]);
  const mounted = mountedOf(count, earlier.id === s.conv?.id ? earlier.at : LATEST);
  /** Changes with what is mounted. */
  const mountKey = `${mounted.first}:${mounted.gap?.from ?? ""}:${mounted.gap?.to ?? ""}`;
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const at = items?.findIndex((x) => x.id === id) ?? -1;
      if (!items || !s.conv || at < 0 || mounted.has(at)) return;
      e.preventDefault();
      const conv = s.conv;
      setEarlier((x) => ({ id: conv.id, at: withItem(items.length, x.id === conv.id ? x.at : LATEST, at), reveal: id }));
    };
    document.addEventListener(REVEAL_ITEM, on);
    return () => document.removeEventListener(REVEAL_ITEM, on);
  }, [items, mountKey, s.conv]);
  useEffect(() => {
    if (!earlier.reveal) return;
    scrollToItem(earlier.reveal);
    setEarlier((x) => ({ ...x, reveal: undefined }));
  }, [earlier.reveal]);
  const wide = useWide(720);
  const [lookOpen, setLookOpen] = useState(false);
  const [asideOpen, setAsideOpen] = useState(false);
  const closeAside = useCallback(() => setAsideOpen(false), []);
  const closeLook = useCallback(() => setLookOpen(false), []);
  // The header's count is about the other chats: the open one shows its own approval card.
  const waiting = attention(s, { openChat: false });
  const waitingWords = [waiting.needs > 0 && `${waiting.needs} waiting on you`, waiting.unread > 0 && `${waiting.unread} unread`].filter(Boolean).join(", ");
  // The backdrop is a choice (settings `lookBackdrop`): the artwork, or the plain ground.
  const art = useLook().backdrop === "forest";
  // In Mini's shell the sidebar already lists the chats and the top band names the view: the list here starts closed.
  const [hosted] = useState(inShell);
  const roomy = useWide(1080);
  const railRoom = useWide(960);
  const [showList, setShowList] = useState<boolean | null>(null);
  const listOpen = showList ?? (hosted ? false : wide);
  const [page, setPage] = useState<"chat" | "tasks" | "mail" | "work" | "playbooks" | "bots" | "shared" | "highlights" | "search">("chat");
  // Shared chats (team/): its rows, page and dialog are there in a team workspace or project only.
  const team = useTeamDoor(c, () => setPage("shared"));
  // Details asked for by a shortcut or the command bar on another page come back with the chat they belong to.
  useEffect(() => {
    if (page === "chat") return;
    c.leavePage = () => setPage("chat");
    return () => { c.leavePage = undefined; };
  }, [c, page]);
  // The one bot sheet the chat owns: making a bot (blank, or from a template), or the settings of one bot, shown while
  // that bot's chat is open.
  const [studio, setStudio] = useState<{ make: string | undefined } | { settings: string } | null>(null);
  const [scrub, setScrub] = useState<{ convId: string; laterFrom?: string; focus?: NonNullable<UiState["replayFocus"]> } | null>(null);
  const settingsOf = studio && "settings" in studio ? studio.settings : undefined;
  // A bot was just made: its chat is open, and the next thing is to write to it. The sheet gives the keyboard back to a button that has gone.
  const [made, setMade] = useState(0);
  useEffect(() => {
    if (!made) return;
    const t = setTimeout(() => messageBox()?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [made]);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  // The palette and ⌘⇧X ask for this dialog through the controller.
  useEffect(() => { if (s.worktreeDialog) { setWorktreeOpen(true); c.set({ worktreeDialog: false }); } }, [s.worktreeDialog]);
  // Compare branches (AGT-23) stands in for the thread and composer of the chat it was opened on, until Back.
  const [compare, setCompare] = useState<{ convId: string; initial?: string } | null>(null);
  useEffect(() => { if (s.branchCompare) { if (s.conv) setCompare({ convId: s.conv.id }); c.set({ branchCompare: false }); } }, [s.branchCompare]);
  const closeCompare = useCallback(() => setCompare(null), []);
  const convId = s.conv?.id;
  const shares = useShares(c, team, convId);
  // Lines of this chat's checklist, or else its plan, that teammates took on (team/TipLine.tsx).
  const [helped, setHelped] = useState<ChecklistHelp | undefined>();
  const list = c.todoItems(), lines = ownLines(list, s.conv?.activePlan), onPlan = lines !== list;
  const said = s.conv?.items, reaches = useMemo(() => said ? reachesOf(said, shares.sent) : [], [said, shares.sent]);
  /** A message with the line under it up to which the team can read this chat. Beside it, not round it, so the message stays as it is. */
  const withReach = (id: string, message: ComponentChild): ComponentChild[] => {
    const { door } = team;
    if (!message || !door || !convId || scrubbing || replay !== undefined) return [message];
    return [message, ...reaches.filter((r) => r.after === id).map((r) => <LazyReachLine key={`reach-${r.share}`} c={c} door={door} reach={r} chatId={convId} />)];
  };
  useChatShown(c, team, convId, () => setPage("chat"));
  // The two panels off the top bar share one corner: another chat starts with neither open. A side question typed and not
  // asked is there again when its own chat is.
  useEffect(() => { setLookOpen(false); setAsideOpen(false); }, [convId]);
  // Replay's look at a set-aside branch belongs to the chat it was opened on: another chat puts it away.
  useEffect(() => { if (s.replayPeek && s.replayPeek.convId !== convId && typeof c.closeReplayPeek === "function") c.closeReplayPeek(); }, [convId]);
  useEffect(() => setCompare((cur) => (cur && cur.convId !== convId ? null : cur)), [convId]);
  useEffect(() => { if (settingsOf && settingsOf !== convId) setStudio(null); }, [convId]);
  const conv = s.conv;
  const underAnswer = useLiveCards(c, conv); // Labs: an app's own widget under an answer about it
  // Kept answers are in the chat list: asking for them from ⌘K opens it.
  useEffect(() => { if (s.chatFilter === "kept") setShowList(true); }, [s.chatFilter]);
  useEffect(() => { if (s.goPage) { setPage(s.goPage); c.set({ goPage: undefined }); } }, [s.goPage]);
  // A kept answer that was opened: its chat is on screen now, so the thread goes to it, after the thread has gone to its end.
  useEffect(() => {
    const to = s.keptOpen;
    if (!to || conv?.id !== to.chat) return;
    c.set({ keptOpen: undefined });
    setPage("chat");
    setCompare(null);
    if (!conv.items.some((it) => it.id === to.item)) { toast(c, "That answer is not in the part of the chat on screen. It may be on another branch."); return; }
    // From a search the find bar takes the thread to the words themselves, and goes on from there.
    setTimeout(() => { if (to.find) openFindInChat({ query: to.find, item: to.item }); else scrollToItem(to.item); }, 60);
  }, [s.keptOpen, conv]);
  // Search over everything said, asked for from ⌘K, the chat list or the find bar.
  useEffect(() => { if (s.saidSearch) { setPage("search"); setCompare(null); if (!wide) setShowList(false); } }, [s.saidSearch?.n]);
  const currentRun = conv?.lastRunId ? s.runs[conv.lastRunId] : undefined;
  const liveRun = s.session.running && s.session.conversationId === conv?.id ? s.runs[s.session.runId ?? ""] : undefined;
  const carryingRun = liveRun ?? currentRun;
  const foreign = !s.session.running && typeof c.foreignRun === "function" ? c.foreignRun() : undefined;
  // The top pill: the run's own status, or "Waiting for you" while it only waits on a sub-agent held on the person.
  const pillStatus = shownRunStatus(s, liveRun ?? currentRun);
  // A sub-agent's card opens it in the Agents list beside the thread, where there is one (the chat page).
  const viewAgent = typeof c.openAgents === "function" && page === "chat" ? (runId: string, id: string) => c.openAgents({ runId, id }) : undefined;
  const lastSeg = carryingRun?.segments[carryingRun.segments.length - 1] as { text?: string } | undefined;
  const tick = conv
    ? `${conv.items.length}:${carryingRun ? `${carryingRun.id}:${carryingRun.segments.length}:${lastSeg?.text?.length ?? 0}:${carryingRun.status}:${carryingRun.steps.length}` : ""}`
    : "";
  const { attach: attachScroll, el: scroll } = useStickToBottom(tick, conv?.id, conv?.items.reduce((n, it) => n + (it.kind === "user" ? 1 : 0), 0) ?? 0);
  // Preserve viewport scroll anchor when auto-prepending earlier messages so scrolling up never jumps.
  const earlierAnchor = useRef<{ h: number; top: number } | null>(null);
  /** The message the keyboard goes on to when the button it is on ("Show earlier messages") leaves with the last of them. */
  const readOn = useRef<string>();
  const onEarlier = () => !!document.activeElement?.closest(".ag-earlier");
  const loadEarlier = useCallback(() => {
    if (!s.conv) return;
    readOn.current = onEarlier() ? s.conv.items[mounted.first - 1]?.id : undefined;
    const convId = s.conv.id;
    const el = scroll.current;
    if (el) earlierAnchor.current = { h: el.scrollHeight, top: el.scrollTop };
    setEarlier((prev) => ({ id: convId, at: withEarlier(count, prev.id === convId ? prev.at : LATEST) }));
  }, [s.conv, scroll, mountKey]);
  /** The messages between an earlier part and the latest, from the side the person comes to them: up from below keeps the view where it is. */
  const gapEl = useRef<HTMLDivElement>(null);
  const loadBetween = useCallback(() => {
    const el = scroll.current;
    if (!s.conv || !el) return;
    const convId = s.conv.id;
    const view = el.getBoundingClientRect();
    const fromAbove = (gapEl.current?.getBoundingClientRect().top ?? view.bottom) > view.top + view.height / 2;
    if (!fromAbove) earlierAnchor.current = { h: el.scrollHeight, top: el.scrollTop };
    readOn.current = mounted.gap && onEarlier() ? s.conv.items[fromAbove ? mounted.gap.from : mounted.gap.to - 1]?.id : undefined;
    setEarlier((prev) => (prev.id === convId ? { id: convId, at: withBetween(count, prev.at, fromAbove) } : prev));
  }, [s.conv, scroll, mountKey]);
  useLayoutEffect(() => {
    const id = readOn.current, now = document.activeElement;
    readOn.current = undefined;
    const to = id && (!now || now === document.body) ? scroll.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`) : undefined;
    if (!to) return;
    to.tabIndex = -1;
    to.focus({ preventScroll: true });
  }, [mountKey, scroll]);
  useLayoutEffect(() => {
    const a = earlierAnchor.current;
    const el = scroll.current;
    if (!a || !el) return;
    earlierAnchor.current = null;
    const delta = el.scrollHeight - a.h;
    if (delta > 0) el.scrollTop = a.top + delta;
  }, [mountKey, scroll]);
  useScrollEdges(scroll, tick);
  useThreadSettle(scroll, page === "chat" ? convId : page, () => !!items?.some((x) => x.kind === "user" && justSent(x.at)));
  // The turn rail sits in the gutter beside the 760px thread: it needs the pane itself (not the window) to be wide enough to leave that gutter.
  const [paneRoom, setPaneRoom] = useState(true);
  useEffect(() => {
    const el = scroll.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Keep the 14px targets inside the thread when a recovery banner or composer grows.
    const measure = () => setPaneRoom(el.clientWidth === 0 || (el.clientWidth >= TURN_RAIL_PANE_MIN && el.clientHeight >= TURN_RAIL_MAX * 14));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [s.ready, page, conv?.id]);
  // Pinch to shorten (labs, `labsZoom`): a pinch on the conversation shortens the finished replies and folds the steps.
  const zoom = useChatZoom(c, convId);
  const scroller = useCallback(() => scroll.current, []);
  useAskAbout(c, scroller);
  useTypeToBox(page === "chat");
  const noModels = s.modelsLoaded && !s.models.length;
  // On a narrow screen the chat list is a drawer over the thread: picking a chat closes it.
  const drawer = !wide && listOpen;
  const closeDrawer = useCallback(() => { if (!wide) setShowList(false); }, [wide]);
  useDrawerKeys(drawer, closeDrawer);
  // A name is changed in the list, so "Rename this chat" from the command bar brings a hidden list up.
  useEffect(() => { if (s.renaming && !listOpen) setShowList(true); }, [s.renaming]);
  // A new chat is the hero: the full backdrop with the composer card in the middle of it. A thread keeps the forest as a
  // frame around the conversation, its text on smoked-glass cushions (`.ag-art-thread` in agent.css).
  // A chat that works by a setup has a second side: the Canvas, with its controls and the way of the work (work/deck/).
  const worksBy = page === "chat" && c.workPanel && !noModels ? workingSetupOf(conv, conv ? {} : { setup: s.setup }) : undefined;
  const [side, setSide] = useSide(c, conv?.id, !!worksBy), onCanvas = !!worksBy && side === "canvas";
  const hero = page === "chat" && s.ready && !conv && !noModels && !onCanvas;
  const heroPage = usePageStarters(c, hero);
  useIdeasNow(c, s, hero);
  const title = page === "chat" ? conv?.title || "New chat" : PAGE_TITLE[page];
  useEffect(() => {
    // The shell's top band shows this next to the app's name, for every view and not only a chat that was just opened.
    if (!s.ready) return;
    try {
      c.mini.ui.setTitle(title, "Agent");
    } catch {
      // outside the shell
    }
  }, [s.ready, title]);
  // Over the artwork the header is only its buttons, in the ink that reads on it.
  const onArt = hero ? "var(--on-art-2)" : undefined;
  const fail = (e: unknown) => c.set({ error: e instanceof Error ? e.message : String(e) });
  /** Opens a bot's settings, in its own chat: another bot's chat is opened first, and nothing is left waiting if it cannot be. */
  const editBot = (id: string) => {
    setStudio({ settings: id });
    if (id === convId) return;
    const drop = () => setStudio((cur) => (cur && "settings" in cur && cur.settings === id ? null : cur));
    void c.open(id).then((found) => { if (!found) drop(); }, (e) => { drop(); fail(e); });
  };
  // A bot's turns are shown as its own: its avatar and name before them, its state on the working row.
  const actor = conv?.bot ? botActor(s, conv) : undefined;
  const [looksFor, setLooksOf] = useState<string | null>(null);
  useBotLooks(c, s);
  const imode = s.interactionMode ?? "act";
  const branchCount = conv?.branches?.length ?? 0;
  const activeBranch = branchCount > 1 ? conv!.branches!.find((b) => b.id === (conv!.activeBranchId ?? MAIN_BRANCH_ID)) : undefined;
  const v2 = typeof c.toggleInspector === "function";
  // What the newest run that changed files left to look at, once nothing runs (afterChanges.tsx).
  const change = conv && !s.sessions[conv.id]?.running ? latestChange(conv) : undefined;
  // Replay (labs, `labsReplay`): the scrubber, the world view and the lab's own notes; absent while the lab is off.
  const replay = conv && typeof c.replayEnabled === "function" && c.replayEnabled() ? replayLocked(s) : undefined;
  // Go back (on): the list, the window that asks, and the note with Undo, whatever the Replay lab says.
  const checkpoints = typeof c.toggleCheckpoints === "function";
  // Replay's scrubber: open on this chat (and never while a run goes), with the item the preview dims the thread from.
  const scrubbing = replay === false && page === "chat" && conv && scrub?.convId === conv.id ? scrub : null;
  useEffect(() => { if (!scrubbing && scrub) setScrub(null); }, [!!scrubbing]);
  // A step row's "See the world here" or "Rewind to here" opens the scrubber at its turn (only while nothing runs).
  const focus = s.replayFocus;
  useEffect(() => {
    if (!focus) return;
    c.set({ replayFocus: undefined });
    if (replay !== false || page !== "chat" || !conv || focus.convId !== conv.id) return;
    setScrub((cur) => ({ convId: conv.id, ...(cur?.convId === conv.id && cur.laterFrom ? { laterFrom: cur.laterFrom } : {}), focus }));
  }, [focus?.n]);
  // Pins as places: a pinned chat keeps the message the person was reading; going back puts the view there (only the view).
  const itemIds = useMemo(() => items?.map((x) => x.id), [items]);
  const placeNote = useThreadPlace({
    convId, itemIds, start: mounted.first, mounted: mounted.has, active: page === "chat", tick, scroller,
    mountFrom: (at) => { if (items && convId) setEarlier((x) => ({ id: convId, at: withItem(items.length, x.id === convId ? x.at : LATEST, at) })); },
    showThread: () => setPage("chat"),
  });
  const laterIdx = scrubbing?.laterFrom && conv ? conv.items.findIndex((x) => x.id === scrubbing.laterFrom) : -1;
  const later = (i: number) => replayLaterProps(laterIdx >= 0 && i >= laterIdx);
  // The header keeps the list toggle, the run's state, Stop, Following, the palette, the Inspector, More and New chat on one
  // row at every width; the pages and the other tools are rows of More, each under its own name, the rarer ones behind
  // its "More…". A narrow column (a phone, a third-width pane) only crops the title and squares Stop: it never wraps.
  const mainRef = useRef<HTMLElement>(null);
  const compact = useCompactBar(mainRef);
  const togglePage = (p: "tasks" | "playbooks" | "bots" | "mail" | "work" | "shared" | "highlights") => setPage(page === p ? "chat" : p);
  // The chat list has rows for Tasks (with the count), Bots and Shared chats; while it is closed they are rows of More, and More carries the count.
  const goTo = (p: "tasks" | "bots" | "shared") => { togglePage(p); closeDrawer(); };
  const runningChats = Object.values(s.sessions).filter((x) => x.running).length;
  const moreAttention = !listOpen && runningChats > 1 ? `${runningChats} tasks running` : undefined;
  const pause = page === "chat" ? runPauseState(s) : undefined;
  // Playbooks are saved in a project: outside one they can only be read about, so they wait with the rarer rows.
  const inProject = !!c.mini.context?.project || !!team.door?.scope.projectId;
  const playbooks: BarItem = { icon: "book", label: "Playbooks", on: page === "playbooks", onPick: () => togglePage("playbooks") };
  const skillsToRead = waitingSkills(s.skills ?? []).length;
  const moreItems: BarItem[] = [
    ...(pause ? [{ icon: runPauseWords[pause.kind].icon, label: runPauseWords[pause.kind].label, onPick: () => pickRunPause(c, pause) }] : []),
    ...(!listOpen ? [{ icon: "list", label: "Tasks", on: page === "tasks", onPick: () => togglePage("tasks") }] : []),
    ...(team.door?.scope.capabilities.canWrite && page === "chat" && conv?.items.length && !kindRefusal(conv) ? [{ icon: "share", label: `Share with ${team.door.team}…`, onPick: () => team.door?.share(conv.id) }] : []),
    ...(page === "chat" && conv?.items.length ? [{ icon: "download", label: "Export this chat…", extra: !!team.door || !listOpen, onPick: () => c.set({ exportChat: { id: conv.id } }) }] : []),
    ...(s.convs.length ? [{ icon: "edit", label: "Highlights", on: page === "highlights", extra: true, onPick: () => togglePage("highlights") }] : []),
    ...(team.door && !listOpen ? [{ icon: "chat", label: "Shared chats", on: page === "shared", onPick: () => togglePage("shared") }] : []),
    ...(inProject ? [playbooks] : []),
    ...(!listOpen ? [{ icon: "agent", label: "Bots", on: page === "bots", onPick: () => togglePage("bots") }] : []),
    ...(c.ideas ? [{ icon: "sun", label: IDEAS_TITLE, on: !!s.ideas?.open, onPick: () => c.ideas.openSheet() }] : []),
    { icon: "wand", label: skillsToRead ? `Skills (${skillsToRead} to read)` : "Skills", on: s.skillsSheet.open, onPick: () => void c.openSkills() },
    { icon: "chat", label: "Prompts", on: !!s.promptLibrary, extra: !!team.door, onPick: () => void c.prompts.open() },
    { icon: "note", label: "Memory", on: s.memory.open, onPick: () => void c.openMemory() },
    ...(c.hooks ? [{ icon: "shield", label: "Your rules", on: !!s.hooksOpen, onPick: () => c.hooks.open() }] : []),
    ...(page === "chat" && conv ? [{ icon: "beside", label: "Side question", on: asideOpen, extra: !!team.door, onPick: () => { setLookOpen(false); setAsideOpen((v) => !v); } }] : []),
    ...(page === "chat" && conv?.items.length && checkpoints ? [{ icon: "history", label: "Go back", on: !!s.checkpointsOpen, onPick: () => c.toggleCheckpoints() }] : []),
    ...(replay !== undefined && page === "chat" && conv ? [{ icon: "history", label: "Replay", on: !!scrubbing, disabled: replay, extra: !!team.door, onPick: () => setScrub(scrubbing ? null : { convId: conv.id }) }] : []),
    // In a team the menu would go past ten rows: what is set once waits behind More….
    ...(team.door ? [{ icon: "pin", label: "Team prompts", extra: true, onPick: () => team.door?.prompts() }, { icon: "doc", label: "Team guidelines", extra: true, onPick: () => team.door?.guide() }] : []),
    ...(inProject ? [] : [{ ...playbooks, extra: true }]),
    { icon: "mail", label: "Bot mail", on: page === "mail", extra: true, onPick: () => togglePage("mail") },
    { icon: "kanban", label: "Bot work", on: page === "work", extra: true, onPick: () => togglePage("work") },
    ...(currentRun ? [{ icon: "eye", label: "See steps", extra: true, onPick: () => openRun(c, currentRun.id) }] : []),
    ...(typeof c.toggleFollowRemote === "function" ? [{ icon: "sync", label: "Chats from other devices", on: s.followRemote !== false, extra: true, onPick: () => c.toggleFollowRemote() }] : []),
    { icon: "download", label: "Import or export chats", extra: true, onPick: () => c.set({ importChats: true }) },
    { icon: "gear", label: "Appearance", on: lookOpen, extra: true, onPick: () => { setAsideOpen(false); setLookOpen((v) => !v); } },
  ];

  return (
    <TeamDoor.Provider value={team.door}><PlanHelp.Provider value={onPlan ? helped : undefined}>
    {team.door && Object.keys(shares.tells).length > 0 && <LazyBeacon key={team.door.scope.key} c={c} s={s} scope={team.door.scope} tells={shares.tells} />}
    <div class={`ag-shell ag-workspace${drawer ? " list-drawer" : ""}`}>
      {listOpen && <ConvList c={c} s={s} place={page === "tasks" || page === "bots" || page === "shared" ? page : undefined}
        onTasks={() => goTo("tasks")} onBots={() => goTo("bots")} onShared={team.door ? () => goTo("shared") : undefined}
        onNewBot={() => { setStudio({ make: undefined }); closeDrawer(); }} onPicked={closeDrawer} onNewWorktree={() => { setWorktreeOpen(true); closeDrawer(); }} />}
      {listOpen && !drawer && <ColumnResizer mini={c.mini} col="list" />}
      {drawer && <div class="ag-list-scrim" aria-hidden="true" onClick={() => setShowList(false)} />}
      <main ref={mainRef} class={`ag-main${hero ? (art ? " ag-hero" : " ag-hero ag-plain") : page === "chat" && art ? " ag-art-thread" : ""}`} data-mini-region="main" data-mini-region-label="Chat area">
        {page === "chat" && art && <DitherBackdrop variant={hero ? "hero" : "thread"} />}
        {lookOpen && <LookPanel mini={c.mini} onClose={closeLook} />}
        {asideOpen && page === "chat" && conv && <SideChat key={conv.id} c={c} onClose={closeAside} />}
        {/* The view's title is on screen in the shell's band only: here it is the heading a screen reader lands on. */}
        <h1 class="visually-hidden">{title}</h1>
        {page === "chat" && <RunAnnouncer s={s} conv={conv} run={carryingRun} name={actor?.name} />}
        <header class={`ag-head ag-topbar${hosted ? " hosted" : ""}${compact ? " ag-topbar-compact" : ""}`} data-mini-region="header" data-mini-region-label="Header">
          <span class="ag-list-toggle">
            <IconButton icon="sidebar" label={listOpen ? "Hide chats" : "Show chats"} expanded={listOpen} color={onArt} onClick={() => setShowList(!listOpen)} />
            {!listOpen && waiting.needs + waiting.unread > 0 && (
              <span class={`ag-attn${waiting.needs ? " needs" : ""}`} role="status" aria-label={waitingWords} title={waitingWords}>{waiting.needs + waiting.unread}</span>
            )}
          </span>
          {!hosted && (
            <>
              <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
              <span class="muted crumb-sep">/</span>
              <span class="title">{title}</span>
            </>
          )}
          {/* Done and stopped say nothing new: the thread's own card and footer already do. */}
          {page === "chat" && pillStatus && pillStatus !== "done" && pillStatus !== "stopped" && <StatusPill status={pillStatus} />}
          {page === "chat" && <WorksIn c={c} chat={conv} />}
          {page === "chat" && (imode !== "act" || activeBranch || conv?.forkOf || conv?.worktree) && (
            <span class="ag-topbar-badges">
              {imode !== "act" && <Pill kind="agent" icon={IMODE_INFO[imode].icon}>{IMODE_INFO[imode].label} mode</Pill>}
              {activeBranch && <Pill kind="neutral" icon="branch">{activeBranch.label}</Pill>}
              {conv?.forkOf && <Pill kind="neutral" icon="split">Fork</Pill>}
              {conv?.worktree && (
                <button type="button" class="ag-wt-pill" title={`Works in ${tidyPath(conv.worktree.path)}. Show the changes`} onClick={() => c.toggleInspector(true, "files")}>
                  <Pill kind="neutral" icon="branch">{conv.worktree.branch}</Pill>
                </button>
              )}
            </span>
          )}
          <span style={{ flex: 1 }} />
          {worksBy && <span class="ag-sides"><Segmented label="Chat or Canvas" value={side} onChange={setSide} items={[{ value: "chat", label: "Chat" }, { value: "canvas", label: "Canvas" }]} /></span>}
          {/* Narrow, Stop is a square button like the rest (its name is still "Stop"), so the bar holds one row. */}
          {page === "chat" && s.session.running && (compact
            ? <IconButton icon="stop" label="Stop" color={onArt} onClick={() => c.stop()} />
            : <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop</Button>)}
          {/* The open chat's run is another view's (started in the side panel): Stop reaches it through that view. */}
          {page === "chat" && foreign && !foreign.stale && (compact
            ? <IconButton icon="stop" label={s.foreignStop === foreign.runId ? "Stopping…" : "Stop"} title={foreignRunWords(foreign.ownerView).stopTitle} disabled={s.foreignStop === foreign.runId} color={onArt} onClick={() => void c.stopOpenRun()} />
            : (
              <Button size="sm" icon="stop" title={foreignRunWords(foreign.ownerView).stopTitle} disabled={s.foreignStop === foreign.runId} onClick={() => void c.stopOpenRun()}>
                {s.foreignStop === foreign.runId ? "Stopping…" : "Stop"}
              </Button>
            ))}
          {v2 && <IconButton icon="search" label="Search" shortcut="Mod+K" haspopup="dialog" expanded={!!s.paletteOpen} color={onArt} onClick={() => c.togglePalette()} />}
          {/* The details are the chat's and open beside it: on Tasks, Bots and the other pages the button had nothing to show. */}
          {v2 && page === "chat" && <IconButton icon="info" label="Details" active={!!s.inspectorOpen} pressed={!!s.inspectorOpen} color={onArt} onClick={() => c.toggleInspector()} />}
          <HeaderMore items={moreItems} color={onArt} attention={moreAttention} />
          {/* The chat list starts one too, in words, so the bar's button is for when it is closed. */}
          {!hero && (!listOpen || drawer) && <IconButton icon="plus" label="New chat" shortcut="Mod+Shift+O" color={onArt} onClick={() => { c.newChat(); setPage("chat"); }} />}
        </header>
        {team.door && team.guiding && <LazyTeamGuide key={team.door.scope.key} c={c} scope={team.door.scope} kept={team.door.kept} onKept={team.noted} onClose={team.closeGuide} />}
        {team.door && team.prompting && <LazyTeamPrompts key={team.door.scope.key} c={c} scope={team.door.scope} start={team.prompting.words} onClose={team.closePrompts} onUse={(text) => { team.closePrompts(); setPage("chat"); c.usePrompt(text); }} />}
        {(page === "shared" || team.sharing) && <LazyTeamChats c={c} door={team} page={page === "shared"} onOpenChat={(id) => { setPage("chat"); if (id && id !== convId) void c.open(id).catch(fail); }} />}
        {page === "shared" ? null : page === "search" ? <LazySaidSearch key={s.saidSearch?.n} c={c} s={s} start={s.saidSearch?.query ?? ""} onOpen={() => setPage("chat")} /> : page === "tasks" ? <LazyTasks c={c} onOpenChat={() => setPage("chat")} /> : page === "playbooks" ? <LazyPlaybooksPage c={c} onOpenChat={() => setPage("chat")} /> : page === "mail" ? <LazyMailView c={c} s={s} onNewBot={() => setStudio({ make: undefined })} /> : page === "work" ? <LazyWorkView c={c} s={s} onNewBot={() => setStudio({ make: undefined })} />
          : page === "highlights" ? <LazyHighlights c={c} s={s} onOpenChat={() => setPage("chat")} />
          : page === "bots" ? <BotsHome c={c} s={s} onOpen={(id) => { setPage("chat"); if (id !== convId) void c.open(id).catch(fail); }} onNew={(template) => setStudio({ make: template })} />
          : conv && compare && compare.convId === conv.id ? <LazyBranchCompare c={c} conv={conv} choices={compareChoices(conv, s.convs)} {...(compare.initial ? { initial: compare.initial } : {})} onBack={closeCompare} /> : <>
        {checkpoints && s.checkpointsOpen && conv && <CheckpointPicker key={conv.id} c={c} s={s} conv={conv} locked={replayLocked(s)} onClose={() => c.toggleCheckpoints(false)} />}
        {replay !== undefined && page === "chat" && conv && <ReplayBranchPeek c={c} s={s} conv={conv} locked={replay}
          {...(v2 ? { onCompare: (id: string) => { c.closeReplayPeek(); setCompare({ convId: conv.id, initial: `branch:${id}` }); } } : {})} />}
        {scrubbing && conv && <ReplayScrubber key={conv.id} c={c} s={s} conv={conv} locked={!!replay} {...(scrubbing.focus ? { focus: scrubbing.focus } : {})} onPreview={(laterFrom) => setScrub((cur) => (cur ? { ...cur, laterFrom } : cur))} onClose={() => setScrub(null)} />}
        {conv && <BranchBar c={c} s={s} conv={conv} {...(v2 ? { onCompare: () => setCompare({ convId: conv.id }) } : {})} />}
        {conv?.bot && <BotHeader c={c} s={s} conv={conv} onEdit={() => editBot(conv.id)} onLooks={() => setLooksOf(conv.id)} studio={!v2} />}
        {conv?.bot && <BotWorking key={`work-${conv.id}`} c={c} s={s} conv={conv} />}
        {conv?.bot && <LazyRecoveryBanner key={`rec-${conv.id}`} c={c} s={s} conv={conv} />}
        {conv?.bot && <LazyResponsibilities c={c} s={s} conv={conv} quiet />}
        {s.session.error && <FailureCard class="ag-session-error" title="The run stopped" happened={s.session.error}
          safe={s.session.text ? <>Your message is kept: “{s.session.text}”</> : "Nothing more runs until you send again."}
          todo="Check the run before resending." attrs={{ "data-mini-region": "session-error", "data-mini-region-label": "Run error" }} />}
        {onCanvas ? <LazyDeck key={worksBy.id} c={c} s={s} setup={worksBy} onSay={(text: string) => c.usePrompt(text)} /> : <div class="ag-thread-pane">
        {conv && page === "chat" && railRoom && paneRoom && longEnoughForRail(conv.items) && <TurnRail key={conv.id} items={conv.items} />}
        {conv && !!s.marks?.all[conv.id]?.pins.length && <LazyPinStrip key={`pins-${conv.id}`} c={c} s={s} chat={conv.id} />}
        <div class="ag-scroll mini-scroll-fade-top" ref={attachScroll} data-mini-region="thread" data-mini-region-label="Conversation">
          {!s.ready ? (
            <Waiting class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /><Skeleton width="40%" /></Waiting>
          ) : noModels && !conv ? (
            <NoModels c={c} />
          ) : !conv ? null : (
            <AgentViewContext.Provider value={viewAgent}>
            <ZoomRegion level={zoom.level} onLevel={zoom.setLevel} condenser={zoom.condenser} label="Replies" target={scroller} class="ag-zoom">
            <div class="ag-thread">
              {zoom.condenser && conv.items.some((it) => it.kind === "run") && (
                <div class="ag-zoom-bar"><ZoomControl level={zoom.level} onLevel={zoom.setLevel} label="Reply length" /></div>
              )}
              {conv.bot && !conv.items.length && <BotWelcome s={s} conv={conv} locked={noModels || !!s.failedSend} onSend={(text) => void c.send(text).catch(fail)} onProfile={() => c.openBotProfile(conv.id)} />}
              {mounted.first > 0 && (
                <div class="ag-earlier">
                  <AutoChunkSentinel key={mounted.first} enabled root={scroll.current} rootMargin="320px 0px" onReach={loadEarlier} />
                  <Button size="sm" kind="ghost" onClick={loadEarlier}>Show earlier messages ({mounted.first})</Button>
                </div>
              )}
              {conv.brought && mounted.has(0) && <BroughtThread key={`brought-${conv.id}`} b={conv.brought} />}
              {conv.items.flatMap((it, i) => withReach(it.id, !mounted.has(i) ? (mounted.gap?.from !== i ? null : (
                <div class="ag-earlier" key="between" ref={gapEl}>
                  <AutoChunkSentinel key={mountKey} enabled root={scroll.current} rootMargin="320px 0px" onReach={loadBetween} />
                  <Button size="sm" kind="ghost" onClick={loadBetween}>{mounted.gap.to - mounted.gap.from === 1 ? "Show the message in between" : `Show the ${mounted.gap.to - mounted.gap.from} messages in between`}</Button>
                </div>
                )) :
                it.kind === "user" ? (
                  <div key={it.id} data-item={it.id} {...later(i)}><h2 class="visually-hidden">You said</h2><UserMessage c={c} it={it} canEdit={editable(c, s, conv)} versions={v2 ? turnBranches(conv, it.id, i) : undefined} busy={!!s.sessions[conv.id]?.running} menu={v2} {...(v2 && forkBlock(s, conv) ? { forkBlocked: forkBlock(s, conv) } : {})} />{!conv.bot && !it.attachments?.length && !conv.items.slice(i + 1).some((x) => x.kind === "user") && <RuleOffer c={c} text={it.text} open={!!s.hooksOpen} />}</div>
                ) : it.kind === "note" ? (
                  <div class="note-line" key={it.id} data-item={it.id} {...(laterIdx >= 0 && i >= laterIdx ? { style: { opacity: 0.38 } } : {})}><span>{it.text}</span></div>
                ) : s.runs[it.runId] ? (
                  <div key={it.id} data-item={it.id} {...later(i)}>
                    <h2 class="visually-hidden">{actor?.name ?? "The agent"} answered</h2>
                    {actor && (!mounted.has(i - 1) || conv.items[i - 1]?.kind !== "run") && <BotTurn s={s} conv={conv} onProfile={() => c.openBotProfile(conv.id)} />}
                    <LiveRunBody runId={it.runId} c={c} by={actor} shareAnswer={!conv.bot && !conv.mailOf && !replay && !scrubbing}
                    {...(v2 && it.runId === conv.lastRunId && !s.session.running ? {
                      plan: planActions(c, conv.id),
                      onApplyFix: (_r, prompt) => c.applyReviewFix(prompt),
                      ...(i === conv.items.length - 1 && !conv.mailOf && !scrubbing ? { next: (r: Run, reply: string) => <AnswerNext c={c} run={r} reply={reply} chat={conv} itemId={it.id} sources={keptSources(r, runWasPrivate)} /> } : {}),
                    } : {})}
                    {...(v2 ? { menu: (r: Run, reply: string) => <MessageMenu c={c} itemId={it.id} text={reply} what="answer" run={r} onRoutine={makeRoutine(c, conv, r)} keepSteps={() => keepSteps(c, conv, r)} notes={{ id: conv.id, title: conv.title }} sources={keptSources(r, runWasPrivate)} board={runMayShare(r)} {...(forkBlock(s, conv) ? { forkBlocked: forkBlock(s, conv) } : {})}
                      /> } : {})}
                    {...(v2 && rewindable(conv, it.runId) && !onlyInGroups(s.runs[it.runId]?.steps ?? [], rewindable(conv, it.runId)!.files) ? { undo: (listed: boolean) => <Rewind c={c} cp={rewindable(conv, it.runId)!} listed={listed} locked={!!s.sessions[conv.id]?.running}
                      {...(change?.runId === it.runId ? { see: <SeeChanges c={c} s={s} conv={conv} change={change} receipt />, after: <CheckAgain c={c} conv={conv} change={change} /> } : {})} /> } : {})} />
                    {!conv.mailOf && !scrubbing && underAnswer(s.runs[it.runId], i === conv.items.length - 1 && !s.session.running, conv.items[i - 1]?.kind === "user" ? (conv.items[i - 1] as { text: string }).text : "")}
                    {s.workPanel?.w.outcome?.run === it.runId && !s.sessions[conv.id]?.running && !scrubbing && <LazyWorkDone key={`done-${it.runId}`} c={c} s={s} runId={it.runId} onCanvas={() => setSide("canvas")} />}
                    {!scrubbing && <AnswersLine c={c} s={s} conv={conv} runId={it.runId} last={i === conv.items.length - 1} />}
                    <PageAfter run={it.runId} />
                    <UseAnswer c={c} s={s} runIds={[it.runId]} />
                  </div>
                ) : s.session.running && it.runId === s.session.runId ? (
                  <Skeleton key={it.id} width="50%" />
                ) : (
                  <div key={it.id} data-item={it.id} {...later(i)}><UnreadReply c={c} id={it.runId} /></div>
                )),
              )}
              {!conv.bot && !scrubbing && <OpenAnswers c={c} s={s} conv={conv} />}
              {conv.bot && !scrubbing && replay === undefined && <LookThread c={c} s={s} conv={conv} locked={noModels || !!s.failedSend || !!s.sessions[conv.id]?.running} />}
              {conv.bot && !scrubbing && replay === undefined && <LookOffer key={`offer-${conv.id}`} c={c} s={s} conv={conv} onChange={() => setLooksOf(conv.id)} />}
              {/* Where the run is working, live: only once it is in an app, and floating at the edge while scrolled away. */}
              {!scrubbing && <RunPreview c={c} s={s} scroller={scroller} />}
              {c.mini.git && currentRun && showsWorktreeDone(conv, currentRun, !!s.sessions[conv.id]?.running) && (
                <WorktreeDoneCard key={`${conv.id}:${currentRun.id}`} c={c} conv={conv} run={currentRun} running={!!s.sessions[conv.id]?.running} />
              )}
              {placeNote && <div class="note-line" role="status" data-place-note=""><span>{placeNote}</span></div>}
              {s.contextReview && s.contextReview.convId === conv.id && <RunSummaryCard review={s.contextReview} />}
            </div>
            </ZoomRegion>
            </AgentViewContext.Provider>
          )}
        </div>
        {conv && page === "chat" && <JumpToLatest target={scroller} watch={conv.id} count={conv.items.length} />}
        {conv && page === "chat" && v2 && !conv.mailOf && !scrubbing && <LazyAnswerMarks key={`marks-${conv.id}`} c={c} s={s} conv={conv} target={scroller} onAll={() => setPage("highlights")} />}
        {conv && page === "chat" && <FindInChat target={scroller} chatId={conv.id} onAll={(q) => c.saidSearch.show(q)} rest={mounted.first > 0 || mounted.gap ? { key: mountKey, ids: () => conv.items.map((it) => it.id), texts: () => threadTexts(conv.items.filter((_, i) => !mounted.has(i)), s.runs) } : undefined} />}
        </div>}
        {conv?.bot && <LazyQuietChecks conv={conv} />}
        {s.customsLab && page === "chat" && carryingRun && <CustomsCarryingLine run={carryingRun} onOpen={() => openRun(c, carryingRun.id)} />}
        {s.customsLab && page === "chat" && !conv && s.customsArrival && <CustomsArrivalLine arrival={s.customsArrival} />}
        {page === "chat" && conv && !conv.items.length && <AskedHere c={c} conv={conv} />}
        {page === "chat" && conv && c.mini.git && <FolderCollisionNote conv={conv} s={s} onWorktree={() => setWorktreeOpen(true)} onMove={() => void c.moveToWorktree()} />}
        {team.door && Object.keys(team.door.asks).length > 0 && <LazyAnswerLine key={`ask-${team.door.scope.key}`} c={c} s={s} door={team.door} chatId={convId} />}
        {page === "chat" && team.door?.kept && !team.guiding && guideCovers(conv, { project: team.door.scope.projectId }) && <LazyGuideLine key={`guide-${team.door.scope.key}`} c={c} scope={team.door.scope} kept={team.door.kept} onSee={team.door.guide} />}
        {page === "chat" && conv && team.door && shares.here.length > 0 && <LazyTipLine key={`tip-${conv.id}`} c={c} scope={team.door.scope} chatId={conv.id} shares={shares.here} todo={lines} where={onPlan ? conv.activePlan?.status === "draft" ? "draft" : "plan" : "list"} onHelp={setHelped} onSee={team.see} />}
        {page === "chat" && conv && <AgentsStrip c={c} s={s} run={carryingRun} />}
        {(replay !== undefined || checkpoints) && page === "chat" && <div class="ag-above-box"><GoBackNote c={c} s={s} lab={replay !== undefined} /></div>}
        <Composer key={convId ?? `new-${s.newChatKey}`} c={c} s={s} onCanvas={onCanvas} {...(helped && !onPlan ? { help: helped } : {})} to={conv?.bot ? botName(conv) : undefined} onTasks={() => setPage("tasks")} hero={hero ? { tagline: heroTagline(s), starters: heroStarters(s, heroPage), now: <IdeasNow c={c} s={s} />, below: <><HeroBots c={c} s={s} onOpen={(id) => void c.open(id).catch(fail)} onAll={() => setPage("bots")} />{team.door && <LazyTeamNews key={team.door.scope.key} c={c} door={team.door} onAll={() => setPage("shared")} />}</> } : undefined} />
        </>}
        {s.memory.open && <LazyMemorySheet c={c} s={s} />}
        {s.skillsSheet.open && <LazySkillsSheet c={c} s={s} />}
        {s.ideas?.open && <LazyIdeasSheet c={c} />}
        {s.setupsSheet?.open && <LazySetupsSheet c={c} s={s} />}
        {s.hooksOpen && <LazyHooksSheet c={c} s={s} />}
        {s.modelCheck && <LazyModelCheck c={c} s={s} />}
        {s.answerPick && <LazyAnswerPick c={c} s={s} />}
        {s.diagnose && <LazyDiagnose c={c} s={s} composer />}
        {checkpoints && page === "chat" && s.goBack && <GoBack c={c} s={s} locked={replayLocked(s)} />}
        {/* The bar knows the pane: a dry run of the command the bar has selected, drawn from what the view holds. */}
        <AgentBarDryRun c={c} />
      </main>
      {v2 && page === "chat" && s.inspectorOpen && roomy && <ColumnResizer mini={c.mini} col="inspector" />}
      {v2 && page === "chat" && s.inspectorOpen && <LazyInspector c={c} s={s} sheet={!roomy} />}
      {v2 && (s.paletteOpen || s.shortcutsOpen) && <CommandPalette c={c} s={s} onTasks={() => setPage("tasks")} onSearch={(q) => c.saidSearch.show(q)} />}
      {v2 && s.studioOpen && <LazyBotStudioModal c={c} s={s} />}
      {studio && "make" in studio && <BotCreateSheet c={c} s={s} template={studio.make} onClose={() => setStudio(null)} onCreated={() => { setPage("chat"); setMade((n) => n + 1); }} />}
      {s.exportChat && <LazyExportChat key={`${s.exportChat.id} ${s.exportChat.item ?? ""}`} c={c} ask={s.exportChat} onClose={() => c.set({ exportChat: undefined })} />}
      {s.importChats && <LazyImportChats c={c} brought={s.broughtChats} onClose={() => c.set({ importChats: false, broughtChats: undefined })} />}
      {worktreeOpen && <LazyWorktreeDialog c={c} onClose={() => setWorktreeOpen(false)} />}
      {conv?.bot && settingsOf === conv.id && <LazyBotSettingsSheet key={conv.id} c={c} s={s} conv={conv} onClose={() => setStudio(null)} />}
      {conv?.bot && looksFor === conv.id && <LookSheet key={conv.id} c={c} s={s} conv={conv} onClose={() => setLooksOf(null)} onSettings={(tab) => { setLooksOf(null); c.openBotStudio(conv.id, tab); }} />}
      {s.profileBotId && <BotProfileModal c={c} s={s} onEdit={editBot} />}
      {(s.promptLibrary || s.promptFill) && <LazyPromptWindows c={c} s={s} />}
      {/* Outside the thread, so the chat list open over a narrow window does not cover it. */}
      <UndoNote c={c} s={s} />
    </div>
    </PlanHelp.Provider></TeamDoor.Provider>
  );
}
