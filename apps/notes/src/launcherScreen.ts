// "Search notes" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the notes as rows,
// each with what can be done with it. Data only: Mini draws it. Pure, so the worker and the tests share it.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { KIND_LABEL } from "./kinds";
import { previewOf, tagsOf, titleOf, type NoteView } from "./core";
import { dayOf } from "./todos/model";

/** Notes on the screen. With the text limits below, a screen of them stays under Mini's limit whatever they are written in. */
export const LAUNCHER_NOTES = 40;
/** The longest note that can be copied or typed from here; a longer one is opened. */
const COPY_MAX = 1_500;
const DETAIL_MAX = 600;

type Found = NoteView & { snippet?: string };

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

export function noteItem(n: Found): LauncherItem {
  const text = n.text.trim();
  const subtitle = oneLine(n.snippet || previewOf(n.text), 300);
  const withText: LauncherAction[] = text && text.length <= COPY_MAX ? [
    { do: "copy", title: "Copy text", icon: "copy", key: "Mod+Shift+C", text },
    { do: "insert", title: "Type it where I was", icon: "edit", text },
  ] : [];
  return {
    id: n.id,
    title: oneLine(titleOf(n.text), 200) || "Untitled",
    ...(subtitle ? { subtitle } : {}),
    icon: n.pinned ? "pin" : "note",
    tags: [...(n.kind === "note" ? [] : [{ text: KIND_LABEL[n.kind] }]), ...tagsOf(n.text, 2).map((t) => ({ text: `#${t}` }))],
    detail: { markdown: text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX)}…` : text, facts: [{ label: "Edited", value: dayOf(new Date(n.updatedAt)) }] },
    actions: [
      { do: "open", title: "Open note", icon: "note", view: "main", params: { noteId: n.id } },
      ...withText,
      { do: "run", title: n.pinned ? "Unpin note" : "Pin note", icon: "pin", key: "Mod+Shift+P", action: "notes.update.v1", input: { id: n.id, pinned: !n.pinned }, after: "refresh" },
      { do: "run", title: "Move to Trash", icon: "trash", tone: "danger", action: "notes.delete.v1", input: { id: n.id }, after: "refresh" },
    ],
  };
}

export function searchScreen(notes: readonly Found[], query: string): LauncherAnswer {
  return {
    screen: "list", placeholder: "Search notes", search: "app", items: notes.map(noteItem),
    empty: query ? { title: "No notes match", text: "Try fewer words.", icon: "search" } : { title: "No notes yet", text: "What you write in Notes shows here.", icon: "note", action: { do: "open", title: "Open Notes", view: "main" } },
  };
}
