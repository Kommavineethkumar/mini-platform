// A search box over a list: a button that empties it, and Escape empties it before it closes anything.
import { Field, IconButton } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";

/** Escape in a search box with words in it empties the box; pressed again it closes what the box is in, as it does anywhere else.
 *  Heard on the window, because an open dialog takes the key on the document before the box gets it. */
export function useEscapeClears(field: () => HTMLInputElement | null | undefined, value: string, clear: () => void): void {
  const now = useRef({ field, clear }); now.current = { field, clear };
  useEffect(() => {
    if (!value) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.target !== now.current.field()) return;
      e.preventDefault(); e.stopImmediatePropagation(); now.current.clear();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [!value]);
}

export function SearchField({ label, placeholder = label, value, onInput, width }: { label: string; placeholder?: string; value: string; onInput: (v: string) => void; width?: string }) {
  const box = useRef<HTMLDivElement>(null), field = () => box.current?.querySelector("input");
  // The button goes with the words, so the keyboard goes back to the box first.
  const clear = () => { field()?.focus(); onInput(""); };
  useEscapeClears(field, value, clear);
  return <div ref={box} style={{ display: "contents" }}><Field icon="search" ariaLabel={label} placeholder={placeholder} value={value} onInput={onInput} width={width}
    trailing={value ? <IconButton icon="x" size={13} label="Clear search" onClick={clear} /> : undefined} /></div>;
}
