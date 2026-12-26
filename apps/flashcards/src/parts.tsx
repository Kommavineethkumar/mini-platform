// Small parts the screens share.
import { IconButton, type IconName, MenuItem, MenuSep, Popover, TextArea } from "@mini/kit";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Text a person wrote, in its own direction (Arabic and Hebrew run from the right). `lines` gives it a block of its own with its line breaks kept. */
export const Words = ({ children, lines, class: extra }: { children: string; lines?: boolean; class?: string }) => <span dir="auto" class={["words", lines && "lines", extra].filter(Boolean).join(" ")}>{children}</span>;

/** Facts with a dot between them. The dot is only drawn: a screen reader hears a comma. */
export const Dots = ({ facts }: { facts: readonly ComponentChildren[] }) => <>{facts.map((f, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true"><span class="dot"> ·</span> </span><span class="sr-only">, </span></>}{f}</Fragment>)}</>;

export interface MoreItem { label: string; icon?: IconName; shortcut?: string; onSelect: () => void; danger?: boolean; /** Begins a group of its own. */ apart?: boolean }
const MENU_WIDTH = 230;

/** The ⋯ button: what is not the main thing to do here. A row closes the menu, then runs. `row`: it belongs to the row of a list that it is in, where a right click opens it too. */
export function More({ label, items, row: ofRow }: { label: string; items: MoreItem[]; row?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), own = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const li = ofRow ? own.current?.closest("li") : null;
    if (!li) return;
    const open = (e: MouseEvent) => { e.preventDefault(); setAt({ x: Math.max(8, Math.min(e.clientX, window.innerWidth - MENU_WIDTH - 8)), y: e.clientY }); };
    li.addEventListener("contextmenu", open);
    return () => li.removeEventListener("contextmenu", open);
  }, [ofRow]);
  const row = (i: MoreItem) => <MenuItem key={i.label} icon={i.icon} shortcut={i.shortcut} danger={i.danger} onClick={() => { setAt(null); i.onSelect(); }}>{i.label}</MenuItem>;
  const plainRow = (i: MoreItem, n: number) => (i.apart && n > 0 ? [<MenuSep key={`over ${i.label}`} />, row(i)] : row(i));
  const plain = items.filter((i) => !i.danger), danger = items.filter((i) => i.danger);
  return (
    <>
      {ofRow && <span ref={own} hidden />}
      <IconButton icon="more" label={label} haspopup="menu" expanded={at !== null} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={label} onClose={() => setAt(null)}>
          {plain.map(plainRow)}
          {plain.length > 0 && danger.length > 0 && <MenuSep />}
          {danger.map(row)}
        </Popover>
      )}
    </>
  );
}

/** The top of a screen inside the app: the way back, its name, and what can be done here. The name takes the focus when the screen opens. */
export function Top({ title, back, children, focus = true }: { title: string; back: { label: string; go: () => void }; children?: ComponentChildren; focus?: boolean }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) h1.current?.focus({ preventScroll: true }); }, []);
  return (
    <header class="top">
      <IconButton icon="left" label={back.label} onClick={back.go} />
      <h1 ref={h1} class="mini-home-figure" tabIndex={-1}><Words>{title}</Words></h1>
      {children}
    </header>
  );
}

/** One side of a card. Enter goes on (`onEnter`), Shift and Enter makes a new line, and the text runs in its own direction. */
export function SideField({ label, value, onInput, onEnter, error, invalid, describedBy, placeholder, rows = 2 }: {
  label: string; value: string; onInput: (v: string) => void; onEnter: () => void; error?: string; /** The reason stands elsewhere, in the element with the id `describedBy`. */ invalid?: boolean; describedBy?: string; placeholder?: string; rows?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.querySelector("textarea")?.setAttribute("dir", "auto"); }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the Enter key of the field inside it, which the kit's TextArea does not report
    <div ref={box} onKeyDown={(e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (!e.repeat) onEnter();
    }}>
      <TextArea label={label} value={value} onInput={onInput} rows={rows} error={error} invalid={invalid} describedBy={describedBy} placeholder={placeholder} />
    </div>
  );
}

export const focusField = (root: HTMLElement | null, nth: number) => root?.querySelectorAll<HTMLElement>("textarea, input[type=text]")[nth]?.focus();

/** Escape leaves the screen, wherever the focus is. A menu or dialog that is open takes the key first. */
export function useEscape(leave: () => void) {
  const now = useRef(leave);
  now.current = leave;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) now.current(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}
