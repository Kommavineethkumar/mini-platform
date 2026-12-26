// "Find support for this", from a note's More menu, the bar at chosen words and a key: a panel beside the text, of the family of "Your
// sources" (gather/), with the passages the person already has that say something close to the sentence they chose or stand in. What
// is added goes in through the text box, under the paragraph of that sentence, so saving, History and Undo see nothing unusual; the
// caret stays where the person was. The sentence is followed while the note is written on. Nothing is asked of any app before a press.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type SourceRef } from "@mini/sdk";
import { sentenceAt, wordsToFind } from "@mini/sdk/passages";
import { Button, IconButton, Portal, Sheet } from "@mini/kit";
import { plainLine, type NoteView } from "../core";
import type { MoreButton } from "../format/WordsBar";
import { ownView, type Gathered } from "../gather/model";
import { useRoom } from "../gather/useRoom";
import { reveal } from "../insert/QuickInsert";
import { applyEdit } from "../insert/textEdit";
import { showSpot } from "../placeView";
import type { Mode, Ref, Sel } from "../ui/types";
import { follow, underSentence, type Anchor } from "./edit";
import { SUPPORT_KEY, SUPPORT_LABEL } from "./key";
import type { Support } from "./model";
import { SupportList } from "./SupportList";

const TITLE = "Find support", NOWHERE = "Choose some words, or put the cursor in a sentence, then try again.";

export interface SupportPanelProps {
  sel: Sel; notes: readonly NoteView[] | null; draft: string; text: string; mode: Mode;
  editor: Ref<HTMLElement | null>; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>; composition: Ref<HTMLTextAreaElement | null>;
  /** The text is not the person's to change now. */
  fixed: boolean;
  /** Other people can open the note: a PDF is named without its path. */
  shared: boolean;
  onOpen: (source: SourceRef) => void; openNote: (id: string) => Promise<boolean>;
  /** It opens: another panel in the same place goes. */
  onStart: () => void;
}
export interface SupportPanel {
  /** For the More menu: there is a sentence to look for, chosen or at the caret. Asked as the menu opens. */
  offered: () => boolean;
  start: () => void; stop: () => void;
  /** For the bar at chosen words. Absent where the text cannot be changed. */
  button?: MoreButton; column: ComponentChildren; sheet: ComponentChildren;
}

/** The chosen words, else the sentence at the caret; null when there is nothing in them to look for. */
function aboutIn(ta: HTMLTextAreaElement | null): { from: number; to: number; sentence: string } | null {
  if (!ta) return null;
  const { selectionStart: a, selectionEnd: b, value } = ta, at = a === b ? sentenceAt(value, a) : { from: a, to: b };
  if (!at) return null;
  const sentence = value.slice(at.from, at.to).split("\n").map(plainLine).filter(Boolean).join(" ");
  return wordsToFind(sentence) ? { ...at, sentence } : null;
}

export function useSupportPanel({ sel, notes, draft, text, mode, editor, taRef, previewRef, composition, fixed, shared, onOpen, openNote, onStart }: SupportPanelProps): SupportPanel {
  const key = sel.kind === "note" ? sel.id : sel.kind;
  const can = (sel.kind === "note" || sel.kind === "new") && !fixed && mode !== "preview";
  const [open, setOpen] = useState<{ key: string; sentence: string; times: number } | null>(null);
  const [said, setSaid] = useState("");
  const [made, setMade] = useState<{ before: string; after: string; anchor: Anchor } | null>(null);
  const field = useRef<HTMLDivElement>(null), busy = useRef(false);
  const anchor = useRef<{ at: Anchor | null; text: string }>({ at: null, text: "" });
  // A new note gets its id on its first save: it is the same note.
  const was = useRef(key), same = open?.key === key || (open?.key === "new" && was.current === "new" && sel.kind === "note");
  useEffect(() => {
    if (open && open.key !== key) setOpen(same ? { ...open, key } : null);
    was.current = key;
  }, [key]);
  const shown = !!open && same && can;
  const live = useRef({ key, shown }); live.current = { key, shown };
  const { column, ready } = useRoom(editor, shown, mode);

  // The text box the person has been in: before that its caret says nothing.
  const placed = useRef<{ ta: HTMLTextAreaElement; key: string } | null>(null);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const here = () => { placed.current = { ta, key }; };
    if (document.activeElement === ta || (placed.current?.ta === ta && placed.current.key === "new")) here();
    ta.addEventListener("focus", here);
    return () => ta.removeEventListener("focus", here);
  }, [key, mode, taRef]);
  const about = () => (can && placed.current?.ta === taRef.current && placed.current?.key === live.current.key ? aboutIn(taRef.current) : null);

  /** Where the sentence is in the text as it is now. */
  const keepUp = (now: string) => {
    const a = anchor.current;
    if (a.at && a.text !== now) a.at = follow(a.at, a.text, now);
    a.text = now;
    return a.at;
  };
  useEffect(() => { if (shown) keepUp(taRef.current?.value ?? draft); }, [draft, shown]);

  const start = () => {
    const it = about();
    if (!it) { void mini.ui.toast(NOWHERE); return; }
    anchor.current = { at: { from: it.from, to: it.to }, text: taRef.current?.value ?? draft };
    setSaid(""); setMade(null);
    onStart();
    setOpen((o) => ({ key: live.current.key, sentence: it.sentence, times: (o?.times ?? 0) + 1 }));
  };
  const begin = useRef(start); begin.current = start;
  useEffect(() => {
    if (!can) return;
    const onKey = (e: KeyboardEvent) => {
      // By the key's place: with Shift, a digit is another character on most keyboards.
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.code !== "Digit6" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      begin.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [can]);
  const times = shown ? open?.times : undefined;
  useEffect(() => {
    if (times === undefined || !ready) return;
    const t = setTimeout(() => field.current?.querySelector("input")?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [times, ready]);

  const toText = () => taRef.current?.focus({ preventScroll: true });
  const close = () => { setOpen(null); setTimeout(toText, 0); };

  /** Make a change under the sentence, with what is added in sight and the person's caret where it was. */
  const write = (ta: HTMLTextAreaElement, edit: Parameters<typeof applyEdit>[1]) => {
    const move = (x: number) => (x < edit.from ? x : x >= edit.to ? x + edit.insert.length - (edit.to - edit.from) : edit.from);
    const from = move(ta.selectionStart), to = move(ta.selectionEnd), back = document.activeElement as HTMLElement | null;
    applyEdit(ta, edit);
    reveal(ta);
    const top = ta.scrollTop;
    ta.setSelectionRange(from, to);
    ta.scrollTop = top;
    if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
  };
  const add = async (row: Support, whole: (g: Gathered) => Promise<Gathered>) => {
    const ta = taRef.current;
    if (!ta || busy.current) return;
    if (composition.current) { setSaid("Finish the word you are typing, then add it."); return; }
    busy.current = true;
    try {
      const mine = live.current.key, g = await whole(row.g);
      // The app took a moment: only the same note, still open for writing, is written into.
      if (taRef.current !== ta || !live.current.shown || live.current.key !== mine || composition.current) return;
      const before = ta.value, at = keepUp(before);
      if (!at) { setSaid("The sentence is not in the note any more. Choose words in it again."); return; }
      const done = underSentence(before, at, g, shared);
      if (!done) { setSaid("The note is too long to add this."); return; }
      write(ta, done.edit);
      anchor.current = { at: done.anchor, text: ta.value };
      setMade({ before, after: ta.value, anchor: at });
      setSaid(g.cut ? "Added the start of it. Open it for the rest." : "Added under the sentence.");
      // The button that was pressed is gone: the keyboard stays in the list.
      setTimeout(() => { if (document.activeElement === document.body) field.current?.closest(".gather-body")?.querySelector<HTMLElement>('.support-row .mini-lr[tabindex="0"]')?.focus({ preventScroll: true }); }, 0);
    } finally { busy.current = false; }
  };
  // Taking it back is offered while the note is as the passage left it.
  const undo = made && draft === made.after ? made : null;
  const takeBack = () => {
    const ta = taRef.current;
    if (!undo || !ta || ta.value !== undo.after) return;
    const { before, after } = undo;
    let from = 0, end = 0;
    const least = Math.min(before.length, after.length);
    while (from < least && before[from] === after[from]) from++;
    while (end < least - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    write(ta, { from, to: after.length - end, insert: before.slice(from, before.length - end), selFrom: from, selTo: from });
    anchor.current = { at: undo.anchor, text: ta.value };
    setMade(null);
    setSaid("Taken back.");
  };

  const openIt = (row: Support) => {
    const { g, note } = row;
    if (note) {
      void openNote(note.id).then((ok) => { if (ok) setTimeout(() => {
        // Its words as they stand there: a soft line break or a mark in them ends what is looked for.
        const now = taRef.current?.value ?? notes?.find((n) => n.id === note.id)?.text ?? "", at = spotOf(now, note.words);
        if (at) showSpot(now, at.from, at.to, taRef.current, previewRef.current);
      }, 60); });
      return;
    }
    const own = ownView(g), first = row.marks[0], last = row.marks[row.marks.length - 1];
    // A saved copy opens where the words stand: from the first that matches to the last, which is what is surely in one paragraph.
    if (own) mini.ui.openView({ app: own.app, view: own.view, params: { ...own.params, ...(own.params?.quote === undefined && first && last ? { quote: row.text.slice(first[0], last[1]).slice(0, 200) } : {}) } });
    else if (g.place) onOpen({ ...g.place, quote: g.place.quote ?? g.words } as SourceRef);
  };
  const onKeys = (e: KeyboardEvent) => {
    // Undo takes back what was just added though the keyboard is on the list; in the words, it is the words' own.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && undo && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopPropagation(); takeBack(); }
    else if (e.key === "Escape" && column && !e.isComposing) { e.preventDefault(); e.stopPropagation(); toText(); }
  };

  const button = useMemo((): MoreButton => ({ label: SUPPORT_LABEL, icon: "search", key: SUPPORT_KEY, title: "Find passages you already have that say something close", can: (t, a, b) => wordsToFind(t.slice(a, b)) !== "", yields: true, onPress: () => begin.current() }), []);
  const status = <><span class="gather-said" role="status">{said}</span>{undo && <Button size="sm" kind="ghost" onClick={takeBack}>Undo</Button>}</>;
  const list = shown && open && <SupportList key={open.times} notes={notes} openId={sel.kind === "note" ? sel.id : null} sentence={open.sentence} text={text} shared={shared} onAdd={add} onOpen={openIt} field={field} />;
  return {
    offered: () => about() !== null, start, stop: () => setOpen(null), button: can ? button : undefined,
    column: column && (
      <aside class="gather" aria-label={TITLE} data-mini-region="editor/support" data-mini-region-label={TITLE} onKeyDown={onKeys}>
        <div class="gather-head"><h2>{TITLE}</h2><IconButton icon="x" label="Close find support" onClick={close} /></div>
        {list}
        {(said || undo) && <div class="support-foot">{status}</div>}
      </aside>
    ),
    sheet: shown && ready && !column && (
      <Portal>
        <Sheet title={TITLE} width={420} scrim onClose={close} footer={<>{status}<Button kind="primary" onClick={close}>Done</Button></>}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Undo from any control in it */}
          <div onKeyDown={onKeys}>{list}</div>
        </Sheet>
      </Portal>
    ),
  };
}

/** Where words read without Markdown stand in a note's text: all of them, or as many of the first as are together there. */
export function spotOf(text: string, words: string): { from: number; to: number } | null {
  const all = words.split(/\s+/).filter(Boolean);
  for (let n = all.length; n > 0; n = n > 3 ? Math.floor(n / 2) : n - 1) {
    const re = new RegExp(all.slice(0, n).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")), m = re.exec(text);
    if (m) return { from: m.index, to: m.index + m[0].length };
  }
  return null;
}
