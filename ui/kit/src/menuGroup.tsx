// A named group of menu rows that opens in place (docs/dev/SIMPLE_FIRST.md): "For developers", "Save from this page". A long menu's
// "More…" row used to show every other row at once, forty or more in one list; with groups it shows a handful of names a person can
// choose between. One group is open at a time, and the one opened last is open again next time, so a tool used often stays near.
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import type { IconName } from "./icons";

const KEY = "mini.menuGroup.";
/** The last open group of each menu. Kept on the device where there is storage (the shell), and for the page's life where there is none (an app's frame). */
const last = new Map<string, string | null>();
const store = () => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };
function read(menu: string): string | null {
  if (!last.has(menu)) {
    let was: string | null = null;
    try { was = store()?.getItem(KEY + menu) ?? null; } catch { /* a blocked store remembers nothing */ }
    last.set(menu, was);
  }
  return last.get(menu) ?? null;
}
function write(menu: string, group: string | null): void {
  last.set(menu, group);
  try { if (group) store()?.setItem(KEY + menu, group); else store()?.removeItem(KEY + menu); } catch { /* see read */ }
}

export interface MenuGroups { open: string | null; toggle(group: string): void }

/** Which group of a menu is open. `menu` names the menu, the same words wherever that menu is drawn. */
export function useMenuGroups(menu: string): MenuGroups {
  const [open, setOpen] = useState(() => read(menu));
  return { open, toggle: (group) => { const next = open === group ? null : group; write(menu, next); setOpen(next); } };
}

/**
 * One group: a row that says what is inside, and its rows under it while it is open. `flat` draws the rows with no heading, for a group
 * that holds a single row now. Up and Down walk every row in sight, as in any menu; Right opens a group and Left closes it, also from a
 * row inside it.
 */
export function MenuGroup({ id, label, icon, groups, flat, children }: { id: string; label: string; icon?: IconName | string; groups: MenuGroups; flat?: boolean; children?: ComponentChildren }) {
  const head = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null), pressed = useRef(false);
  const rowsId = useId();
  const open = groups.open === id;
  const toggle = () => { pressed.current = true; groups.toggle(id); };
  // The group that was open above it closed, so everything moved: bring the whole group into view, its name last so it is never cut off.
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (open) box.current?.lastElementChild?.scrollIntoView?.({ block: "nearest" });
    head.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  if (flat) return <>{children}</>;
  const onKeyDown = (e: KeyboardEvent) => {
    // A held Enter opens a group once.
    if (e.key === "Enter" && e.repeat && e.target === head.current) { e.preventDefault(); return; }
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"], [role="group"][aria-label="Zoom"]')) return;
    const rtl = !!head.current && getComputedStyle(head.current).direction === "rtl";
    const inwards = (e.key === "ArrowRight") !== rtl;
    if (inwards && e.target === head.current) {
      e.preventDefault();
      if (!open) toggle(); else box.current?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
    } else if (!inwards && open) {
      e.preventDefault();
      head.current?.focus();
      toggle();
    }
  };
  return (
    <div class={`mi-group${open ? " open" : ""}`} data-menu-group={id} role="none" onKeyDown={onKeyDown}>
      <button ref={head} type="button" role="menuitem" class="mi mi-group-head" aria-expanded={open} aria-controls={open ? rowsId : undefined} onClick={toggle}>
        <span class="mi-ic">{icon && <Icon name={icon} size={14} />}</span>
        <span class="t">{label}</span>
        <span class="mi-ic mi-group-chev"><Icon name="right" size={12} /></span>
      </button>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset changes the menu's Tab-to-leave behavior into form navigation */}
      {open && <div ref={box} id={rowsId} class="mi-group-rows" role="group" aria-label={label}>{children}</div>}
    </div>
  );
}
