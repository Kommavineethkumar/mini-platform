// The bar at chosen words while the format bar's switch (labs, `labsFormat`) is off: only what other features offer for them
// ("Reword", "Move to…"), in the format bar's look and with its keys. With that switch on, format/FormatBar.tsx holds the same
// buttons, so there is never a second bar.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Portal, formatShortcut } from "@mini/kit";
import { useBeside, usePlaces } from "../reword/usePlaces";
import type { Ref } from "../ui/types";
import { useChosen } from "./useChosen";
import "./format.css";

/** A button of another feature for the chosen words. */
export interface MoreButton {
  label: string; icon: string; key?: string;
  /** What it does in full, for the pointer. */
  title?: string;
  /** There is something for it to do in `from`..`to`. Absent: always. */
  can?: (text: string, from: number, to: number) => boolean;
  /** In a table it is about the whole table, not the words: no bar of its own beside the table's. */
  yields?: boolean;
  /** Reads the chosen words from the text box, which has the keyboard again. */
  onPress: () => void;
}
export const fitting = (more: readonly MoreButton[] | undefined, text: string, from: number, to: number): readonly MoreButton[] => (more ?? []).filter((m) => !m.can || m.can(text, from, to));

export function WordButton({ button: { label, icon, key, title = label }, onPress }: { button: MoreButton; onPress: () => void }) {
  return <Button size="sm" kind="ghost" class="format-more" title={key ? `${title} (${formatShortcut(key)})` : title} onClick={onPress}><Icon name={icon} size={14} />{label}</Button>;
}

export function WordsBar({ taRef, text, blocked, away, more }: {
  taRef: Ref<HTMLTextAreaElement | null>; text: string;
  /** The text is not the person's to change now. */
  blocked: boolean;
  /** One of the buttons was pressed and what it opened is there. */
  away: boolean;
  more: readonly MoreButton[];
}) {
  const bar = useRef<HTMLDivElement | null>(null);
  const { chosen, look, putAway } = useChosen(taRef, { blocked, keep: (to) => !!bar.current?.contains(to) });
  const now = taRef.current?.value ?? text;
  const buttons = useMemo(() => {
    if (!chosen || blocked || away) return [];
    const table = document.querySelector(".table-bar") !== null;
    return fitting(more, now, chosen.from, chosen.to).filter((m) => !m.yields || !table);
  }, [chosen, blocked, away, more, now]);
  const places = usePlaces(taRef, buttons.length > 0, text, chosen?.from ?? 0, chosen?.to ?? 0);
  const { ref, style } = useBeside(places, buttons.length);
  const first = places?.words[0], last = places?.words[places.words.length - 1], tall = places?.frame.height ?? 0;
  // Scrolled out of sight the words have no bar: it would stand by other words.
  const shown = !!places && buttons.length > 0 && !(first && last && tall > 0 && (last.top + last.height <= 0 || first.top >= tall));
  useEffect(() => { const ta = taRef.current; if (chosen && ta && (ta.selectionStart !== chosen.from || ta.selectionEnd !== chosen.to)) look(); }, [text]);

  // How to get to it is said once in each note, not at every word: this is drawn anew for another one.
  const [said, setSaid] = useState("");
  useEffect(() => { if (shown) setSaid(`Words chosen. ${formatShortcut("Alt+F10")} goes to the buttons for them.`); }, [shown]);

  const live = useRef({ shown, putAway });
  live.current = { shown, putAway };
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const onKey = (e: KeyboardEvent) => {
      if (!live.current.shown || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.shiftKey) return;
      // Escape goes on to the window, so that one press also puts away what Mini itself shows for chosen text.
      if (e.key === "Escape" && !e.altKey) live.current.putAway();
      else if (e.key === "F10" && e.altKey) { bar.current?.querySelector("button")?.focus(); e.stopPropagation(); }
      else return;
      e.preventDefault();
    };
    ta.addEventListener("keydown", onKey, true);
    return () => ta.removeEventListener("keydown", onKey, true);
  }, [taRef]);

  const back = () => taRef.current?.focus({ preventScroll: true });
  const onBarKey = (e: KeyboardEvent) => {
    const all = [...(bar.current?.querySelectorAll("button") ?? [])], at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape" || e.key === "Tab") back();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") all[(at + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]?.focus();
    else if (e.key === "Home" || e.key === "End") all[e.key === "Home" ? 0 : all.length - 1]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {shown && (
        <Portal>
          <div ref={(el) => { ref.current = el; bar.current = el; }} class="format-bar" role="toolbar" aria-label="Chosen words" tabIndex={-1} style={style}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onKeyDown={onBarKey}
            onFocusOut={(e) => { const at = e.relatedTarget as Node | null; if (at && at !== taRef.current && !bar.current?.contains(at)) putAway(); }}>
            {buttons.map((m) => <WordButton key={m.label} button={m} onPress={() => { back(); m.onPress(); }} />)}
          </div>
        </Portal>
      )}
    </>
  );
}
