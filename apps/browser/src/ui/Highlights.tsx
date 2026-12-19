// Gathered highlights (Labs) in Reader: the colour bar that appears over a selection, and the rail beside the article where
// every highlight of the page gathers as a small snippet (copy, share, send to Notes, jump back to it, write a thought beside
// it). The rail also gathers across your reading: "All reading" lists every page's highlights with a search, "From your other
// reading" brings back passages kept on other pages that this article touches, and either opens that page in Reader at the
// passage. "Ask the agent" hands the highlights to the Agent through Reader's existing hand-off. The rules are in
// core/highlights.ts and the store in ../highlights.ts; Reader.tsx draws the marks in the article.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, IconButton, Segmented } from "@mini/kit";
import {
  HIGHLIGHT_COLORS, LIMITS, NOTES_TAG, ago, inReadingOrder, colorForKey, forNotes, gatheredMarkdown, gatheredPages, highlightMarkdown, pageKey, partsFrom, quoteOf, readingMarkdown,
  type Echo, type HighlightColor, type HighlightPart, type PageSource,
} from "../core/highlights";
import type { Block } from "../core/reader";
import { citedHighlightsOf } from "../core/kinCited";
import { hostOf } from "../core/url";
import {
  forgetHighlight, forgetPageHighlights, highlight, HighlightNoteConflict, highlightStore, recolorHighlightWithKey, refreshHighlights, setHighlightColor, setHighlightNote, type HighlightPage,
} from "../highlights";
import { copyText } from "../clipboard";
import { quietToast } from "../live";
import { mini } from "../mini";
import { kinPageFor, openKin, type KinPageRow } from "../kinPage";
import { ListFilterField } from "./ListFilterField";
import { countWords, readingNoteTitle, topSites } from "./highlightSites";

const COLOR_NAMES: Record<HighlightColor, string> = { yellow: "Yellow", blue: "Blue", pink: "Pink", green: "Green" };

// ---------------------------------------------------------------- selection → parts (DOM)

const TEXT_NODE = 3;

/** How many characters of `el`'s text come before the point (`node`, `offset`) inside it. */
export function offsetWithin(el: Node, node: Node, offset: number): number {
  const r = (el.ownerDocument ?? document).createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

const blockOf = (n: Node | null): HTMLElement | null => {
  const el = n && (n.nodeType === TEXT_NODE ? n.parentElement : (n as Element));
  return (el?.closest?.("[data-b]") as HTMLElement | null) ?? null;
};

/**
 * The person's selection inside `root` as block offsets, one entry per block it touches, in order. Null when nothing is selected
 * there, or the selection starts or ends outside the article's blocks.
 */
export function selectionParts(root: HTMLElement, sel: Selection | null = root.ownerDocument?.getSelection() ?? null): { block: number; start: number; end: number }[] | null {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const a = blockOf(range.startContainer), b = blockOf(range.endContainer);
  if (!a || !b || !root.contains(a) || !root.contains(b)) return null;
  const from = Number(a.dataset.b), to = Number(b.dataset.b);
  if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) return null;
  const out: { block: number; start: number; end: number }[] = [];
  for (let i = from; i <= to; i++) {
    const el = root.querySelector<HTMLElement>(`[data-b="${i}"]`);
    if (!el) continue;
    const len = el.textContent?.length ?? 0;
    const start = i === from ? offsetWithin(el, range.startContainer, range.startOffset) : 0;
    const end = i === to ? offsetWithin(el, range.endContainer, range.endOffset) : len;
    if (end > start) out.push({ block: i, start, end });
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------- the colour bar

/** What the bar is over: a fresh selection, or a highlight the person pressed. */
export type BarTarget =
  | { kind: "selection"; parts: HighlightPart[]; x: number; y: number }
  | { kind: "mark"; id: string; color: HighlightColor; x: number; y: number };

/**
 * `onNote` (Typeset Reader): the bar also offers a margin note. On a selection it marks the passage yellow first; either way the
 * note is then written in the margin beside the passage (it is the highlight's thought).
 */
export function HighlightBar({ target, page, onDone, onNote }: { target: BarTarget; page: HighlightPage; onDone(target: BarTarget): boolean; onNote?(id: string): void }) {
  const handled = useRef<BarTarget>();
  const claim = () => {
    if (handled.current === target) return false;
    handled.current = target;
    return true;
  };
  const finishSelection = (id: string | null) => {
    if (!onDone(target)) return false;
    if (!id) quietToast("This page has as many highlights as it can keep. Remove one to add another.");
    else document.getSelection()?.removeAllRanges();
    return true;
  };
  const fail = (e: unknown) => { if (onDone(target)) quietToast((e as Error).message); };
  const note = async () => {
    if (!claim()) return;
    try {
      if (target.kind === "selection") {
        const id = await highlight(page, target.parts, "yellow");
        if (finishSelection(id) && id) onNote?.(id);
      } else if (onDone(target)) onNote?.(target.id);
    } catch (e) { fail(e); }
  };
  const pick = async (color: HighlightColor) => {
    if (!claim()) return;
    try {
      if (target.kind === "selection") finishSelection(await highlight(page, target.parts, color));
      else { await setHighlightColor(page, target.id, color); onDone(target); }
    } catch (e) { fail(e); }
  };
  return (
    <div class="hl-bar" role="toolbar" aria-label={target.kind === "selection" ? "Highlight the selection" : "Change this highlight"}
      style={{ left: target.x, top: target.y }} onMouseDown={(e) => e.preventDefault()}>
      {HIGHLIGHT_COLORS.map((c) => (
        <button key={c} type="button" class={`hl-dot hl-${c}`} aria-label={`${target.kind === "selection" ? "Highlight" : "Make it"} ${COLOR_NAMES[c].toLowerCase()}`}
          aria-pressed={target.kind === "mark" ? target.color === c : undefined} onClick={() => void pick(c)} />
      ))}
      {onNote && <IconButton icon="edit" label={target.kind === "selection" ? "Add a margin note" : "Margin note"} size={14} onClick={() => void note()} />}
      {target.kind === "mark" && <IconButton icon="trash" label="Remove highlight" size={14} onClick={() => { if (!claim() || !onDone(target)) return; void forgetHighlight(page, target.id).catch((e) => quietToast((e as Error).message)); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- the rail

export interface RailItem { id: string; color: HighlightColor; parts: HighlightPart[]; found: boolean; note?: string }

async function send(intent: "share.text", data: { text: string; title?: string } & Record<string, unknown>) {
  try {
    const r = await mini.intents.send({ intent, data });
    // "none" (no app handles it, e.g. Notes is not installed) and "denied" are refusals too; "cancelled" is the person's own choice.
    if (!r.ok && (r.status === "error" || r.status === "none" || r.status === "denied")) quietToast(r.error?.message ?? "No app is available for this right now.");
  } catch (e) { quietToast((e as Error).message); }
}

/**
 * "Save to Notes" for highlights: Notes' capture sheet opens with them (the same sheet as "Save page to Notes"), already as
 * quotes with the thoughts between them, and nothing is saved until the person presses Save there. A page's highlights name
 * the page (its address and title, the citation) and, while the tab in front still shows it, the tab (`kinFrom`, `kinPage`,
 * core/kinCited.ts); many pages' highlights name neither. A private page's are never handed over.
 */
export function highlightsToNotes(input: { title: string; markdown: string; url?: string; private?: boolean; kin?: { kinFrom?: string; kinPage?: string } }): boolean {
  if (input.private) { quietToast("Private pages are not shared with other apps."); return false; }
  if (!input.markdown.trim()) return false;
  const capture = { ...(input.url ? { url: input.url } : {}), title: input.title, selection: input.markdown, quoted: true, kind: "clip", app: "Browser", prefer: "clip" };
  try {
    mini.ui.openView({ app: NOTES_APP, view: "capture", slot: "pane", params: { capture, ...(input.kin?.kinFrom ? { kinFrom: input.kin.kinFrom } : {}), ...(input.kin?.kinFrom && input.kin.kinPage ? { kinPage: input.kin.kinPage } : {}) } });
    return true;
  } catch (e) { quietToast((e as Error).message); return false; }
}
const NOTES_APP = "dev.mini.notes";
/** The most text Notes' capture sheet keeps as a selection (apps/notes/src/capture/capture.ts MAX_SELECTION). */
export const NOTES_SHEET_MAX = 20_000;

/** A page's highlights as Markdown for the sheet, in reading order, whole highlights only up to what it takes. Pure. */
export function fitForSheet(items: readonly (Pick<RailItem, "parts" | "note" | "color">)[], max = NOTES_SHEET_MAX - NOTES_TAG.length - 2): { markdown: string; count: number; cut: number } {
  const out: string[] = [];
  let len = 0, cut = 0;
  for (const h of inReadingOrder(items)) {
    const md = highlightMarkdown(h, { marks: true });
    if (len + md.length + (out.length ? 2 : 0) > max) { cut++; continue; }
    len += md.length + (out.length ? 2 : 0);
    out.push(md);
  }
  return { markdown: out.join("\n\n"), count: out.length, cut };
}

/** The most the Agent is handed at once, in characters (its own limit for one attachment is a little higher). */
export const AGENT_MAX = 36_000;

/**
 * "Ask the agent about these": the Agent opens beside the article with the highlights (and the thoughts written beside them)
 * attached and a question waiting in its composer. Nothing is sent until the person sends it. This is the same hand-off as
 * Reader's "Ask the agent about this article" (view params `prompt`, `page`, `attachments`), so the Agent gets no new way in
 * and no new permission; a private tab never hands anything over.
 */
export function askAgent(input: { prompt: string; highlights: string; title: string; url?: string; page?: { url: string; title: string; text: string }; private?: boolean }): boolean {
  if (input.private) { quietToast("Private pages are not shared with other apps."); return false; }
  if (!input.highlights.trim()) return false;
  const attachments = [{ kind: "text", title: input.title, text: input.highlights, ...(input.url ? { url: input.url } : {}) }];
  try {
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "pane", params: { prompt: input.prompt, ...(input.page ? { page: input.page } : {}), attachments } });
    return true;
  } catch (e) { quietToast((e as Error).message); return false; }
}

const flashFor = 1400;

/** Scroll the article to a highlight and let it glow for a moment. */
export function jumpTo(root: HTMLElement | null, id: string): boolean {
  const marks = [...(root?.querySelectorAll<HTMLElement>(`mark[data-hl="${CSS.escape(id)}"]`) ?? [])];
  if (!marks.length) return false;
  marks[0]?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  for (const m of marks) m.classList.add("hl-flash");
  setTimeout(() => { for (const m of marks) m.classList.remove("hl-flash"); }, flashFor);
  return true;
}

const short = (text: string, n = 80) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** The thought beside a highlight, read, or written in place: Enter saves, Shift+Enter starts a new line, Escape keeps it as it was. */
export function Thought({ note, editing, onSave, onCancel, onDraft, onDiscardDraft, label = "Your thought on this passage", save = "Save thought" }: { note?: string; editing: boolean; onSave(text: string): Promise<boolean>; onCancel(): void; onDraft?(text: string): void; onDiscardDraft?(): void; label?: string; save?: string }) {
  const [text, setText] = useState(note ?? "");
  const box = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const retired = useRef(false);
  const attempt = useRef(0);
  const conflict = useRef(false);
  const [working, setWorking] = useState<false | "save" | "reload">(false);
  const [saveFailed, setSaveFailed] = useState<false | "storage" | "conflict" | "refresh">(false);
  useLayoutEffect(() => () => { attempt.current++; }, [editing]);
  useEffect(() => {
    composing.current = false;
    conflict.current = false;
    retired.current = !editing;
    setWorking(false); setSaveFailed(false);
    if (editing) { setText(note ?? ""); box.current?.focus(); }
  }, [editing]);
  const submit = async () => {
    if (retired.current || composing.current || !box.current) return;
    retired.current = true;
    const current = ++attempt.current;
    const value = box.current.value;
    setWorking("save"); setSaveFailed(false);
    let failure: "storage" | "conflict" = "storage";
    try { if (await onSave(value)) return; }
    catch (error) { if (error instanceof HighlightNoteConflict) failure = "conflict"; }
    if (current !== attempt.current) return;
    conflict.current ||= failure === "conflict";
    retired.current = false;
    setWorking(false); setSaveFailed(failure);
  };
  const cancelEdit = async () => {
    if (retired.current || composing.current) return;
    retired.current = true;
    if (!conflict.current) { onDiscardDraft?.(); onCancel(); return; }
    const current = ++attempt.current;
    setWorking("reload");
    const reloaded = await refreshHighlights().catch(() => false);
    // A successful explicit Cancel may remove the row while the refresh is settling.
    if (reloaded) onDiscardDraft?.();
    if (current !== attempt.current) return;
    if (reloaded) { onCancel(); return; }
    retired.current = false;
    setWorking(false); setSaveFailed("refresh");
  };
  if (!editing) return note ? <p class="hl-note">{note}</p> : null;
  return (
    <div class="hl-note-edit">
      <textarea ref={box} aria-label={label} readOnly={!!working} maxLength={LIMITS.note} rows={3} value={text}
        placeholder="Why it matters, what it reminds you of. #tags work in Notes."
        onInput={(e) => {
          const draft = (e.target as HTMLTextAreaElement).value;
          setText(draft);
          onDraft?.(draft);
        }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(e) => {
          if (e.defaultPrevented) return;
          const cancel = e.key === "Escape";
          if (!cancel && (e.key !== "Enter" || e.shiftKey)) return;
          if (composing.current || e.isComposing || e.keyCode === 229) {
            if (cancel) e.stopPropagation();
            return;
          }
          e.preventDefault();
          if (cancel) e.stopPropagation();
          if (!e.repeat) { if (cancel) void cancelEdit(); else submit(); }
        }} />
      <div class="hl-note-acts">
        {saveFailed && <span role="alert">{saveFailed === "conflict"
          ? "This note changed in another view. Copy your draft before reopening the note."
          : saveFailed === "refresh" ? "Couldn’t reload the saved note. Your draft is still here. Try Cancel again."
          : "Couldn’t save this note. Your text is still here."}</span>}
        <Button size="sm" disabled={!!working} onClick={() => void cancelEdit()}>{working === "reload" ? "Reloading…" : "Cancel"}</Button>
        <Button size="sm" kind="primary" disabled={!!working} onClick={() => void submit()}>{working === "save" ? "Saving…" : save}</Button>
      </div>
    </div>
  );
}

/** How many pages the gathered view lists before it asks for a search. */
const PAGES_SHOWN = 40;

/** What the keyboard hint under every rail passage says (it is read after the passage's own label). */
export const RECOLOR_HINT = "Press 1 to 4 for yellow, blue, pink or green, or C for the next colour.";

/**
 * Where a page came from (its tab's Kin opener, kept with its highlights): "Opened from Ring buffers", the title a press that
 * opens that page in the Browser (the tab that shows it, or a new one beside this). Plain text when nothing can open it.
 */
function Source({ from, onOpen }: { from: PageSource; onOpen?(url: string): void }) {
  const name = from.title || hostOf(from.url) || from.url;
  return (
    <div class="hl-from">
      <span>Opened from </span>
      {onOpen
        ? <button type="button" class="hl-from-link" title={from.url} aria-label={`Open ${name}, the page this one was opened from`} onClick={() => onOpen(from.url)}>{name}</button>
        : <span class="hl-from-link">{name}</span>}
    </div>
  );
}

/**
 * What else Kin knows about this page (Labs, `labs.kin`): "Found in Ring buffers chat" (an Agent chat whose newest run cited
 * it) and "Cited in Queue notes" (a note saved from it), as the shell said them for the tab in front (../kinPage.ts). A press
 * asks the shell to open that chat or note, as pressing its sidebar row does. Kept in memory only, never with the highlights.
 */
function KinLines({ tabId, rows }: { tabId: string; rows: readonly KinPageRow[] }) {
  return (
    <>
      {rows.map((r) => (
        <div key={r.ref} class="hl-from hl-kin">
          <span>{r.rel === "found" ? "Found in " : "Cited in "}</span>
          <button type="button" class="hl-from-link" aria-label={`Open ${r.title}, the ${r.rel === "found" ? "chat that found this page" : "note that cites this page"}`}
            onClick={() => { openKin(tabId, r.ref); }}>{r.title}</button>
        </div>
      ))}
    </>
  );
}

export interface RailProps {
  items: RailItem[];
  page: HighlightPage;
  articleRoot: () => HTMLElement | null;
  /** Optionally reveal an original mark hidden by the current presentation; true means the reveal owns the jump. */
  onRevealHighlight?(id: string, current: () => boolean): boolean;
  /** The article's text, handed to the Agent with the highlights when the person asks about them. */
  articleText?: string;
  /** Highlights kept on other pages that this article touches. */
  echoes?: Echo[];
  /**
   * Open a highlight kept on another page: that page opens in Reader and the passage glows. Without an id (where a page came
   * from), the page just opens. Absent: neither is offered.
   */
  onOpen?(url: string, id?: string): void;
  /**
   * The tab this rail is shown for (the one in front of the pane). With it, the rail also shows what Kin knows about the page
   * ("Found in", "Cited in"), when the shell spoke of this very tab and it is neither private nor driven by an agent.
   */
  tab?: RailTab;
}

/**
 * The tab a rail is shown for, as Main hands it over: its id, whether it is private or driven by an agent, and the address it
 * shows now (so a note of this page's highlights cites the tab only while it still shows the page, core/kinCited.ts).
 */
export type RailTab = { id: string; private?: boolean; agent?: boolean; url?: string };

export function HighlightRail({ items, page, articleRoot, articleText, echoes = [], onOpen, onRevealHighlight, tab }: RailProps) {
  const [confirmClear, paintConfirmClear] = useState<readonly string[]>();
  const activeClear = useRef<readonly string[]>();
  const setConfirmClear = (review?: readonly string[]) => {
    activeClear.current = review;
    paintConfirmClear(review);
  };
  const [view, setView] = useState<"page" | "all">("page");
  const [q, setQ] = useState("");
  const [editing, paintEditing] = useState<{ id: string; key: number; quote: string; original?: string; row: HTMLLIElement | null; scope: symbol } | null>(null);
  const activeEdit = useRef<typeof editing>(null);
  type Draft = { owner: NonNullable<typeof editing>; text: string };
  const editKey = useRef(0);
  const draftRef = useRef<Draft>();
  const [recoveredDrafts, setRecoveredDrafts] = useState<Draft[]>([]);
  const discardDraft = (owner: NonNullable<typeof editing>) => {
    if (draftRef.current?.owner === owner) draftRef.current = undefined;
    setRecoveredDrafts((drafts) => drafts.some((draft) => draft.owner === owner) ? drafts.filter((draft) => draft.owner !== owner) : drafts);
  };
  const [blockedEdit, setBlockedEdit] = useState<"view" | "thought">();
  const setEditing = (review: typeof editing) => {
    activeEdit.current = review;
    draftRef.current = undefined;
    paintEditing(review);
    setBlockedEdit(undefined);
  };
  const [said, setSaid] = useState<{ n: number; text: string }>({ n: 0, text: "" });
  const hintId = useId();
  const store = highlightStore.value;
  const here = pageKey(page.url);
  const lostOnPage = new Set(items.filter((item) => item.found === false).map((item) => item.id));
  const workspace = mini.context?.workspace;
  useLayoutEffect(() => () => { activeClear.current = undefined; }, [here, page.private, workspace]);
  const clear = (review: readonly string[]) => {
    if (activeClear.current !== review || workspace !== mini.context?.workspace) return;
    setConfirmClear();
    void forgetPageHighlights(page, review).then((removed) => {
      if (!removed) quietToast("Highlights changed. Review them again before removing all.");
    }, fail);
  };
  const [onSite, setSite] = useState<string>();
  const found = useMemo(() => (view === "all" ? gatheredPages(store, q) : []), [view, store, q]);
  const sites = useMemo(() => topSites(found, 4, onSite), [found, onSite]);
  const pages = useMemo(() => (onSite ? found.filter((p) => hostOf(p.url) === onSite) : found), [found, onSite]);
  const clearSite = (e: MouseEvent) => {
    const chip = e.currentTarget;
    // When clearing removes the whole control group, keep the query and return keyboard focus to it.
    if (e.detail === 0 && chip instanceof HTMLButtonElement && chip.ownerDocument.hasFocus() && chip.ownerDocument.activeElement === chip && topSites(found).length === 0) {
      chip.closest(".hl-rail")?.querySelector<HTMLInputElement>(".lff-input")?.focus({ preventScroll: true });
    }
    setSite(undefined);
  };
  const foundCount = found.reduce((n, p) => n + p.items.length, 0);
  const total = useMemo(() => Object.values(store).reduce((n, p) => n + p.items.length, 0), [store]);
  const elsewhere = Object.keys(store).some((k) => k !== here);
  const railScope = useMemo(() => Symbol(), [page.url, page.private, tab?.id, workspace]);
  const activeRailScope = useRef<symbol>();
  useLayoutEffect(() => {
    activeRailScope.current = railScope;
    setRecoveredDrafts((drafts) => drafts.some((draft) => draft.owner.scope !== railScope) ? drafts.filter((draft) => draft.owner.scope === railScope) : drafts);
    return () => { activeRailScope.current = undefined; };
  }, [railScope]);
  useEffect(() => {
    if (!editing || activeEdit.current !== editing) return;
    if (editing.scope !== railScope || workspace !== mini.context?.workspace) { setEditing(null); return; }
    if (items.some((h) => h.id === editing.id)) return;
    // The row disappeared; keep only its unsaved text, never a restored mark or a Save target.
    const draft = draftRef.current;
    if (draft?.owner === editing && draft.text.trim() && draft.text !== (editing.original ?? ""))
      setRecoveredDrafts((drafts) => [...drafts, draft]);
    setEditing(null);
  }, [items, editing, railScope, workspace]);
  const restoreThought = useRef<{ row: HTMLLIElement; scope: symbol }>();
  useLayoutEffect(() => {
    const restore = restoreThought.current;
    restoreThought.current = undefined;
    if (!restore || editing || restore.scope !== railScope || !restore.row.isConnected ||
        document.activeElement !== document.body) return;
    restore.row.querySelector<HTMLButtonElement>(".hl-thought-action > button")?.focus();
  }, [editing, railScope]);
  const currentRail = () => activeRailScope.current === railScope && workspace === mini.context?.workspace;
  const editHere = editing?.scope === railScope ? editing : null;
  const copy = async (text: string, what: string) => {
    const ok = await copyText(text, currentRail);
    if (currentRail()) quietToast(ok ? `${what} copied` : "Couldn't copy. Select the text and copy it instead.");
  };
  const share = (text: string) => send("share.text", { title: page.title, text, url: page.url, sourceTitle: page.title, app: "Browser" });
  const visible = useRef(true);
  useLayoutEffect(() => () => { visible.current = false; }, []);
  // Kin: a note of this page's highlights cites the tab in front (`kinFrom`) and its page (`kinPage`), the same fields "Save
  // page to Notes" sends, only while that tab still shows this page; nothing is added to the stored highlights.
  const toNotes = (these: readonly RailItem[]) => {
    if (!visible.current || workspace !== mini.context?.workspace) return;
    const fit = fitForSheet(these);
    if (highlightsToNotes({
      title: page.title, markdown: forNotes(fit.markdown), url: page.url, private: page.private,
      kin: citedHighlightsOf(tab?.url ? { ...tab, url: tab.url } : undefined, page.url, page.private),
    }) && fit.cut) quietToast(`Notes got ${fit.count} highlights. ${fit.cut} more didn't fit.`);
  };
  const fail = (e: unknown) => quietToast((e as Error).message);
  const thoughtOwnsFocus = (review: typeof editing) =>
    review?.row?.querySelector(".hl-note-edit")?.contains(document.activeElement) === true;
  const finishThought = (review: typeof editing, wasFocused = false) => {
    if (!review || activeEdit.current !== review || !visible.current) return;
    if (review.row && review.scope === activeRailScope.current && workspace === mini.context?.workspace &&
        (thoughtOwnsFocus(review) || (wasFocused && document.activeElement === document.body))) {
      restoreThought.current = { row: review.row, scope: review.scope };
    }
    setEditing(null);
  };
  const saveNote = async (review: typeof editing, text: string) => {
    if (!review || activeEdit.current !== review || review.scope !== activeRailScope.current || !visible.current || workspace !== mini.context?.workspace) return false;
    const wasFocused = thoughtOwnsFocus(review);
    const saved = await setHighlightNote(page, review.id, text, review.original);
    if (saved) finishThought(review, wasFocused);
    return saved;
  };
  const say = (text: string) => setSaid((p) => ({ n: p.n + 1, text }));
  /** Recolour a focused passage from the keyboard (1 to 4 pick, C and Shift+C step), and say the new colour out loud. */
  const recolorKey = (where: { url: string; title: string }, h: { id: string; color: HighlightColor }) => (e: KeyboardEvent) => {
    if (!colorForKey(h.color, e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    const { key, shiftKey } = e;
    void recolorHighlightWithKey({ ...where, private: page.private }, h.id, { key, shiftKey })
      .then((result) => {
        if (!currentRail()) return;
        if (!result) { say("Couldn't change the colour"); return; }
        const name = COLOR_NAMES[result.color];
        say(result.changed ? `${name} highlight` : `Already ${name.toLowerCase()}`);
      }, (err) => { if (currentRail()) { say("Couldn't change the colour"); fail(err); } });
  };
  const thisFrom = here ? store[here]?.from : undefined;
  const kinTab = tab && !tab.private && !tab.agent && !page.private ? tab.id : null;
  const kinRows = kinTab ? kinPageFor(kinTab) : [];
  const openFrom = onOpen ? (url: string) => onOpen(url) : undefined;
  const jumpHere = (id: string) => {
    if (!currentRail()) return;
    if (!jumpTo(articleRoot(), id) && !onRevealHighlight?.(id, currentRail)) quietToast("That passage isn't on the page any more.");
  };
  /** A highlight from the gathered view or an echo: here, it glows; on another page, that page opens in Reader at it. */
  const open = (url: string, id: string) => {
    if (pageKey(url) === here) { jumpHere(id); return; }
    onOpen?.(url, id);
  };
  const askPage = () => {
    const md = gatheredMarkdown(items);
    askAgent({
      prompt: `What ties together the passages I highlighted in “${page.title}”?`,
      title: "My highlights", highlights: md.slice(0, AGENT_MAX), url: page.url, private: page.private,
      ...(articleText !== undefined ? { page: { url: page.url, title: page.title, text: articleText } } : {}),
    });
  };
  const shown = pages.slice(0, PAGES_SHOWN);
  const reading = () => readingMarkdown(shown, AGENT_MAX);
  const askAll = () => {
    const r = reading();
    if (askAgent({ prompt: q.trim() ? `What do the passages I gathered about “${q.trim()}” say, and where do they disagree?` : "What threads run through the passages I gathered?", title: `My highlights from ${shown.length === 1 ? "1 page" : `${shown.length} pages`}`, highlights: r.text, private: page.private }) && r.cut)
      quietToast(`The agent got ${r.count} highlights. ${r.cut} more didn't fit. Search to narrow them down.`);
  };
  const shownCount = shown.reduce((n, p) => n + p.items.length, 0);
  /** Many pages' highlights as one note through the sheet, whole highlights up to what the sheet takes (`NOTES_SHEET_MAX`). */
  const readingToNotes = () => {
    if (!visible.current || workspace !== mini.context?.workspace) return;
    const r = readingMarkdown(shown, NOTES_SHEET_MAX - NOTES_TAG.length - 2, { marks: true });
    if (highlightsToNotes({ title: readingNoteTitle(q, onSite), markdown: forNotes(r.text), private: page.private }) && r.cut)
      quietToast(`Notes got ${r.count} highlights. ${r.cut} more didn't fit. Search to narrow them down.`);
  };
  return (
    <aside class="hl-rail" aria-label={view === "page" ? "Highlights on this page" : "Highlights from your reading"}>
      <div class="hl-head">
        <span class="cap">Highlights{view === "page" ? (items.length ? ` · ${items.length}` : "") : ` · ${onSite || q.trim() ? shownCount : total}`}</span>
        {view === "page" && items.length > 0 && <span class="hl-head-acts">
          <IconButton icon="agent" size={14} label="Ask the agent about your highlights" onClick={askPage} />
          <IconButton icon="copy" size={14} label="Copy all highlights" onClick={() => void copy(gatheredMarkdown(items), "Highlights")} />
          <IconButton icon="note" size={14} label="Send all highlights to Notes" onClick={() => toNotes(items)} />
        </span>}
        {view === "all" && shown.length > 0 && <span class="hl-head-acts">
          <IconButton icon="agent" size={14} label="Ask the agent about these highlights" onClick={askAll} />
          <IconButton icon="copy" size={14} label="Copy these highlights" onClick={() => void copy(readingMarkdown(shown).text, "Highlights")} />
          {/* No Kin link here: these are many pages' highlights, and no one tab shows them. */}
          <IconButton icon="note" size={14} label="Send these highlights to Notes" onClick={readingToNotes} />
        </span>}
      </div>
      {(elsewhere || view === "all") && <div class="hl-views">
        <Segmented label="Show highlights from" value={view} onChange={(v) => {
          // Switching views would unmount the thought and discard its local text, including unfinished composition.
          const review = activeEdit.current;
          if (review && review.scope === activeRailScope.current) {
            if (v !== view) setBlockedEdit("view");
            return;
          }
          setView(v);
          setEditing(null);
          setConfirmClear();
        }} items={[{ value: "page", label: "This page" }, { value: "all", label: "All reading" }]} />
        <div aria-live="polite" aria-atomic="true">
          {blockedEdit === "view" && editing?.scope === railScope && <p class="hl-empty">Save or cancel your thought before switching views.</p>}
        </div>
      </div>}
      {recoveredDrafts.filter(({ owner }) => owner.scope === railScope).map((draft) => (
        <section key={draft.owner.key} class="hl-note-edit" aria-label="Unsaved thought from a removed highlight">
          <p class="hl-meta">This highlight was removed. Your unsaved thought is still here.</p>
          <p class="hl-quote">“{short(draft.owner.quote)}”</p>
          <p class="hl-note" style={{ whiteSpace: "pre-wrap" }}>{draft.text}</p>
          <div class="hl-acts"><Button size="sm" onClick={() => discardDraft(draft.owner)}>Discard draft</Button></div>
        </section>
      ))}
      {view === "page" && <>
        {items.length > 0 && thisFrom && <Source from={thisFrom} onOpen={openFrom} />}
        {kinTab && kinRows.length > 0 && <KinLines tabId={kinTab} rows={kinRows} />}
        {items.length === 0 && <p class="hl-empty">Select text in the article and pick a colour. Your highlights gather here.</p>}
        <ol class="hl-list">
          {items.map((h) => (
            <li key={h.id} class={`hl-card hl-${h.color}${h.found ? "" : " lost"}`}>
              <button type="button" class="hl-quote" disabled={!h.found} title={h.found ? "Jump to it in the article" : undefined}
                aria-label={h.found ? `Jump to “${short(quoteOf(h))}”` : undefined}
                aria-describedby={h.found ? hintId : undefined} aria-keyshortcuts={h.found ? "1 2 3 4 C Shift+C" : undefined}
                onKeyDown={recolorKey(page, h)}
                onClick={() => jumpHere(h.id)}>
                {quoteOf(h)}
              </button>
              {!h.found && <div class="hl-lost">No longer on this page</div>}
              <Thought note={h.note} editing={editHere?.id === h.id} onSave={(t) => saveNote(editHere, t)} onCancel={() => finishThought(editHere)}
                onDraft={(text) => {
                  if (editHere && editHere.id === h.id && activeEdit.current === editHere && currentRail())
                    draftRef.current = { owner: editHere, text };
                }}
                onDiscardDraft={() => { if (editHere?.id === h.id) discardDraft(editHere); }} />
              {editHere?.id === h.id &&
                <div class="hl-thought-blocked" aria-live="polite" aria-atomic="true">
                  {blockedEdit === "thought" && <p class="hl-empty">Save or cancel your thought before editing another.</p>}
                </div>}
              {editHere?.id !== h.id && <div class="hl-acts">
                <span class="hl-thought-action"><IconButton icon="edit" size={13} label={h.note ? "Edit thought" : "Add a thought"} onClick={(e) => {
                  if (activeRailScope.current !== railScope || workspace !== mini.context?.workspace) return;
                  const review = activeEdit.current;
                  // The editor owns unsaved text, including composing input. Do not replace it with another row.
                  if (review?.scope === railScope) {
                    if (review.id !== h.id) setBlockedEdit("thought");
                    return;
                  }
                  setEditing({ id: h.id, key: ++editKey.current, quote: quoteOf(h), original: h.note, row: (e.currentTarget as HTMLButtonElement).closest("li"), scope: railScope });
                }} /></span>
                <IconButton icon="copy" size={13} label="Copy" onClick={() => void copy(highlightMarkdown(h), "Highlight")} />
                <IconButton icon="note" size={13} label="Save to Notes" onClick={() => toNotes([h])} />
                <IconButton icon="send" size={13} label="Share…" onClick={() => void share(quoteOf(h))} />
                <IconButton icon="trash" size={13} label="Remove" onClick={() => void forgetHighlight(page, h.id).catch(fail)} />
              </div>}
            </li>
          ))}
        </ol>
        {items.length > 1 && (confirmClear && activeClear.current === confirmClear
          ? <div class="hl-clear"><span>Remove all {confirmClear.length}?</span>
              <Button size="sm" onClick={() => { if (activeClear.current === confirmClear) setConfirmClear(); }}>Keep</Button>
              <Button size="sm" kind="danger" onClick={() => clear(confirmClear)}>Remove all</Button>
            </div>
          : <Button size="sm" class="hl-clear-btn" onClick={() => { if (!activeClear.current) setConfirmClear(items.map(item => item.id)); }}>Remove all</Button>)}
        {onOpen && echoes.length > 0 && <section class="hl-echoes" aria-label="From your other reading">
          <div class="cap">From your other reading</div>
          <ol class="hl-list">
            {echoes.map((e) => (
              <li key={e.highlight.id} class={`hl-card hl-echo hl-${e.highlight.color}`}>
                <button type="button" class="hl-quote" title="Open it where you marked it"
                  aria-label={`Open “${short(quoteOf(e.highlight))}” in ${e.title || hostOf(e.url)}`} onClick={() => open(e.url, e.highlight.id)}>
                  {quoteOf(e.highlight)}
                </button>
                {e.highlight.note && <p class="hl-note">{e.highlight.note}</p>}
                <div class="hl-meta">{e.title || hostOf(e.url)} · Shares {e.shared.join(", ")}</div>
              </li>
            ))}
          </ol>
        </section>}
      </>}
      {view === "all" && <>
        <ListFilterField value={q} onInput={setQ} label="Search highlights" placeholder="Search passages, thoughts, sites, #tags"
          count={found.length ? countWords(onSite ? pages.reduce((n, p) => n + p.items.length, 0) : foundCount) : undefined} />
        {sites.length > 0 && <div class="lff-chips"><ChipGroup label="Sites">
          <Chip size="sm" pressed={!onSite} count={foundCount} onClick={clearSite}>All sites</Chip>
          {sites.map((x) => <Chip key={x.host} size="sm" pressed={onSite === x.host} count={x.count} onClick={e => { if (onSite === x.host) clearSite(e); else setSite(x.host); }}>{x.host}</Chip>)}
        </ChipGroup></div>}
        {!pages.length && <p class="hl-empty">{onSite ? "No highlights match on this site. Choose All sites to look elsewhere." : q.trim() ? "No highlights match. Try fewer words." : "No highlights yet. Select text in an article and pick a colour."}</p>}
        {shown.map((p) => (
          <section key={p.key} class="hl-page" aria-label={p.title || hostOf(p.url)}>
            <div class="hl-page-head">
              <span class="hl-page-title">{p.title || hostOf(p.url)}</span>
              <span class="hl-meta">{p.key === here ? "This page" : hostOf(p.url)} · {ago(p.updatedAt)}</span>
            </div>
            {p.from && <Source from={p.from} onOpen={openFrom} />}
            <ol class="hl-list">
              {p.items.map((h) => {
                const lostHere = p.key === here && lostOnPage.has(h.id);
                return (
                  <li key={h.id} class={`hl-card hl-small hl-${h.color}${lostHere ? " lost" : ""}`}>
                    <button type="button" class="hl-quote" disabled={lostHere || (p.key !== here && !onOpen)}
                      title={lostHere ? undefined : p.key === here ? "Jump to it in the article" : "Open it where you marked it"}
                      aria-label={lostHere ? undefined : p.key === here ? `Jump to “${short(quoteOf(h))}”` : `Open “${short(quoteOf(h))}” in ${p.title || hostOf(p.url)}`}
                      aria-describedby={lostHere ? undefined : hintId} aria-keyshortcuts={lostHere ? undefined : "1 2 3 4 C Shift+C"}
                      onKeyDown={lostHere ? undefined : recolorKey(p, h)}
                      onClick={lostHere ? undefined : () => open(p.url, h.id)}>
                      {quoteOf(h)}
                    </button>
                    {lostHere && <div class="hl-lost">No longer on this page</div>}
                    {h.note && <p class="hl-note">{h.note}</p>}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
        {pages.length > shown.length && <p class="hl-empty">
          {q.trim()
            ? `Showing ${shown.length} of ${pages.length} matching pages. Narrow your search to find the others.`
            : `Showing the ${PAGES_SHOWN} pages marked most recently. Search to find the others.`}
        </p>}
      </>}
      <span id={hintId} class="sr-only">{RECOLOR_HINT}</span>
      <span class="sr-only" role="status" aria-live="polite"><span key={said.n}>{said.text}</span></span>
    </aside>
  );
}

// ---------------------------------------------------------------- selection tracking

/**
 * Follow the person's selection in the article: on mouse-up or a key, a selection inside the blocks puts the bar over it; a press
 * on a mark puts the bar over that highlight. Positions are in the scrolling element's content box.
 */
export function useHighlightBar(scroller: () => HTMLElement | null, blocks: readonly Pick<Block, "text">[], marks: Map<string, HighlightColor>, enabled: boolean) {
  const [bar, paintBar] = useState<BarTarget | null>(null);
  const activeBar = useRef<BarTarget | null>(null);
  const setBar = (target: BarTarget | null) => { activeBar.current = target; paintBar(target); };
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const marksRef = useRef(marks);
  marksRef.current = marks;
  useEffect(() => {
    const el = scroller();
    if (!el || !enabled) { setBar(null); return; }
    const place = (r: DOMRect) => {
      const box = el.getBoundingClientRect();
      return { x: Math.max(8, r.left - box.left + r.width / 2), y: Math.max(8, r.top - box.top + el.scrollTop - 8) };
    };
    const check = (e: Event) => {
      if ((e.target as Element | null)?.closest?.(".hl-bar,.hl-rail,.ts-side")) return;
      const doc = el.ownerDocument;
      const sel = doc.getSelection();
      const raw = selectionParts(el, sel);
      const parts = raw && partsFrom(blocksRef.current, raw);
      if (parts && sel?.rangeCount) { setBar({ kind: "selection", parts, ...place(sel.getRangeAt(0).getBoundingClientRect()) }); return; }
      const mark = e.type === "mouseup" ? ((e.target as Element | null)?.closest?.("mark[data-hl]") as HTMLElement | null) : null;
      const id = mark?.dataset.hl ?? "";
      const color = marksRef.current.get(id);
      if (mark && id && color) { setBar({ kind: "mark", id, color, ...place(mark.getBoundingClientRect()) }); return; }
      setBar(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBar(null); else check(e); };
    el.addEventListener("mouseup", check);
    el.addEventListener("keyup", esc);
    return () => { activeBar.current = null; el.removeEventListener("mouseup", check); el.removeEventListener("keyup", esc); };
  }, [enabled, scroller]);
  const close = (target: BarTarget) => {
    if (activeBar.current !== target) return false;
    setBar(null);
    return true;
  };
  return [bar, close] as const;
}
