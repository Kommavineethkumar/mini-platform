// Small parts the screens share.
import { Button, Dialog, EmptyPanel, IconButton, type IconName, MenuItem, MenuSep, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { timeWords } from "./sets";

/** Text a person wrote, in its own direction (Arabic and Hebrew run from the right). */
export const Words = ({ children }: { children: string }) => <span dir="auto" class="words">{children}</span>;

export interface MenuRow { label: string; icon?: IconName; sub?: string; shortcut?: string; onSelect: () => void; danger?: boolean }
const MENU_WIDTH = 240;

/** What opens under a button: rows, those that delete last. */
export function Rows({ label, items, at, onClose }: { label: string; items: readonly MenuRow[]; at: { x: number; y: number }; onClose: () => void }) {
  const plain = items.filter((i) => !i.danger), danger = items.filter((i) => i.danger);
  const row = (i: MenuRow) => <MenuItem key={i.label} icon={i.icon} sub={i.sub} shortcut={i.shortcut} danger={i.danger} onClick={() => { onClose(); i.onSelect(); }}>{i.label}</MenuItem>;
  return (
    <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={label} onClose={onClose}>
      {plain.map(row)}
      {plain.length > 0 && danger.length > 0 && <MenuSep />}
      {danger.map(row)}
    </Popover>
  );
}
export const under = (e: Event): { x: number; y: number } => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 }; };

/** The ⋯ button: what is not the main thing to do here. */
export function More({ label, items }: { label: string; items: readonly MenuRow[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={at !== null} onClick={(e) => setAt(at ? null : under(e))} />
      {at && <Rows label={label} items={items} at={at} onClose={() => setAt(null)} />}
    </>
  );
}

/** From this far down on, the workout goes under the bar. */
const OVER_PX = 4;

/** The top of a screen inside the app: the way back, its name, and what can be done here. The name takes the focus when the screen opens. */
export function Top({ title, sub, back, children, focus = true }: { title: string; sub?: string; back: { label: string; go: () => void }; children?: ComponentChildren; focus?: boolean }) {
  const h1 = useRef<HTMLHeadingElement>(null), [over, setOver] = useState(false);
  useEffect(() => { if (focus) h1.current?.focus({ preventScroll: true }); }, []);
  // On the page itself it stands on nothing; with something under it, it is a bar.
  useEffect(() => {
    const page = h1.current?.closest<HTMLElement>("[data-page-scroll]");
    if (!page) return;
    const look = (): void => setOver(page.scrollTop > OVER_PX);
    look();
    page.addEventListener("scroll", look, { passive: true });
    return () => page.removeEventListener("scroll", look);
  }, []);
  return (
    <header class="top" data-over={over || undefined}>
      <IconButton icon="left" label={back.label} onClick={back.go} />
      <div class="top-text"><h1 ref={h1} tabIndex={-1}><Words>{title}</Words></h1>{sub && <p class="muted">{sub}</p>}</div>
      {children && <span class="top-acts">{children}</span>}
    </header>
  );
}

/** A screen that could not be read. `retry` is left out where what it shows is gone. */
export const NotRead = ({ error, retry }: { error: string; retry?: () => void }) => <EmptyPanel size="compact" {...(retry ? { kind: "error" as const, action: { label: "Try again", onClick: retry } } : { icon: "info" })} title={error} />;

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

/** Tells Mini which workout or plan is on screen, so that the person can link it to something in another app. */
export function useLinkable(id: string | undefined, title: string | undefined): void {
  useEffect(() => { mini.shared?.linkable?.(id && title ? { key: mineKey(id), title } : null); return () => mini.shared?.linkable?.(null); }, [id, title]);
}

/** Asked before a form with changes in it is left. */
export const LeaveDialog = ({ sub, onStay, onLeave }: { sub: string; onStay: () => void; onLeave: () => void }) => (
  <Dialog title="Leave without saving?" sub={sub} width={380} onClose={onStay} footer={<><Button onClick={onStay}>Keep editing</Button><Button kind="danger" onClick={onLeave}>Discard changes</Button></>} />
);

/** How long a rest is, 0 for none. */
export const restWords = (seconds: number): string => (seconds ? timeWords(seconds) : "Off");
const RESTS = [0, 30, 60, 90, 120, 180, 300];
/** The rests to choose from, with the one there is. */
export const restsWith = (now: number | undefined): { value: string; label: string }[] =>
  (now === undefined || RESTS.includes(now) ? RESTS : [...RESTS, now].sort((a, b) => a - b)).map((s) => ({ value: String(s), label: restWords(s) }));

/** Puts the focus on something once the screen has been drawn. */
export const focusSoon = (find: () => HTMLElement | null | undefined): void => { requestAnimationFrame(() => find()?.focus()); };
