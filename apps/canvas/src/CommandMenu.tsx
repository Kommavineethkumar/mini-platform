// The command menu: a dialog with a search field over a list of commands (commands.ts). Type to narrow, Up and Down
// to move, Enter to run, Escape to close. Focus stays in the field the whole time (the combobox pattern: the list's
// current row is named by `aria-activedescendant`), the dialog traps Tab and hands focus back when it closes.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Dialog, Kbd, formatShortcut } from "@mini/kit";
import { menuRows, type Command, type MenuRow } from "./commands";

export interface CommandMenuProps<C> {
  /** The commands that apply now (`registry.available(ctx)`). */
  commands: readonly Command<C>[];
  /** Ids of the commands used last, newest first. */
  recents: readonly string[];
  /** The person chose this one. The owner closes the menu and runs it. */
  onRun: (command: Command<C>) => void;
  onClose: () => void;
}

/** The hint as people read it here ("⌘Z", "Ctrl+Z"); a hint the platform cannot spell is shown as written. */
export function hintText(shortcut: string): string {
  try { return formatShortcut(shortcut) || shortcut; } catch { return shortcut; }
}

export function CommandMenu<C>({ commands, recents, onRun, onClose }: CommandMenuProps<C>) {
  const [search, setSearch] = useState({ text: "" });
  const latestSearch = useRef(search);
  const query = search.text;
  const [activeId, setActiveId] = useState<string | null>(null);
  const filter = (text: string) => {
    const next = { text };
    latestSearch.current = next;
    setSearch(next);
    setActiveId(null);
  };
  const rows: MenuRow<C>[] = useMemo(() => menuRows(commands, query, recents), [commands, query, recents]);
  const list = useRef<HTMLDivElement>(null);
  // A live board update can remove a highlighted command. Leave nothing active rather than running another command.
  const current = activeId === null ? (rows.length ? 0 : -1) : rows.findIndex(({ command }) => command.id === activeId);
  const select = (i: number) => { if (latestSearch.current === search) setActiveId(rows[i]?.command.id ?? null); };
  const rowId = (i: number) => `canvas-cmd-${i}`;

  // The current row stays in view as the arrows move it.
  useLayoutEffect(() => {
    if (current < 0) return;
    const el = list.current?.querySelector<HTMLElement>(`#${rowId(current)}`);
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [current, rows.length]);

  const run = (i: number) => {
    // The visible rows can still belong to the previous search when the next input arrives.
    if (latestSearch.current !== search) return;
    const row = rows[i];
    if (row) onRun(row.command);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const n = rows.length;
    if (e.key === "ArrowDown") { e.preventDefault(); if (n) select((current + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (n) select(current < 0 ? n - 1 : (current - 1 + n) % n); }
    else if (e.key === "Home" && n) { e.preventDefault(); select(0); }
    else if (e.key === "End" && n) { e.preventDefault(); select(n - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) run(current); }
  };
  const firstOther = rows.findIndex((r) => !r.recent);
  const grouped = !query.trim() && rows.some((r) => r.recent);

  return (
    <Dialog label="Command menu" width={520} onClose={onClose} class="canvas-cmd">
      {/* No autofocus attribute: the kit's Dialog already focuses the field, and browsers refuse the attribute inside
          the app's sandboxed frame with a console error each time the menu opens. */}
      <input
        class="canvas-cmd-input" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false}
        aria-label="Search commands" aria-expanded="true" aria-controls="canvas-cmd-list" aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? rowId(current) : undefined}
        placeholder="Search commands" value={query}
        onInput={(e) => filter(e.currentTarget.value)} onKeyDown={onKey} />
      <div ref={list} id="canvas-cmd-list" class="canvas-cmd-list" role="listbox" aria-label="Commands">
        {rows.map((row, i) => (
          <div
            key={row.command.id} id={rowId(i)} role="option" tabIndex={-1} aria-selected={i === current ? "true" : "false"}
            class="canvas-cmd-row" data-first-other={grouped && i === firstOther ? "" : undefined}
            // The field keeps focus: a press on a row must not take it. Should a row be focused all the same, Enter and Space run it.
            onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== current) select(i); }} onClick={() => run(i)}
            onKeyDown={(e) => {
              if (e.isComposing || e.keyCode === 229 || (e.key !== "Enter" && e.key !== " ")) return;
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) run(i);
            }}>
            <span class="canvas-cmd-label">{row.command.label}</span>
            {row.recent && <span class="canvas-cmd-recent">Recent</span>}
            {row.command.shortcut && <Kbd>{hintText(row.command.shortcut)}</Kbd>}
          </div>
        ))}
      </div>
      {!rows.length && <p class="canvas-cmd-none">No command matches "{query.trim()}". Try another word.</p>}
      <div class="sr-only" role="status" aria-live="polite">{rows.length === 1 ? "1 command" : `${rows.length} commands`}</div>
    </Dialog>
  );
}
