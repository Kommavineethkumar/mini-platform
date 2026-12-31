// AGT-23 · The ⋯ menu on a message or an answer: Copy, Quote in reply (adds the text, or the part of it selected, as a quote to the message box), (on a message; an answer has its copy icon always in view, so the menu
// does not offer it twice; it offers Copy as plain text and, when it read something, Copy with sources instead), Save to Notes, Save as slides (an answer in sections or with a table), Put on a board (boardFromAnswer.ts), Save as a skill (core/skillFromChat.ts), Make this a routine (routineFromChat.ts), Keep steps as a recipe (keepSteps.ts), Make an app from this (Labs: makeAppFrom.ts), Ask in another project… (a message only, AskElsewhere.tsx), and Fork from here behind a small card that says what the new chat keeps.
// Forking is the local copy it always was (core/branch.ts `forkConversation`): nothing is sent and the agent does not run.
// Send to… (a finished answer) hands it, or the part selected in it, to an app the person picks (sendTo.ts).
// There is no Delete: the Agent cannot take one message out of a chat (a branch or a fork keeps every turn).
import { Button, Icon, IconButton, useMakeApp } from "@mini/kit";
import { MAKE_APP_LABEL, makeAppRequest } from "@mini/sdk";
import { createPortal } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { deckWorthy } from "@mini/deck/markdown";
import { forkPreview, type ForkPreview } from "../core/branch";
import { canTryIn, tryBlocked, tryFrom } from "./map/Directions";
import { BRANCH_REASONS, TRY_LABEL } from "./map/words";
import { isKept } from "../core/kept-answers";
import { savedPromptOf } from "../core/templates";
import type { Run, Source } from "../core/types";
import { ASK_ELSEWHERE_ROW, AskElsewhere, useAskElsewhere } from "./AskElsewhere";
import { kindRefusal } from "../core/team/shared";
import { TeamDoor } from "./team/door";
import type { Controller } from "./controller";
import { toast, toastError } from "./common";
import { copyText } from "./copy";
import { answerBoard, sendAnswerToBoard } from "./boardFromAnswer";
import { answerTitle, saveAsSlides } from "./slides";
import { lazyModule } from "./lazy";
import { KEEP_STEPS_LABEL } from "./keepSteps";
import { makeAppFrom } from "./makeAppFrom";
import { MAKE_ROUTINE_LABEL } from "./routineFromChat";
import { SAVE_TO_NOTES_LABEL, openSaveToNotes, selectionIn, withSources } from "./notesFromChat";
import { SEND_TO } from "@mini/sdk/sendTo";
import { answerRequest, questionOf, readAnswer, replySelection, sendAnswer } from "./sendTo";
import { WORDS_EVENT, type WordsAsk } from "./selectionWords";
import type { WhereAsk } from "./WhereFrom";
import { READABLE, WHERE_EVENT, pickedIn, type Picked } from "./whereFromAsk";
import { hasReads } from "./whereFromReads";

const LazyWhereFrom = lazyModule(() => import("./WhereFrom").then((m) => m.WhereFrom));

const MODE_WORD: Record<string, string> = { plan: "Plan mode", review: "Review mode" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The same words here, in the "/" list and in the command bar. */
export const SAVE_AS_SKILL = "Save as a skill…";

/** The most rows a menu shows at once (docs/dev/SIMPLE_FIRST.md). */
const MENU_MOST = 10;

/** How much of a message "Quote in reply" carries into the message box. */
export const QUOTE_MAX = 600;

/** A message as a Markdown quote: each line after "> ", a long one cut at a word with "…", then an empty line to write under. */
export function quoteText(text: string): string {
  let t = text.trim();
  if (t.length > QUOTE_MAX) {
    t = t.slice(0, QUOTE_MAX);
    const sp = t.lastIndexOf(" ");
    if (sp > QUOTE_MAX * 0.7) t = t.slice(0, sp);
    t = `${t.trimEnd()}…`;
  }
  return `${t.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}\n\n`;
}

/** The confirm card's sentences, from what the fork would copy. */
export function forkCardLines(p: ForkPreview): { lead: string; keeps: string[]; stays: string } | { error: string } {
  if (!p.ok) {
    return { error: p.reason === "compacted" ? "That part of the chat was summarised when its context filled up; fork from a later message." : "That message is no longer in this chat." };
  }
  const parts = [plural(p.messages, "message"), plural(p.answers, "answer"), ...(p.notes ? [plural(p.notes, "note")] : [])];
  const lead = `A new chat takes the history up to ${p.at === "message" ? "this message and its reply" : "this answer"}: ${parts.join(", ")}.`;
  const keeps: string[] = [];
  if (p.project) keeps.push(`the project “${p.project}”`);
  if (p.pinned) keeps.push(plural(p.pinned, "pinned item"));
  if (p.mode) keeps.push(MODE_WORD[p.mode] ?? p.mode);
  if (p.memoryOff) keeps.push("memory off");
  const out = keeps.length ? [`It keeps ${keeps.length > 1 ? `${keeps.slice(0, -1).join(", ")} and ${keeps[keeps.length - 1]}` : keeps[0]}.`] : [];
  if (p.worktree) out.push(`It works in the same worktree (${p.worktree}), so file changes there show in both.`);
  if (p.onlyOpenBranch) out.push("Only the direction you are in is copied; the others stay here.");
  return { lead, keeps: out, stays: "This chat stays as it is. Nothing is sent and the agent does not run." };
}

/** The confirm card for "Fork from here". */
function ForkCard({ c, itemId, onClose, current }: { c: Controller; itemId: string; onClose: () => void; current: () => boolean }) {
  // Read when the card opens: the chat as it is now, not as it was when the thread last drew this message.
  const [{ chatId, lines }] = useState(() => {
    const conv = c.state.conv;
    return { chatId: conv?.id, lines: conv ? forkCardLines(forkPreview(conv, itemId)) : { error: "This chat is no longer open." } };
  });
  const [busy, setBusy] = useState(false);
  const claimed = useRef(false);
  const fork = async () => {
    if (claimed.current || !current() || "error" in lines || c.state.conv?.id !== chatId) return;
    claimed.current = true;
    setBusy(true);
    await c.forkChat(itemId);
    if (current()) onClose();
  };
  return (
    <div class="ag-fork-card">
      <b>Fork from here</b>
      {"error" in lines ? <p class="ag-fork-line" role="alert">{lines.error}</p> : (
        <>
          <p class="ag-fork-line">{lines.lead}</p>
          {lines.keeps.map((l) => <p key={l} class="ag-fork-line muted">{l}</p>)}
          <p class="ag-fork-line muted">{lines.stays}</p>
        </>
      )}
      <div class="ag-fork-card-acts">
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" icon="split" disabled={busy || "error" in lines} onClick={() => void fork()}>{busy ? "Forking…" : "Fork"}</Button>
      </div>
    </div>
  );
}

export interface MessageMenuProps {
  c: Controller;
  itemId: string;
  /** What Copy puts on the clipboard (a message's menu; Copy is left out when there is none), and what Save to Notes takes. */
  text: string;
  /** "message" for yours, "answer" for the agent's. */
  what: "message" | "answer";
  /** Why Fork is not offered right now (a run is going), or undefined when it is. */
  forkBlocked?: string;
  /**
   * The chat a finished answer belongs to: "Save to Notes" is offered, and opens Notes' sheet with the answer (or the part of
   * it selected when the menu opened), citing this chat. Left out for a message, and while the answer is still being written.
   */
  notes?: { id: string; title: string };
  /** What an answer rests on (core/sources.ts `keptSources`): saved with it, and copied with it by "Copy with sources", which shows only when there are any. */
  sources?: readonly Source[];
  /** Whether the answer may go on a board: false for a run that used a private tab, ran Incognito or is walled in a Room. */
  board?: boolean;
  /** The finished run behind an answer: "Where does this come from?" and "Check against its sources" look in what it read. */
  run?: Run;
  /** Opens Recipes to send this answer's message on a schedule (routineFromChat.ts). Absent: not offered. */
  onRoutine?: () => void;
  /** What keeps the run's steps as a recipe (keepSteps.ts), looked for when the menu opens. Undefined from it: not offered. */
  keepSteps?: () => (() => Promise<void>) | undefined;
}

/** `at` is where a right-click opened it; from the button it hangs under the button. */
type MessageOverlay = { anchor: HTMLElement; kind: "menu" | "elsewhere" | "fork"; picked?: string; /** The same words with their place, for "Where does this come from?". */ words?: Picked; /** The part of the answer's own text that was selected (Send to…). */ part?: string; at?: { x: number; y: number }; /** Back from the panel this row opens: focus returns to it. */ back?: string };

const pickedFor = (row: Element | null): Pick<MessageOverlay, "picked" | "words"> => { const words = pickedIn(row); return words ? { picked: words.text, words } : {}; };

/** What keeps its own right-click menu in a message: a link, a field, or a picture. */
const OWN_MENU = "a[href], input, textarea, img, [contenteditable='true']";

let latestMenuCopy = 0;

/** An answer as plain text, for pasting where Markdown shows as symbols: no #, **, `, > or list marks; a link keeps its words and address. */
export function plainTextOf(md: string): string {
  return md
    .replace(/^```[^\n]*\n?/gm, "")
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/^ {0,3}>\s?/gm, "")
    .replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/gm, "$1")
    .replace(/^(\s*)[-*+]\s+/gm, "$1• ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (t === u ? u : `${t} (${u})`))
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The ⋯ button and its menu. Opening it changes nothing; only the card's Fork does, and that only copies. */
export function MessageMenu({ c, itemId, text, what, forkBlocked, notes, sources = [], board = false, onRoutine, keepSteps, run }: MessageMenuProps) {
  const [open, paintOpen] = useState<MessageOverlay | null>(null);
  const currentOpen = useRef<MessageOverlay | null>(null);
  // Whether "More…" brought its rows in; a menu that opens again starts short.
  const [all, setAll] = useState(false);
  const revealed = useRef<HTMLDivElement>(null);
  const makeApp = useMakeApp();
  const setOpen = (next: MessageOverlay | null) => { currentOpen.current = next; setAll(false); paintOpen(next); };
  const [where, setWhere] = useState<WhereAsk>();
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => () => { currentOpen.current = null; }, []);
  // What the answer read is there to look in: for the words selected in it, or each of its sentences (WhereFrom.tsx).
  const readable = useMemo(() => what === "answer" && !!notes && !!run && !!text.trim() && hasReads(run), [what, !!notes, run, text]);
  useEffect(() => {
    const row = readable ? button.current?.closest<HTMLElement>("[data-item]") : undefined;
    if (!row) return;
    // The shell's card beside the selection asks through the row (whereFromAsk.ts).
    const show = (e: Event) => { const picked = pickedIn(row); if (picked) { e.preventDefault(); setOpen(null); setWhere({ kind: "words", ...picked }); } };
    row.addEventListener(WHERE_EVENT, show);
    return () => row.removeEventListener(WHERE_EVENT, show);
  }, [readable]);
  // "Send to…" on the shell's card beside the selection sends what "Send to…" in this menu would (selectionWords.ts).
  const wordsAsked = useRef<(ask: WordsAsk) => void>();
  wordsAsked.current = notes && text.trim() ? (ask) => {
    const part = replySelection(button.current?.closest("[data-item]")), conv = c.state.conv?.id === notes.id ? c.state.conv : undefined;
    if (part) ask.request = answerRequest(notes, itemId, text, part, questionOf(conv, itemId), sources);
  } : undefined;
  useEffect(() => {
    const row = button.current?.closest<HTMLElement>("[data-item]");
    const tell = (e: Event) => wordsAsked.current?.((e as CustomEvent<WordsAsk>).detail);
    row?.addEventListener(WORDS_EVENT, tell);
    return () => row?.removeEventListener(WORDS_EVENT, tell);
  }, []);
  // A right-click on the message opens the same menu where the pointer is; on selected words, a link or a picture it does not.
  const pointed = useRef<(e: MouseEvent) => void>();
  pointed.current = (e) => {
    const anchor = button.current?.querySelector("button");
    if (!anchor || e.defaultPrevented || (e.target as Element | null)?.closest?.(OWN_MENU)) return;
    const picked = selectionIn(anchor.closest("[data-item]"));
    if (picked) return;
    e.preventDefault();
    setOpen({ anchor, kind: "menu", at: { x: e.clientX, y: e.clientY } });
  };
  useEffect(() => {
    const item = button.current?.closest<HTMLElement>("[data-item]");
    if (!item) return;
    const show = (e: MouseEvent) => pointed.current?.(e);
    item.addEventListener("contextmenu", show);
    return () => item.removeEventListener("contextmenu", show);
  }, []);
  const copyView = useMemo(() => ({}), [c, itemId, what, text]);
  const visibleCopyView = useRef<object>();
  useLayoutEffect(() => {
    visibleCopyView.current = copyView;
    return () => { visibleCopyView.current = undefined; };
  }, [copyView]);
  const close = () => {
    if (currentOpen.current !== open) return;
    const back = open?.anchor;
    setOpen(null);
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  const place = () => {
    const el = ref.current;
    if (!el || !open) return;
    const a = open.anchor.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (open.at && open.kind !== "fork") {
      el.style.left = `${Math.max(4, Math.min(window.innerWidth - box.width - 4, open.at.x))}px`;
      el.style.top = `${Math.max(4, Math.min(window.innerHeight - box.height - 4, open.at.y))}px`;
      return;
    }
    el.style.left = `${Math.max(4, Math.min(window.innerWidth - box.width - 4, a.right - box.width))}px`;
    el.style.top = `${Math.max(4, Math.min(window.innerHeight - box.height - 4, a.bottom))}px`;
  };
  const elsewhere = useAskElsewhere(c, itemId, !!open && what === "message");
  useLayoutEffect(place, [open, all, elsewhere?.label]);
  // The keyboard goes to the first row "More…" brought in.
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);
  useEffect(() => {
    if (!open) return;
    // "Ask in another project…" keeps its own focus and keys: Escape there comes back here.
    const panel = open.kind === "elsewhere";
    if (!panel) ref.current?.querySelector<HTMLElement>(open.back ?? "button:not([disabled])")?.focus();
    const key = (e: KeyboardEvent) => { if (!panel && e.key === "Escape") { e.preventDefault(); close(); } };
    // A press anywhere outside the menu (its own button toggles it) closes it, the way a click on the page would.
    const away = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && !ref.current?.contains(t) && !open.anchor.contains(t)) close();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away, true); };
  }, [open?.kind, !!open]);
  const copy = async (as: "written" | "plain" | "sources" = "written") => {
    if (!open || currentOpen.current !== open || visibleCopyView.current !== copyView) return;
    const chat = c.state.conv?.id;
    const attempt = ++latestMenuCopy;
    const current = () => visibleCopyView.current === copyView && latestMenuCopy === attempt && c.state.conv?.id === chat;
    const copying = copyText(as === "plain" ? plainTextOf(text) : as === "sources" ? withSources(text.trim(), sources) : text, current).catch(() => false);
    close();
    const ok = await copying;
    if (!current()) return;
    if (ok) toast(c, as === "plain" ? "Copied as plain text" : as === "sources" ? "Copied with sources" : "Message copied");
    else toastError(c, "Could not copy: the clipboard is not available here.");
  };
  const toNotes = () => {
    const picked = open?.picked;
    close();
    if (!notes) return;
    const problem = openSaveToNotes(c, notes, text, picked, sources);
    if (problem) toastError(c, problem);
  };
  const toApp = () => {
    const back = open?.anchor, part = open?.part;
    close();
    if (notes) void sendAnswer(c, notes, itemId, text, { picked: part, sources }, () => { if (back?.isConnected) back.focus({ preventScroll: true }); });
  };
  const door = useContext(TeamDoor);
  // A message of yours, kept to send again: "/" in the message box lists it.
  const kept = open?.kind === "menu" && what === "message" ? savedPromptOf(text, c.state.templates) : undefined;
  const keepPrompt = async () => {
    const was = kept;
    close();
    try {
      if (was) {
        await c.removePrompt(was.id);
      } else {
        await c.savePrompt(text);
        toast(c, "Saved. Type / in an empty message box to use it again");
      }
    } catch (e) {
      toastError(c, e instanceof Error ? e.message : String(e));
    }
  };
  const lookFor = (ask: WhereAsk) => { close(); setWhere(ask); };
  const answerRow = () => button.current?.closest<HTMLElement>("[data-item]") ?? null;
  // An answer marked to find again under Kept in the chat list.
  const chatId = c.state.conv?.id;
  const marked = open?.kind === "menu" && what === "answer" && !!chatId && isKept(c.state.keptAnswers ?? [], chatId, itemId);
  const keepThis = async () => {
    const was = marked;
    close();
    try {
      if (was && chatId) await c.unkeepAnswer({ chat: chatId, item: itemId });
      else {
        await c.keepAnswer(itemId, plainTextOf(text));
        toast(c, "Kept. Find it under Kept in your list of chats");
      }
    } catch (e) {
      toastError(c, e instanceof Error ? e.message : String(e));
    }
  };
  // A message or an answer kept at the top of its chat (marks/PinStrip.tsx).
  const pinned = open?.kind === "menu" && !!chatId && !!c.state.marks?.all[chatId]?.pins.some((p) => p.item === itemId);
  const pinThis = async () => {
    close();
    if (!chatId) return;
    try {
      if (pinned) await c.marks.unpin(chatId, itemId);
      else { await c.marks.pin(chatId, { item: itemId, who: what === "answer" ? "agent" : "you", text: plainTextOf(text) }); toast(c, "Pinned to the top of this chat"); }
    } catch (e) { toastError(c, e instanceof Error ? e.message : String(e)); }
  };
  // Only an answer in sections, or with a table, is worth slides; read when the menu opens, not on every redraw.
  const slides = useMemo(() => open?.kind === "menu" && what === "answer" && deckWorthy(text), [open?.kind, what, text]);
  const stickies = useMemo(() => (open?.kind === "menu" && board && what === "answer" && notes ? answerBoard(notes, text, sources) : null), [open?.kind, board, what, notes?.id, text]);
  const onKeepSteps = useMemo(() => (open?.kind === "menu" ? keepSteps?.() : undefined), [open?.kind, run]);
  const toSlides = async () => {
    const chat = c.state.conv;
    close();
    await saveAsSlides(c, answerTitle(text) ?? notes?.title ?? chat?.title ?? "Answer", text);
  };
  // Words selected in the answer itself. What a step found or the thinking behind it, selected in the same row, does not go to Builder.
  const from = open?.words?.range.commonAncestorContainer;
  const part = (from?.nodeType === 1 ? (from as Element) : from?.parentElement)?.closest(".msg-agent") ? open?.words?.text : undefined;
  const toBuilder = () => {
    close();
    if (!notes) return;
    const failed = () => toastError(c, "Could not make an app from this answer. Try again.");
    // The shell says every outcome but a send that breaks.
    try { c.mini.intents.send(makeAppRequest(makeAppFrom(notes, text, part))).catch(failed); } catch { failed(); }
  };
  const label = `More actions for this ${what}`;
  const canMakeApp = makeApp && what === "answer" && !!notes && !!text.trim();
  // Looks through every run of the chat, so only for a menu that is open: each message on screen has one, drawn again as an answer streams.
  const canTeach = open?.kind === "menu" && !!notes && what === "answer" && run?.status === "done" && !!c.canSaveChatSkill?.();
  // A full menu would go past ten rows: what an answer can be turned into then waits behind "More…" and opens in place.
  const answer = what === "answer" && !!text.trim();
  const canTry = typeof c.branchChatFromItem === "function" && canTryIn(c.state.conv);
  const tryWhy = open?.kind === "menu" && canTry ? forkBlocked ? BRANCH_REASONS.busy : tryBlocked(c.state.conv, itemId) : undefined;
  // The same message to other models, beside this answer (AnswerCompare.tsx). A bot answers with its own.
  const canCompare = answer && !!notes && !!run && !c.state.conv?.bot && (c.state.models?.length ?? 0) > 1 && typeof c.answers === "function";
  const rows = [canTry, canCompare, !!text && !!open?.at, answer, answer && sources.length > 0, true, !!elsewhere, answer, !!notes, !!notes, answer && !!notes, readable && open?.words, readable, slides, stickies, canTeach, onRoutine, onKeepSteps, canMakeApp, answer && !!notes, !!c.marks && !!chatId, true].filter(Boolean).length;
  const long = rows > MENU_MOST;
  const rarer = (
    <>
      {slides && (
        <button type="button" role="menuitem" class="mrow" onClick={() => void toSlides()}>
          <span class="l"><Icon name="present" size={14} />Save as slides</span>
          <span class="s">A PowerPoint file you can edit</span>
        </button>
      )}
      {stickies && (
        <button type="button" role="menuitem" class="mrow" onClick={() => { close(); void sendAnswerToBoard(c, stickies); }}>
          <span class="l"><Icon name="grid" size={14} />Put on a board</span>
          <span class="s">{sources.length ? "Its points and sources as stickies in Canvas" : "Its points as stickies in Canvas"}</span>
        </button>
      )}
      {answer && notes && (
        <button type="button" role="menuitem" class="mrow" aria-haspopup="dialog" onClick={() => { close(); c.set({ exportChat: { id: notes.id, item: itemId } }); }}>
          <span class="l"><Icon name="image" size={14} />Save as a picture or file…</span>
          <span class="s">With what you asked, in a style you pick</span>
        </button>
      )}
      {canTeach && (
        <button type="button" role="menuitem" class="mrow" onClick={() => { close(); void c.saveChatAsSkill(itemId); }}>
          <span class="l"><Icon name="wand" size={14} />{SAVE_AS_SKILL}</span>
          <span class="s">Keeps how you wanted this done, to use again</span>
        </button>
      )}
      {onRoutine && (
        <button type="button" role="menuitem" class="mrow" onClick={() => { close(); onRoutine(); }}>
          <span class="l"><Icon name="clock" size={14} />{MAKE_ROUTINE_LABEL}</span>
          <span class="s">Send the same message on a schedule</span>
        </button>
      )}
      {onKeepSteps && (
        <button type="button" role="menuitem" class="mrow" onClick={() => { close(); void onKeepSteps(); }}>
          <span class="l"><Icon name="wand" size={14} />{KEEP_STEPS_LABEL}</span>
          <span class="s">Does the same without the Agent</span>
        </button>
      )}
      {canMakeApp && (
        <button type="button" role="menuitem" class="mrow" onClick={toBuilder}>
          <span class="l"><Icon name="puzzle" size={14} />{MAKE_APP_LABEL}</span>
          <span class="s">{part ? "Opens Builder with the part you selected" : "Opens Builder with this answer"}</span>
        </button>
      )}
    </>
  );
  return (
    <>
      <span ref={button} class="ag-msg-more" {...(readable ? { [READABLE]: "" } : {})}><IconButton icon="more" size={14} label={label} haspopup="menu" expanded={!!open} onClick={(e) => { const a = e.currentTarget as HTMLElement; setOpen(open ? null : { anchor: a, kind: "menu", ...pickedFor(a.closest("[data-item]")), ...(notes ? { part: replySelection(a.closest("[data-item]")) } : {}) }); }} /></span>
      {where && run && notes && <LazyWhereFrom c={c} run={run} reply={text} chat={notes} ask={where} item={answerRow} onClose={() => { setWhere(undefined); button.current?.querySelector("button")?.focus({ preventScroll: true }); }} />}
      {open && createPortal(
        <div ref={ref} class={`rowmenu ag-msg-menu${open.kind === "menu" ? "" : " wide"}`} data-seam-item={open.kind === "menu" ? itemId : undefined} {...(open.kind === "menu" ? { role: "menu", "aria-label": label } : { role: "dialog", "aria-label": open.kind === "elsewhere" ? "Ask in" : "Fork from here" })}>
          {open.kind === "menu" ? (
            <>
              {text && (what === "message" || !!open.at) && <button type="button" role="menuitem" class="mrow" onClick={() => void copy()}><span class="l"><Icon name="copy" size={14} />Copy</span></button>}
              {text.trim() && what === "answer" && (
                <button type="button" role="menuitem" class="mrow" onClick={() => void copy("plain")}>
                  <span class="l"><Icon name="copy" size={14} />Copy as plain text</span>
                  <span class="s">Without Markdown symbols</span>
                </button>
              )}
              {text.trim() && what === "answer" && sources.length > 0 && (
                <button type="button" role="menuitem" class="mrow" onClick={() => void copy("sources")}>
                  <span class="l"><Icon name="copy" size={14} />Copy with sources</span>
                  <span class="s">The answer and the {plural(sources.length, "source")} it read</span>
                </button>
              )}
              {text.trim() && (
                <button type="button" role="menuitem" class="mrow" onClick={() => { const part = open.picked; close(); c.set({ prefill: { text: quoteText(part || text), n: (c.state.prefill?.n ?? 0) + 1 } }); }}>
                  <span class="l"><Icon name="chat" size={14} />Quote in reply</span>
                  {open.picked ? <span class="s">Just the part you selected</span> : null}
                </button>
              )}
              {canCompare && run && (
                <button type="button" role="menuitem" class="mrow" onClick={() => { close(); void c.answers((a) => a.openPick({ runId: run.id })); }}>
                  <span class="l"><Icon name="columns" size={14} />Try with another model…</span>
                  <span class="s">Side by side with this answer</span>
                </button>
              )}
              {text.trim() && what === "message" && (
                <button type="button" role="menuitem" class="mrow" onClick={() => void keepPrompt()}>
                  <span class="l"><Icon name="pin" size={14} />{kept ? "Remove from saved prompts" : "Save as a prompt"}</span>
                  {!kept && <span class="s">Bring it back by typing / in an empty box</span>}
                </button>
              )}
              {kept && (
                <button type="button" role="menuitem" class="mrow" aria-haspopup="dialog" onClick={() => { close(); c.prompts.edit(kept.id); }}>
                  <span class="l"><Icon name="edit" size={14} />Edit saved prompt…</span>
                  <span class="s">Give it a name, a folder, or blanks to fill in</span>
                </button>
              )}
              {door?.scope.capabilities.canWrite && text.trim() && what === "message" && (
                <button type="button" role="menuitem" class="mrow" aria-haspopup="dialog" onClick={() => { close(); door.prompts(text.trim()); }}>
                  <span class="l"><Icon name="share" size={14} />Share as a prompt…</span>
                  <span class="s">{door.team} can use it too</span>
                </button>
              )}
              {elsewhere && (
                <button type="button" role="menuitem" class="mrow" data-ask-elsewhere="" aria-haspopup="dialog" onClick={() => setOpen({ ...open, kind: "elsewhere" })}>
                  <span class="l"><Icon name="folder" size={14} />{elsewhere.label}</span>
                  <span class="s">Your words, in a new chat there</span>
                </button>
              )}
              {text.trim() && what === "answer" && (
                <button type="button" role="menuitem" class="mrow" onClick={() => void keepThis()}>
                  <span class="l"><Icon name="bookmark" size={14} />{marked ? "Remove from kept answers" : "Keep this answer"}</span>
                  {!marked && <span class="s">Find it again under Kept in your list of chats</span>}
                </button>
              )}
              {c.marks && chatId && text.trim() && (
                <button type="button" role="menuitem" class="mrow" onClick={() => void pinThis()}>
                  <span class="l"><Icon name="pin" size={14} />{pinned ? "Unpin from the top" : "Pin to the top"}</span>
                </button>
              )}
              {notes && text.trim() && (
                <button type="button" role="menuitem" class="mrow" onClick={toNotes}>
                  <span class="l"><Icon name="note" size={14} />{SAVE_TO_NOTES_LABEL}</span>
                  {open.picked ? <span class="s">The part you selected, or all of it</span> : null}
                </button>
              )}
              {notes && text.trim() && (
                <button type="button" role="menuitem" class="mrow" onClick={toApp}>
                  <span class="l"><Icon name="send" size={14} />{SEND_TO}</span>
                  {open.part || sources.length ? <span class="s">{open.part ? `Only the part you selected${sources.length ? ", with its sources" : ""}` : `With the ${plural(sources.length, "source")} it read`}</span> : null}
                </button>
              )}
              {door?.scope.capabilities.canWrite && notes && what === "answer" && text.trim() && c.state.conv?.id === notes.id && !kindRefusal(c.state.conv) && (
                <button type="button" role="menuitem" class="mrow" aria-haspopup="dialog" onClick={() => { close(); door.share(notes.id, itemId); }}>
                  <span class="l"><Icon name="share" size={14} />{`Share with ${door.team}…`}</span>
                  <span class="s">This answer and what you asked. You look it over first</span>
                </button>
              )}
              {notes && what === "answer" && text.trim() && (
                <button type="button" role="menuitem" class="mrow" onClick={() => { const part = open.part; close(); readAnswer(c, notes, itemId, text, part); }}>
                  <span class="l"><Icon name="speaker" size={13} />Read aloud</span>
                  {open.part ? <span class="s">Only the part you selected</span> : null}
                </button>
              )}
              {readable && open.words && (
                <button type="button" role="menuitem" class="mrow" onClick={() => { if (open.words) lookFor({ kind: "words", ...open.words }); }}>
                  <span class="l"><Icon name="search" size={14} />Where does this come from?</span>
                  <span class="s">Looks for the part you selected in what it read</span>
                </button>
              )}
              {readable && (
                <button type="button" role="menuitem" class="mrow" onClick={() => lookFor({ kind: "answer" })}>
                  <span class="l"><Icon name="book" size={14} />Check against its sources</span>
                  <span class="s">Looks for each sentence in what it read</span>
                </button>
              )}
              {!long ? rarer : all ? <div ref={revealed} style={{ display: "contents" }}>{rarer}</div> : (
                <button type="button" role="menuitem" class="mrow" onClick={() => setAll(true)}>
                  <span class="l"><Icon name="more" size={14} />More…</span>
                </button>
              )}
              {what === "message" && typeof c.askGoBack === "function" && (
                <button type="button" role="menuitem" class="mrow" aria-haspopup="dialog" disabled={!!forkBlocked} title={forkBlocked} onClick={() => { close(); c.askGoBack(itemId); }}>
                  <span class="l"><Icon name="history" size={14} />Go back to before this…</span>
                  <span class="s">{forkBlocked ?? "Undo what the agent changed from here on"}</span>
                </button>
              )}
              {canTry && (
                <button type="button" role="menuitem" class="mrow" disabled={!!tryWhy} title={tryWhy} onClick={() => { close(); void tryFrom(c, itemId); }}>
                  <span class="l"><Icon name="branch" size={14} />{TRY_LABEL}</span>
                  <span class="s">{tryWhy ?? (what === "message" ? "Change this message. What came next is kept" : "Go on from here differently. What came next is kept")}</span>
                </button>
              )}
              <button type="button" role="menuitem" class="mrow" disabled={!!forkBlocked} title={forkBlocked} onClick={() => setOpen({ anchor: open.anchor, kind: "fork" })}>
                <span class="l"><Icon name="split" size={14} />Fork from here</span>
                <span class="s">{forkBlocked ?? `New chat with the history up to this ${what}`}</span>
              </button>
            </>
          ) : open.kind === "elsewhere" ? elsewhere && (
            <AskElsewhere c={c} {...elsewhere} onBack={() => setOpen({ ...open, kind: "menu", back: ASK_ELSEWHERE_ROW })} onClose={close} onResize={place} />
          ) : (
            <ForkCard key={itemId} c={c} itemId={itemId} onClose={close} current={() => currentOpen.current === open} />
          )}
        </div>, document.body,
      )}
    </>
  );
}
