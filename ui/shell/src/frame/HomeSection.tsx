// A titled group of rows on the home page (frame/Home.tsx, frame/HomeProject.tsx, frame/DeskHour.tsx), and the menu such a row has.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import type { SbEntry } from "../state/sidebarModel";
import type { MenuAt } from "./sidebar/rows";

export function HomeSection({ title, name, children, more }: { title: string; /** For styles and tests, not shown. */ name: string; children: ComponentChildren; /** A quiet control at the end of the title's line. */ more?: ComponentChildren }) {
  const id = useId();
  return (
    <section class="home-sec" data-home={name} aria-labelledby={id}>
      <div class="home-sec-head"><h3 class="home-sec-title" id={id}>{title}</h3>{more}</div>
      {children}
    </section>
  );
}

/** A right-click, or the menu key, on a row opens the same menu the row has in the sidebar. */
export type OnMenu = (m: MenuAt) => void;
export function menuProps(e: SbEntry, onMenu: OnMenu) {
  return {
    onContextMenu: (ev: MouseEvent) => {
      ev.preventDefault();
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      const byKey = ev.clientX === 0 && ev.clientY === 0; // the menu key reports no place of its own
      onMenu({ e, x: byKey ? r.left : ev.clientX, y: byKey ? r.bottom : ev.clientY });
    },
  };
}
