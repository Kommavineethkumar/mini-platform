// The Keyboard shortcuts sheet: every binding in the key table that has a key, grouped, each key as the platform writes it.
// Nothing here is written by hand, so the sheet, the key handler and the tooltips cannot disagree.
import { Kbd, Sheet, type PlatformKind } from "@mini/kit";
import { Fragment } from "preact";
import { BINDINGS, shownKeys, spokenKeys, type KeyBinding, type KeyGroup } from "./keys";

// The order the groups are shown in. A new group fails the type check until it is placed here.
const GROUPS: Record<KeyGroup, true> = { Navigate: true, View: true, Find: true, Tools: true };
// The view a view-only binding works in, said after its label.
const ONLY_IN: Record<NonNullable<KeyBinding["view"]>, string> = { page: "Page view", reflow: "Reading view" };

export function Shortcuts({ onClose, platform }: { onClose: () => void; platform?: PlatformKind }) {
  const sections = (Object.keys(GROUPS) as KeyGroup[])
    .map((group) => ({ group, rows: BINDINGS.filter((b) => b.group === group && b.keys.length > 0) }))
    .filter((s) => s.rows.length > 0);
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      {sections.map(({ group, rows }) => (
        <section key={group} class="shortcuts">
          <h2 class="cap">{group}</h2>
          <dl>
            {rows.map((b) => {
              // A drawn key ("⇧R", "→") reads badly aloud: hide it and say the key in words beside it.
              const said = spokenKeys(b.id, platform);
              return (
                <div key={b.id}>
                  <dt>{b.label}{b.view && <> <span class="shortcut-note">{ONLY_IN[b.view]}</span></>}</dt>
                  <dd>{shownKeys(b.id, platform).map((k, i) => (
                    <Fragment key={k}><span aria-hidden="true"><Kbd>{k}</Kbd></span><span class="sr-only">{said[i]}</span></Fragment>
                  ))}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </Sheet>
  );
}
