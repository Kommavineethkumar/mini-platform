// The Keyboard shortcuts sheet: every binding in the key table that has a key, grouped, each key as the platform writes it,
// with a "Find a shortcut" field on top that narrows the rows (APP-READER-12). Nothing here is written by hand, so the
// sheet, the key handler and the tooltips cannot disagree.
import { Field, Kbd, Sheet, type PlatformKind } from "@mini/kit";
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { BLACK_SCREEN, COMMENT_KEYS, CUT_OUT, findBindings, shownKeys, spokenKeys, VIEW_NAME, type KeyGroup } from "./keys";

// The order the groups are shown in. A new group fails the type check until it is placed here.
const GROUPS: Record<KeyGroup, true> = { Navigate: true, View: true, Find: true, Tools: true };

export function Shortcuts({ onClose, platform, black = false, cut = false, comments = false }: { onClose: () => void; platform?: PlatformKind; /** Labs: B blacks the screen while presenting. */ black?: boolean; /** Labs: X cuts out a figure. */ cut?: boolean; /** Labs: a review with open comments to step through. */ comments?: boolean }) {
  const [q, setQ] = useState("");
  const found = findBindings(q, platform, [...(black ? [BLACK_SCREEN] : []), ...(cut ? [CUT_OUT] : []), ...(comments ? COMMENT_KEYS : [])]);
  const sections = (Object.keys(GROUPS) as KeyGroup[])
    .map((group) => ({ group, rows: found.filter((b) => b.group === group) }))
    .filter((s) => s.rows.length > 0);
  const asked = q.trim();
  // One live line: what the field found, said aloud; shown only when it found nothing.
  const status = !asked ? "" : found.length ? `${found.length} ${found.length === 1 ? "shortcut" : "shortcuts"}` : `No shortcut matches “${asked}”.`;
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      <div class="shortcuts-find">
        <Field ariaLabel="Find a shortcut" placeholder="Find a shortcut" icon="search" value={q} onInput={setQ} />
      </div>
      <p class={asked && !found.length ? "shortcuts-none" : "sr-only"} role="status">{status}</p>
      {sections.map(({ group, rows }) => (
        <section key={group} class="shortcuts">
          <h2 class="cap">{group}</h2>
          <dl>
            {rows.map((b) => {
              // A drawn key ("⇧R", "→") reads badly aloud: hide it and say the key in words beside it.
              const said = spokenKeys(b.id, platform);
              return (
                <div key={b.id}>
                  <dt>{b.label}{b.view && <> <span class="shortcut-note">{VIEW_NAME[b.view]}</span></>}</dt>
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
