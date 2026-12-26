import { useLayoutEffect, useRef, useState } from "preact/hooks";

/** A message longer than this many characters, or lines, folds to a preview with "Show more". */
export const FOLD_CHARS = 1200;
export const FOLD_LINES = 16;
/** How much a folded message still shows. */
const PREVIEW_CHARS = 600;
const PREVIEW_LINES = 8;

/** The preview of a long text, or undefined when the text is short enough to show whole. */
export function foldPreview(text: string): string | undefined {
  const lines = text.split("\n");
  if (text.length <= FOLD_CHARS && lines.length <= FOLD_LINES) return undefined;
  let cut = lines.slice(0, PREVIEW_LINES).join("\n");
  if (cut.length > PREVIEW_CHARS) {
    cut = cut.slice(0, PREVIEW_CHARS);
    const space = cut.lastIndexOf(" ");
    if (space > PREVIEW_CHARS * 0.7) cut = cut.slice(0, space);
  }
  return `${cut.trimEnd()}…`;
}

/** A long message shown folded, with "Show more" and "Show less"; a short one as it is. */
export function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  /** Where the button stood when "Show less" was pressed. */
  const stood = useRef<number>();
  // Folding takes away all that was read above the button. The button stays where it was pressed, with the start of the message
  // over it: else the view was left somewhere in the answers below, and the person looked for the place they had.
  useLayoutEffect(() => {
    const was = stood.current, el = button.current, thread = el?.closest<HTMLElement>(".ag-scroll");
    stood.current = undefined;
    if (was === undefined || !el || !thread) return;
    thread.scrollTop += el.getBoundingClientRect().top - was;
  }, [open]);
  const preview = foldPreview(text);
  if (preview === undefined) return <>{text}</>;
  const more = text.length - (preview.length - 1);
  return (
    <>
      {open ? text : preview}
      <span class="msg-fold">
        <button ref={button} type="button" class="msg-fold-btn" aria-expanded={open} onClick={(e) => { if (open) stood.current = e.currentTarget.getBoundingClientRect().top; setOpen(!open); }}>
          {open ? "Show less" : `Show more (${more.toLocaleString()} more characters)`}
        </button>
      </span>
    </>
  );
}
