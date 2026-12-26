// The frame the Reader's Labs tools share beside the page: a title, a way out, the list, and a foot for what to do with it. In
// a narrow pane it lies over the page, so going to a passage folds it down to one row at the bottom, and a press brings the
// list back.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { useSidePanel } from "../motion";

export interface PanelShellProps {
  title: string;
  /** One line under the title, announced when it changes. */
  status?: ComponentChildren;
  onClose(): void;
  /** Folded to its bottom row, in a narrow pane. */
  folded?: boolean;
  onUnfold?(): void;
  /** Above the list, and always in sight. */
  top?: ComponentChildren;
  foot?: ComponentChildren;
  children?: ComponentChildren;
  region: string;
}

export function PanelShell({ title, status, onClose, folded, onUnfold, top, foot, children, region }: PanelShellProps) {
  const root = useRef<HTMLElement>(null);
  useSidePanel(root);
  // Opened from the More menu, which hands focus back to its button: the panel takes it, so the next Tab is inside.
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  // A press that puts its own control away (a row that folds the list, "Compare another") must not drop focus out of the panel.
  const held = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (held && (!at || at === document.body || !at.isConnected)) root.current?.focus({ preventScroll: true });
  });
  return (
    <aside ref={root} class="side labs" tabIndex={-1} aria-label={title} data-folded={folded ? "" : undefined} data-mini-region={region} data-mini-region-label={`${title} panel`}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) onClose();
      }}>
      <div class="side-head">
        <h2 class="labs-title">{title}</h2>
        {folded && <Button size="sm" onClick={onUnfold}>Show the list</Button>}
        <button type="button" class="tool plain" aria-label={`Close ${title.toLowerCase()}`} title="Close (Esc)" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      {status !== undefined && <p class="labs-status" role="status">{status}</p>}
      {!folded && top && <div class="labs-top">{top}</div>}
      {!folded && <div class="side-body labs-body">{children}</div>}
      {foot && <div class="labs-foot">{foot}</div>}
    </aside>
  );
}

/** Arrow keys move between the rows of a list; Home and End go to its ends. */
export function onRowKey(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || !(e.currentTarget instanceof HTMLElement)) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.indexOf((e.target as HTMLElement).closest("[data-row]") as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  e.stopPropagation();
  const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
  rows[to]?.focus();
}

/** Copy `text`, and say how it went. */
export async function copyText(text: string, done: string, d: { tell(t: string): void; problem(t: string): void }): Promise<void> {
  try { await navigator.clipboard.writeText(text); d.tell(done); }
  catch { d.problem("Could not copy. Allow Mini to use the clipboard, then try again."); }
}

/** Why a PDF has no list to show yet, or ever. Null once its text is in. */
export function textStatus(s: { model: unknown; textless: boolean; textFailed?: boolean; extracted: number; pages: number }): { reading: boolean; text: string } | null {
  if (s.model) return null;
  if (s.textFailed) return { reading: false, text: "Reader could not read this PDF's text." };
  if (s.textless) return { reading: false, text: "This PDF has no text to read. It looks like a scan." };
  return { reading: true, text: `Reading the text… ${s.extracted} of ${s.pages} pages` };
}
