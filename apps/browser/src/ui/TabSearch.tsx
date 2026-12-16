// Search tabs (everyday basics, round two): type a few letters of a tab's title, name or address and switch to it. The rules are
// in core/tabSearch.ts. It lists the tabs Mod+1…9 would reach (tabActions.ts `switchableTabs`): the person's own open tabs, private
// ones only from a private tab. What is typed stays in this dialog and is gone when it closes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Dialog, ListRow, Pill } from "@mini/kit";
import { moreLine, searchTabs } from "../core/tabSearch";
import { tabs } from "../state";
import { switchableTabs, useOcclusion } from "../tabActions";
import { SiteTile } from "./common";

export function TabSearch({ onPick, onClose }: { onPick(id: string): void; onClose(): void }) {
  useOcclusion(true, "tab-search");
  const [text, setText] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { input.current?.focus(); }, []);
  // Reading the signal keeps the list in step with tabs that open, close or change while the dialog is up.
  const state = tabs.value;
  const found = searchTabs(switchableTabs(), text, state.activeId);
  const at = Math.min(sel, Math.max(0, found.rows.length - 1));
  const more = moreLine(found.more);
  const move = (to: number) => {
    const n = found.rows.length;
    if (!n) return;
    const next = (to + n) % n;
    setSel(next);
    list.current?.querySelector<HTMLElement>(`#tab-search-${next}`)?.scrollIntoView?.({ block: "nearest" });
  };
  const pick = (i: number) => { const row = found.rows[i]; if (row) onPick(row.id); };
  return (
    <Dialog title="Search tabs" width={520} onClose={onClose}>
      <input ref={input} class="inp" type="text" role="combobox" aria-expanded="true" aria-controls="tab-search-list" aria-autocomplete="list"
        aria-activedescendant={found.rows.length ? `tab-search-${at}` : undefined} aria-label="Search open tabs by title or address"
        placeholder="Title or address" spellcheck={false} value={text}
        onInput={(e) => { setText(e.currentTarget.value); setSel(0); }}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown") { e.preventDefault(); move(at + 1); }
          else if (e.key === "ArrowUp") { e.preventDefault(); move(at - 1); }
          else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(at); }
        }} />
      <div ref={list} id="tab-search-list" class="tab-search-list" role="listbox" aria-label="Open tabs">
        {found.rows.map((r, i) => (
          <ListRow key={r.id} id={`tab-search-${i}`} role="option" size="sm" selected={i === at} onMouseMove={() => { if (i !== at) setSel(i); }} onClick={() => pick(i)}
            lead={<SiteTile url={r.url} title={r.title} />} title={r.title} meta={r.sub}
            trail={r.current ? <Pill>This tab</Pill> : undefined} />
        ))}
      </div>
      <div class="tab-search-note muted" role="status">
        {found.rows.length === 0 ? (text.trim() ? "No open tab matches. Try fewer letters." : "No tabs to switch to.") : more}
      </div>
    </Dialog>
  );
}
