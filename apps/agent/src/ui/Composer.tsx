import { shownRunStatus } from "./childRequests";
import { TextCount } from "./TextCount";
import { PART_WORDS } from "../core/askSet";
import { isCodingAgent } from "../core/project-folder";
import { attachmentDisplayName } from "../core/launch";
import { takeBack } from "../core/cable";
import { swapOnce } from "../core/seam-box";
// The composer: the message box with its pickers (context and images, mode, model and effort, Research, Double-check), the
// context meter, the queue, the token-budget question and the model's checklist above it. A new chat shows it as the
// hero card: smoked glass over the backdrop, its tools above it and the skills to run below it.
import { Button, Chip, ErrorNote, Icon, IconButton, ModelEffortSelector, Spinner, shortcutTitle, useFieldId, useFocusScope, useKeepClear, useLeaving, useListMotion, type EffortLevel, type ModelOption } from "@mini/kit";
import { listStep } from "@mini/kit/src/keys";
import { BotFaceOf } from "./BotFace";
import type { ComponentChildren, RefObject } from "preact";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { expandSlashTemplate, heldSkill, isAppSkill, isStarterSkill, skillByPlainName, slashSuggestions, starterSkillFits, usable, type SlashSuggestion } from "../core/skills";
import type { BotProposal } from "../core/bot-offer";
import type { TeamBotOffer } from "../core/team-bot-offer";
import { withSkill } from "../core/paletteSkills";
import { SKILL_INPUT_CHARS } from "../core/skillSteps";
import { ideaUntouched, type AgentIdea } from "@mini/types";
import { leftOutLine } from "../core/skillFromChat";
import { SAVE_AS_SKILL } from "./MessageMenu";
import { bringable } from "../core/chatBring";
import { pickedRefId } from "../core/picked";
import { REF_ICON } from "../core/sources";
import { dayLabel } from "../core/stream/days";
import { pastMessages, recallStep, type Recalled } from "./pastMessages";
import { ownPrompts, readyPrompts, slashLibrary } from "../core/promptLibrary";
import { BUILTIN_TEMPLATES, UI_SLASH_COMMANDS, mentionAt, type AtMention, type MentionKind } from "../core/templates";
import { CHAT_MODE_INFO, CHAT_MODES, chatModeOf, foldsWork, type ChatMode } from "../core/chat-mode";
import { INTERACTION_MODES, type BudgetQuestion, type InteractionMode, type Mode, type ModelInfo, type ProviderGroup, type SkillInfo, type PromptTemplate, type RunOwnerView } from "../core/types";
import { worthLooking } from "../core/team/asked";
import { SHARED_REF } from "../core/team/next";
import { slashPrompts, type TeamPrompt } from "../core/team/prompts";
import { readSettings } from "../core/settings";
import { workingSetupOf } from "../core/setups";
import { checkRequest } from "../core/harness/request";
import { modelKey } from "../platform/common";
import { type AppPick, attachPick, canPick, isAppMention, MAX_SHARED, sharePicks, suggestPicks, useAppMentions } from "./appMentions";
import { notesAction, suggestNotes, useNoteMentions, type NotePick } from "./noteMentions";
import { HeldMessage, connectModel, useHeldMessage } from "./NoModel";
import { type ChecklistHelp, TodoList, checklistOverBox, PRIVATE_CHIP, chipIcon, chipLock, kTokens, openModelSettings, openView, toast, toastError } from "./common";
import { FILE_SEARCH_WAIT_MS, NO_FILE_FOUND, PAGE_SUMMARY_PROMPT, SLASH_FILTERS, VIDEO_SUMMARY_PROMPT, attachedLine, fileSearchQuery, hasTeamSkills, lastRunTitle, savableLastRun, saveRunMessage, skillSource, slashSkillFilter, suggestPages, type FileMatch, type OpenTab, type PagePick, type SlashFilter } from "./composerAdd";
import { TOKEN_NOTE } from "./contextSummary";
import { MemoryPop, CompareSheet } from "../later";
import { besideHeld, besideRows, type BesideRow } from "./besideChips";
import type { AttachSource, BotCancelState, Controller, ForeignRun, SkillOfferUi, UiState } from "./controller";
import type { SkillAsk } from "./uiState";
import { foreignRunWords, viewKind, type RecoveredDraft } from "./uiState";
import { CompareChip, comparedCount } from "./CompareOffer";
import { ProjectDraftChoice } from "./ProjectDraftChoice";
import { ScheduleRows } from "./ScheduleRows";
import { HeroOrb } from "./DitherBackdrop";
import { chatFile, chatMarkdown, copyMarkdown, downloadMarkdown, exportFileName } from "./export";
import { EFFORT_INFO, effortFor } from "./effort";
import { picturesOf, useLargePicture } from "./Pictures";
import { PICKER_ACCEPT, dragHasFiles, fileNotHanded, imageFiles, imageSrc, shortName } from "./images";
import { OFFICE_ACCEPT, OFFICE_ATTACH, documentFiles, isTextFile } from "./officeText";
import { isSkillFileName } from "../core/skillFile";
import { takeSkillDrop } from "./skillDrop";
import { lazyModule } from "./lazy";
import { type Door, TeamDoor } from "./team/door";
import { RunSummaryCard } from "./RunSummaryCard";
import { ContextStrip, DictateButton, Listening, NowStrip, ToolChips, useDictation, useShades } from "./Shades";
import { dictationOffered, recognitionCtor } from "./shadesModel";
import { DictationFixed } from "./DictationFixed";
import { dictationWords } from "./dictationWords";
import { messageBox, useKeepFocus } from "./keyFocus";
import { useLook } from "./look";
import { runningPlaceholder } from "./shadesModel";
import { SteerAsk } from "./SteerAsk";
import { followUpChoiceOf, needsHow, runningWords, sendWhileRunning } from "./steerAskModel";
import { previewRun, usePorthole } from "./Porthole";
import { BoardStrip } from "./BoardStrip";
import { stainFlavourOf } from "./copy";
import { useCustomsPaste } from "./CustomsPaste";
import { queuedShown } from "./numbersShown";
import { TalkButton } from "./voiceCall";
import { keyOf, useWordsLand, whileAny } from "./motion";
import { type FileHit, pathLike, placeQuery, useFileMentions } from "./yourwork/files";
import { readPlace } from "./yourwork/place";

/** What the person is working on, in the Add menu: loads the first time that opens. */
const LazyFromYourWork = lazyModule(() => import("./yourwork/FromYourWork").then((m) => m.FromYourWork));
/** The context review above the composer, fetched when a review is first shown: a chat without one never loads it. */
const LazyContextReviewPanel = lazyModule(() => import("./ContextReviewPanel").then((m) => m.ContextReviewPanel));
/** Reads the prompts a team shares. Fetched with the first "/" in a team workspace. */
const LazyPromptList = lazyModule(() => import("./team/PromptList").then((m) => m.PromptList));
/** The work panel and the word check (ui/work/): only in a chat with a setup that says how to work. */
const LazyWorkPanel = lazyModule(() => import("./work/WorkPanel").then((m) => m.WorkPanel));
const LazyWordMarks = lazyModule(() => import("./work/WordCheck").then((m) => m.WordMarks));
const LazyWordLine = lazyModule(() => import("./work/WordCheck").then((m) => m.WordLine));
const LazyAskedLine = lazyModule(() => import("./team/AskedLine").then((m) => m.AskedLine));

// ---------------------------------------------------------------- menus

function Menu({ children, onClose, opener, label, align = "left", width = 280, below }: { children: ComponentChildren; onClose: () => void; opener: RefObject<HTMLButtonElement>; label: string; align?: "left" | "right"; width?: number; below?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { trap: true, autofocus: false, restore: false }); // Tab goes round in it: past its end the menu stayed open behind the page
  // Keep the whole menu inside the pane: the trigger can sit near either edge of a narrow window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const edge = 8;
    const over = r.right - (window.innerWidth - edge);
    const shift = over > 0 ? -over : r.left < edge ? edge - r.left : 0;
    // As tall as the space over (or under) its button allows, so the last rows are not below a fold when there is room for them.
    const box = opener.current?.getBoundingClientRect(), space = below ? window.innerHeight - (box?.bottom ?? 0) : box?.top;
    if (box?.top && space) el.style.maxHeight = `${Math.max(200, Math.min(560, Math.floor(space - LIST_MARGIN)))}px`;
    if (shift) el.style.transform = `translateX(${Math.round(shift)}px)`;
  }, []);
  useEffect(() => {
    const el = ref.current;
    (el?.querySelector("button") as HTMLButtonElement | null)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Return only the focus held by this menu. Outside dismissal keeps its own focus.
        const trigger = opener.current;
        if (el?.contains(el.ownerDocument.activeElement) && trigger?.isConnected && !trigger.disabled) {
          trigger.focus({ preventScroll: true });
        }
        onClose();
      }
      const at = document.activeElement;
      const steps = e.key === "ArrowDown" || e.key === "ArrowUp" || ((e.key === "Home" || e.key === "End") && !(at instanceof HTMLInputElement));
      if (steps) {
        const items = [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const to = listStep(e.key, items.indexOf(at as HTMLButtonElement), items.length, true);
        if (to !== null) items[to]?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      // A row that was picked goes with the menu: the keyboard is back on the button, or in the box while that is busy.
      if (el?.contains(document.activeElement)) (opener.current && !opener.current.disabled ? opener.current : messageBox())?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} />
      <div ref={ref} role="menu" aria-label={label} style={{ position: "absolute", [below ? "top" : "bottom"]: "calc(100% + 6px)", [align]: 0, width, maxWidth: "calc(100vw - 16px)", maxHeight: 360, overflow: "auto", borderRadius: "var(--r-xl)", background: "var(--pop)", boxShadow: "var(--pop-shadow)", padding: "var(--sp-15)", zIndex: 35, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
        {children}
      </div>
    </>
  );
}

/** How much the agent asks before it changes anything. The ids are the stored `Mode` values; the words are what a person reads. */
export const MODE_INFO: Record<Mode, { label: string; sub: string }> = {
  ask: { label: "Ask first", sub: "Asks before changing anything" },
  full: { label: "Make changes in Mini", sub: "Goes ahead inside Mini. Still asks before anything leaves Mini or is deleted" },
  read: { label: "Look only", sub: "Only reads; never changes anything" },
};

/** The permission a message box starts with; the button names a permission only when it is another one. */
const DEFAULT_PERMISSION: Mode = "ask";

/** The Mode menu's row for carrying the request out, among the single choices: "Work" there is the preset above it. */
const ACT_ROW = "Do it";

export const PLAN_FIRST_LABEL = "Plan before big jobs";
export const PLAN_FIRST_SUB = "You see the steps first. Small requests go straight ahead";

const RESEARCH_SUB = "Read more sources, cite them, allow more steps";

/** What a new conversation's message box asks in Act mode (the empty-thread hero): the question a first-time person answers. */
export const HERO_ACT_PLACEHOLDER = "What should Mini do?";

export const IMODE_INFO: Record<InteractionMode, { label: string; sub: string; icon: string; placeholder: string }> = {
  act: { label: "Work", sub: "Carries out the request", icon: "play", placeholder: "Ask the agent to do something" },
  plan: { label: "Plan", sub: "Investigates read-only and proposes a plan for you to approve", icon: "list", placeholder: "Describe what to plan; nothing changes until you approve" },
  review: { label: "Review", sub: "Reads and reports findings; changes nothing", icon: "eye", placeholder: "Say what to review; nothing is changed" },
};

/** What the Mode button and the empty box say for the two settings: a preset's words (Chat, Work, Vibe), else Plan's, Review's or Act's. */
export function modeWords(imode: InteractionMode, mode: Mode): { label: string; icon: string; placeholder: string; preset?: ChatMode } {
  const preset = chatModeOf(imode, mode);
  return preset ? { ...CHAT_MODE_INFO[preset], preset } : IMODE_INFO[imode];
}

/**
 * The one Mode menu. Chat, Work and Vibe come first (core/chat-mode.ts): each sets what the next message does and how much
 * it asks, together. "More ways to work" opens in place to the two settings on their own (Do it, Plan or Review; Ask first,
 * Make changes in Mini or Look only) and is open from the start when what is set is none of the three. Outside the hero,
 * Research and Double-check follow. The button names the preset, or the mode and any permission that is not the usual one.
 */
function ModePicker({ c, s, hero }: { c: Controller; s: UiState; hero?: boolean }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const imode = s.interactionMode ?? "act";
  const words = modeWords(imode, s.mode);
  const asks = words.preset || s.mode === DEFAULT_PERMISSION ? "" : MODE_INFO[s.mode].label;
  const [more, setMore] = useState(false);
  const moreOpen = more || !words.preset;
  // The row that opened the rest is gone once it has: the keyboard goes on to the first of the new rows.
  const moreHead = useRef<HTMLDivElement>(null);
  const byMore = useRef(false);
  const openMore = () => { byMore.current = true; setMore(true); };
  useLayoutEffect(() => {
    if (!more || !byMore.current) return;
    byMore.current = false;
    (moreHead.current?.nextElementSibling as HTMLElement | null)?.focus();
  }, [more]);
  // Outside the hero, Research and Ensemble live in this menu; the button's name says when either is on.
  const extras = hero ? "" : `${s.research ? ", Research on" : ""}${s.ensemble ? `, ${ENSEMBLE_LABEL} on` : ""}`;
  const planFirst = c.planFirst?.();
  // A chat's setup (core/setups.ts) is named first: it holds limits the other words cannot show.
  const setup = s.conv?.bot ? undefined : s.setup?.name;
  const row = (checked: boolean, onPick: () => void, label: string, sub: string, icon?: string) => (
    <button type="button" role="menuitemradio" aria-checked={checked} class="mrow" onClick={() => { onPick(); setOpen(false); }}>
      <span class="l">{icon && <Icon name={icon} size={14} />}{label}<span style={{ flex: 1 }} />{checked && <Icon name="check" size={14} />}</span>
      <span class="s">{sub}</span>
    </button>
  );
  return (
    <span style={{ position: "relative" }}>
      <button type="button" ref={opener} class="pick" aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${words.label}, ${MODE_INFO[s.mode].label}${extras}${setup ? `, setup ${setup}` : ""}`} onClick={() => { setMore(false); setOpen(!open); }}>
        {hero ? <span class="pick-k">Mode:</span> : <Icon name={words.icon} size={12} />}{setup && `${setup} · `}{words.label}{asks && ` · ${asks}`}<Icon name="down" size={hero ? 14 : 12} />
      </button>
      {open && (
        <Menu label="Mode" opener={opener} onClose={() => setOpen(false)}>
          {CHAT_MODES.map((m) => row(words.preset === m, () => c.setChatMode(m), CHAT_MODE_INFO[m].label, CHAT_MODE_INFO[m].sub, CHAT_MODE_INFO[m].icon))}
          {planFirst !== undefined && !moreOpen && (
            <button type="button" role="menuitemcheckbox" aria-checked={planFirst} class="mrow" onClick={() => void c.setPlanFirst(!planFirst)}>
              <span class="l"><Icon name="list" size={14} />{PLAN_FIRST_LABEL}<span style={{ flex: 1 }} />{planFirst && <Icon name="check" size={14} />}</span>
              <span class="s">{PLAN_FIRST_SUB}</span>
            </button>
          )}
          {!moreOpen && (
            <button type="button" role="menuitem" class="mrow" aria-expanded={false} onClick={openMore}>
              <span class="l"><Icon name="more" size={14} />More ways to work…</span>
              <span class="s">Plan first, review only, or set how much it asks</span>
            </button>
          )}
          {moreOpen && <>
          <div class="menu-head" ref={moreHead}>What it does</div>
          {INTERACTION_MODES.map((m) => row(imode === m, () => c.setInteractionMode(m), m === "act" ? ACT_ROW : IMODE_INFO[m].label, IMODE_INFO[m].sub, IMODE_INFO[m].icon))}
          <div class="menu-head">How much it asks</div>
          {(["ask", "full", "read"] as Mode[]).map((m) => row(s.mode === m, () => c.setMode(m), MODE_INFO[m].label, MODE_INFO[m].sub))}
          <div class="s muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-15) var(--sp-2)" }}>Settings › Agent › Access and your rules come first. Vibe goes on without asking only when “Make changes in Mini” is chosen there.</div>
          </>}
          {!hero && <>
            <div class="menu-head">Options</div>
            <button type="button" role="menuitemcheckbox" aria-checked={!!s.research} class="mrow" onClick={() => c.setResearch(!s.research)}>
              <span class="l"><Icon name="book" size={14} />Research<span style={{ flex: 1 }} />{s.research && <Icon name="check" size={14} />}</span>
              <span class="s">{RESEARCH_SUB}</span>
            </button>
            <button type="button" role="menuitemcheckbox" aria-checked={!!s.ensemble} class="mrow" onClick={() => c.setEnsemble?.(!s.ensemble)}>
              <span class="l"><Icon name="users" size={14} />{ENSEMBLE_LABEL}<span style={{ flex: 1 }} />{s.ensemble && <Icon name="check" size={14} />}</span>
              <span class="s">{ENSEMBLE_INFO}{s.session.running ? " Applies to a message that starts a new turn, not to steering this one." : ""}</span>
            </button>
          </>}
          {!s.conv?.bot && c.setups && (
            <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); void c.setups.open(); }}>
              <span class="l"><Icon name="gear" size={14} />{setup ? `Setup: ${setup}` : "Setups…"}</span>
              <span class="s">Saved choices for one kind of work.</span>
            </button>
          )}
        </Menu>
      )}
    </span>
  );
}

/** A name written as hyphenated capitalized words and a version reads as words: "Fable-5.2" is "Fable 5.2". An id like "gpt-4o-mini" stays as it is. */
export function displayModelName(label: string): string {
  return /^[A-Z0-9][A-Za-z0-9.]*(-[A-Z0-9][A-Za-z0-9.]*)+$/.test(label) ? label.replace(/-/g, " ") : label;
}

/**
 * A `family:tag` id (no spaces) reads as its family in title case, with the tag kept apart:
 * "inkling-2-mini:26b-a5b-q4" is "Inkling 2 Mini", tag "26b-a5b-q4". Any other name has no tag and is left to `displayModelName`.
 */
function familyAndTag(label: string): { name: string; tag?: string } {
  const m = /^([^\s:]+):(\S+)$/.exec(label);
  if (!m) return { name: displayModelName(label) };
  const [, family = "", tag] = m;
  return { name: family.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "), tag };
}

/** The one spelling of a model's name: the card, the thread composer, the menu and the button's label all use it. */
export function modelLabel(m: ModelInfo): string {
  return familyAndTag(m.name ?? m.id).name;
}

/** The model's name as the host gives it, for the button's tooltip: the one place a raw id may show. */
const modelFullName = (m: ModelInfo) => m.name ?? m.id;

/** The room kept between a popover and the pane's edge: half of what `.effort-pop`'s `max-width` leaves. */
const POP_EDGE = 12;

/** A popover that is not a menu (it holds a radio group and a slider): Escape or a click outside closes it and focus goes back. */
function Pop({ children, onClose, label, width = 300 }: { children: ComponentChildren; onClose: () => void; label: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // Tab goes round in it. Past its end it left the pane, with the popover still open and Escape no longer heard.
  useFocusScope(ref, { trap: true, autofocus: false, restore: false });
  // It opens at its button and moves left as far as it must to stay in the pane: in a side panel the button is near the middle.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      el.style.left = "0px";
      const box = el.getBoundingClientRect(), room = document.documentElement.clientWidth - POP_EDGE;
      el.style.left = `${Math.round(Math.max(Math.min(0, room - box.right), POP_EDGE - box.left))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [width]);
  useEffect(() => {
    const el = ref.current;
    const back = document.activeElement as HTMLElement | null;
    (el?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="slider"], button') ?? el)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      back?.focus?.();
    };
    // Outside the popover and its trigger (the wrapping element): the trigger toggles on its own.
    const away = (e: Event) => { if (!el?.parentElement?.contains(e.target as Node)) onClose(); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away, true); };
  }, []);
  return (
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} class="effort-pop" style={{ width }}>
      {children}
    </div>
  );
}

/** The many-rayed spark in front of the model's name on the hero card. */
const Spark = () => (
  <svg class="pick-spark" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <path d="M8 1.6v12.8M1.6 8h12.8M3.5 3.5l9 9M12.5 3.5l-9 9M5.5 2.1l5 11.8M10.5 2.1l-5 11.8M2.1 5.5l11.8 5M2.1 10.5l11.8-5" />
  </svg>
);
/** `<>`: what marks a skill chip. */
const Chevrons = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5.6 4.6L2.4 8l3.2 3.4M10.4 4.6L13.6 8l-3.2 3.4" />
  </svg>
);

const modelSub = (m: ModelInfo, grouped = false) =>
  [familyAndTag(m.name ?? m.id).tag ?? "", grouped ? "" : m.provider, !grouped && m.providerKind && m.providerKind !== m.provider ? m.providerKind : "", m.contextWindow ? `${kTokens(m.contextWindow)} context` : "", m.default ? "default" : ""].filter(Boolean).join(" · ");

/**
 * The picker's options, grouped under each provider's name ("Claude Code · naga", "Codex", "Ollama") once
 * the host lists providers, with one disabled chip per provider that cannot be used now, carrying its reason.
 * An older host lists no providers: the flat list, as before.
 */
export function modelOptions(models: ModelInfo[], providers: ProviderGroup[] = []): ModelOption[] {
  if (!providers.length) return models.map((m) => ({ id: modelKey(m), label: modelLabel(m), sub: modelSub(m) || undefined }));
  const named = new Map(providers.map((p) => [p.id, p.name ?? p.id]));
  const options: ModelOption[] = models.map((m) => ({
    id: modelKey(m),
    label: modelLabel(m),
    sub: modelSub(m, true) || undefined,
    group: m.provider ? named.get(m.provider) ?? m.provider : undefined,
  }));
  for (const p of providers) {
    if (p.available) continue;
    options.push({ id: `unavailable:${p.id}`, label: "Unavailable", group: p.name ?? p.id, disabled: true, reason: p.reason ?? "Can't be reached right now." });
  }
  return options;
}

/** What to say about the model a kept message was set to use: nothing when it is available, never the raw route. */
function recoveredModelStatus(s: UiState, key: string): string | undefined {
  if (s.modelsError) return "Model availability could not be checked.";
  if (!s.modelsLoaded) return "Checking whether that model is available.";
  const model = s.models.find(m => modelKey(m) === key);
  return model && !s.modelProviders?.some(p => p.id === model.provider && !p.available)
    ? undefined : "This was set to use a model that isn't available now.";
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** How much of an unsent message its note quotes (the whole of it is in the tooltip). */
const QUOTE_CHARS = 80;
/** An unsent message as a note quotes it: its first words in quotes, and its attachments only when there are some. */
function unsentQuote(text: string, attachments: number): string {
  const words = text.trim();
  const files = attachments > 0 ? count(attachments, "attachment") : "";
  if (!words) return files ? `${files}, no text` : "";
  return `“${words.length > QUOTE_CHARS ? `${words.slice(0, QUOTE_CHARS)}…` : words}”${files ? ` · ${files}` : ""}`;
}
/** Plain words for what became of each kind of kept message. */
const KEPT_KIND_WORDS: Record<RecoveredDraft["kind"], string> = {
  draft: "You didn't finish typing this.",
  failed: "This didn't start.",
  sending: "This may already have been sent: check your chats first.",
};

/** Model and reasoning effort in one place: the kit's selector (model chips, effort detents) plus a way to Settings › Models. */
function ModelPicker({ c, s, hero }: { c: Controller; s: UiState; hero?: boolean }) {
  const [open, setOpen] = useState(false);
  const picked = s.recoveredDraftModel?.chosen ?? s.recoveredDraftModel?.original ?? s.model;
  const cur = s.models.find((m) => modelKey(m) === picked);
  const unavailable = !!picked && s.modelsLoaded && !s.modelsError &&
    (!cur || s.modelProviders?.some(provider => provider.id === cur.provider && !provider.available));
  const label = unavailable ? `${cur ? modelLabel(cur) : picked} · unavailable`
    : cur ? modelLabel(cur) : s.modelsError ? "Models unavailable" : s.models.length ? "Model" : "No model";
  // Older states (and tests) may carry only `thinking`; the effort shown follows it.
  const effort: EffortLevel = s.effort ?? effortFor(s.thinking);
  const info = EFFORT_INFO[effort];
  // The button names the effort only when it is not the one the person's settings start from.
  const usual = effortFor(readSettings(c.mini?.settings).thinking);
  const fullName = cur ? modelFullName(cur) : picked;
  const options = modelOptions(s.models, s.modelProviders);
  // With no model there is nothing to pick and no effort to set: the button is the way to connect one.
  if (s.modelsLoaded && !s.models.length && !s.modelsError && !picked) return (
    <span class="pick-model">
      <button type="button" class="pick" onClick={() => connectModel(c)}>
        <span class="pick-model-ic" aria-hidden="true"><Icon name="plus" size={12} /></span><span class="pick-label">Connect a model</span>
      </button>
    </span>
  );
  return (
    <span class="pick-model" style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="dialog" aria-expanded={open} aria-label={`Model: ${label === "Model" ? "none chosen" : label}, effort ${info.label}`} title={cur || unavailable ? `${fullName}${unavailable ? " · unavailable" : ""} · effort ${info.label}` : undefined} onClick={() => setOpen(!open)}>
        {hero ? <Spark /> : <span class="pick-model-ic" aria-hidden="true"><Icon name="cpu" size={12} /></span>}
        <span class="pick-label">{label}</span>
        {effort !== usual && (hero ? <span class="pick-k">({info.label})</span> : <><span class="pick-sep" aria-hidden="true" /><Icon name="zap" size={12} />{info.label}</>)}
        <Icon name="down" size={hero ? 14 : 12} />
      </button>
      {open && (
        <Pop label="Model and effort" onClose={() => setOpen(false)} width={300}>
          <ModelEffortSelector models={options} model={picked} onModelChange={(id) => s.recoveredDraftModel ? c.chooseRecoveredDraftModel(id, s.recoveredDraftModel) : c.setModel(id)} effort={effort} onEffortChange={(e) => c.setEffort(e)} label="Model and effort" />
          {!s.models.length && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-05) var(--sp-1)" }}>
            {s.modelsError ? "Could not check available models." : "No models yet. Effort applies once you add one."}
          </div>}
          <div class="s muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-05) var(--sp-1)", lineHeight: "var(--lh)" }}>{info.sub} Models without reasoning ignore effort; reasoning shows collapsed in the thread.</div>
          <div style={{ height: 1, background: "var(--hair)", margin: "var(--sp-05) 0" }} />
          {!s.conv?.bot && !s.session.running && s.models.length > 1 && typeof c.answers === "function" && <button type="button" class="mrow" onClick={() => { setOpen(false); void c.answers((a) => a.openPick()); }}>
            <span class="l"><Icon name="columns" size={14} />Compare answers…</span>
            <span class="s">Ask two or three models at once, then keep one.</span>
          </button>}
          {!s.conv?.bot && !!s.conv?.lastRunId && !s.session.running && s.models.length > 1 && typeof c.openModelCheck === "function" && <button type="button" class="mrow" onClick={() => { setOpen(false); void c.openModelCheck(); }}>
            <span class="l"><Icon name="cpu" size={14} />Move to another model…</span>
            <span class="s">Try your last messages on it before you switch.</span>
          </button>}
          {!s.models.length && !s.modelsError && <button type="button" class="mrow" onClick={() => { setOpen(false); connectModel(c); }}>
            <span class="l"><Icon name="cpu" size={14} />Connect a model…</span>
          </button>}
          <button type="button" class="mrow" onClick={() => { setOpen(false); openModelSettings(c); }}>
            <span class="l"><Icon name="gear" size={14} />Model settings…</span>
          </button>
        </Pop>
      )}
    </span>
  );
}

/** How full the chat's memory is. A press shows what fills it and what to do about it (ChatMemory.tsx). */
export function ContextMeter({ c, s, inPlace }: { c: Controller; s: UiState; inPlace?: boolean }) {
  const [open, setOpen] = useState(false);
  const m = c.contextMeter();
  if (!m) return null;
  const pct = Math.min(100, Math.round(m.ratio * 100));
  const label = `Conversation memory ${m.estimated ? "about " : ""}${pct}% full`;
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class={`meter${m.near ? " near" : ""}`} title={`${label}. See what fills it.`} aria-label={`${label}. See what fills it`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {s.compacting ? <Spinner size={10} /> : <span class="meter-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>}
        <span>{pct}%</span>
      </button>
      {open && <Pop label="Conversation memory" onClose={() => setOpen(false)} width={300}><MemoryPop c={c} s={s} inPlace={inPlace} onClose={() => setOpen(false)} /></Pop>}
    </span>
  );
}

/** What the card says: a run at its token budget, or at the money it may spend. */
function budgetWords(q: BudgetQuestion, step: number): { label: string; lead: string; more: string } {
  if (!q.money) return { label: "Token budget reached", lead: `This run has used ${kTokens(q.used)} tokens`, more: `Its budget is ${kTokens(q.limit)}. Continue for another ${kTokens(Math.max(1, step))}, or stop here and keep what it found.` };
  const spent = q.used < 0.005 ? "almost nothing" : `${q.money.about ? "about " : ""}$${q.used.toFixed(2)}`, limit = `$${q.limit.toFixed(2)}`;
  return {
    label: "Spending limit reached",
    lead: `This run has cost ${spent}`,
    more: `${q.used < q.limit ? `The next step could go over your ${limit} limit.` : `Your limit is ${limit}.`} Continue up to $${q.money.raised.toFixed(2)}, or stop here and keep what it found.`,
  };
}

/** A run reached what it may use: continue for another budget's worth, or stop. */
export function BudgetCard({ c, s }: { c: Controller; s: UiState }) {
  const q = s.budgetAsks?.find((x) => x.runId === s.session.runId);
  if (!q || !s.session.running || s.session.waiting) return null;
  const w = budgetWords(q, c.budgetStep());
  return (
    <div class="req" role="alertdialog" aria-label={w.label}>
      <Icon name="warn" size={16} color="var(--agent-ink)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">{w.lead}</div>
        <div class="sub">{w.more}</div>
        <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
          <Button size="sm" kind="primary" onClick={() => c.answerBudget("continue", q)}>Continue</Button>
          <Button size="sm" onClick={() => c.answerBudget("stop", q)}>Stop</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A task typed again and again may become a skill: the offer, then "Writing the skill…", then the draft to review (name,
 * description, steps) and the line that says it is saved. It appears without taking focus from the composer; after that, when
 * the button the person pressed goes away with its phase, focus stays in the card. When the card itself goes away from a press
 * (Not now, Cancel), focus goes back to the composer (`focusComposer`) instead of falling to the page.
 */
export function SkillOfferCard({ c, s, focusComposer }: { c: Controller; s: UiState; focusComposer?: () => void }) {
  const o = s.skillOffer;
  if (!o || o.convId !== s.conv?.id) return null;
  return <SkillOfferBody c={c} o={o} focusComposer={focusComposer} />;
}

function SkillOfferBody({ c, o, focusComposer }: { c: Controller; o: SkillOfferUi; focusComposer?: () => void }) {
  const card = useRef<HTMLElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (!shown.current) { shown.current = true; return; }
    const at = document.activeElement;
    // Focus is still somewhere (the composer, another control): leave it. Only a pressed button that went away drops it.
    if (at && at !== document.body && document.contains(at)) return;
    (card.current?.querySelector<HTMLElement>("input, button:not(:disabled)") ?? card.current)?.focus();
    // "Make my own instead" swaps one introduction for the other in the same phase. A team's bot arriving on the offer moves nothing.
  }, [o.phase, o.phase === "meet" && !!o.team]);
  const draft = o.draft;
  const leave = () => { focusComposer?.(); c.cancelSkillOffer(); };
  return (
    <section ref={card} class="req" aria-label={o.phase === "meet" || o.phase === "admitting" ? "Add this bot?" : "Turn this into a skill?"} tabIndex={-1}>
      <Icon name={o.phase === "meet" || o.phase === "admitting" ? "agent" : "wand"} size={16} color="var(--agent-ink)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        {o.phase === "offer" && <>
          <div class="q" role="status">{!o.bot ? "Turn this into a skill?" : o.bot.kind === "existing" ? `Ask ${o.bot.name} for this?` : "Have this done for you?"}</div>
          <div class="sub">{`You've asked for something like “${o.title}” ${o.count} times in the last two weeks.`}{o.bot?.kind === "new" && ` A bot could do it ${lowerFirst(o.bot.when)}.`}{o.bot?.kind === "existing" && " That bot already does this kind of work."}{o.bot?.kind === "new" && <span role="status">{o.team && ` ${o.team.bot.org || "Your team"} has one: ${o.team.bot.name}.`}</span>}</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
            <Button size="sm" onClick={() => { focusComposer?.(); void c.dismissSkillOffer(); }}>Not now</Button>
            {o.canSkill !== false && <Button size="sm" kind={o.bot ? undefined : "primary"} onClick={() => void c.acceptSkillOffer()}>Make a skill</Button>}
            {/* One button: a look at the team's bots can turn the first into the second, and focus stays on it. */}
            {o.bot && <Button size="sm" kind="primary" onClick={() => (o.bot?.kind === "existing" ? void c.askBotInstead() : c.meetBot())}>{o.bot.kind === "existing" ? `Ask ${o.bot.name}` : "Meet the bot"}</Button>}
          </div>
        </>}
        {(o.phase === "meet" || o.phase === "admitting") && o.team && <TeamBotIntroduction c={c} o={o} team={o.team} onNotNow={() => { focusComposer?.(); void c.dismissSkillOffer(); }} />}
        {(o.phase === "meet" || o.phase === "admitting") && !o.team && o.bot?.kind === "new" && <BotIntroduction c={c} o={o} bot={o.bot} onNotNow={() => { focusComposer?.(); void c.dismissSkillOffer(); }} />}
        {o.phase === "drafting" && <>
          <div class="q" role="status">Writing the skill…</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
            <Button size="sm" onClick={leave}>Cancel</Button>
          </div>
        </>}
        {(o.phase === "preview" || o.phase === "saving") && draft && <SkillPreview c={c} o={o} draft={draft} onCancel={leave} />}
        {o.phase === "saved" && draft && <div class="q" role="status">{`/${draft.name} saved. The Agent uses it when a task fits, or type / to pick it.`}</div>}
      </div>
    </section>
  );
}

/**
 * What a skill needs before it starts, one box for each `{{input}}` in its text. Shown only while the message in the box still
 * runs that skill; Start sends the message with the values in the skill's own text.
 */
export function SkillAskCard({ ask, onStart, onCancel }: { ask: SkillAsk; onStart: (values: Record<string, string>) => void; onCancel: () => void }) {
  const id = useFieldId("skill-ask");
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const [missing, setMissing] = useState("");
  useEffect(() => { form.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [ask.name]);
  return (
    <form ref={form} class="req" aria-labelledby={`${id}-title`}
      onSubmit={(e) => {
        e.preventDefault();
        if (composing.current) return;
        const data = new FormData(e.currentTarget);
        const values = Object.fromEntries(ask.inputs.map((i) => [i.name, String(data.get(i.name) ?? "").trim()]));
        const empty = ask.inputs.find((i) => !values[i.name]);
        if (!empty) { onStart(values); return; }
        setMissing(empty.name);
        document.getElementById(`${id}-${empty.name}`)?.focus();
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        if (!composing.current && !e.isComposing && e.keyCode !== 229) onCancel();
      }}>
      <Icon name="wand" size={16} color="var(--agent-ink)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q" id={`${id}-title`} role="status">{`What should /${ask.name} use?`}</div>
        {ask.inputs.map((i) => (
          <div key={i.name}>
            <label class="lbl" for={`${id}-${i.name}`}>{i.label}</label>
            <input id={`${id}-${i.name}`} name={i.name} class="inp" maxLength={SKILL_INPUT_CHARS} autocomplete="off"
              aria-invalid={missing === i.name ? true : undefined} aria-describedby={missing === i.name ? `${id}-missing` : undefined}
              onInput={() => { if (missing === i.name) setMissing(""); }} />
            {missing === i.name && <div id={`${id}-missing`} class="sub" role="alert">Fill this in to start.</div>}
          </div>
        ))}
        <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
          <Button size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" kind="primary" type="submit">Start</Button>
        </div>
      </div>
    </form>
  );
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/**
 * A bot asks to be let in: what it would do, when, what it may touch and what each time costs. It does not exist yet; "Add this
 * bot" makes it, and it still runs only when asked until its schedule is turned on in its own chat.
 */
function BotIntroduction({ c, o, bot, onNotNow }: { c: Controller; o: SkillOfferUi; bot: BotProposal; onNotNow: () => void }) {
  const id = useFieldId("bot-offer");
  const name = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const busy = o.phase === "admitting";
  const admit = () => { if (!busy && !composing.current && name.current) void c.admitBot(name.current.value); };
  return (
    <>
      <div class="q" role="status">Hello. I could do this for you {lowerFirst(bot.when)}.</div>
      <label class="lbl" for={id}>My name</label>
      <input ref={name} id={id} class="inp" defaultValue={bot.name} disabled={busy} aria-invalid={o.error ? true : undefined} aria-describedby={o.error ? `${id}-error` : undefined}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); admit(); } }} />
      <ul class="sub" style={{ margin: "var(--sp-2) 0 0", paddingLeft: "var(--sp-4)" }}>
        <li>I'd be asked: “{bot.prompt.length > 160 ? `${bot.prompt.slice(0, 160)}…` : bot.prompt}”</li>
        <li>{bot.uses.length ? `I'd read what you can, and ask you before I use: ${bot.uses.join(", ")}.` : "I'd only read. I couldn't change or send anything."}</li>
        <li>Each time took about {kTokens(bot.tokens)} tokens so far.</li>
        <li>I'd start on my own only after you turn that on in my chat.</li>
      </ul>
      {o.error && <div id={`${id}-error`} class="sub" role="alert">{o.error}</div>}
      <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
        <Button size="sm" disabled={busy} onClick={onNotNow}>Not now</Button>
        <Button size="sm" kind="primary" disabled={busy} onClick={admit}>{busy ? "Adding…" : "Add this bot"}</Button>
      </div>
    </>
  );
}

/** Names shown before the rest are counted: a bot may be published with many actions. */
const TEAM_USES_SHOWN = 5;

/**
 * A bot the person's team published, that does the work on the card. Mini says who made it, what it would do and what it may use,
 * and its instructions can be read first: they are another person's words, and nothing here uses them until "Add this bot".
 */
function TeamBotIntroduction({ c, o, team, onNotNow }: { c: Controller; o: SkillOfferUi; team: TeamBotOffer; onNotNow: () => void }) {
  const { bot, uses } = team;
  const busy = o.phase === "admitting";
  const names = uses.names.slice(0, TEAM_USES_SHOWN), more = uses.names.length - names.length;
  return (
    <form style={{ overflowWrap: "anywhere" }} aria-label={bot.name} onSubmit={(e) => { e.preventDefault(); if (!busy) c.teamBotAct((t) => t.add()); }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || busy) return;
        e.stopPropagation();
        c.teamBotAct((t) => t.back());
      }}>
      <div class="q" role="status">{bot.name} could do this for you.</div>
      <div class="sub">{`Published${bot.publisher ? ` by ${bot.publisher}` : ""} for ${bot.org || "your team"}. You get your own copy here.`}</div>
      <ul class="sub" style={{ margin: "var(--sp-2) 0 0", paddingLeft: "var(--sp-4)" }}>
        {bot.role && <li>What it is for: {bot.role}{bot.identity?.tagline && bot.identity.tagline !== bot.role ? `. ${bot.identity.tagline}` : ""}</li>}
        <li>{bot.mode === "read" ? "It only reads. It can't change or send anything."
          : uses.anything ? "It may use any of your apps, and follows your settings on what to ask you first."
            : names.length ? `It reads what you can. To change something it may use: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}. It follows your settings on what to ask you first.`
              : "It reads what you can. What it was made to change is not in this Mini."}</li>
        {bot.model && <li>It uses the model {bot.model}. You can change that in its settings.</li>}
        <li>{bot.scheduleHint ? `It is meant to run “${bot.scheduleHint}”, and does so only after you turn that on in its chat.` : "It starts on its own only after you turn that on in its chat."}</li>
      </ul>
      <details class="sub" style={{ marginTop: "var(--sp-2)" }}>
        <summary>Read its instructions</summary>
        <textarea class="inp" readOnly rows={6} aria-label="Its instructions" value={bot.instructions} style={{ marginTop: "var(--sp-1)" }} />
      </details>
      {o.error && <div class="sub" role="alert">{o.error}</div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
        <Button size="sm" disabled={busy} onClick={onNotNow}>Not now</Button>
        <Button size="sm" disabled={busy} onClick={() => c.teamBotAct((t) => t.mine())}>Make my own instead</Button>
        <Button size="sm" kind="primary" type="submit" disabled={busy}>{busy ? "Adding…" : "Add this bot"}</Button>
      </div>
    </form>
  );
}

/** The draft, to read before it is saved: the name can be changed; the steps are behind a disclosure. */
function SkillPreview({ c, o, draft, onCancel }: { c: Controller; o: SkillOfferUi; draft: NonNullable<SkillOfferUi["draft"]>; onCancel: () => void }) {
  const nameId = useFieldId("skill-offer-name");
  const stepsId = `${nameId}-steps`;
  const [name, setName] = useState(draft.name);
  const nameField = useRef<HTMLInputElement>(null);
  const composingNow = useRef(false);
  const [composing, setComposing] = useState(false);
  const compose = (active: boolean) => { composingNow.current = active; setComposing(active); };
  const [open, setOpen] = useState(!!o.fromChat);
  const stepsField = useRef<HTMLTextAreaElement>(null);
  const edited = useRef(false);
  const saving = o.phase === "saving";
  const save = () => {
    const field = nameField.current;
    // Input and activation can arrive before a repaint. Use the finished value in the field, not the render's name. The
    // steps go along only when the box is open: closed, they are the drafted steps, untouched.
    if (!saving && !composingNow.current && field && !field.disabled) {
      const steps = stepsField.current;
      void (steps ? c.saveSkillOffer(field.value, steps.value) : c.saveSkillOffer(field.value));
    }
  };
  return (
    <>
      <label class="lbl" for={nameId}>Name</label>
      <input ref={nameField} id={nameId} class="inp" value={name} disabled={saving} aria-invalid={o.error ? true : undefined} aria-describedby={o.error ? `${nameId}-error` : undefined}
        onInput={(e) => setName(e.currentTarget.value)}
        onCompositionStart={() => compose(true)}
        onCompositionEnd={(e) => { setName(e.currentTarget.value); compose(false); }}
        onKeyDown={(e) => {
          if (composingNow.current || e.isComposing || e.keyCode === 229) {
            if (e.key === "Escape") e.stopPropagation();
            return;
          }
          if (e.key === "Enter") { e.preventDefault(); save(); }
          // Escape is Cancel, as in the composer's other fields; not while a save is going (Cancel is disabled then).
          else if (e.key === "Escape" && !saving) { e.preventDefault(); e.stopPropagation(); onCancel(); }
        }} />
      <div class="sub">{draft.description}</div>
      {o.fromChat && <div class="sub">{`Written from what you asked in this chat. Read the steps before you save, and take out any names. ${leftOutLine(o.leftOut ?? [])}`.trim()}</div>}
      <button type="button" class="plan-risks-toggle" aria-expanded={open} aria-controls={stepsId} onClick={() => { edited.current = true; setOpen(!open); }} style={{ marginTop: "var(--sp-1)" }}>{open ? "Hide steps" : "Show steps"}</button>
      {/* Hidden, not removed, once opened: what the person typed stays through Hide steps and a refused save. */}
      {(open || edited.current) && (
        <textarea ref={stepsField} id={stepsId} class="inp skill-steps" rows={8} hidden={!open} disabled={saving} defaultValue={draft.body}
          aria-label="Steps" aria-invalid={o.error && open ? true : undefined} aria-describedby={o.error ? `${nameId}-error` : undefined}
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
          onKeyDown={(e) => {
            if (composingNow.current || e.isComposing || e.keyCode === 229) {
              if (e.key === "Escape") e.stopPropagation();
              return;
            }
            // Enter adds a line here; Escape is Cancel, as in the name field.
            if (e.key === "Escape" && !saving) { e.preventDefault(); e.stopPropagation(); onCancel(); }
          }} />
      )}
      {o.error && <div style={{ marginTop: "var(--sp-2)" }}><ErrorNote id={`${nameId}-error`} error={o.error} /></div>}
      <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
        <Button size="sm" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={saving || composing} onClick={save}>Save</Button>
      </div>
    </>
  );
}

/** The room the lists that open upward from the box may use: as much as there is above the box, between a floor and `max`. */
const LIST_MARGIN = 14;
const LIST_FLOOR = 120;
/** Where the room above `el` begins: the lowest top of the parts around it that cut off what goes past them (a new chat's box
 *  is in the scrolling pane under the header), or the top of the window. */
function clipTop(el: HTMLElement): number {
  let top = 0;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) top = Math.max(top, p.getBoundingClientRect().top);
  }
  return top;
}
function useRoomAbove(ref: { current: HTMLElement | null }, max: number): number {
  const [room, setRoom] = useState(max);
  const measure = () => {
    const box = ref.current?.parentElement;
    const room = box ? box.getBoundingClientRect().top - clipTop(box) : Number.NaN;
    if (!Number.isFinite(room)) return;
    setRoom(Math.max(LIST_FLOOR, Math.min(max, Math.floor(room - LIST_MARGIN))));
  };
  // Measured after every render (the box grows as the person types, which moves its top), and again when the window resizes.
  // Setting the same number is a no-op, so this does not loop.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ref, max]);
  return room;
}

const SLASH_GROUPS: [SlashSuggestion["kind"], string][] = [["saved", "Saved prompts"], ["team", "Team prompts"], ["command", "Commands"], ["template", "Templates"], ["skill", "Skills"], ["ready", "Prompts from Mini"]];
const SLASH_ICON: Record<SlashSuggestion["kind"], string> = { saved: "pin", ready: "chat", team: "users", command: "layers", template: "doc", skill: "wand" };

/** The open list of suggestions (`/` or `@`), and each of its rows: the box names the row Enter takes, so it is read as the arrows move. */
const SUGGESTIONS_ID = "ag-suggestions";
const suggestionId = (i: number) => `${SUGGESTIONS_ID}-${i}`;

/** The `/` list's last row: this chat as a skill, or, where skills can't be saved, its last run as a recipe. */
interface SaveLastRow { label: string; sub: string; onSave: () => void }

/**
 * The `/` menu: commands, prompt templates and skills, each under its own heading, each skill with where it comes from.
 * With team skills about, All / Mine / Team chips over it (AGT-30); with a finished last run in this chat, a "Save as a
 * skill…" row under it. `active` is the row Enter and Tab take; the save row is the one after the last item.
 */
function SlashMenu({ items, active, onPick, skills, filter, onFilter, save }: { items: SlashSuggestion[]; active: number; onPick: (name: string) => void; skills: readonly SkillInfo[]; filter?: SlashFilter; onFilter?: (f: SlashFilter) => void; save?: SaveLastRow }) {
  const ref = useRef<HTMLDivElement>(null);
  const room = useRoomAbove(ref, 300);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active]);
  return (
    <div ref={ref} class="slash" style={{ maxHeight: room, overflowY: "auto" }}>
      {filter && onFilter && (
        <fieldset class="ag-slash-filter" style={{ display: "flex", border: "none", margin: 0, gap: "var(--sp-1)", padding: "var(--sp-1) var(--sp-15)" }}>
          <legend class="visually-hidden">Show skills</legend>
          {SLASH_FILTERS.map(([f, label]) => (
            <button type="button" class="pick" aria-pressed={filter === f} onMouseDown={(e) => { e.preventDefault(); onFilter(f); }} onClick={() => onFilter(f)}>{label}</button>
          ))}
        </fieldset>
      )}
      {filter && filter !== "all" && !items.length && <div class="menu-head" role="status">{filter === "team" ? "No team skills match" : "None of your skills match"}</div>}
      <div role="listbox" id={SUGGESTIONS_ID} aria-label="Skills and commands">
      {SLASH_GROUPS.map(([kind, title]) => {
        const rows = items.filter((it) => it.kind === kind);
        if (!rows.length) return null;
        return (
          <div class="ag-slash-group" role="group" aria-label={title}>
            <div class="menu-head" aria-hidden="true">{title}</div>
            {rows.map((it) => {
              const sub = [it.description, it.kind === "skill" ? skillSource(it.name, skills) : undefined].filter(Boolean).join(" · ");
              return (
                <button type="button" role="option" tabIndex={-1} id={suggestionId(items.indexOf(it))} aria-selected={items.indexOf(it) === active} class="mrow" onMouseDown={(e) => { e.preventDefault(); onPick(it.name); }}>
                  <span class="l"><Icon name={SLASH_ICON[it.kind]} size={14} />{it.title ? <>{it.title}<span class="muted" style={{ fontWeight: "var(--fw-regular)" }}>/{it.name}</span></> : `/${it.name}`}{it.argumentHint && <span class="muted" style={{ fontWeight: "var(--fw-regular)" }}>{it.argumentHint}</span>}</span>
                  {sub && <span class="s">{sub}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
      {save && (
        <button type="button" role="option" tabIndex={-1} id={suggestionId(items.length)} aria-selected={active === items.length} class="mrow ag-slash-save" onMouseDown={(e) => { e.preventDefault(); save.onSave(); }}>
          <span class="l"><Icon name="wand" size={14} />{save.label}</span>
          <span class="s">{save.sub}</span>
        </button>
      )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- @ mentions

/** A row of the "@" list. A tab group's row is a `tab` row that carries the group's not-yet-attached tabs in `tabs`. */
export interface MentionItem { kind: MentionKind; id: string; label: string; sub?: string; icon: string; tabs?: OpenTab[]; /** A visited or bookmarked page: what a pick attaches. */ page?: PagePick; /** `@cart.ts:12`: the line that goes along with the file. */ line?: number; /** A task, an event or an app: what a pick reads into its chip. */ pick?: AppPick }

const rowOf = (it: MentionItem): string => `${it.kind}:${it.id}`;

/** The person's tab groups with at least two open tabs not attached yet, named, in the order the Browser lists them. */
function tabGroupItems(tabs: readonly OpenTab[], attached: ReadonlySet<string | undefined>, q: string): MentionItem[] {
  const groups = new Map<string, OpenTab[]>();
  for (const t of tabs) {
    if (!t.group || attached.has(t.id)) continue;
    groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  }
  return [...groups].filter(([name, members]) => members.length >= 2 && name.toLowerCase().includes(q))
    .map(([name, members]) => {
      // The project is named only when every tab in the group is in the same one; a mixed group says nothing extra.
      const project = members.every((m) => m.profile && m.profile === members[0]?.profile) ? members[0]?.profile : undefined;
      return { kind: "tab", id: `group:${name}`, label: `${name} tabs`, sub: `Tab group · ${members.length} tabs${project ? ` · ${project}` : ""}`, icon: "layers", tabs: members } as MentionItem;
    });
}

/**
 * What an `@` mention can become: a bot to hand the message to, a skill, a memory note, a file to attach, one of the
 * person's open tabs (`tabs`, already safe to show) to attach as a page, or a whole tab group, which attaches each of its
 * tabs. Group rows come before single tabs, and tabs take the room the other rows leave in the eight, and at least three;
 * a tab already attached is not offered again. An earlier chat (two letters of its title, or `@chat:`) comes last, in at
 * most three of the rows left over, and is not offered again once it is a chip. A page the person visited or bookmarked (`pages`,
 * from two typed letters or `@history:`) comes between the tabs and the chats, two of the rows left over, or all of them for
 * `@history:`. A note (`notes`, from two typed letters of its title or `@note:`) sits with them, two of the rows left over, or
 * all of them for `@note:`; the list never holds more than eight rows. Workspace files (`files`, found by their name) follow the bots
 * and skills, at most three; they come first, up to six, when what is typed can only be a file (`@cart.ts`, `@file:cart`). Board
 * tasks, Schedule events and Builder's apps (`apps`, from two typed letters or `@task:`, `@event:`, `@app:`) follow the notes, at
 * most three together, and leave half of the rows left over to pages and chats when there are any.
 */
export function mentionItems(s: UiState, text: string, m: AtMention, sources: AttachSource[] = [], tabs: OpenTab[] = [], pages: readonly PagePick[] = [], notes: readonly NotePick[] = [], files: readonly FileHit[] = [], apps: readonly AppPick[] = []): MentionItem[] {
  const explicit = text.slice(m.start + 1).toLowerCase().startsWith(`${m.kind}:`);
  const q = m.query.toLowerCase();
  const out: MentionItem[] = [];
  const want = (k: MentionKind) => (explicit ? m.kind === k : true);
  if (want("bot")) {
    for (const b of s.convs ?? []) {
      if (b.bot && !b.archived && b.id !== s.conv?.id && b.title.toLowerCase().includes(q)) out.push({ kind: "bot", id: b.id, label: b.title, sub: b.botRole || "Bot", icon: "agent" });
    }
  }
  if (want("skill")) {
    for (const k of usable(s.skills ?? [])) if (k.name.toLowerCase().includes(q)) out.push({ kind: "skill", id: k.name, label: k.name, sub: k.description, icon: "wand" });
  }
  if (explicit && m.kind === "memory") {
    for (const it of s.memory?.items ?? []) if (it.text.toLowerCase().includes(q)) out.push({ kind: "memory", id: it.id, label: it.text.length > 60 ? `${it.text.slice(0, 59)}…` : it.text, sub: "Memory", icon: "note" });
  }
  const { path, line } = placeQuery(m.query), onlyFile = m.kind === "file" || (!explicit && line !== undefined && pathLike(path));
  const canFile = sources.some((x) => x.needsPath), at = line ? { line } : {};
  const named: MentionItem[] = canFile && want("file") ? files.slice(0, onlyFile ? 6 : 3).map((f) => ({ kind: "file", id: f.path, label: `${f.name}${line ? `:${line}` : ""}`, sub: `File · ${f.sub}`, icon: "file", ...at })) : [];
  if (onlyFile && path && canFile && !named.length) out.push({ kind: "file", id: path, label: m.query, sub: "Attach this file", icon: "file", ...at });
  const attached = new Set((s.attachments ?? []).filter((a) => a.kind === "page" && a.refId).map((a) => a.refId));
  const open: MentionItem[] = want("tab")
    ? [...tabGroupItems(tabs, attached, q), ...tabs.filter((t) => !attached.has(t.id) && (t.title.toLowerCase().includes(q) || t.host.toLowerCase().includes(q))).map((t) => ({ kind: "tab", id: t.id, label: t.title, sub: t.profile ? `${t.host} · ${t.profile}` : t.host, icon: "window" } as MentionItem))]
    : [];
  const shown = open.slice(0, Math.max(3, 8 - out.length - named.length)).slice(0, 8 - named.length);
  const chips = new Set((s.attachments ?? []).filter((a) => a.kind === "chat" && a.refId).map((a) => a.refId));
  const chats: MentionItem[] = want("chat") && (explicit || q.length >= 2)
    ? (s.convs ?? [])
      .filter((x) => !x.archived && !chips.has(x.id) && bringable(x, s.conv?.id, s.runs?.[x.lastRunId ?? ""]) && (x.title ?? "").toLowerCase().includes(q))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .map((x) => ({ kind: "chat", id: x.id, label: x.title || "Untitled chat", sub: x.updatedAt ? `Earlier chat · ${dayLabel(x.updatedAt)}` : "Earlier chat", icon: "history" }))
    : [];
  const links = new Set((s.attachments ?? []).filter((a) => a.kind === "page" && a.refId).map((a) => a.refId));
  const visited: MentionItem[] = want("history") && (explicit || q.length >= 2)
    ? suggestPages(pages, q, { open: tabs, attached: links }).map((p) => ({ kind: "history", id: p.key, label: p.title, page: p, sub: p.from === "bookmark" ? `Bookmark · ${p.host}` : `Visited ${dayLabel(p.at)} · ${p.host}`, icon: p.from === "bookmark" ? "bookmark" : "globe" }))
    : [];
  const kinds = out.slice(0, 8 - shown.length - named.length), byStart = (it: MentionItem) => it.label.toLowerCase().startsWith(q);
  // A file whose name starts with the word comes before a skill that only has it somewhere inside ("@ca": cart.ts, then recap).
  const others = onlyFile ? [...named, ...kinds] : named.length ? [...kinds.filter(byStart), ...named, ...kinds.filter((it) => !byStart(it))] : kinds;
  const held = new Set((s.attachments ?? []).map((a) => a.refId));
  const noted: MentionItem[] = want("note") && (explicit || q.length >= 2) ? suggestNotes(notes, q, held, explicit).map((n) => ({ kind: "note", id: n.id, label: n.title, sub: "Note", icon: "note" })) : [];
  const free = Math.max(0, 8 - others.length - shown.length);
  const picked = noted.slice(0, explicit ? free : Math.min(2, free));
  const before = free - picked.length, usual = explicit ? 0 : Math.min(2, visited.length) + Math.min(3, chats.length);
  const offered = suggestPicks(apps.filter((p) => want(p.from.kind)), q, held, explicit), share = Math.min(MAX_SHARED, Math.max(before - usual, Math.ceil(before / 2)));
  const inApps = (explicit ? offered.slice(0, before) : q.length >= 2 ? sharePicks(offered, share) : [])
    .map((p): MentionItem => ({ kind: p.from.kind, id: pickedRefId(p.from), label: p.title, sub: p.sub, icon: REF_ICON[p.from.kind], pick: p }));
  const left = before - inApps.length;
  const places = visited.slice(0, explicit ? left : Math.min(2, left));
  const room = explicit ? left - places.length : Math.min(3, left - places.length);
  return [...others, ...shown, ...picked, ...inApps, ...places, ...chats.slice(0, Math.max(0, room))];
}

/** What the "@" list says when it has nothing to offer: pages the person has not visited yet, or words nothing matches. */
export function noMentionsNote(at: AtMention): string {
  const q = at.query.trim();
  if (at.kind === "history") return q ? `No visited or bookmarked pages match \u201C${q}\u201D.` : "No visited or bookmarked pages yet. Pages you visit in Browser show up here.";
  if (at.kind === "file") return "Type two letters of a file's name.";
  if (at.kind === "note") return q ? `No notes match \u201C${q}\u201D.` : "No notes with a title here yet.";
  return `Nothing matches \u201C${q}\u201D.`;
}

export function MentionMenu({ s, items, active, onPick, empty }: { s: UiState; items: MentionItem[]; active: number; onPick: (it: MentionItem) => void; empty?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const room = useRoomAbove(ref, 300);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active, items.length]);
  // A list with nothing to pick says why as a plain note: a listbox may only hold options.
  const note = !items.length && !!empty;
  return (
    <div ref={ref} class="slash ag-mention-menu" {...(note ? { role: "status" } : { role: "listbox", id: SUGGESTIONS_ID, "aria-label": "Mentions" })} style={{ maxHeight: room, overflowY: "auto" }}>
      {note && <div class="muted" style={{ padding: "var(--sp-2) var(--sp-25)" }}>{empty}</div>}
      {items.map((it, i) => (
        <button type="button" role="option" tabIndex={-1} id={suggestionId(i)} aria-selected={i === active} class="mrow" title={it.sub ? `@${it.label}\n${it.sub}` : `@${it.label}`} onMouseDown={(e) => { e.preventDefault(); onPick(it); }}>
          <span class="l"><BotFaceOf s={s} id={it.kind === "bot" ? it.id : undefined} otherwise={<Icon name={it.icon} size={14} />} /><span class="t">@{it.label}</span></span>
          {it.sub && <span class="s">{it.sub}</span>}
        </button>
      ))}
    </div>
  );
}

type AddView = "main" | "files" | "context" | "context-more" | "image" | "project";

/** The project folder of the chat on screen, when a coding agent is chosen for it: only such an agent works in one. */
function shownProject(s: UiState): string | undefined {
  return codingAgentChosen(s) ? (s.conv ? s.conv.projectFolder : s.projectFolder) : undefined;
}
const codingAgentChosen = (s: UiState) => !s.conv?.bot && isCodingAgent(s.recoveredDraftModel?.chosen ?? s.recoveredDraftModel?.original ?? s.model);

/** The most folders the list shows before "More folders…" (docs/dev/SIMPLE_FIRST.md, a menu's budget). */
const FOLDERS_SHOWN = 7;

/** The folders of the workspace, to give one to this chat's coding agent (docs/AGENT_HARNESSES.md, "In a project folder"). */
function ProjectFolders({ c, current, onDone }: { c: Controller; current?: string; onDone: () => void }) {
  const [found, setFound] = useState<string[] | "failed">();
  const [all, setAll] = useState(false);
  useEffect(() => {
    let here = true;
    c.projectFolders().then((names) => { if (here) setFound(names); }, () => { if (here) setFound("failed"); });
    return () => { here = false; };
  }, [c]);
  const pick = (name: string | undefined) => { onDone(); if (name !== current) void c.setProjectFolder(name); };
  const row = (name: string | undefined, label: string, sub?: string) => (
    <button type="button" role="menuitemradio" aria-checked={name === current} class="mrow" key={label} onClick={() => pick(name)}>
      <span class="l"><Icon name={name ? "folder" : "x"} size={14} />{label}<span style={{ flex: 1 }} />{name === current && <Icon name="check" size={14} />}</span>
      {sub && <span class="s">{sub}</span>}
    </button>
  );
  const line = (text: string) => <p class="muted" role="status" style={{ margin: "var(--sp-05) var(--sp-15) var(--sp-1)", fontSize: "var(--fs-sm)" }}>{text}</p>;
  if (!found) return line("Reading your folders…");
  const names = found === "failed" ? [] : found;
  // The folder in use stays in sight, wherever it is in the list.
  const shown = all ? names : names.filter((name, i) => i < FOLDERS_SHOWN || name === current);
  return (
    <>
      {names.length > 0 && line("In the folder you choose, the agent can change files without asking each time. For anything else it asks you as before.")}
      {found === "failed" && line("Mini could not read this workspace's folder. Check in Settings that the workspace has one.")}
      {found !== "failed" && !names.length && line("There are no project folders here yet. Ask Mini's own agent to start a project, then choose it here.")}
      {(current || names.length > 0) && row(undefined, "No project folder", "The agent only answers")}
      {current && !names.includes(current) && row(current, current, "Not in this workspace now")}
      {shown.map((name) => row(name, name))}
      {shown.length < names.length && <button type="button" role="menuitem" class="mrow" onClick={() => setAll(true)}><span class="l"><Icon name="more" size={14} />More folders…</span></button>}
    </>
  );
}

/**
 * "+ Add", headed "Add to this message" (AGT-03): three rows, each opening what it holds, and "From your work" (yourwork/): the last
 * errors in Terminal, what changed since the last commit and the file in front in the Editor, each only while it is there.
 * - Attach files…: a file by its path when an installed app can read files, and always one from this computer.
 * - Add context: what the installed apps can read now (this page, the terminal), and a mention or a "/" command.
 * - Add an image: from disk (or paste or drop one), or a Browser screenshot when Browser can take one.
 * With a coding agent chosen (Claude Code, Codex) there is one more: the project folder it builds in.
 */
function AttachPicker({ c, s, sources, onPickImages, onPickDocuments, onInsert, onCompare, hero }: { c: Controller; s: UiState; sources: AttachSource[]; onPickImages: () => void; onPickDocuments: () => void; onInsert?: (text: string) => void; /** Labs (Compare sources): set while the message holds sources that can be compared. */ onCompare?: () => void; hero?: boolean }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [view, setView] = useState<AddView>("main");
  const opener = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Files whose name matches what is typed in the path box. `halted`: a search did not answer, so none runs again until the menu is reopened.
  const [matches, setMatches] = useState<FileMatch[]>([]);
  const [looked, setLooked] = useState(false);
  const [halted, setHalted] = useState(false);
  const lastQuery = useRef("");
  const latest = useRef(0);
  // Each distinct query is sent at most once while the menu stays open: a query typed again reuses its answer, even one still on its way.
  const asked = useRef(new Map<string, Promise<FileMatch[] | undefined>>());
  // What sits beside this view, asked once each time the menu opens. Nothing beside (or an older shell): no row.
  const [beside, setBeside] = useState<BesideRow[]>([]);
  useEffect(() => {
    if (!open || typeof c.besideViews !== "function") { setBeside((b) => (b.length ? [] : b)); return; }
    let stale = false;
    c.besideViews().then((v) => { if (!stale) setBeside(besideRows(v, s.attachments)); }, () => {});
    return () => { stale = true; };
  }, [open, c]);
  const besideNew = beside.filter((r) => !besideHeld(r.id, s.attachments));
  const besideFiles = new Set(besideNew.flatMap((r) => (r.view.kind === "item" && r.view.item.kind === "file" ? [r.view.item.path] : [])));
  const fileSrc = sources.find((x) => x.needsPath);
  const shots = sources.filter((x) => x.kind === "image" && !x.needsPath);
  const context = sources.filter((x) => x !== fileSrc && !shots.includes(x));
  const close = () => { setOpen(false); setView("main"); setPath(""); setMatches([]); setLooked(false); setHalted(false); lastQuery.current = ""; latest.current++; asked.current = new Map(); };
  // A row that opens more moves the focus onto what it opened, as the menu does when it first opens.
  // Back does the same, onto the first way to add.
  useEffect(() => { if (open) body.current?.querySelector<HTMLElement>("input, button:not([data-back])")?.focus(); }, [view]);
  // The button turns itself off while something is read: typing goes on in the box meanwhile.
  useLayoutEffect(() => { if (s.attaching && opener.current && document.activeElement === opener.current) messageBox()?.focus({ preventScroll: true }); }, [s.attaching]);
  // After a pause in typing, look up files by that name: once per distinct query, and never again once a search gives no answer.
  useEffect(() => {
    const q = view === "files" && !halted && typeof c.searchFiles === "function" ? fileSearchQuery(path) : undefined;
    if (!q) { latest.current++; lastQuery.current = ""; setMatches((m) => (m.length ? [] : m)); setLooked(false); return; }
    if (q === lastQuery.current) return;
    const run = () => {
      lastQuery.current = q;
      const mine = ++latest.current;
      const stop = () => { setHalted(true); setMatches([]); setLooked(false); };
      let ask = asked.current.get(q);
      if (!ask) { ask = c.searchFiles(q); asked.current.set(q, ask); }
      ask.then((r) => { if (mine !== latest.current) return; if (r === undefined) stop(); else { setMatches(r); setLooked(true); } }, () => { if (mine === latest.current) stop(); });
    };
    // A query already asked this time needs no pause and no new call.
    if (asked.current.has(q)) { run(); return; }
    const t = setTimeout(run, FILE_SEARCH_WAIT_MS);
    return () => clearTimeout(t);
  }, [view, path, c, halted]);
  const contextSub = [...context.map((x) => x.label.toLowerCase()), ...(onInsert ? ["a mention or a command"] : [])].join(", ");
  const row = (icon: string, label: string, sub: string, onClick: () => void) => (
    <button type="button" role="menuitem" class="mrow" onClick={onClick}>
      <span class="l"><Icon name={icon} size={14} />{label}</span>
      <span class="s">{sub}</span>
    </button>
  );
  const back = <button type="button" role="menuitem" class="mrow" data-back onClick={() => setView("main")}><span class="l"><Icon name="left" size={14} />Back</span></button>;
  return (
    <span style={{ position: "relative" }}>
      <button type="button" ref={opener} class={`pick${hero ? " hero-ib" : ""}`} aria-haspopup="menu" aria-expanded={open} title={hero ? "Add to this message" : undefined} onClick={() => (open ? close() : setOpen(true))} disabled={!!s.attaching}>
        {s.attaching ? <Spinner size={hero ? 14 : 10} /> : <Icon name="plus" size={hero ? 20 : 12} stroke={hero ? 1.3 : undefined} />}{hero ? <span class="visually-hidden">Add</span> : "Add"}
      </button>
      {open && (
        <Menu label="Add to this message" opener={opener} onClose={close} width={260} below={hero}>
          <div class="menu-head">{view === "project" ? "Project folder" : view === "files" ? "Attach files" : view === "context" ? "Add context" : view === "image" ? "Add an image" : "Add to this message"}</div>
          <div ref={body} style={{ display: "contents" }}>
            {view === "main" && (
              <>
                {/* No installed app reads files by name: what is on this computer can still be chosen. */}
                {fileSrc ? row("file", "Attach files…", "A file by name or path, or a PDF, Word, Excel or PowerPoint file", () => setView("files"))
                  : row("file", "Attach files…", "PDF, Word, Excel, PowerPoint or text, from this computer", () => { close(); onPickDocuments(); })}
                {(context.length > 0 || onInsert) && row("doc", "Add context", contextSub.charAt(0).toUpperCase() + contextSub.slice(1), () => setView("context"))}
                {besideNew.length > 0 && row("doc", "What's beside this", besideNew.slice(0, 3).map((r) => `${r.what}: ${r.label}`).join(", ") + (besideNew.length > 3 ? ` and ${besideNew.length - 3} more` : ""), () => { close(); void c.attachAllBeside(); })}
                {typeof c.prompts?.open === "function" && row("chat", "A prompt…", "One you kept, or one from Mini, with blanks to fill in", () => { close(); void c.prompts.open(); })}
                {row("upload", "Add an image", shots.length ? "From disk or a Browser screenshot; or paste or drop one" : "PNG, JPEG, HEIC, WebP or GIF; or paste or drop one", () => {
                  if (shots.length) setView("image");
                  else { close(); onPickImages(); }
                })}
                {onCompare && row("grid", "Compare sources…", "A table of what each one says, with its own words", () => { close(); onCompare(); })}
                {typeof c.attachRead === "function" && <LazyFromYourWork c={c} onDone={close} beside={besideFiles} />}
                {codingAgentChosen(s) && row("folder", "Project folder…", shownProject(s) ? `The agent builds in ${shownProject(s)}` : "Let this agent build an app in one of your folders", () => setView("project"))}
              </>
            )}
            {view === "project" && (
              <>
                {back}
                <ProjectFolders c={c} onDone={close} {...(shownProject(s) ? { current: shownProject(s)! } : {})} />
              </>
            )}
            {view === "files" && fileSrc && (
              <>
                {back}
                <form style={{ display: "flex", gap: "var(--sp-15)", padding: "var(--sp-15)" }} onSubmit={(e) => { e.preventDefault(); if (path.trim()) { void c.attach(fileSrc, path.trim()); close(); } }}>
                  <input class="inp" aria-label="File path" placeholder="File name or path" value={path} onInput={(e) => setPath((e.target as HTMLInputElement).value)} />
                  <Button type="submit" size="sm" kind="primary">Add</Button>
                </form>
                {matches.map((m) => <div key={m.path} style={{ display: "contents" }}>{row("file", m.name, m.folder || "Top of the workspace", () => { void c.attach(fileSrc, m.path); close(); })}</div>)}
                {looked && !matches.length && <p class="muted" role="status" style={{ margin: "var(--sp-05) var(--sp-15) 0", fontSize: "var(--fs-sm)" }}>{NO_FILE_FOUND}</p>}
                {row("file", "From this computer…", "PDF, Word, Excel, PowerPoint or text", () => { close(); onPickDocuments(); })}
              </>
            )}
            {view === "context" && (() => {
              const items = [
                ...context.map((src) => ({ key: `src:${src.action}:${src.label}`, el: row(src.icon, src.label, src.hint, () => { void c.attach(src); close(); }) })),
                ...(onInsert ? [
                  { key: "at", el: row("agent", "Mention a bot or skill", "Type @ to hand the message to a bot, or attach a skill or memory", () => { close(); onInsert("@"); }) },
                  ...(notesAction(s.actions ?? [], "search") ? [{ key: "note", el: row("note", "A note…", "Find one of your notes by its title", () => { close(); onInsert("@note:"); }) }] : []),
                  ...(canPick(c, "task") ? [{ key: "task", el: row("kanban", "A task…", "Find one on your board by its title", () => { close(); onInsert("@task:"); }) }] : []),
                  ...(canPick(c, "event") ? [{ key: "event", el: row("cal", "An event…", "Find one of the next 30 days by its title", () => { close(); onInsert("@event:"); }) }] : []),
                  ...(canPick(c, "app") ? [{ key: "app", el: row("box", "An app in Builder…", "Find one you are making by its name", () => { close(); onInsert("@app:"); }) }] : []),
                  ...(canPick(c, "session") ? [{ key: "session", el: row("users", "A session in Creative…", "Find a brainstorm, meeting or review by its title", () => { close(); onInsert("@session:"); }) }] : []),
                  { key: "slash", el: row("layers", "Commands and templates", "Type / for commands, prompt templates and skills", () => { close(); onInsert("/"); }) },
                ] : []),
              ];
              // Keep Add context within 10 rows (including Back): fold extra rows behind More…
              const overflow = items.length > 9;
              const shown = overflow ? items.slice(0, 8) : items;
              return (
                <>
                  {back}
                  {shown.map((x) => <span key={x.key} style={{ display: "contents" }}>{x.el}</span>)}
                  {overflow && row("more", "More…", "Sessions and commands", () => setView("context-more"))}
                </>
              );
            })()}
            {view === "context-more" && (
              <>
                <button type="button" role="menuitem" class="mrow" data-back onClick={() => setView("context")}><span class="l"><Icon name="left" size={14} />Back</span></button>
                {onInsert && canPick(c, "session") && row("users", "A session in Creative…", "Find a brainstorm, meeting or review by its title", () => { close(); onInsert("@session:"); })}
                {onInsert && row("layers", "Commands and templates", "Type / for commands, prompt templates and skills", () => { close(); onInsert("/"); })}
              </>
            )}
            {view === "image" && (
              <>
                {back}
                {row("upload", "Image or screenshot…", "PNG, JPEG, HEIC, WebP or GIF; or paste or drop one", () => { close(); onPickImages(); })}
                {shots.map((src) => row(src.icon, src.label, src.hint, () => { void c.attach(src); close(); }))}
              </>
            )}
          </div>
        </Menu>
      )}
    </span>
  );
}

/** What is going with the next message: context chips and image thumbnails, each removable. */
function AttachmentChips({ c, s }: { c: Controller; s: UiState }) {
  const project = shownProject(s);
  const pictures = s.attachments.filter((a) => imageSrc(a));
  const { open, large } = useLargePicture(picturesOf(s.attachments));
  return (
    <>
      {large}
      {project && <Chip key="project-folder" icon="folder" title={`The agent builds in the folder ${project} of your workspace. A message may work for up to 30 minutes.`} removeLabel={`Stop using the folder ${project}`} onRemove={() => void c.setProjectFolder(undefined)}>{shortName(project, 32)}</Chip>}
      {s.attachments.map((a, i) => {
        const src = imageSrc(a);
        const name = attachmentDisplayName(s.attachments, i, true), whole = c.attachmentCut?.(a);
        return src ? (
          <Chip key={keyOf(a)} class="img-chip" lead={<img src={src} alt={a.label} />} label={`Show ${a.label} large`} title={`${a.label} · image, sent with your next message`} onClick={() => open(pictures.indexOf(a))} onRemove={() => c.detach(i)}>{shortName(a.label, 32)}</Chip>
        ) : (
          <Chip key={keyOf(a)} icon={chipIcon(a)} title={`${name} · ${whole ? `only the first ${a.text.length.toLocaleString()} characters${Number.isFinite(whole) ? ` of ${whole.toLocaleString()}` : ""}` : `${a.text.length.toLocaleString()} characters`}, sent with your next message${a.private ? `\n${PRIVATE_CHIP}` : ""}`} {...chipLock(a)} onRemove={() => c.detach(i)}>{a.part ? `${shortName(name, 28)} · ${PART_WORDS[a.part]}` : whole ? `${shortName(name, 28)} · start only` : name}</Chip>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- Double-check (Ensemble)

/**
 * Double-check (built as "Ensemble", a 2×2 verify): what the chip says, and the `team:` prefix the core understands.
 * The screen says "Double-check" (docs/dev/SIMPLE_FIRST.md, Words to retire); "Ensemble" stays a search word only.
 */
export const ENSEMBLE_LABEL = "Double-check";
export const ENSEMBLE_INFO = "Two teams answer separately, then compare. Still worth checking.";
/** The text to send with Ensemble on: `team:` once, never twice, and never in front of a command or skill. */
export function ensembleText(text: string, on: boolean): string {
  const t = text.trim();
  if (!on || !t || t.startsWith("/") || /^team(-verify)?:/i.test(t)) return text;
  return `team: ${t}`;
}

/** The hero composer's Double-check chip: one click has the next message double-checked, with the badge saying so.
 * Outside the hero, the same switch is a row in the Mode menu. */
function EnsembleChip({ c, s }: { c: Controller; s: UiState }) {
  const on = !!s.ensemble;
  return (
    <button type="button" class={`pick ensemble hero-ib${on ? " on" : ""}`} aria-pressed={on} aria-label={ENSEMBLE_LABEL}
      title={`${ENSEMBLE_LABEL}: ${ENSEMBLE_INFO}${s.session.running ? " Applies to a message that starts a new turn, not to steering this one." : ""}`}
      onClick={() => c.setEnsemble?.(!on)}>
      <Icon name="users" size={19} stroke={1.3} />
    </button>
  );
}

// ---------------------------------------------------------------- queue

const CANCEL_TEXT: Record<BotCancelState, string> = {
  cancelling: "Cancelling…",
  cancelled: "Cancelled, never sent:",
  unknown: "Already handed to its run, may be delivering:",
  kept: "Not sent from here; still saved as unsent:",
};

type QueuedEdit = { id: string; convId: string | undefined; /** The message as it was when its editor opened. */ was: string };
/** Said when a queued message left while it was being changed: the change comes too late for it, and is not thrown away. */
const EDIT_TOO_LATE = "That message went out before your change was saved. Your changed words are in the message box.";

function QueuedMessageEditor({ text, onText, onFinish }: { text: string; onText: (text: string) => void; onFinish: (text?: string) => void }) {
  const [composing, setComposing] = useState(false);
  const composingNow = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { input.current?.focus(); }, []);

  return (
    <form class="queue ag-queue-chip ag-queue-edit" data-queued="" onSubmit={(e) => {
      e.preventDefault();
      const finished = input.current?.value.trim();
      if (!composingNow.current && finished) onFinish(finished);
    }}>
      <Icon name="edit" size={14} color="var(--muted)" />
      <input
        class="inp"
        aria-label="Edit queued message"
        value={text}
        style={{ flex: 1, minWidth: 0 }}
        ref={input}
        onInput={(e) => onText(e.currentTarget.value)}
        onCompositionStart={() => { composingNow.current = true; setComposing(true); }}
        onCompositionEnd={(e) => { composingNow.current = false; onText(e.currentTarget.value); setComposing(false); }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || composingNow.current) return;
          e.preventDefault(); e.stopPropagation(); onFinish();
        }}
      />
      <Button size="sm" type="submit" disabled={composing || !text.trim()}>Save</Button>
      <Button size="sm" kind="ghost" onClick={() => onFinish()}>Cancel</Button>
    </form>
  );
}

/** What waits behind the run: each message as a chip that can be switched between queueing and steering, or removed. */
export function Queue({ c, s }: { c: Controller; s: UiState }) {
  const st = s.session;
  const note = st.waiting ? (
    <div class="queue" role="status">
      <Spinner size={11} />
      <span class="muted">Waiting for a free slot: {s.slots.running} of {s.slots.limit} runs are going.</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => c.stop()}>Cancel</Button>
    </div>
  ) : st.pauseRequested && st.running ? (
    <div class="queue" role="status">
      <Icon name="clock" size={14} color="var(--muted)" />
      <span class="muted">{st.runId && s.runs[st.runId]?.takenOver ? "You took this run over. It holds until you hand it back." : st.runId && s.runs[st.runId]?.paused ? "Paused. The run holds at its next step." : "Pausing… the run holds at its next step."}</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => st.runId && void (s.runs[st.runId]?.takenOver ? c.handBack(st.runId) : c.requestResume(st.runId))}>{st.runId && s.runs[st.runId]?.takenOver ? "Hand back" : "Resume"}</Button>
    </div>
  ) : null;
  const canChange = !s.conv?.bot;
  const canSteer = canChange && st.running && typeof c.updateQueuedMessage === "function";
  const [editing, setEditing] = useState<QueuedEdit>();
  const [editText, setEditText] = useState("");
  const activeEdit = useRef<QueuedEdit>();
  const [dragging, setDragging] = useState<string | null>(null);
  // Reorder: the queue goes out from the top. Buttons, Alt+↑/↓ on a chip, or drag a chip onto another.
  const canMove = canChange && st.queue.length > 1 && typeof c.moveQueuedMessage === "function";
  const move = (id: string, delta: number) => { moved.current = document.activeElement; c.moveQueuedMessage(id, delta); };
  // Moving a row takes it out of the page and puts it back, and the keyboard is lost on the way: it goes back to where it was,
  // or to the row when the row is now at the end and that arrow is off.
  const moved = useRef<Element | null>(null);
  const order = st.queue.map((q) => q.id).join("\n");
  useLayoutEffect(() => {
    const at = moved.current;
    moved.current = null;
    if (!(at instanceof HTMLElement) || !at.isConnected || !at.closest(".ag-queue-chip")) return;
    ((at as HTMLButtonElement).disabled ? at.closest<HTMLElement>(".ag-queue-chip") : at)?.focus({ preventScroll: true });
  }, [order]);
  const beginEdit = (id: string, text: string) => {
    const convId = s.conv?.id;
    if (activeEdit.current?.id === id && activeEdit.current?.convId === convId) return;
    const next = { id, convId, was: text };
    activeEdit.current = next;
    setEditText(text);
    setEditing(next);
  };
  const finishEdit = (edit: QueuedEdit, text?: string) => {
    if (activeEdit.current !== edit) return;
    activeEdit.current = undefined;
    setEditing(undefined);
    if (!text) return;
    const current = c.state;
    if (current.conv?.id !== edit.convId || current.conv?.bot) return;
    if (!current.session.queue.some((q) => q.id === edit.id)) { keepLate(edit, text); return; }
    c.updateQueuedMessage(edit.id, { text });
  };
  const keepLate = (edit: QueuedEdit, text: string) => {
    if (!text.trim() || text.trim() === edit.was.trim()) return;
    c.set({ prefill: { text: text.trim(), n: (c.state.prefill?.n ?? 0) + 1 }, info: EDIT_TOO_LATE });
  };
  // Its turn came while it was being changed: its row goes, and what was typed goes on in the message box.
  const editLeft = !!editing && editing.convId === s.conv?.id && !st.queue.some((q) => q.id === editing.id);
  useEffect(() => {
    const edit = activeEdit.current;
    if (!editLeft || !edit || edit !== editing || c.state.conv?.id !== edit.convId) return;
    activeEdit.current = undefined;
    setEditing(undefined);
    keepLate(edit, editText);
  }, [editLeft]);
  const cancel = s.queueCancel && s.queueCancel.convId === s.conv?.id ? (
    <div class="queue" role="status">
      {s.queueCancel.state === "cancelling" ? <Spinner size={11} /> : <Icon name="clock" size={14} color="var(--muted)" />}
      <span class="muted">{CANCEL_TEXT[s.queueCancel.state]}</span>
      <span class="t">{queuedShown(s.queueCancel.text, false)}</span>
    </div>
  ) : null;
  if (!st.queue.length && !note && !cancel) return null;
  return (
    <div class="ag-queue-tray" role="group" aria-label={st.queue.length ? `${st.queue.length} queued message${st.queue.length === 1 ? "" : "s"}` : "Run status"} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      {note}
      {cancel}
      {st.queue.map((q, i) => {
        const steer = q.how === "steer";
        // The message as the row names it: a bot's queued message masked, the person's own as written (`queuedShown`).
        const said = queuedShown(q.text, canChange);
        if (canChange && editing?.id === q.id && editing.convId === s.conv?.id) {
          return <QueuedMessageEditor key={q.id} text={editText} onText={(text) => { if (activeEdit.current === editing) setEditText(text); }}
            onFinish={(text) => finishEdit(editing, text)} />;
        }
        return (
          <div class={`queue ag-queue-chip${dragging === q.id ? " dragging" : ""}`} data-queued="" key={q.id}
            {...(canMove ? {
              draggable: true, tabIndex: 0, "aria-roledescription": "Reorderable queued message",
              "aria-label": `Queued message ${i + 1} of ${st.queue.length}: ${said}. Alt+Up or Alt+Down moves it.`,
              onDragStart: (e: DragEvent) => { setDragging(q.id); e.dataTransfer?.setData("text/x-mini-queue", q.id); },
              onDragEnd: () => setDragging(null),
              onDragOver: (e: DragEvent) => { if (dragging) e.preventDefault(); },
              onDrop: (e: DragEvent) => { e.preventDefault(); const from = st.queue.findIndex((x) => x.id === dragging); if (dragging && from >= 0) move(dragging, i - from); setDragging(null); },
              onKeyDown: (e: KeyboardEvent) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && e.target === e.currentTarget) { e.preventDefault(); move(q.id, e.key === "ArrowUp" ? -1 : 1); } },
            } : {})}>
            {canMove && <span class="ag-queue-pos" aria-hidden="true">{i + 1}</span>}
            <Icon name={steer ? "up" : "clock"} size={12} color="var(--muted)" />
            <span class="muted">{steer ? "Steers next:" : "Queued:"}</span>
            <span class="t" title={said}>{said}</span>
            {q.reviewedModelRoute && <span class="muted">{q.reviewedModelRoute}</span>}
            {canSteer && !q.reviewedModelRoute && (
              <button type="button" class="pick ag-queue-how" aria-pressed={steer} aria-label={steer ? `Queue “${said}” for after this run instead` : `Steer the run with “${said}” instead of queueing`}
                title={steer ? "Steers the run at its next step. Click to wait for the run to finish instead." : "Waits for the run to finish. Click to steer the run with it at its next step."}
                onClick={() => c.updateQueuedMessage(q.id, { how: steer ? "queue" : "steer" })}>
                {steer ? "Steer" : "Queue"}
              </button>
            )}
            {canSteer && typeof c.interruptAndSend === "function" && (
              <IconButton icon="zap" size={12} label={`Interrupt and send now: ${said}`} onClick={() => c.interruptAndSend(q.id)} />
            )}
            {!st.running && <Button size="sm" kind="ghost" onClick={() => c.session.resume()}>Send now</Button>}
            {canChange && typeof c.updateQueuedMessage === "function" && (
              <IconButton icon="edit" size={12} label={`Edit queued message: ${said}`} onClick={() => beginEdit(q.id, q.text)} />
            )}
            {canMove && <IconButton icon="up" size={12} label={`Move up: ${said}`} disabled={i === 0} onClick={() => move(q.id, -1)} />}
            {canMove && <IconButton icon="down" size={12} label={`Move down: ${said}`} disabled={i === st.queue.length - 1} onClick={() => move(q.id, 1)} />}
            {canChange && <IconButton icon="x" label={`Remove queued message: ${said}`} size={12} onClick={() => c.removeQueuedMessage(q.id)} />}
            {/* A bot's message is journaled: it is cancelled through the journal (a message a run already took is never "cancelled"). */}
            {!canChange && typeof c.removeQueued === "function" && <IconButton icon="x" label={`Cancel queued message: ${said}`} size={12} onClick={() => void c.removeQueued(q.id)} />}
          </div>
        );
      })}
    </div>
  );
}

const FOREIGN_PLACEHOLDER = "Write your next message; it can go once this task ends";
/**
 * The open chat's run is another view's (the side panel, the full view, another window, Remote's background worker): what
 * this composer can do about it. Stop sits in the tool row beside Send; this line says where the task runs (named when
 * its record says, `foreignRunWords`) and why Send waits. An owner that stopped reporting cannot be asked to stop: Mini
 * marks the run interrupted at its next look.
 */
export function ForeignRunNote({ foreign, stopping, here }: { foreign: ForeignRun; stopping: boolean; /** The kind of view this note is in (`viewKind`). */ here?: RunOwnerView | undefined }) {
  const say = foreignRunWords(foreign.ownerView, here);
  const words = foreign.stale ? say.stale : stopping ? say.stopping : foreign.status === "waiting" ? say.waiting : say.running;
  return (
    <div class="queue ag-foreign-run" role="status" data-foreign-run={foreign.stale ? "stale" : stopping ? "stopping" : foreign.status}>
      {/* A plain muted line: the step at work already holds the one spinner on screen. Only a stale owner gets a mark. */}
      {foreign.stale && <Icon name="warn" size={14} color="var(--warn-ink)" />}
      <span class="muted">{words}</span>
    </div>
  );
}

// ---------------------------------------------------------------- composer

/** A prompt offered under the hero card, shown in plain words (its label, or the prompt itself). One that ends in a space goes into the composer to be finished; any other is sent as it is. */
export interface HeroStarter {
  slug: string; prompt: string; label?: string;
  /** A starter for one open tab: pressing it reads that page and sends it as the message's attachment (`Controller.sendPage`). */
  tab?: { id: string; title: string };
  /** One of the shared ideas (@mini/types agentIdeas.ts): counted when it is used, and it may ask for a photo. */
  idea?: AgentIdea;
  /** With `tab`: read the tab's captions rather than its page (a video). */
  read?: "captions";
}
/** What the hero card of a new chat says about the agent, and the prompts offered under it. */
/** What the screen with no chat open adds to the composer: its line, its starters, and anything it offers under them. */
export interface ComposerHero { tagline: string; starters: HeroStarter[]; /** What fits today, over the starters. */ now?: ComponentChildren; below?: ComponentChildren }
/** How many chips stand under the hero card: a few of the person's own skills, then starters. Built-in commands stay behind "/" in the box. Few, so a new person reads them all. */
/** How long a request to start or stop dictating stays fresh, in milliseconds. */
const DICTATE_ASK_MS = 1500;
const HERO_CHIPS = 5;
/** The person's own skills among them, so there is always room for something they do not know yet. All of them are one "/" away. */
const HERO_OWN = 3;
/** A starter's chip in plain words: its label, or its prompt without the trailing space or colon. */
/** `draft-reply` as words for a button: "Draft reply". */
export const plainSkillName = (name: string): string => {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
export const starterLabel = (st: HeroStarter): string => st.label ?? st.prompt.trim().replace(/[:\s]+$/, "");

/**
 * How far the hero's message box has grown past one line, in px: its height now less one line and its padding (what
 * an empty box measures). The hero stack takes this back from the space below it, so typing never moves the card up.
 */
export function heroGrow(el: HTMLElement, height: number): number {
  const cs = getComputedStyle(el);
  const line = Number.parseFloat(cs.lineHeight);
  const oneLine = (Number.isFinite(line) ? line : 0) + (Number.parseFloat(cs.paddingTop) || 0) + (Number.parseFloat(cs.paddingBottom) || 0);
  return Math.max(0, Math.round(height - oneLine));
}
const REVIEW_TITLE = "See what this run will read, remove items, then launch";

const UI_COMMANDS = new Set(UI_SLASH_COMMANDS.map((x) => x.name));
const SLASH_LINE = /^\/([a-z0-9][a-z0-9_-]{0,63})(?:\s+([\s\S]*))?$/i;

/**
 * The name of a lone `/word` that is no command, template or skill, and is not the start of one either (so nothing is
 * said while the person is still typing a real name). A path like `/etc/hosts` or a sentence is just text.
 */
export function unknownSlash(text: string, skills: SkillInfo[] = [], templates: readonly PromptTemplate[] = []): string | undefined {
  const t = text.trim();
  const m = SLASH_LINE.exec(t);
  if (!m || m[2] !== undefined || /\s/.test(t)) return undefined;
  const name = m[1].toLowerCase();
  if (name === "skill" || slashSuggestions(`/${name}`, skills, templates, 1).length) return undefined; // `/skill` saves this chat as one
  return name;
}

const NO_TEAM: { of: string; all: TeamPrompt[] } = { of: "", all: [] };
/** The prompts the team shares, read while "/" is typed in a team workspace. `reader` is what reads them: it draws nothing. */
function useTeamSlash(text: string, s: UiState) {
  const door = useContext(TeamDoor), key = door?.scope.key;
  const [found, setFound] = useState(NO_TEAM);
  const list = useMemo(() => found.of !== key || !found.all.length ? [] : slashPrompts(found.all, [...UI_SLASH_COMMANDS, ...BUILTIN_TEMPLATES, ...(s.templates ?? []), ...(s.skills ?? [])].map((x) => x.name)), [found, key, s.templates, s.skills]);
  return { list, scope: door && text.startsWith("/") ? door.scope : undefined, onPrompts: useCallback(setFound, []) };
}

/** The team to look for a chat about the same thing, from a new chat's first words on. No room is opened before those. */
function useAskedBefore(text: string, on: boolean): Door | undefined {
  const door = useContext(TeamDoor), began = useRef(false);
  if (door && on && !began.current && worthLooking(text)) began.current = true;
  return on && began.current ? door : undefined;
}

/** `to` is the bot this composer writes to, by name: the box is labelled and, while nothing is running, hinted with it. */
/** How long a chat's saved draft may take to read before the composer says that it waits for it. */
const DRAFT_WAIT_MS = 700;

/** Reading the saved draft is quick: only a slow one is said, so opening a chat never flashes a line and moves the box. */
function DraftWait() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), DRAFT_WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  return slow ? <div class="ag-slash-unknown ag-draft-wait" role="status">Checking the saved draft…</div> : null;
}

/** The box that is just being replaced had the keyboard. */
let keyboardHere = false;
export function Composer({ c, s, compact, placeholder, to, onTasks, hero, help, onCanvas }: { /** The Canvas side is open: it shows the panel and the steps itself. */ onCanvas?: boolean; help?: ChecklistHelp; c: Controller; s: UiState; compact?: boolean; placeholder?: string; to?: string; onTasks?: () => void; hero?: ComposerHero }) {
  const [text, setText] = useState("");
  /** What the box holds as of the last render, for a callback that runs later (a chat that could not be brought). */
  const textNow = useRef(text);
  textNow.current = text;
  const [caret, setCaret] = useState(0);
  const [sel, setSel] = useState(0);
  const [selRow, setSelRow] = useState<string>();
  const [slashFilter, setSlashFilter] = useState<SlashFilter>("all");
  const [mentionOff, setMentionOff] = useState(-1);
  /** The person's open tabs the "@" list offers, asked for once each time the list opens. */
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [pages, setPages] = useState<PagePick[]>([]);
  /** A picked tab is being read (the Browser may ask the person first), and for how long it has been. */
  const [tabRead, setTabRead] = useState(false);
  const [tabSlow, setTabSlow] = useState(false);
  const [drag, setDrag] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  /** Words a press elsewhere put in the box, counted, and whether it held some already. */
  const landed = useRef({ n: 0, beside: false });
  useWordsLand(ta, landed.current.n, landed.current.beside);
  /** Counts every change to the text (typing, a fill, a prefill, a restored draft): a send clears the box only if none
   *  came after it, so the same words typed again while it was going are a new draft, not the message that left. */
  const edits = useRef(0);
  /** Holds a message handed over to be sent, while there is no model to send it to. */
  const holdPrefill = useRef<(at: number) => void>();
  /** Sends words the person pressed Send on elsewhere (a prompt they filled in), as if they had been typed here. */
  const goPrefill = useRef<(value: string) => void>();
  const picker = useRef<HTMLInputElement>(null);
  const docPicker = useRef<HTMLInputElement>(null);
  /** "Sort a receipt": one picker for a photo or a PDF. */
  const receiptPicker = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const running = s.session.running;
  // The open chat's run belongs to another view (started in the side panel, then opened here): shown as running, with a
  // Stop that reaches its owner, and no send until it ends (the engine refuses a second run in the chat meanwhile).
  const foreignRaw = !running && typeof c.foreignRun === "function" ? c.foreignRun() : undefined;
  // A run that only waits on a sub-agent held on the person reads as waiting, as its pill and foot do.
  const foreign = foreignRaw && foreignRaw.status === "running" && shownRunStatus(s, s.runs[foreignRaw.runId]) === "waiting" ? { ...foreignRaw, status: "waiting" as const } : foreignRaw;
  const foreignStopping = !!foreign && !foreign.stale && s.foreignStop === foreign.runId;
  // The kind of view this composer is in: a run owned by a view of the same kind is in another window, never "here".
  const here = c.init ? viewKind(c.init.view?.id) : undefined;
  const foreignSay = foreign ? foreignRunWords(foreign.ownerView, here) : undefined;
  // Labs: Shades (off by default): the box changes with the run (Shades.tsx).
  const shades = useShades(c);
  // The microphone is a choice of its own (the look's Dictation), and comes with the Shades lab as before.
  const look = useLook();
  const mic = dictationOffered(look, shades, recognitionCtor());
  // Labs: Porthole (off by default): the live preview in the chat says what the run is doing in its app (Porthole.tsx).
  const porthole = usePorthole(c);
  const pre = s.prefill;
  const convId = s.conv?.id;
  const draftTarget = useMemo(() => ({}), [c, convId, pre?.n]);
  const draftTargetNow = useRef(draftTarget);
  draftTargetNow.current = draftTarget;
  const compositionTarget = useRef<object>();
  const [composingDraft, paintComposingDraft] = useState<object>();
  type DraftRead = { target: object; phase: "checking" | "unavailable" | "ready" };
  const currentRead = useRef<DraftRead>();
  const [savedDraft, paintDraftRead] = useState<DraftRead>();
  const [draftRetry, bumpDraftRetry] = useState(0);
  const draftRetryControl = useRef<{ target: object; button: HTMLButtonElement }>();
  const showDraftRead = (read: DraftRead) => { currentRead.current = read; paintDraftRead(read); };
  const sameDraftChat = () => !c.state || c.state.conv?.id === convId;
  const draftWritable = () => !convId || (sameDraftChat() && currentRead.current?.target === draftTarget && currentRead.current.phase === "ready");
  const draftLocked = !draftWritable();
  const draftFailure = savedDraft?.target === draftTarget && savedDraft.phase === "unavailable" ? savedDraft : undefined;
  const checkingDraftRetry = savedDraft?.target === draftTarget && savedDraft.phase === "checking" && draftRetryControl.current?.target === draftTarget;
  const retryDraft = (event: MouseEvent) => {
    if (!draftFailure || currentRead.current !== draftFailure || !sameDraftChat()) return;
    if (event.currentTarget instanceof HTMLButtonElement) draftRetryControl.current = { target: draftTarget, button: event.currentTarget };
    showDraftRead({ target: draftTarget, phase: "checking" });
    bumpDraftRetry(n => n + 1);
  };
  const noModels = s.modelsLoaded && !s.models.length;
  // Labs (Compare sources): the sheet for the questions, opened by the chip beside the attachments or from Add.
  const [comparing, setComparing] = useState(false);
  const canCompare = !noModels && !s.failedSend && comparedCount(c, s) > 0;
  const openCompare = () => setComparing(true);
  const dictationTarget = mic && !noModels && !draftLocked ? draftTarget : undefined;
  // Where the person's caret stays while words are added at the end of the box: only when it is not already at the end.
  const keepCaret = useRef<number>();
  const ownWords = dictationWords(c.mini);
  const dict = useDictation((t) => {
    if (!draftWritable()) return;
    // An input method is mid-word: its text is not touched; what was heard is shown once the word is committed.
    if (compositionTarget.current === draftTarget) return false;
    const box = ta.current;
    const at = box && box.ownerDocument.activeElement === box && box.selectionStart < box.value.length ? Math.min(box.selectionStart, t.length) : undefined;
    keepCaret.current = at;
    edits.current++;
    setText(t);
    setCaret(at ?? t.length);
    c.saveDraft(s.conv?.id, t);
  }, undefined, dictationTarget, ownWords);
  const dictating = mic && dict.listening;
  // A request to start or stop dictating (the palette, the key) is honoured only when it is fresh: a box that mounts
  // later (another page was open) never starts the microphone by surprise.
  useEffect(() => {
    const ask = s.dictateAsk;
    if (!ask || Date.now() - ask > DICTATE_ASK_MS || !dictationTarget) return;
    if (dict.listening) dict.stop(); else dict.begin(text);
  }, [s.dictateAsk]);
  // Words typed, pasted or picked while it listens are part of the box now: dictation goes on after them.
  useLayoutEffect(() => {
    if (dict.listening && compositionTarget.current !== draftTarget) dict.edited(text);
  }, [text]);
  useLayoutEffect(() => {
    const at = keepCaret.current;
    keepCaret.current = undefined;
    if (at !== undefined && ta.current && ta.current.value.length >= at) ta.current.setSelectionRange(at, at);
  }, [text]);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    const height = Math.min(200, el.scrollHeight);
    el.style.height = `${height}px`;
    // The hero stack is centred on the box's one-line height; what it grows past that is taken from the space below it
    // (agent.css, --hero-grow), so a typed second line grows the card downwards and never moves it up.
    const wrap = el.closest<HTMLElement>(".composer-wrap");
    if (!wrap) return;
    if (hero) wrap.style.setProperty("--hero-grow", `${heroGrow(el, height)}px`);
    else wrap.style.removeProperty("--hero-grow");
  }, [text, !!hero]);
  // Customs (labs), round seventy-one: a paste that carries words the wall keeps in another Room says so under the box.
  const pasteCheck = useCustomsPaste(!!s.customsLab, convId, text, (w) => c.customsPaste(w), (next) => {
    if (!draftWritable()) return;
    edits.current++;
    setText(next);
    setCaret(next.length);
    c.saveDraft(convId, next);
  });
  useEffect(() => {
    let live = true;
    const reading: DraftRead = { target: draftTarget, phase: "checking" };
    if (convId) showDraftRead(reading);
    const current = () => live && (!convId || (currentRead.current === reading && sameDraftChat()));
    const editAtLoad = edits.current;
    void c.draftOf(convId, { requireReadable: !!convId }).then((draft) => {
      if (!current()) return;
      if (convId) showDraftRead({ target: draftTarget, phase: "ready" });
      const el = ta.current;
      const retry = draftRetryControl.current?.target === draftTarget ? draftRetryControl.current : undefined;
      if (retry) draftRetryControl.current = undefined;
      const focusDraft = retry && retry.button.ownerDocument.activeElement === retry.button;
      let existing = edits.current !== editAtLoad ? el?.value ?? "" : el?.value || draft;
      if (pre?.instead && (existing === pre.instead || existing.endsWith(`\n\n${pre.instead}`))) existing = existing.slice(0, -pre.instead.length).trimEnd();
      if (pre && !pre.skill && ideaUntouched(existing)) existing = "";
      if (pre) {
        // A skill started from a palette (SRC-21) leads the draft, as "/" puts it. Otherwise the draft is kept before the
        // hand-off's words, never replaced by them; a draft that already holds them (a restored message) is not doubled.
        const next = pre.skill ? withSkill(existing, pre.skill) : !existing || existing.includes(pre.text) ? existing || pre.text : `${existing}\n\n${pre.text}`;
        edits.current++;
        if (next !== existing) landed.current = { n: landed.current.n + 1, beside: !!existing };
        setText(next);
        c.saveDraft(convId, next);
        if (pre.send && next === pre.text) holdPrefill.current?.(edits.current);
        if (!retry || focusDraft) el?.focus();
        if (pre.skill) { setCaret(next.length); if (el) requestAnimationFrame(() => { if (el.ownerDocument.activeElement === el) el.setSelectionRange(next.length, next.length); }); }
        c.consumePrefill(pre.n);
        if (pre.go && next === pre.text) goPrefill.current?.(next);
      } else if (existing && !el?.value) {
        edits.current++;
        setText(existing);
      }
      if (!pre && focusDraft) el?.focus();
    }, () => {
      if (convId && current()) showDraftRead({ target: draftTarget, phase: "unavailable" });
    });
    return () => {
      live = false;
      if (currentRead.current?.target === draftTarget) currentRead.current = undefined;
      // A delayed handoff cannot be applied to the next chat if this chat's read never finished.
      if (convId && !sameDraftChat() && pre && c.state?.prefill === pre) c.consumePrefill(pre.n);
    };
  }, [draftTarget, draftRetry]);
  // Patch cables (labs): text a cable put here that the person took back from the shell's list comes out, if it is still here.
  const back = s.takeBack;
  useEffect(() => {
    if (!back) return;
    if (!draftWritable()) { c.tookBack(back.n, false); return; }
    const el = ta.current;
    // Living seams (labs): Undo or Take the change from the seam's ledger swaps only text that stands here exactly once.
    const next = back.put !== undefined ? swapOnce(el?.value ?? text, back.text, back.put, !!back.tidy) : takeBack(el?.value ?? text, back.text);
    if (next !== null) {
      edits.current++;
      setText(next);
      setCaret(next.length);
      c.saveDraft(convId, next);
    }
    c.tookBack(back.n, next !== null);
  }, [back?.n]);
  // Flow AGT-04: ask each time (the default), or always queue, or always steer (Settings › Agent).
  const followUp = followUpChoiceOf(c.followUpDefault());
  const words = runningWords(followUp);
  /** The steer-or-queue choice is for these words on this run. A replacement run leaves only the unsent draft. */
  const [asking, setAsking] = useState<{ edit: number; runId: string | undefined }>();
  const askOpen = !!asking && asking.edit === edits.current && running && asking.runId === s.session.runId;
  useEffect(() => { if (asking && !askOpen) setAsking(undefined); }, [asking, askOpen]);
  const backToBox = () => {
    setAsking(undefined);
    const el = ta.current;
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  };
  const modelCheckFailed = noModels && !!s.modelsError;
  const retryingModels = useRef(false);
  const [retryingModelCheck, setRetryingModelCheck] = useState(false);
  const retryModelCheck = () => {
    if (retryingModels.current || !modelCheckFailed) return;
    retryingModels.current = true;
    setRetryingModelCheck(true);
    void c.loadModels().finally(() => { retryingModels.current = false; setRetryingModelCheck(false); });
  };
  /** The unsent messages kept from earlier that belong here, oldest first: in a new chat those kept from a new chat that never
   *  became one, in a chat only those kept for it. Another chat never carries a note about someone else's draft. */
  const keptHere = (s.recovered ?? []).filter((r) => (s.conv ? r.fromConv === s.conv.id : !r.fromConv));
  const keptActions = useMemo(() => new Map<string, "restore" | "discard">(), [c]);
  const shownKept = useRef<{ c: Controller; kept: RecoveredDraft[] }>();
  shownKept.current = { c, kept: keptHere };
  useLayoutEffect(() => () => { shownKept.current = undefined; }, []);
  const [, repaintKept] = useState(0);
  const resolveKept = async (kept: RecoveredDraft, action: "restore" | "discard", opts?: Parameters<Controller["restoreRecovered"]>[1]) => {
    const shown = shownKept.current;
    if (shown?.c !== c || !shown.kept.includes(kept) || keptActions.has(kept.id)) return;
    keptActions.set(kept.id, action);
    repaintKept(n => n + 1);
    try {
      const args: [id: string, options?: typeof opts] = opts ? [kept.id, opts] : [kept.id];
      if (action === "restore") await c.restoreRecovered(...args);
      else await c.discardRecovered(...args);
    } finally {
      keptActions.delete(kept.id);
      if (shownKept.current?.c === c) repaintKept(n => n + 1);
    }
  };
  /** Every message leaves through here, typed or a starter chip, so each gets the same guards (a saved failed send
   *  blocks new ones; no model, no send), the same steer/queue choice while a run is going, and Ensemble. Only the
   *  typed text (`fromBox`) is cleared from the composer, and only if it was not edited since: a starter never
   *  touches an unsent draft. The attachment chips belong to that draft too (a hand-off from Browser or Terminal puts
   *  its text and its context there together), so a starter goes out with none of them and leaves them in place.
   *  `flip` is Alt+Enter: steer instead of queue, or the other way round (with Ask each time: steer without asking).
   *  `chosen` is the answer picked on the steer-or-queue choice. A message that would steer or queue with no answer yet
   *  and the setting on Ask each time is not sent: the choice is put up at the composer (typed text only; a starter
   *  chip has no box to ask over, so it waits its turn, the run's own default). */
  const sendText = (value: string, { flip = false, fromBox = false, chosen, skillValues }: { flip?: boolean; fromBox?: boolean; chosen?: "queue" | "steer"; skillValues?: Record<string, string> } = {}) => {
    if (!value.trim() || s.failedSend || noModels || (fromBox && !draftWritable())) return;
    const skillNamed = (name: string) => name === "compact" || (name !== "goal" && name !== "resume" && usable(s.skills ?? []).some((k) => k.name === name));
    const pending = running && !chosen ? sendWhileRunning(followUp, flip) : undefined;
    // `/skill <sentence>` is a command of the composer's own, not a message: there is nothing to steer or queue.
    const skillCmd = !skillNamed("skill") && /^\/skill(?:\s|$)/i.test(value.trim());
    if (pending === "ask" && fromBox && !skillCmd && needsHow(value, UI_COMMANDS, skillNamed)) {
      if (dict.listening) dict.abort();
      setAsking({ edit: edits.current, runId: s.session.runId });
      return;
    }
    if (fromBox && dict.listening) dict.abort();
    setAsking(undefined);
    const how = running ? (chosen ?? (pending === "ask" ? "queue" : pending)) : undefined;
    const submitted = value;
    const cmd = !s.recoveredDraftModel && typeof c.setInteractionMode === "function" ? SLASH_LINE.exec(submitted.trim()) : null;
    if (cmd) {
      const name = cmd[1].toLowerCase();
      const arg = (cmd[2] ?? "").trim();
      // A skill of the same name wins (as it always has), and /compact stays the controller's own.
      const taken = skillNamed(name);
      // A teammate's words are read before they are sent: they come into the box, with what was typed after the name under them.
      const shared = team.list.find((t) => t.name === name);
      if (shared && fromBox) { fill(arg ? `${shared.text}\n\n${arg}` : shared.text); return; }
      const draftAtSubmit = fromBox ? c.draftRevision(convId) : undefined;
      const editsAtSubmit = edits.current;
      const done = (keep = "") => {
        if (!fromBox || edits.current !== editsAtSubmit || c.draftRevision(convId) !== draftAtSubmit) return;
        c.saveDraft(convId, keep);
        if (ta.current) { edits.current++; setText(keep); }
      };
      if (name === "schedule") { void c.send(submitted).then(sent => { if (sent) done(); }); return; }
      // Write a skill from one sentence. The card opens at once; the text stays in the box when it could not be started.
      // With no sentence, it is this chat that becomes the skill.
      if (name === "skill" && !taken) { void (arg.trim() || !c.canSaveChatSkill?.() ? c.draftSkillFromSentence(arg) : c.saveChatAsSkill()).then((started) => { if (started) done(); }); return; }
      if (!taken && UI_COMMANDS.has(name)) {
        void uiCommand(name, arg, how).then((r) => { if (r !== false) done(typeof r === "string" ? r : ""); });
        return;
      }
      const tpl = taken ? undefined : expandSlashTemplate(submitted, s.templates ?? []);
      // A prompt with blanks shows its form first; what was typed after its name is its first answer.
      const asks = taken || (tpl && !tpl.template.blanks?.length) ? undefined : [...ownPrompts(s.templates ?? []), ...readyPrompts()].find((p) => p.name === name && (p.ready ? !tpl : p.id === tpl?.template.id));
      if (asks?.blanks.length && c.prompts) { done(); c.prompts.use(asks, arg); return; }
      if (tpl) {
        if (tpl.template.saved) c.prompts?.used(tpl.template.id);
        c.applyCommandOptions(tpl.template);
        if (tpl.template.interactionMode) c.setInteractionMode(tpl.template.interactionMode);
        void c.send(tpl.text, { literal: true, ...(how ? { how } : {}) }).then((sent) => { if (sent) done(); });
        return;
      }
    }
    // A queued follow-up starts its own turn, so Ensemble applies; a message that steers the running turn stays plain.
    const ensemble = !!s.ensemble && how !== "steer";
    const at = edits.current;
    void c.send(ensembleText(value, ensemble), { ...(how ? { how } : {}), ...(skillValues ? { skillValues } : {}), ...(fromBox ? { fromDraft: true } : { attachments: [] }) }).then((sent) => {
      if (!sent) return;
      // Ensemble is for one message: the next one is an ordinary turn again unless the chip is pressed again.
      if (ensemble) c.setEnsemble?.(false);
      // Back in the box after a click on Send, unless the person has moved on to another control.
      const box = ta.current;
      if (fromBox && box && (!box.ownerDocument.activeElement || box.ownerDocument.activeElement === box.ownerDocument.body)) box.focus({ preventScroll: true });
      if (!fromBox || !ta.current || edits.current !== at) return;
      setText("");
      c.saveDraft(convId, "");
    });
  };
  /** The starter this new chat began with. The card stays up until the chat is saved, so a second press lands on it again: it
   *  is the same press, not the same task a second time. */
  const begun = useRef<string>();
  const begin = (prompt: string) => {
    if (running && begun.current === prompt) return;
    begun.current = prompt;
    sendText(prompt);
  };
  const submitNow = (flip = false) => sendText(text, { flip, fromBox: true });
  goPrefill.current = (value) => sendText(value, { fromBox: true });
  // Sent with no model: the words wait in the box, and go by themselves once there is one (NoModel.tsx).
  const holdFor = noModels && !modelCheckFailed;
  const { held, hold, drop } = useHeldMessage({ edit: edits.current, ready: s.models.length > 0 && !draftLocked && !s.failedSend, send: () => submitNow() });
  holdPrefill.current = holdFor || (!s.modelsLoaded && !modelCheckFailed) ? hold : undefined;
  const submit = (flip = false) => {
    if (!holdFor) { submitNow(flip); return; }
    if (!text.trim() || !draftWritable()) return;
    hold(edits.current);
    connectModel(c);
  };
  // The card for a skill's values goes with the message that runs it: words that no longer do take it away.
  const skillAsk = s.skillAsk && s.skillAsk.convId === convId && (text.trim() === `/${s.skillAsk.name}` || text.trim().startsWith(`/${s.skillAsk.name} `) || text.trim().startsWith(`/${s.skillAsk.name}\n`)) ? s.skillAsk : undefined;
  /** A starter for an open tab: the page is read and sent with the message; the box and its chips are not touched. */
  const sendPage = (tab: { id: string; title: string }, read?: "captions") => {
    if (s.failedSend || noModels || tabRead || s.attaching) return;
    const pending = running ? sendWhileRunning(followUp, false) : undefined;
    const how = running ? (pending === "ask" ? "queue" : pending) : undefined;
    const ensemble = !!s.ensemble && how !== "steer";
    setTabRead(true);
    void c.sendPage(tab, { ...(how ? { how } : {}), ...(read ? { read } : {}), text: ensembleText(read ? VIDEO_SUMMARY_PROMPT : PAGE_SUMMARY_PROMPT, ensemble) })
      .then((sent) => { if (sent && ensemble) c.setEnsemble?.(false); })
      .finally(() => setTabRead(false));
  };
  /** "Try again" on the line for tabs that could not be read. */
  const retryTabs = () => {
    if (s.attaching || tabRead) return;
    setTabRead(true);
    void c.retryTabReads().finally(() => setTabRead(false));
  };
  const pickHow = (how: "queue" | "steer") => {
    // The controller can already be on the next run before this composer repaints.
    const current = c.state?.session ?? s.session;
    if (!asking || asking.edit !== edits.current || !current.running || current.runId !== asking.runId) {
      backToBox();
      return;
    }
    sendText(text, { fromBox: true, chosen: how });
    ta.current?.focus();
  };
  // The launch handler keeps this callback while sending. Identical words typed again are a new draft.
  const reviewedEdit = edits.current;
  const reviewLaunched = (sentText: string) => {
    if (!draftWritable() || !ta.current || edits.current !== reviewedEdit || ta.current.value !== sentText) return;
    setText("");
    c.saveDraft(convId, "");
  };
  // The controller cleared this chat's saved draft because the message typed in it went out, and nothing was typed
  // since (it checks): this composer may not be the one it was sent from (a new chat became this chat meanwhile), so
  // it empties too, unless something was typed between that check and now (the draft's version moved on). A clear from
  // before this composer was made is not one of its own.
  const reset = s.draftReset;
  const resetSeen = useRef(reset?.n);
  useEffect(() => {
    if (!reset || reset.n === resetSeen.current) return;
    resetSeen.current = reset.n;
    if (reset.convId !== convId || c.draftRevision(convId) !== reset.rev) return;
    edits.current++;
    setText("");
  }, [reset?.n]);
  /** A `/` command the composer carries out itself. False: it could not (the reason is shown); a string: text to leave in the box. */
  const uiCommand = async (name: string, arg: string, how?: "queue" | "steer"): Promise<boolean | string> => {
    const fail = (error: string) => { c.set({ error }); return false; };
    // What follows the command is sent; a skill in it that asks for its details first stays in the box, without the command.
    const sendRest = async (rest: string, as?: "queue" | "steer") => !!(await c.send(rest, as ? { how: as } : {})) || (c.state.skillAsk?.convId === convId && rest.startsWith(`/${c.state.skillAsk?.name}`) ? rest : false);
    try {
      switch (name) {
        case "goal": return await c.goalCommand(arg);
        case "resume": return !!(await c.send(`/resume${arg ? ` ${arg}` : ""}`));
        case "plan": case "act": case "review":
          c.setInteractionMode(name);
          return arg ? await sendRest(arg, how) : true;
        case "fork": return !!(await c.forkChat(undefined, arg || undefined));
        case "branch": {
          const last = s.conv?.items[s.conv.items.length - 1];
          if (!last) return fail("Send a first message in this chat before branching it.");
          return await c.branchChatFromItem(last.id, arg ? { label: arg } : {});
        }
        case "clear": c.newChat(); return true;
        case "model": {
          const q = arg.toLowerCase();
          const m = q ? s.models.find((x) => modelKey(x).toLowerCase() === q || x.id.toLowerCase() === q || (x.name ?? "").toLowerCase() === q) ?? s.models.find((x) => `${x.id} ${x.name ?? ""}`.toLowerCase().includes(q)) : undefined;
          if (!m) return fail(q ? `There is no model called “${arg}”.` : "Say which model: /model <model id>.");
          c.setModel(modelKey(m));
          c.set({ info: `Model: ${modelLabel(m)}.` });
          return true;
        }
        case "effort": {
          const q = arg.toLowerCase();
          if (q === "off" || q === "on" || q === "hard") c.setThinking(q);
          else if (q === "low" || q === "medium" || q === "high" || q === "max") c.setEffort(q);
          else return fail("Effort is off, on or hard: /effort hard.");
          return true;
        }
        case "chat": case "work": case "vibe":
          c.setChatMode(name);
          return arg ? await sendRest(arg, how) : true;
        case "mode": {
          const q = arg.toLowerCase();
          if (q === "chat" || q === "work" || q === "vibe") { c.setChatMode(q); return true; }
          if (q !== "read" && q !== "ask" && q !== "full") return fail("The mode is chat, work or vibe, or how much it asks: read, ask or full.");
          c.setMode(q);
          return true;
        }
        case "bot": {
          const q = arg.toLowerCase();
          const bots = (s.convs ?? []).filter((x) => x.bot && !x.archived && x.id !== s.conv?.id).sort((a, b) => b.title.length - a.title.length);
          const whole = bots.find((b) => q.startsWith(b.title.toLowerCase()));
          const word = q.split(/\s+/)[0] ?? "";
          const bot = whole ?? (word ? bots.find((b) => b.title.toLowerCase().startsWith(word)) : undefined);
          if (!bot) return fail(q ? `There is no bot called “${arg.split(/\s+/)[0]}”.` : "Say which bot: /bot <bot> [message].");
          c.attachBotMention(bot.id);
          return arg.slice(whole ? bot.title.length : word.length).trim();
        }
        case "memory": await c.openMemory(undefined, arg); return true;
        case "prompts": await c.prompts.open(); return true;
        case "tasks":
          if (onTasks) onTasks(); else openView(c, { view: "tasks", slot: "full-page" });
          return true;
        case "pin":
          if (!arg) return fail("Say what to pin: /pin <text>.");
          await c.pinContext({ kind: "text", label: arg.length > 40 ? `${arg.slice(0, 39)}…` : arg, content: arg });
          c.set({ info: "Pinned: it stays in front of the model across summaries." });
          return true;
        case "export": {
          // `/export` copies the chat; `/export file` saves it (with what each run did) as a .md file.
          const file = /^(file|save|download)\b/i.test(arg);
          // The same file the chat's menu and Search save: dated, with every answer (read from storage when the view lacks it).
          const made = file ? await chatFile(c).catch(() => undefined) : undefined;
          const r = file
            ? downloadMarkdown(made?.markdown ?? "", made?.name ?? exportFileName(s.conv?.title), "this chat")
            : await copyMarkdown(chatMarkdown(s), "this chat");
          if (!r.ok) return fail(r.message);
          c.set({ info: r.message });
          return true;
        }
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    return false;
  };
  const sources = c.attachSources();
  const team = useTeamSlash(text, s);
  const asked = useAskedBefore(text, !convId && !s.failedSend && !draftLocked);
  const typedSlash = /^\/([a-z0-9_-]*)$/i.exec(text)?.[1];
  const library = useMemo(() => (typedSlash === undefined ? [] : slashLibrary(ownPrompts(s.templates ?? [], s.promptMarks), readyPrompts(s.promptMarks), typedSlash)), [typedSlash, s.templates, s.promptMarks]);
  const slashAll = slashSuggestions(text, s.skills ?? [], s.templates ?? [], 40, team.list, library);
  // AGT-30: All / Mine / Team over the list when team skills are about, and "Save as a skill…" under it.
  const teamChips = slashAll.length > 0 && hasTeamSkills(s.skills ?? []);
  const slash = teamChips ? slashSkillFilter(slashAll, s.skills ?? [], slashFilter) : slashAll;
  const query = /^\/([a-z0-9_-]*)$/i.exec(text)?.[1]?.toLowerCase();
  const lastRun = query !== undefined && "save".startsWith(query) ? savableLastRun(s) : undefined;
  const slashOpen = slashAll.length > 0 || !!lastRun;
  const saveAt = lastRun ? slash.length : -1;
  const at = slashOpen || !text.includes("@") ? undefined : mentionAt(text, caret);
  const mentionOpen = at && at.start !== mentionOff ? at.start : -1;
  // The tab list is read once when the "@" list opens, never per key and never a page: only a pick reads a page.
  useEffect(() => {
    if (mentionOpen < 0 || typeof c.openTabs !== "function") { setOpenTabs((t) => (t.length ? [] : t)); return; }
    let stale = false;
    c.openTabs().then((t) => { if (!stale) setOpenTabs(t); }, () => { if (!stale) setOpenTabs([]); });
    return () => { stale = true; };
  }, [mentionOpen, c, convId]);
  // Bookmarked pages are asked for once the person has typed two letters, visited pages only for `@history:` (they are private content,
  // so asking raises an approval request), after a short pause,
  // and an answer to words that were since changed is dropped. Nothing is asked for a bare "@".
  const queryTerm = at && at.start === mentionOpen ? at.query.trim() : "";
  const [pagesFor, setPagesFor] = useState<string>();
  const visited = at?.kind === "history";
  const wantPages = mentionOpen >= 0 && typeof c.recentPages === "function" && (visited || queryTerm.length >= 2);
  useEffect(() => {
    if (!wantPages) { setPages((p) => (p.length ? [] : p)); setPagesFor(undefined); return; }
    // Visited pages that an earlier `@history:` brought in are not offered for a plain word.
    if (!visited) setPages((p) => (p.some((x) => x.from === "history") ? p.filter((x) => x.from !== "history") : p));
    let stale = false;
    const t = setTimeout(() => {
      c.recentPages(queryTerm, { visited }).then((p) => { if (!stale) { setPages(p); setPagesFor(queryTerm); } }, () => { if (!stale) { setPages([]); setPagesFor(queryTerm); } });
    }, 200);
    return () => { stale = true; clearTimeout(t); };
  }, [wantPages, queryTerm, visited, c, convId]);
  const found = useNoteMentions(c, mentionOpen >= 0 && (at?.kind === "note" || !text.slice(mentionOpen + 1).startsWith(`${at?.kind}:`)) ? `${convId ?? ""}:${mentionOpen}` : undefined, queryTerm, at?.kind === "note");
  const inWork = useFileMentions(c, mentionOpen >= 0 && sources.some((x) => x.needsPath) && (at?.kind === "file" || !text.slice(mentionOpen + 1).startsWith(`${at?.kind}:`)) ? `${convId ?? ""}:${mentionOpen}` : undefined, at);
  const appKind = isAppMention(at?.kind) ? at.kind : undefined;
  const inApps = useAppMentions(c, mentionOpen >= 0 && (appKind || !text.slice(mentionOpen + 1).startsWith(`${at?.kind}:`)) ? `${convId ?? ""}:${mentionOpen}` : undefined, queryTerm, appKind);
  const tabReading = tabRead && s.attaching === "page";
  useEffect(() => {
    setTabSlow(false);
    if (!tabReading) return;
    const t = setTimeout(() => setTabSlow(true), 3000);
    return () => clearTimeout(t);
  }, [tabReading]);
  const mentions = at && at.start !== mentionOff ? mentionItems(s, text, at, sources, openTabs, pages, found.notes, inWork.files, inApps.picks) : [];
  // An empty list is explained once the visited-page answer is in, so "still looking" is never shown as "nothing".
  const mentionNote = at && at.start === mentionOpen && !mentions.length && found.is !== "waiting" && !inWork.waiting && !inApps.waiting && (at.kind === "note" || appKind || (at.kind === "file" && !queryTerm && sources.some((x) => x.needsPath)) || (wantPages && pagesFor === queryTerm && (at.kind === "history" || at.kind === "bot"))) ? (appKind ? inApps.note : at.kind === "note" && found.is !== "in" ? "Notes could not be searched right now." : noMentionsNote(at)) : undefined;
  const menuLen = slashOpen ? slash.length + (lastRun ? 1 : 0) : mentions.length;
  const unknown = slashOpen ? undefined : unknownSlash(text, s.skills ?? [], s.templates ?? []);
  const heldHere = unknown ? heldSkill(unknown, s.skills ?? []) : undefined;
  // A lone skill name is still an ordinary message; this only offers the `/name` form on a button.
  const plainSkill = !running && !foreign && !draftLocked && !noModels && !s.failedSend && !s.recoveredDraftModel ? skillByPlainName(text, s.skills ?? [], s.templates ?? []) : undefined;
  // Rows come in as each app answers: the one the person moved to stays the chosen one, wherever it then is.
  const movedTo = slashOpen || !selRow ? -1 : mentions.findIndex((it) => rowOf(it) === selRow);
  const active = movedTo >= 0 ? movedTo : Math.min(sel, Math.max(0, menuLen - 1));
  useEffect(() => { setSel(0); setSelRow(undefined); }, [text, slashFilter]);
  useEffect(() => { if (!text.startsWith("/")) setSlashFilter("all"); }, [text]);
  const pickMention = (it: MentionItem) => {
    if (!at || !draftWritable()) return;
    const pickedEdit = ++edits.current;
    const rest = `${text.slice(0, at.start)}${text.slice(at.end)}`.replace(/[ \t]{2,}/g, " ");
    let next = rest.replace(/^\s+/, "");
    if (it.kind === "bot") c.attachBotMention(it.id);
    else if (it.kind === "memory") void c.attachMemory(it.id).catch((e) => c.set({ error: e instanceof Error ? e.message : String(e) }));
    // Restore a failed mention only to the original, still-untouched draft visit.
    else if (it.kind === "chat") {
      const typed = text;
      const scopeKey = () => {
        const { account, org, workspace, project } = c.mini?.context ?? {};
        return JSON.stringify([account, org, workspace, project]);
      };
      const scope = scopeKey();
      void c.attachChat(it.id).catch((e) => {
        if (!ta.current || draftTargetNow.current !== draftTarget || !sameDraftChat() || scopeKey() !== scope) return;
        c.set({ error: e instanceof Error ? e.message : String(e) });
        if (!draftWritable() || edits.current !== pickedEdit || compositionTarget.current === draftTarget || textNow.current !== next) return;
        edits.current++;
        textNow.current = typed;
        setText(typed);
        c.saveDraft(convId, typed);
      });
    }
    else if (it.kind === "file") {
      const src = sources.find((x) => x.needsPath), line = it.line;
      if (line) void c.attachRead("file", () => readPlace(c, { path: it.id, line, from: "typed" }));
      else if (src) void c.attach(src, it.id);
    }
    // A tab is read only now, by its id, as a page; a group's row reads each of its tabs the same way.
    else if (it.kind === "tab") {
      const src = sources.find((x) => x.kind === "page");
      const read = it.tabs ? c.attachTabGroup(src, it.tabs) : src && c.attach(src, undefined, { id: it.id, title: it.label });
      if (src) { setTabRead(true); void Promise.resolve(read).finally(() => setTabRead(false)); }
    }
    // A visited or bookmarked page joins as a link: its title and address, with nothing read from the page.
    else if (it.kind === "history") { if (it.page) c.attachLink(it.page); }
    else if (it.kind === "note") void c.attachNote(it.id, it.label);
    else if (it.pick) void attachPick(c, it.pick);
    // A skill is invoked by its name at the start of the message.
    else if (it.kind === "skill") next = `/${it.id} ${next.replace(/^\/\S+\s*/, "")}`;
    next = it.kind === "skill" ? next.replace(/\s+$/, " ") : next;
    textNow.current = next;
    setText(next);
    c.saveDraft(convId, next);
    ta.current?.focus();
  };
  const insert = (t: string) => {
    if (!draftWritable()) return;
    const next = t === "/" ? "/" : `${text}${text && !/\s$/.test(text) ? " " : ""}${t}`;
    setText(next);
    setCaret(next.length);
    c.saveDraft(convId, next);
    const el = ta.current;
    if (el) { el.focus(); requestAnimationFrame(() => el.setSelectionRange(next.length, next.length)); }
  };
  useEffect(() => {
    // The shell moves keyboard focus onto this view's frame (first run, a palette open, a workspace switch). The frame's
    // window then has focus with nothing inside it focused, and the message box is where typing goes. A document that
    // loads inside a frame that is already focused gets no focus event, so the same check runs once on mount.
    if (compact) return;
    const claim = () => {
      const el = ta.current;
      if (!el || el.disabled) return;
      const active = document.activeElement;
      if (!active || active === document.body) el.focus({ preventScroll: true });
    };
    if (document.hasFocus()) claim();
    window.addEventListener("focus", claim);
    return () => window.removeEventListener("focus", claim);
  }, [compact]);
  // A new chat gets its id with the first message, and the box is drawn anew: the keyboard goes on in it.
  useLayoutEffect(() => {
    if (keyboardHere) { keyboardHere = false; ta.current?.focus({ preventScroll: true }); }
    return () => { if (ta.current && document.activeElement === ta.current) { keyboardHere = true; queueMicrotask(() => { keyboardHere = false; }); } };
  }, []);
  const wasSlash = useRef(false);
  useEffect(() => {
    // Typing "/" is the cue to refresh the list (an app may have been installed since the view opened).
    if (text === "/" && !wasSlash.current) void c.loadSkills();
    wasSlash.current = text.startsWith("/");
  }, [text]);
  /** Put text in the composer for the person to finish and send. */
  const fill = (value: string) => {
    if (!draftWritable()) return;
    edits.current++;
    setText(value);
    c.saveDraft(convId, value);
    ta.current?.focus();
  };
  /** A saved prompt, or one the team shares, comes back as its own words, to send or change; the rest as `/name `. */
  const pick = (name: string) => {
    const kind = slash.find((x) => x.name === name)?.kind, shared = kind === "team" ? team.list.find((t) => t.name === name) : undefined;
    if (shared) return fill(shared.text);
    const prompt = kind === "saved" || kind === "ready" ? library.find((p) => p.name === name) : undefined;
    if (prompt?.blanks.length) { fill(""); return c.prompts.use(prompt); }
    if (prompt) c.prompts.used(prompt.id);
    fill(prompt ? prompt.words : `/${name} `);
  };
  /** The row under the "/" list. The "/" only opened the list, so it goes. */
  const savingLast = useRef(false);
  const chatSkill = slashOpen && !!lastRun && typeof c.canSaveChatSkill === "function" && c.canSaveChatSkill();
  const saveLast = async () => {
    if (!lastRun || savingLast.current) return;
    savingLast.current = true;
    fill("");
    if (chatSkill) {
      await c.saveChatAsSkill().finally(() => { savingLast.current = false; });
      return;
    }
    try {
      const result = await c.saveRecipe(lastRun);
      if (result.where === "unconfirmed") toastError(c, saveRunMessage(result));
      else toast(c, saveRunMessage(result));
    } catch (e) {
      c.set({ error: `Could not save the recipe: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      savingLast.current = false;
    }
  };
  /** Enter or Tab on the `/` list: the highlighted name, or the save row. */
  const takeSlash = () => (active === saveAt ? void saveLast() : pick(slash[active].name));
  /** Up in an empty box brings back earlier messages, Down comes back; words changed since are the person's own and stay. */
  const recalled = useRef<Recalled>();
  const recall = (el: HTMLTextAreaElement, up: boolean): boolean => {
    const step = recallStep(pastMessages(s.conv?.items ?? []), { text: el.value, from: el.selectionStart, to: el.selectionEnd }, recalled.current, up);
    if (!step) return false;
    recalled.current = step.text ? step : undefined;
    edits.current++;
    setText(step.text);
    setCaret(step.text.length);
    // An earlier message that ends in an @name brings its words back, not the list of names.
    setMentionOff(mentionAt(step.text, step.text.length)?.start ?? -1);
    c.saveDraft(convId, step.text);
    requestAnimationFrame(() => { if (el.value === step.text) el.setSelectionRange(step.text.length, step.text.length); });
    return true;
  };
  /** A hero chip's text to finish: in front of an unsent draft, never in place of it. What another chip left untouched
   *  (a bare `/name `, or a starter's own words) is not a draft, so the new chip replaces it. */
  const offer = (prefix: string) => {
    const draft = text.trim();
    const untouched = !draft || ideaUntouched(draft) || /^\/\S+$/.test(draft) || !!hero?.starters.some((st) => st.prompt.trim() === draft);
    if (untouched) fill(prefix);
    else if (!draft.startsWith(prefix.trim())) fill(`${prefix.trimEnd()} ${draft}`);
  };
  const imode: InteractionMode = s.interactionMode ?? "act";
  const mode = modeWords(imode, s.mode);
  // Images: pasted, dropped on the composer, or picked from disk. Other files are refused in words.
  const takeImages = (files: File[], label?: string) => { if (files.length) void c.attachImageFiles?.(files, label); };
  // PDF, Word, Excel, PowerPoint and text files: dropped, pasted or picked from disk, read in the window.
  const takeDocuments = (files: File[]) => { if (files.length) void c.attachDocumentFiles?.(files); };
  const box = useRef<HTMLDivElement>(null);
  // Mini's notices stay off the box and what sits on it (queued messages, notes); on the welcome page, off the box alone.
  useKeepClear(c.mini?.ui, () => (hero ? box.current : box.current?.closest<HTMLElement>(".composer-inner") ?? null));
  // A notice, a queued message or a chip that goes away with the keyboard on it hands it to the message box. So do Stop once
  // the run has ended, the budget question once it is answered, and a Retry that worked.
  const wrap = useRef<HTMLDivElement>(null);
  useKeepFocus(wrap, () => ta.current, { only: ".queue, .ensemble-badge, .chips, .send.stop, .req[role=alertdialog], .ag-slash-unknown" });
  // Queued messages and attachments the person adds, moves or takes away. They are followed from boxes that stay, so the
  // first one, which brings its row with it, is seen to arrive too. The last one takes its row along and the box closes over
  // the place, so it leaves no picture behind (`whileAny`).
  useListMotion(whileAny(wrap, s.session.queue), s.session.queue.map((q) => q.id), { selector: ".ag-queue-tray > [data-queued]" });
  useListMotion(whileAny(box, s.attachments), s.attachments.map(keyOf), { selector: ":scope > .chips > .chip" });
  const live = useRef({ c, noModels, takeImages, takeDocuments });
  live.current = { c, noModels, takeImages, takeDocuments };
  useEffect(() => {
    // Plain listeners (not props): every engine that drags files fires these, whatever it exposes as `on…` properties.
    const el = box.current;
    if (!el) return;
    const takes = (e: DragEvent) => dragHasFiles(e.dataTransfer) && !live.current.noModels;
    const enter = (e: DragEvent) => {
      if (!takes(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDrag(true);
    };
    const over = (e: DragEvent) => {
      if (!takes(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      dragDepth.current = 0;
      setDrag(false);
      // Stain (labs): dropped text lands in the box as the engine puts it there; like a paste, it is not typed.
      const words = e.dataTransfer?.getData?.("text/plain");
      if (words) live.current.c.noteHandedIn?.(words);
      // Left alone, the engine writes the file's address into the message.
      if (fileNotHanded(e.dataTransfer)) { e.preventDefault(); live.current.c.set?.({ error: OFFICE_ATTACH.notHanded }); return; }
      if (!takes(e)) return;
      e.preventDefault();
      const pics = imageFiles(e.dataTransfer), all = documentFiles(e.dataTransfer);
      // A Markdown file, alone or among text files, is a skill to look at, as it always was; beside a document it is one more document.
      const docs = !pics.length && all.every(isTextFile) && all.some((f) => isSkillFileName(f.name)) ? [] : all;
      if (pics.length) live.current.takeImages(pics, "Dropped image");
      if (docs.length) live.current.takeDocuments(docs);
      // A skill file, the folder it is in, or a package of skills: shown in the Skills sheet to read, and saved only from there.
      const skill = !pics.length && !docs.length ? takeSkillDrop(e.dataTransfer) : undefined;
      if (skill && live.current.c.addSkillFile) void live.current.c.addSkillFile(skill);
      else if (!pics.length && !docs.length) live.current.c.set?.({ error: OFFICE_ATTACH.refused });
    };
    const on: [string, (e: DragEvent) => void][] = [["dragenter", enter], ["dragover", over], ["dragleave", leave], ["drop", drop]];
    for (const [name, fn] of on) el.addEventListener(name, fn as EventListener);
    return () => { for (const [name, fn] of on) el.removeEventListener(name, fn as EventListener); };
  }, []);
  const dropHint = useLeaving<HTMLDivElement>(), stopBtn = useLeaving<HTMLButtonElement>();
  const failedCopy = s.failedSend;
  /** One note at a time: a saved copy that blocks sending comes first, and what is kept from earlier waits behind it. */
  const showFailed = !!failedCopy && !s.conv?.bot;
  const showKept = !showFailed;
  const kept = keptHere[0];
  const modelNote = (r: RecoveredDraft) => (r.reviewedModelRoute ? recoveredModelStatus(s, r.reviewedModelRoute) : undefined);
  /** What a person can do with one kept message. One handed to a run that may have sent it is only settled by their own
   *  word (`dispatch`), and if the view that held it stopped responding, only under a warning (`owner`). */
  const keptButtons = (r: RecoveredDraft) => {
    const busy = !!keptActions.get(r.id);
    if (r.dispatch && r.owner) {
      return <>
        <span role="alert"> The view that sent it stopped responding without letting it go and may still be running it: restoring it may send it twice, and saying it was sent may lose it if that run fails. Check the chat first.</span>
        <Button size="sm" disabled={busy} onClick={() => void resolveKept(r, "discard", { resolve: true, unresponsive: true })}>It was sent</Button>
        <Button size="sm" disabled={busy} onClick={() => void resolveKept(r, "restore", { resolve: true, unresponsive: true })}>Restore anyway</Button>
      </>;
    }
    if (r.dispatch) {
      return <>
        <Button size="sm" disabled={busy} onClick={() => void resolveKept(r, "discard", { resolve: true })}>It was sent</Button>
        <Button size="sm" disabled={busy} onClick={() => void resolveKept(r, "restore", { resolve: true })}>Not sent: restore</Button>
      </>;
    }
    return <>
      <Button size="sm" kind="primary" disabled={busy} onClick={() => void resolveKept(r, "restore")}>Put it back</Button>
      <Button size="sm" kind="ghost" disabled={busy} onClick={() => void resolveKept(r, "discard")}>Delete</Button>
    </>;
  };
  // A setup that says how to work brings its panel, and marks the words of a message that leave the Agent to guess.
  // A bot's chat has one only for a task it was given.
  const worksBy = c.workPanel ? workingSetupOf(s.conv?.bot ? s.conv : undefined, s.conv?.bot ? {} : { setup: s.setup }) : undefined;
  const wordsChecked = useMemo(() => (worksBy && !draftLocked && !text.trimStart().startsWith("/") ? checkRequest(text, s.attachments.length > 0) : undefined), [!!worksBy, draftLocked, text, s.attachments.length]);
  const marked = wordsChecked?.marks.length ? wordsChecked : undefined;
  const todo = c.todoItems();
  const checklist = checklistOverBox(todo, c.todoRun?.());
  const notes = (
    <>
      {/* Labs: Live board (off by default): which board the task is drawn on, where it stands, and its controls. */}
      <BoardStrip c={c} s={s} sides={!worksBy} />
      {worksBy && !onCanvas && <LazyWorkPanel key={worksBy.id} c={c} s={s} setup={worksBy} request={wordsChecked} onSay={insert} />}
      {checklist && !onCanvas && <TodoList items={todo} folded={checklist.folded || foldsWork(mode.preset)} {...(help ? { help } : {})} />}
      {s.ensemble && !shades && (
        <div class="ensemble-badge" role="status">
          <Icon name="users" size={12} />
          <span><b>{ENSEMBLE_LABEL} on</b> for your next message. {ENSEMBLE_INFO}</span>
          <IconButton icon="x" size={12} label={`Turn ${ENSEMBLE_LABEL} off`} onClick={() => c.setEnsemble?.(false)} />
        </div>
      )}
      {showFailed && <div class="queue" role="alert">
        <span>
          {"Your last message didn't go through. "}
          <span class="queue-quote" title={failedCopy.text}>{unsentQuote(failedCopy.text, failedCopy.attachments?.length ?? 0)}</span>
        </span>
        <Button size="sm" kind="primary" disabled={draftLocked || composingDraft === draftTarget} onClick={() => {
          // At composition start the live input may still appear empty.
          if (draftWritable() && compositionTarget.current !== draftTarget && ta.current) void c.restoreFailedSend(ta.current.value);
        }}>Put it back</Button>
        <Button size="sm" kind="ghost" onClick={() => {
          const current = c.state;
          // The controller resolves the current entry, so an old row must not clear its replacement.
          if (!convId || draftTargetNow.current !== draftTarget || current?.conv?.id !== convId ||
            current.conv.bot || current.failedSend?.id !== failedCopy.id) return;
          void c.discardFailedSend();
        }}>Delete</Button>
        <details class="ag-fold queue-more">
          <summary>Details</summary>
          <p>
            Mini kept a copy and won't send it again by itself. It may have arrived, so check the chat before you send it again.
            {keptHere.length > 0 && ` You also have ${count(keptHere.length, "unsent message")} from earlier, kept until you put ${keptHere.length === 1 ? "it" : "them"} back or delete ${keptHere.length === 1 ? "it" : "them"}.`}
          </p>
        </details>
      </div>}
      {showKept && kept && <div class="queue" role="status" aria-label="Unsent messages">
        <span>
          You have an unsent message from earlier: <span class="queue-quote" title={kept.text}>{unsentQuote(kept.text, kept.attachments.length)}</span>
          {(kept.kind === "sending" || kept.dispatch) && ` ${KEPT_KIND_WORDS.sending}`}
          {kept.lostImages ? ` ${count(kept.lostImages, "image")} to attach again.` : ""}
        </span>
        {modelNote(kept) && <span>{modelNote(kept)}</span>}
        {keptButtons(kept)}
        {keptActions.get(kept.id) && <span>{keptActions.get(kept.id) === "restore" ? "Restoring kept message…" : "Removing kept message…"}</span>}
        {keptHere.length > 1 && <details class="ag-fold queue-more">
          <summary>{keptHere.length - 1} more</summary>
          <ul>
            {keptHere.slice(1).map((r) => <li key={r.id}>
              <span class="queue-quote" title={r.text}>{unsentQuote(r.text, r.attachments.length)}</span>
              {" "}<span class="muted">{r.dispatch ? KEPT_KIND_WORDS.sending : KEPT_KIND_WORDS[r.kind]}{r.lostImages ? ` ${count(r.lostImages, "image")} to attach again.` : ""}</span>
              {modelNote(r) && <span class="muted"> {modelNote(r)}</span>}
              {keptButtons(r)}
              {keptActions.get(r.id) && <span class="muted">{keptActions.get(r.id) === "restore" ? " Restoring kept message…" : " Removing kept message…"}</span>}
            </li>)}
          </ul>
        </details>}
      </div>}
      {!!s.imageLoss && <div class="queue" role="alert" aria-label="Images not kept">
        <span>
          {s.imageLoss === 1 ? "An image" : `${s.imageLoss} images`} of this unsent message could not be kept (too large to save), so {s.imageLoss === 1 ? "it was" : "they were"} taken out. Attach {s.imageLoss === 1 ? "it" : "them"} again before sending.
        </span>
        <Button size="sm" onClick={() => c.dismissImageLoss()}>Dismiss</Button>
      </div>}
      {foreign && <ForeignRunNote foreign={foreign} stopping={foreignStopping} here={here} />}
      <Queue c={c} s={s} />
      <BudgetCard c={c} s={s} />
      <SkillOfferCard c={c} s={s} focusComposer={() => ta.current?.focus()} />
      {skillAsk && <SkillAskCard key={skillAsk.name} ask={skillAsk}
        onStart={(skillValues) => { sendText(text, { fromBox: true, skillValues, ...(skillAsk.how ? { chosen: skillAsk.how } : {}) }); ta.current?.focus(); }}
        onCancel={() => { c.cancelSkillAsk(); ta.current?.focus(); }} />}
      {s.error && (s.attachRetry && s.error.includes(s.attachRetry.error)
        ? <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <div style={{ flex: 1, minWidth: 0 }}><ErrorNote error={s.error} /></div>
          <Button size="sm" kind="ghost" disabled={!!s.attaching || tabRead} onClick={retryTabs}>Try again</Button>
        </div>
        : <ErrorNote error={s.error} />)}
      {s.info && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{s.info}</div>}
      {mic && dict.error && <div class="muted" role="alert" style={{ fontSize: "var(--fs-sm)" }}>{dict.error}</div>}
      {mic && !dict.error && dict.note && !dict.listening && <div class="muted ag-dict-note" role="status">{dict.note}</div>}
      {mic && !dict.listening && <DictationFixed fixed={dict.fixed} text={text} words={ownWords} onUndo={() => { if (!dict.fixed || !draftWritable()) return; const t = dict.fixed.plain; edits.current++; setText(t); setCaret(t.length); c.saveDraft(s.conv?.id, t); ta.current?.focus(); }} />}
    </>
  );
  const takeChosen = (e: { currentTarget: HTMLInputElement }) => {
    // Every chosen file goes to the reader, so a PDF or an older .doc is refused in words, not silently skipped.
    const el = e.currentTarget, chosen = Array.from(el.files ?? []);
    el.value = "";
    const pics = imageFiles({ files: chosen });
    takeImages(pics, "Image");
    takeDocuments(chosen.filter((f) => !pics.includes(f)));
  };
  // "Sort a receipt" on the sheet of ideas: its words are in the box by now, and the picker opens once.
  const asksPhoto = !!s.ideas?.pick;
  useEffect(() => { if (asksPhoto) { c.ideas.picked(); receiptPicker.current?.click(); } }, [asksPhoto]);
  const pickImages = () => picker.current?.click();
  const pickDocuments = () => docPicker.current?.click();
  // "Review context" is there only while a draft is typed and nothing runs. In the compact composer it sits at the right
  // end of the row of chips above the box (always drawn there), so a first keystroke adds no line; in the full composer it
  // keeps its place in the tool row before Send, and gives up its words for its icon where the row is narrow.
  const canReview = !draftLocked && !running && !foreign && !s.contextReview && !!text.trim() && !text.trimStart().startsWith("/");
  // Under the hero card: the person's own skills as `/name` chips, then starters for this workspace in plain words, then the skills Mini ships.
  // Built-in commands (compact, model, context…) are not offered here; typing "/" in the box still lists them.
  const heroChips: { slug: string; text: string; title?: string; skill: boolean; run: () => void }[] = [];
  if (hero) {
    const add = (slug: string, text: string, title: string | undefined, skill: boolean, run: () => void) => {
      if (heroChips.length < HERO_CHIPS && !heroChips.some((x) => x.slug === slug)) heroChips.push({ slug, text, title, skill, run });
    };
    // A skill Mini or an app ships is named in plain words ("Draft reply") with no mark, like the starters; the person's own keep the
    // `/name` they gave them, and the mark.
    const addSkill = (sk: SkillInfo) => add(sk.name, isAppSkill(sk) ? plainSkillName(sk.name) : `/${sk.name}`, sk.description || undefined, !isAppSkill(sk), () => offer(`/${sk.name} `));
    const skills = usable(s.skills ?? []);
    // The skills Mini ships wait behind the plain starters, so a growing set never pushes the starters off the screen.
    // They stay one "/" away, and fill any chip the starters leave free, when this Mini has the apps they read.
    for (const sk of skills.filter((k) => !isAppSkill(k)).slice(0, HERO_OWN)) addSkill(sk);
    for (const st of hero.starters) add(st.slug, starterLabel(st), st.prompt.trim(), false, () => {
      if (st.idea) c.ideas?.count(st.idea.id);
      if (st.idea?.file) { offer(st.prompt); receiptPicker.current?.click(); return; }
      return st.tab ? sendPage(st.tab, st.read) : st.prompt.endsWith(" ") ? offer(st.prompt) : begin(st.prompt);
    });
    for (const sk of skills) if (isAppSkill(sk) && (!isStarterSkill(sk) || starterSkillFits(sk, s.actions ?? []))) addSkill(sk);
  }
  return (
    <div ref={wrap} class={`composer-wrap${hero ? " hero" : ""}`} data-mini-region="composer" data-mini-region-label="Message box">
      <ScheduleRows c={c} schedules={s.schedules} chatId={convId} />
      <div class="composer-inner">
        {/* Always here: a line that comes with its words in it is not read out. */}
        <span class="visually-hidden" role="status">{s.info}</span>
        <span class="visually-hidden" role="status">{s.attachments.length > 0 && attachedLine(s.attachments)}</span>
        {!convId && !compact && !to && !running && !s.contextReview && c.mini?.context?.account && c.mini.context.project &&
          typeof c.reviewCurrentProjectDraft === "function" && <ProjectDraftChoice c={c} />}
        {/* AGT-18: in a chat the summary card sits in the thread; a new chat has no thread yet, so it sits here. */}
        {s.contextReview && !convId && <RunSummaryCard review={s.contextReview} />}
        {s.contextReview && <LazyContextReviewPanel c={c} s={s} onLaunched={reviewLaunched} />}
        {/* Over the backdrop the notices sit on one solid panel, so their washes read as they do on the page. */}
        {hero ? <div class="hero-notes">{notes}</div> : notes}
        {hero && (
          <div class="hero-tools">
            <AttachPicker c={c} s={s} sources={sources} onPickImages={pickImages} onPickDocuments={pickDocuments} onInsert={insert} {...(canCompare ? { onCompare: openCompare } : {})} hero />
            <button type="button" class="pick hero-ib" aria-pressed={s.research} aria-label="Research" onClick={() => c.setResearch(!s.research)} title="Research: read more sources, cite them, allow more steps">
              <Icon name="book" size={19} stroke={1.3} /><span class="visually-hidden">Research</span>
            </button>
            <EnsembleChip c={c} s={s} />
          </div>
        )}
        {/* Preserve the focused input as the welcome screen inserts sibling divs during startup. */}
        <div key="composer" ref={box} class={`composer${hero ? " hero" : ""}${drag ? " drag" : ""}`}>
          {drag && <div ref={dropHint} class="drop-hint" aria-hidden="true"><Icon name="upload" size={14} />Drop images, text, or PDF, Word, Excel or PowerPoint files to attach them, or a skill file to add it</div>}
          {shades && <NowStrip c={c} s={s} quiet={porthole && !!previewRun(s, true)} />}
          {hero && <div class="composer-id"><HeroOrb />
            {/* One line at every width: beside "Review context" the line is cut with an ellipsis, so the row keeps its height. */}
            <span class="composer-tagline" title={`Agent: ${hero.tagline}`} style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><b>Agent:</b> <span class="k">{hero.tagline}</span></span>
            {/* Beside the agent's line, so a typed draft never adds a row to the tools or moves Send. */}
            {canReview && <Button size="sm" kind="ghost" class="composer-review chips-end" title={REVIEW_TITLE} disabled={noModels || !!s.failedSend} onClick={() => void c.reviewContext(text)}>Review context</Button>}
          </div>}
          {(s.attachments.length > 0 || !!shownProject(s) || compact || (shades && (s.research || !!s.ensemble))) && (
            <div class="chips">
              <AttachmentChips c={c} s={s} />
              <CompareChip c={c} s={s} disabled={noModels || !!s.failedSend} onOpen={openCompare} />
              {shades && <ToolChips c={c} s={s} />}
              {compact && <AttachPicker c={c} s={s} sources={sources} onPickImages={pickImages} onPickDocuments={pickDocuments} onInsert={insert} {...(canCompare ? { onCompare: openCompare } : {})} />}
              {compact && !hero && canReview && (
                <Button size="sm" kind="ghost" class="composer-review chips-end" title={REVIEW_TITLE} disabled={noModels || !!s.failedSend} onClick={() => void c.reviewContext(text)}>Review context</Button>
              )}
            </div>
          )}
          {team.scope && <LazyPromptList key={team.scope.key} c={c} scope={team.scope} onPrompts={team.onPrompts} />}
          {slashOpen && <SlashMenu items={slash} active={active} onPick={pick} skills={s.skills ?? []} {...(teamChips ? { filter: slashFilter, onFilter: setSlashFilter } : {})} {...(lastRun ? { save: { ...(chatSkill ? { label: SAVE_AS_SKILL, sub: "Keeps how you wanted this chat's task done, to use again" } : { label: "Save the last task as a recipe", sub: `Keeps “${lastRunTitle(lastRun)}” in Recipes` }), onSave: () => void saveLast() } } : {})} />}
          {(mentions.length > 0 || !!mentionNote) && <MentionMenu s={s} items={mentions} active={active} onPick={pickMention} empty={mentionNote} />}
          {unknown && heldHere && (
            <div class="ag-skill-run" role="status">
              <span>{heldHere.state === "off" ? <><b>/{heldHere.name}</b> is turned off.</> : <><b>/{heldHere.name}</b> is waiting for you to read it.</>}</span>
              <Button size="sm" kind="ghost" onClick={() => void (heldHere.state === "off" ? c.openSkills() : c.openSkills(heldHere.id))}>{heldHere.state === "off" ? "Open Skills" : "Read it"}</Button>
            </div>
          )}
          {unknown && !heldHere && (
            <div class="ag-slash-unknown" role="status">
              <Icon name="warn" size={12} color="var(--warn-ink)" />
              <span>There is no command, template or skill called <b>/{unknown}</b>. Type <kbd>/</kbd> to see the list.</span>
            </div>
          )}
          {plainSkill && (
            <div class="ag-skill-run" role="status">
              <span><b>{plainSkill.name}</b> is a skill you can run.</span>
              <Button size="sm" kind="ghost" onClick={() => { sendText(`/${plainSkill.name}`, { fromBox: true }); ta.current?.focus(); }}>Run skill</Button>
            </div>
          )}
          {askOpen && <SteerAsk text={text} onPick={pickHow} onCancel={backToBox} />}
          {modelCheckFailed && <div class="ag-slash-unknown" role="status">
            <span>Could not check available models. You can still write a draft.</span>
            <Button size="sm" kind="ghost" disabled={retryingModelCheck} onClick={retryModelCheck}>
              {retryingModelCheck ? "Checking models…" : "Retry model check"}
            </Button>
          </div>}
          {draftLocked && (draftFailure || checkingDraftRetry ? <div class="ag-slash-unknown" role={checkingDraftRetry ? "status" : "alert"}>
            <span>{checkingDraftRetry ? "Checking the saved draft…" : "Could not read this chat’s saved draft. Retry before editing it."}</span>
            <Button size="sm" kind="ghost" busy={checkingDraftRetry} onClick={retryDraft}>Retry saved draft</Button>
          </div> : <DraftWait key={convId} />)}
          {held && holdFor && <HeldMessage c={c} onDrop={() => { drop(); ta.current?.focus(); }} />}
          <label class="visually-hidden" for="ag-input">{to ? `Message ${to}` : "Message the agent"}</label>
          <div class="ag-write">
          {marked && <LazyWordMarks text={text} check={marked} box={ta} />}
          <textarea
            id="ag-input"
            autoCorrect="off"
            ref={ta}
            rows={1}
            value={text}
            readOnly={draftLocked}
            title={shades && running ? words.title : undefined}
            placeholder={modelCheckFailed ? "Write a draft" : noModels ? "Write your message. It waits for a model." : mic && dict.listening ? "Listening…" : foreign ? FOREIGN_PLACEHOLDER : shades && running ? runningPlaceholder(followUp) : placeholder ?? (running ? words.placeholder : to ? `Message ${to}` : hero && imode === "act" ? HERO_ACT_PLACEHOLDER : mode.placeholder)}
            aria-autocomplete="list"
            aria-controls={menuLen > 0 ? SUGGESTIONS_ID : undefined}
            aria-activedescendant={menuLen > 0 ? suggestionId(active) : undefined}
            onCompositionStart={() => {
              if (!draftWritable()) return;
              compositionTarget.current = draftTarget;
              paintComposingDraft(draftTarget);
            }}
            onCompositionEnd={(e) => {
              if (compositionTarget.current !== draftTarget) return;
              compositionTarget.current = undefined;
              paintComposingDraft(undefined);
              if (dict.listening) { dict.edited(e.currentTarget.value); dict.release(); }
            }}
            onInput={(e) => {
              const el = e.target as HTMLTextAreaElement;
              if (!draftWritable()) { el.value = text; return; }
              const v = el.value;
              edits.current++;
              setText(v);
              setCaret(el.selectionStart ?? v.length);
              setMentionOff(-1);
              c.saveDraft(convId, v);
            }}
            onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
            onClick={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
            onPaste={(e) => {
              if (!draftWritable()) { e.preventDefault(); return; }
              // Stain (labs): pasted words are not typed words; a page's address pasted here is not washed as the person's own.
              const words = e.clipboardData?.getData("text/plain");
              if (words) c.noteHandedIn?.(words);
              // Stain (labs, round seventy-seven): a copy out of the Agent that held marked values carries them, with their
              // sites, in a private flavour; the values the pasted words hold stay marked "by way of the clipboard".
              const flavour = words ? stainFlavourOf(e.clipboardData) : "";
              if (words && flavour) c.noteClipboardStain?.(words, flavour);
              if (words) pasteCheck.check(words, e.currentTarget);
              const files = imageFiles(e.clipboardData);
              // A copied PDF, Office or text file is read as a dropped one is. Some computers put its name beside it as text.
              const named = words ? words.split(/\r?\n/) : null, docs = documentFiles(e.clipboardData).filter((f) => !named || named.includes(f.name));
              if (docs.length) { e.preventDefault(); takeDocuments(docs); }
              else if (!words && !files.length && e.clipboardData?.files?.length) c.set?.({ error: OFFICE_ATTACH.refused });
              else if (fileNotHanded(e.clipboardData)) c.set?.({ error: OFFICE_ATTACH.notHanded });
              if (!files.length) return;
              // A copied picture has no text to paste; a copied page with pictures keeps its text in the box.
              if (!e.clipboardData?.getData("text/plain")) e.preventDefault();
              takeImages(files, "Pasted image");
            }}
            onKeyDown={(e) => {
              if (!draftWritable() || e.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey && e.repeat) {
                e.preventDefault();
                return;
              }
              if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && recall(e.currentTarget, e.key === "ArrowUp")) {
                e.preventDefault();
              } else if (menuLen > 1 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                const next = (active + (e.key === "ArrowDown" ? 1 : -1) + menuLen) % menuLen, it = slashOpen ? undefined : mentions[next];
                setSel(next);
                setSelRow(it && rowOf(it));
              } else if (askOpen && e.key === "Escape") {
                // Back in the box with the choice still up: Escape takes the choice down and leaves the words.
                e.preventDefault();
                setAsking(undefined);
              } else if (mentions.length && e.key === "Escape") {
                e.preventDefault();
                setMentionOff(at!.start);
              } else if (dictating && e.key === "Escape") {
                // Escape ends dictation (the words stay); any menu or choice above had Escape first.
                e.preventDefault();
                e.stopPropagation();
                dict.stop();
              } else if (mentions.length && !e.shiftKey && (e.key === "Tab" || e.key === "Enter")) {
                e.preventDefault();
                pickMention(mentions[active]);
              } else if (e.key === "Tab" && menuLen && slashOpen && !e.shiftKey) {
                e.preventDefault();
                takeSlash();
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                // "/tri" + Enter completes the name; "/triage" + Enter sends.
                if (menuLen && slashOpen && (active === saveAt || slash[active]?.kind === "team" || slash[active]?.kind === "ready" || text.trim() !== `/${slash[active].name}`)) takeSlash();
                else submit(e.altKey);
              }
            }}
          />
          </div>
          {marked && <LazyWordLine check={marked} />}
          {/* Under the words, so it is the next stop after them. */}
          {asked && <LazyAskedLine key={asked.scope.key} c={c} scope={asked.scope} text={text} held={s.attachments.flatMap((a) => a.kind === "chat" && a.refId?.startsWith(SHARED_REF) ? [a.refId.slice(SHARED_REF.length)] : [])} onSee={asked.see} />}
          <input ref={picker} type="file" accept={PICKER_ACCEPT} multiple hidden aria-hidden="true" tabIndex={-1} class="visually-hidden" data-image-picker
            onChange={(e) => { const el = e.currentTarget; takeImages(imageFiles({ files: el.files }), "Image"); el.value = ""; }} />
          <input ref={docPicker} type="file" accept={OFFICE_ACCEPT} multiple hidden aria-hidden="true" tabIndex={-1} class="visually-hidden" data-office-picker onChange={takeChosen} />
          <input ref={receiptPicker} type="file" accept={`${PICKER_ACCEPT},.pdf`} hidden aria-hidden="true" tabIndex={-1} class="visually-hidden" data-receipt-picker onChange={takeChosen} />
          <div class="bar" style={{ rowGap: "var(--sp-1)" }} data-mini-region="composer/toolbar" data-mini-region-label="Message box toolbar">
            {!compact && !hero && <AttachPicker c={c} s={s} sources={sources} onPickImages={pickImages} onPickDocuments={pickDocuments} onInsert={insert} {...(canCompare ? { onCompare: openCompare } : {})} />}
            {mic && dict.listening ? <Listening d={dict} /> : <>
            <ModePicker c={c} s={s} hero={!!hero} />
            <ModelPicker c={c} s={s} hero={!!hero} />
            </>}
            <span style={{ flex: 1 }} />
            {!hero && <TextCount text={text} />}
            <ContextMeter c={c} s={s} inPlace={compact} />
            {dictationTarget && <DictateButton d={dict} onStart={() => dict.begin(text)} onEscape={() => ta.current?.focus()} />}
            {mode.preset === "vibe" && !s.conv?.bot && <TalkButton c={c} who={s.conv?.items.length ? { id: s.conv.id, title: s.conv.title, kind: "chat" } : undefined} />}
            {!compact && !hero && canReview && (
              <Button size="sm" kind="ghost" icon="filter" class="composer-review" title={REVIEW_TITLE} disabled={noModels || !!s.failedSend} onClick={() => void c.reviewContext(text)}><span class="pick-text">Review context</span></Button>
            )}
            {/* The one Stop on screen (the header shows the run's state only); ⌘. stops the run from anywhere. */}
            {running && (
              <button ref={stopBtn} type="button" class="send stop" aria-label="Stop" title={shortcutTitle("Stop the run", "Mod+.")} onClick={() => c.stop()}>
                <Icon name="stop" size={14} />
              </button>
            )}
            {foreign && !foreign.stale && (
              <button type="button" class="send stop" aria-label={foreignStopping ? "Stopping" : "Stop"} title={foreignStopping ? foreignSay?.stoppingTitle : foreignSay?.stopTitle}
                disabled={foreignStopping} onClick={() => void c.stopOpenRun()}>
                <Icon name="stop" size={14} />
              </button>
            )}
            <button type="button" class={`send${text.trim() && !foreign ? "" : " empty"}`} aria-label={running ? words.sendLabel : "Send"} title={running ? words.sendTitle : foreign ? foreignRunWords(foreign.ownerView).sendTitle : "Send"} aria-expanded={running && followUp === "ask" ? askOpen : undefined} disabled={draftLocked || !text.trim() || modelCheckFailed || held || !!s.failedSend || !!foreign} onMouseDown={(e) => e.preventDefault()} onClick={() => submit()}>
              <Icon name="send" size={14} />
            </button>
          </div>
        </div>
        {pasteCheck.line}
        {tabReading && <p class="muted" role="status" style={{ margin: "var(--sp-05) var(--sp-15) 0", fontSize: "var(--fs-sm)" }}>Reading that tab…{tabSlow && " Waiting for you to say yes in the Browser."}{tabSlow && <>{" "}<Button size="sm" kind="ghost" onClick={() => openView(c, { app: "dev.mini.browser", view: "main", slot: "pane" })}>Open the Browser</Button></>}</p>}
        {s.attachments.length > 0 && <p class="muted ag-attached-total" title={TOKEN_NOTE} style={{ fontSize: "var(--fs-sm)" }}>{attachedLine(s.attachments)}</p>}
        {shades && !hero && <ContextStrip s={s} />}
        {hero && !noModels && c.ideas?.on !== false && (
          <div class="hero-skills">
            {hero.now}
            <div class="hero-skills-h">Try one of these, or type your own</div>
            <div class="hero-chips">
              {heroChips.map((chip) => (
                <button type="button" key={chip.slug} class="hero-chip" data-slug={chip.slug} title={chip.title} onClick={chip.run}>{chip.skill && <Chevrons />}{chip.text}</button>
              ))}
              {c.ideas && <button type="button" class="hero-more" aria-haspopup="dialog" onClick={() => c.ideas.openSheet()}><Icon name="more" size={14} />More ideas</button>}
            </div>
          </div>
        )}
        {hero?.below}
      </div>
      {comparing && <CompareSheet c={c} s={s} onClose={() => setComparing(false)} />}
    </div>
  );
}
