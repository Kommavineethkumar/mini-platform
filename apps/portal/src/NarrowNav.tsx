// PTL-46: the Portal on a narrow pane (under 640 px). The side nav becomes a drill-down: a list of sections with a ›
// on each row; opening one shows it full width under a bar with a Back button that returns to the list. This replaces
// the native <select> picker the narrow shell used before.
import { Icon, ListRow } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { SectionId } from "./perms";

export interface NarrowItem { id: SectionId; label: string; icon: string }
export interface NarrowGroup { label: string; items: NarrowItem[] }

/** The section list, grouped as the side nav is (organisation, Admin, Operator). The open section is marked current. */
export function NarrowSectionList({ groups, current, badge, onOpen }: {
  groups: NarrowGroup[]; current: SectionId; badge: (id: SectionId) => string | number | undefined; onOpen: (id: SectionId) => void;
}) {
  return (
    <nav class="portal-drill" aria-label="Portal sections">
      {groups.map((g) => (
        <section key={g.label} class="portal-drill-group" aria-label={g.label}>
          <h2 class="portal-drill-head">{g.label}</h2>
          <ul class="portal-drill-list" role="list">
            {g.items.map((x) => {
              const b = badge(x.id);
              return (
                <li key={x.id}>
                  <ListRow icon={x.icon} title={x.label} selected={x.id === current} current="page"
                    trail={<span class="portal-drill-trail">{b ? <span class="portal-drill-badge" aria-label={`${b} waiting`}>{b}</span> : null}<Icon name="right" size={14} /></span>}
                    onClick={() => onOpen(x.id)} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

/** The bar over an open section: Back to the section list, then the section's name. */
export function NarrowSectionBar({ title, onBack, children }: { title: string; onBack: () => void; children?: ComponentChildren }) {
  return (
    <header class="portal-topbar">
      <button type="button" class="portal-drill-back" onClick={onBack} aria-label="Back to all sections">
        <Icon name="left" size={14} /><span>Sections</span>
      </button>
      <h1 class="portal-drill-title ell">{title}</h1>
      {children}
    </header>
  );
}
