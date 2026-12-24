// The list under "Keyboard shortcuts" in an app: groups of keys with a field that finds one by what it does, also in other words
// ("rerun", "git diff"). Rows whose switch in Labs is off wait behind one line, and show when the words find them. Import it as
// "@mini/kit/src/keyList" from the app's own lazy dialog (it is not in index.ts).
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { Button, Field, Kbd } from "./components";
import "./keyList.css";

export interface KeyListRow {
  does: string;
  /** The keys as this computer writes them. */
  keys: readonly string[];
  /** Other words people have for it. */
  words?: string;
  /** The switch in Labs it comes with, by name, while that is off. */
  off?: string;
}
export type KeyListGroup = readonly [name: string, rows: readonly KeyListRow[]];

const parts = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether a row is what was typed: every word starts one of its own, or a key as it is written. */
export function findsKey(row: KeyListRow, query: string): boolean {
  const q = query.trim().toLowerCase(), has = parts(`${row.does} ${row.words ?? ""} ${row.off ?? ""}`);
  return row.keys.some((k) => k.toLowerCase() === q) || parts(q).every((w) => has.some((h) => h.startsWith(w)));
}

export function KeyList({ groups, onLabs }: { groups: readonly KeyListGroup[]; /** Opens Settings where the switches are. */ onLabs?: () => void }) {
  const [q, setQ] = useState(""), [all, setAll] = useState(false);
  const query = q.trim(), off = groups.flatMap(([, rows]) => rows).filter((r) => r.off).length;
  const shown = groups.map(([name, rows]) => [name, rows.filter((r) => (query ? findsKey(r, query) : all || !r.off))] as const).filter(([, rows]) => rows.length);
  return (
    <div class="mini-keys">
      <Field ariaLabel="Find a shortcut" placeholder="Find a shortcut" icon="search" value={q} onInput={setQ} />
      {shown.map(([name, rows]) => <Fragment key={name}>
        <h3>{name}</h3>
        <dl>{rows.map((r) => <Fragment key={r.does}>
          <dt data-off={!!r.off || undefined}>{r.does}{r.off && <span>Off. Turn on “{r.off}” in Labs</span>}</dt>
          <dd>{r.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dd>
        </Fragment>)}</dl>
      </Fragment>)}
      {!shown.length && <p class="mini-keys-none" role="status">No shortcut matches “{query}”.</p>}
      {off > 0 && <p class="mini-keys-more">
        {!query && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Hide what is off" : `Show ${off} more that are off`}</Button>}
        {onLabs && <Button size="sm" kind="ghost" onClick={onLabs}>See coding extras</Button>}
      </p>}
    </div>
  );
}
