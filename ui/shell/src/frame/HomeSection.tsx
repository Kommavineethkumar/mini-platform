// A titled group of rows on the home page (frame/Home.tsx, frame/HomeProject.tsx, frame/DeskHour.tsx), and the menu such a row has.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import type { SbEntry } from "../state/sidebarModel";
import type { MenuAt } from "./sidebar/rows";

export function HomeSection({ title, name, children, more, attrs }: { title: string; /** For styles and tests, not shown. */ name: string; children: ComponentChildren; /** A quiet control at the end of the title's line. */ more?: ComponentChildren; /** For a section that is a place to drop things. */ attrs?: Record<string, string | undefined> | null }) {
  const id = useId();
  return (
    <section class="home-sec" data-home={name} aria-labelledby={id} {...attrs}>
      <div class="home-sec-head"><h3 class="home-sec-title" id={id}>{title}</h3>{more}</div>
      {children}
    </section>
  );
}

/** A right-click, the menu key or Shift+F10 on a row opens the same menu the row has in the sidebar. */
export type OnMenu = (m: MenuAt) => void;
/** Where a row's menu opens. */
function menuSpot(ev: MouseEvent): { x: number; y: number } {
  const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  const byKey = ev.clientX === 0 && ev.clientY === 0; // the menu key reports no place of its own
  return { x: byKey ? r.left : ev.clientX, y: byKey ? r.bottom : ev.clientY };
}
export const menuProps = (e: SbEntry, onMenu: OnMenu) => menuAt((x, y) => onMenu({ e, x, y }));
/** The same for a row with a menu of its own. */
export function menuAt(open: (x: number, y: number) => void) {
  return {
    onContextMenu: (ev: MouseEvent) => {
      ev.preventDefault();
      const { x, y } = menuSpot(ev);
      open(x, y);
    },
    // A Mac sends no contextmenu for Shift+F10 and has no menu key, so the row's menu was out of reach there.
    onKeyDown: (ev: KeyboardEvent) => {
      if (ev.key !== "ContextMenu" && !(ev.shiftKey && ev.key === "F10")) return;
      ev.preventDefault();
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      open(r.left, r.bottom);
    },
  };
}
