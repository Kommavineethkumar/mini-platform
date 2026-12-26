// Small parts the screens share.
import { IconButton, type IconName, MenuItem, MenuSep, Popover } from "@mini/kit";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

/** Facts with a dot between them. The dot is only drawn: a screen reader hears a comma. */
export const Dots = ({ text }: { text: string }) => <>{text.split(" · ").map((fact, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true"><span class="dot"> ·</span> </span><span class="sr-only">, </span></>}{fact}</Fragment>)}</>;

/** Text a person wrote, in its own direction (Arabic and Hebrew run from the right). */
export const Words = ({ children, class: extra }: { children: string; class?: string }) => <span dir="auto" class={["words", extra].filter(Boolean).join(" ")}>{children}</span>;

export interface MoreItem { label: string; icon?: IconName; sub?: string; shortcut?: string; onSelect: () => void; danger?: boolean; /** Is it on? */ check?: boolean; /** Rows that take the menu's place when this one is pressed. */ rows?: MoreItem[] }
const MENU_WIDTH = 250;

/** The ⋯ button: what is not the main thing to do here. A row closes the menu, then runs. */
export function More({ label, items }: { label: string; items: MoreItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), [inner, setInner] = useState<MoreItem | null>(null);
  const shown = inner?.rows ?? items, plain = shown.filter((i) => !i.danger), danger = shown.filter((i) => i.danger);
  const close = (): void => { setAt(null); setInner(null); };
  const row = (i: MoreItem) => <MenuItem key={i.label} icon={i.icon} sub={i.sub} shortcut={i.shortcut} danger={i.danger} check={i.check} onClick={() => { if (i.rows) setInner(i); else { close(); i.onSelect(); } }}>{i.label}</MenuItem>;
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={at !== null} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {at && (
        <Popover key={inner?.label ?? ""} x={at.x} y={at.y} width={MENU_WIDTH} label={inner?.label ?? label} onClose={close}>
          {plain.map(row)}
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
      {children && <span class="top-acts">{children}</span>}
    </header>
  );
}

/** Escape leaves the screen, wherever the focus is. A menu or dialog that is open takes the key first. */
export function useEscape(leave: () => void): void {
  const now = useRef(leave);
  now.current = leave;
  useEffect(() => {
    const on = (e: KeyboardEvent): void => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && !document.querySelector("[role=dialog], .mini-menu")) now.current(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}

/** Puts the focus on something once the screen has been drawn. */
export const focusSoon = (find: () => HTMLElement | null | undefined): void => { requestAnimationFrame(() => find()?.focus()); };
