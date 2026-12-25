// The code kept in the open note, beside its file (Labs in the Editor; the note needs no switch). The Editor is asked when the
// preview shows and each time the person comes back to this view, about every piece in one go. While the note stands beside the
// Editor and the person types over there, nothing says that the file moved, so it is asked again now and then: "Up to date" must
// not stay on the screen when it no longer is. Until the Editor answers, and when it does not, the cards say nothing.
import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import { isCodeSource, mini, type CodeSource, type SourceRef } from "@mini/sdk";
import { MAX_TEXT } from "../core";
import { applyEditInPlace } from "../insert/textEdit";
import { openFile } from "../sources/open";
import type { useListAgain } from "../todos/TickedMenu";
import type { Ref } from "../ui/types";
import { blockKey, codeBlocks, takeEdit, type CodeBlock, type NewCode } from "./block";
import type { CodeCards } from "./CodeCard";
import { MAX_LOOKS, Looks, askEditor } from "./looks";

/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;
/** Beside another pane that has the keyboard: how soon it is asked again, and how slow that gets while nothing changes. */
export const BESIDE_MS = 4000, BESIDE_MOST_MS = 30_000;

export interface CodeCardsProps {
  /** The open note, once it is saved, and the text its preview draws. */
  noteId: string | null; text: string; draft: string;
  /** The preview is drawn. */
  shown: boolean;
  /** Other people have this note too: a file that is not here may well be on their computers. */
  shared: boolean;
  /** The text is not the person's to change now. */
  fixed: boolean;
  taRef: Ref<HTMLTextAreaElement | null>;
  /** Write the note as one step the toast's Undo takes back (todos/TickedMenu.tsx). */
  change: ReturnType<typeof useListAgain>["change"];
  openCited: (source: SourceRef) => void;
}

export function useCodeCards(props: CodeCardsProps): { cards: CodeCards; open: (source: SourceRef) => void } {
  const { noteId, text, shown, fixed } = props, live = useRef(props);
  live.current = props;
  const looks = useRef<Looks>();
  looks.current ??= new Looks();
  const said = looks.current;
  const any = useMemo(() => shown && codeBlocks(text).length > 0, [shown, text]);
  const place = JSON.stringify([noteId, mini.context?.account, mini.context?.workspace, mini.context?.project]);

  useEffect(() => { said.clear(); }, [place]);
  useEffect(() => {
    if (!any) return;
    let turn = 0, last = 0, before = "", wait = BESIDE_MS, seen = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const beside = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (seen && document.visibilityState !== "hidden" && !document.hasFocus()) look(); beside(); }, wait);
    };
    const look = () => {
      if (Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn, asked = new Map(codeBlocks(live.current.text).map((b) => [blockKey(b), b]));
      const blocks = [...asked.values()].slice(0, MAX_LOOKS);
      if (!blocks.length) return;
      void askEditor(blocks).then((answers) => {
        if (mine !== turn) return;
        const now = JSON.stringify(answers);
        wait = now === before ? Math.min(wait * 1.5, BESIDE_MOST_MS) : BESIDE_MS;
        before = now;
        said.say(blocks.map((block, i) => { const look = answers[i] ?? null; return { block, look: look?.state === "nofile" && live.current.shared ? null : look }; }));
      });
    };
    let off = () => {};
    try { off = mini.onActive((active) => { seen = active; if (active) look(); }); } catch { look(); /* a host that does not say */ }
    // The keyboard goes to another pane: the next change is likely made there.
    const back = () => look(), away = () => { wait = BESIDE_MS; beside(); };
    window.addEventListener("focus", back);
    window.addEventListener("blur", away);
    beside();
    return () => { turn++; clearTimeout(timer); off(); window.removeEventListener("focus", back); window.removeEventListener("blur", away); };
  }, [any, place]);

  const open = useCallback((source: SourceRef) => live.current.openCited(isCodeSource(source) ? said.now(source) : source), []);
  const cards = useMemo<CodeCards>(() => ({
    looks: said,
    open: (source: CodeSource, linesGone) => { if (linesGone) void openFile(source.path); else live.current.openCited(source); },
    take: fixed ? undefined : (block: CodeBlock, now: NewCode) => {
      // The preview draws a copy that is a moment behind while the person types: the piece is looked for in the text itself.
      const { draft, taRef, change, noteId: id } = live.current, ta = taRef.current, before = ta?.value ?? draft, key = blockKey(block);
      const here = codeBlocks(before).filter((b) => blockKey(b) === key).sort((a, b) => Math.abs(a.from - block.from) - Math.abs(b.from - block.from))[0];
      const edit = here && takeEdit(before, here, now), after = edit ? before.slice(0, edit.from) + edit.insert + before.slice(edit.to) : before;
      const became = here && codeBlocks(after).find((b) => b.from === here.from);
      if (!edit || !became || after.length > MAX_TEXT || !change(id, before, after, "The note has the new version", { back: "The note has its own version back", write: ta ? () => applyEditInPlace(ta, edit) : undefined })) {
        mini.ui.toastError?.(after.length > MAX_TEXT ? "The note would be too long with the new version." : "The note was not changed. Finish typing, then try again.");
        return null;
      }
      said.say([{ block: became, look: { state: "same" } }]);
      return blockKey(became);
    },
  }), [fixed]);
  return { cards, open };
}
