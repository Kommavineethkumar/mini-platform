// Records of the team's own apps in the open note: the cards of its Preview (useRecordCards.ts) and "Record from a team app" of the "/" menu.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { applyEdit } from "../insert/textEdit";
import { reveal } from "../insert/QuickInsert";
import type { Ref } from "../ui/types";
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import type { RecordCard } from "@mini/types/recordCard";
import { lineFor, MENTION_ROWS, putLine } from "./model";
import { RecordPicker } from "./RecordPicker";
import { type RecordCards, sharedHere, useRecordCards } from "./useRecordCards";

const inTeam = (): boolean => { try { return isTeamWorkspace(mini.context); } catch { return false; /* not hosted */ } };

export interface RecordMentions { find(query: string): Promise<RecordCard[]>; link(r: RecordCard): string | null }

export function useTeamRecords(o: { text: string; shown: boolean; workspace: string | undefined; taRef: Ref<HTMLTextAreaElement | null>; /** The text is not the person's to change now. */ blocked: boolean; /** Which note is open. */ visit: unknown; /** A whole project reads this note. */ project: boolean }): { cards: RecordCards; start: (() => void) | undefined; picker: ComponentChildren; /** For "[[" (insert/). Absent where the person can't add one. */ mentions: RecordMentions | undefined } {
  const cards = useRecordCards(o.text, o.shown, o.workspace), [at, setAt] = useState<number | null>(null), can = !o.blocked && inTeam() && !!sharedHere();
  const live = useRef(o);
  live.current = o;
  useEffect(() => { setAt(null); }, [o.visit, o.blocked]);
  const close = () => { setAt(null); live.current.taRef.current?.focus({ preventScroll: true }); };
  /** For "[[": the records a word finds, and the link that names one in the sentence. The same object for as long as the note is open. */
  const mentions = useMemo((): RecordMentions => ({
    find: async (query) => ((await sharedHere()?.find({ query, limit: MENTION_ROWS }).catch(() => null))?.records ?? []).slice(0, MENTION_ROWS),
    link: (r) => { const { workspace, project } = live.current; return workspace ? lineFor(r, workspace, project) : null; },
  }), [o.visit]);
  return {
    cards, mentions: can ? mentions : undefined, start: can ? () => setAt(o.taRef.current?.selectionStart ?? 0) : undefined,
    picker: at !== null && can ? <RecordPicker onClose={close} onPick={(r) => {
      const { taRef, workspace, project } = live.current, ta = taRef.current, line = workspace ? lineFor(r, workspace, project) : null;
      setAt(null);
      if (!ta || !line) return;
      applyEdit(ta, putLine(ta.value, at, line));
      reveal(ta);
    }} /> : null,
  };
}
