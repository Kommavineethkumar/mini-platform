// The "Keyboard shortcuts" sheet: every key Creative answers to, read from shortcuts.ts so it cannot drift from the
// handlers. A kit Dialog, so Tab stays inside it, Escape closes it and the keyboard goes back to what opened it.
import { Fragment } from "preact";
import { useEffect } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { isHelpKey, keyLabel, shortcutsFor, type ShortcutGroup } from "./shortcuts";

export const SHORTCUTS_TITLE = "Keyboard shortcuts";

export function KeyboardSheet({ groups, readonly = false, onClose }: { groups: readonly ShortcutGroup[]; readonly?: boolean; onClose: () => void }) {
  const shown = shortcutsFor(groups, readonly);
  return (
    <Dialog title={SHORTCUTS_TITLE} class="creative-keys" width={520} onClose={onClose}
      footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div class="keys-sheet">
        {shown.map((g) => (
          <section key={g.title} class="keys-group" aria-label={g.title}>
            <h3 class="keys-title">{g.title}</h3>
            <dl>
              {g.rows.map((r) => (
                <div key={`${r.keys.join("+")}-${r.what}`} class="keys-row">
                  <dt>{r.keys.map((k, i) => (
                    <Fragment key={k}>{i > 0 && " "}<kbd class="kbd">{keyLabel(k)}</kbd></Fragment>
                  ))}</dt>
                  <dd>{r.what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

/** Whether a key press belongs to a field the person is typing in. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** `?` outside a field opens the sheet, unless a menu or another dialog has the keyboard. */
export function useHelpKey(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isHelpKey(e) || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      open();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
}
