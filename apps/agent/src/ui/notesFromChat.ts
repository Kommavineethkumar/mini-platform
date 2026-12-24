// "Notes from this chat" (a chat row's menu): opens Notes' "Kept about this" panel beside the Agent (Notes' view
// `about`, in the sidebar-panel slot), which lists the notes this chat's runs made and takes a jotted note that links
// back to the chat.
//
// The chat is named by its sidebar row id in `kinFrom` (CONTRACT § 3.4, Kin): Mini's shell stamps who sent it, so Notes
// knows it is one of the Agent's own chats without taking the Agent's word. Only the id and the chat's title go along.
import type { SourceRef } from "@mini/sdk";
import { sourceMarkdown, sourcesMarkdown } from "../core/sources";
import type { Source } from "../core/types";
import type { Controller } from "./controller";

export const NOTES_FROM_CHAT_LABEL = "Notes from this chat";
export const NOTES_APP = "dev.mini.notes";

/** The view to open for a chat: ids and its title, nothing of what was said in it. Pure. */
export function notesFromChatView(cv: { id: string; title: string }) {
  return { app: NOTES_APP, view: "about", slot: "sidebar-panel", params: { kinFrom: cv.id, title: cv.title.replace(/\s+/g, " ").trim().slice(0, 200) } } as const;
}

export function openNotesFromChat(c: Pick<Controller, "mini">, cv: { id: string; title: string }): void {
  try {
    c.mini.ui.openView(notesFromChatView(cv) as never);
  } catch {
    // outside the shell
  }
}

// ---------------------------------------------------------------- "Save to Notes" (an answer's ⋯ menu, a Research report)
// Notes' "Save to Notes" sheet opens with the answer (or the part of it the person selected), and nothing is saved until the
// person presses Save there; they choose what is kept and which note it goes to. The chat goes along by its sidebar row id in
// `kinFrom`, which Mini's shell stamps with the Agent's id, so the note cites this chat and "Notes from this chat" (the panel
// above) finds it under "Notes that cite it". Only the chat's id and title, the text the person chose to keep, and the
// sources that were read (`keptSources`: none from a run that used a private tab) go along, under "## Sources".

export const SAVE_TO_NOTES_LABEL = "Save to Notes";
/** The most of an answer the sheet keeps as text (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT). */
export const SAVE_TEXT_MAX = 100_000;
/** The most of a selection the sheet keeps (apps/notes/src/capture/capture.ts MAX_SELECTION). */
export const SAVE_SELECTION_MAX = 20_000;

/** The words a person selected as Markdown quotes, so the sources can follow them outside the quote. */
const quoted = (s: string) => s.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");

/** An answer with its sources under it, as Markdown. The answer gives way when both do not fit in `max`, the sources only when they alone would not. */
export function withSources(text: string, sources: readonly Source[], max = Number.POSITIVE_INFINITY): string {
  const list = sourcesMarkdown(sources, max / 2);
  return list ? `${text.slice(0, max - list.length - 2).trimEnd()}\n\n${list}` : text.slice(0, max);
}

/** Prepare the sheet, or refuse a selection that Notes cannot keep whole. */
export function saveToNotesView(chat: { id: string; title: string }, text: string, selection?: string, sources: readonly Source[] = []) {
  const sel = (selection ?? "").trim();
  if (sel.length > SAVE_SELECTION_MAX) return undefined;
  const whole = text.trim();
  const kept = whole ? withSources(whole, sources, SAVE_TEXT_MAX) : "";
  // The selection arrives already quoted when sources follow it: Notes would put the list inside the quote otherwise.
  const quote = quoted(sel);
  const list = sel ? sourcesMarkdown(sources, SAVE_SELECTION_MAX - quote.length - 2) : "";
  const capture = {
    title: chat.title.replace(/\s+/g, " ").trim().slice(0, 200) || "Agent chat",
    text: kept, ...(kept.startsWith(whole) ? {} : { textCut: true }),
    ...(sel ? { selection: list ? `${quote}\n\n${list}` : sel, ...(list ? { quoted: true } : {}) } : {}), app: "Agent", prefer: sel ? "clip" : "page",
  };
  return { app: NOTES_APP, view: "capture", slot: "pane", params: { capture, kinFrom: chat.id } } as const;
}

/** Ask the shell to open the sheet. Return any immediate problem, not a save receipt. */
export function openSaveToNotes(c: Pick<Controller, "mini">, chat: { id: string; title: string }, text: string, selection?: string, sources: readonly Source[] = []): string | undefined {
  const view = saveToNotesView(chat, text, selection, sources);
  if (!view) return "Select a shorter passage to save to Notes.";
  if (view.params.capture.text || view.params.capture.selection) {
    try {
      c.mini.ui.openView(view as never);
      return undefined;
    } catch {
      // The shell could not open the sheet.
    }
  }
  return "Notes could not be opened from here.";
}

const VIA = { page: "Browser", document: "Reader", file: "Files", note: "Notes", chat: "Agent" } as const;

/**
 * Words of an answer with the passage they come from: the words, the passage as a quote, then its source line, which Notes reads
 * as a way back (docs/design/sources.md). `from` is the passage's place, or its name when it has none.
 */
export function claimMarkdown(claim: string, passage: string, from: SourceRef | string): string {
  const place = typeof from === "string" ? from.replace(/\s+/g, " ").trim() : `${sourceMarkdown(from.kind === "page" ? { url: from.url, ...(from.title ? { title: from.title } : {}) } : { ref: from }) ?? ""} · via ${VIA[from.kind]}`;
  return `${claim.trim()}\n\n${quoted(passage.trim())}\n\n> — Source: ${place}`;
}

/** Open the sheet with some words of an answer and the passage they come from. Return any immediate problem, not a save receipt. */
export function openClaimToNotes(c: Pick<Controller, "mini">, chat: { id: string; title: string }, claim: string, passage: string, from: SourceRef | string): string | undefined {
  // Quotes already, so Notes keeps the words above them outside the quote.
  const selection = claimMarkdown(claim, passage, from);
  if (selection.length > SAVE_SELECTION_MAX) return "Select a shorter passage to save to Notes.";
  const capture = { title: chat.title.replace(/\s+/g, " ").trim().slice(0, 200) || "Agent chat", selection, quoted: true, app: "Agent", prefer: "clip" };
  try {
    c.mini.ui.openView({ app: NOTES_APP, view: "capture", slot: "pane", params: { capture, kinFrom: chat.id } } as never);
    return undefined;
  } catch {
    return "Notes could not be opened from here.";
  }
}

/** The text selected inside `within` (an answer), or "" when the selection is elsewhere or empty. */
export function selectionIn(within: Element | null | undefined, sel: Selection | null = within?.ownerDocument?.getSelection() ?? null): string {
  if (!within || !sel || sel.rangeCount === 0 || sel.isCollapsed) return "";
  const range = sel.getRangeAt(0);
  return within.contains(range.commonAncestorContainer) ? sel.toString().trim() : "";
}
