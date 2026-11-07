import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Kbd } from "@mini/kit";
import { completion, suggest, type Suggestion } from "../core/suggest";
import { displayUrl, fieldText, parseInput, securityOf } from "../core/url";
import type { Tab } from "../core/types";
import { bookmarks, history, settings, tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { SiteTile } from "./common";

export interface OmniApi { focus(): void }

export function Omnibox({ tab, engineBadge, apiRef, onGo, onBeside, onAsk, onSwitch, onSite }: {
  tab: Tab | null; /** Name of the engine when it is not Built-in. */ engineBadge?: string; apiRef?: { current: OmniApi | null };
  onGo(url: string): void; onBeside(url: string): void; onAsk(query: string): void; onSwitch(tabId: string): void; onSite(el: HTMLElement): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState("");
  const [edited, setEdited] = useState(false);
  const [sel, setSel] = useState(0);
  const moved = useRef(false);
  const url = tab?.url ?? "";
  const blank = !url || url === "mini://newtab";

  useEffect(() => { if (apiRef) apiRef.current = { focus: () => { input.current?.focus(); input.current?.select(); } }; return () => { if (apiRef) apiRef.current = null; }; }, []);

  const rows = useMemo<Suggestion[]>(() => {
    if (!focused || !edited || !text.trim()) return [];
    return suggest(text, { tabs: tabs.value.tabs.filter((t) => !t.agent && !t.snoozedUntil && t.private === !!tab?.private), history: tab?.private ? [] : history.value, bookmarks: bookmarks.value.items, engine: settings.value.searchEngine, currentTab: tab?.id });
  }, [focused, edited, text, tabs.value, history.value, bookmarks.value, settings.value.searchEngine]);
  const open = rows.length > 0;
  // The suggestions drop over the page: the shell shows a snapshot of a native page instead of hiding it.
  useOcclusion(open, "omnibox");
  useEffect(() => { setSel(0); moved.current = false; }, [rows.length, text]);

  const sec = securityOf(url);
  const shown = focused ? text : fieldText(url);

  const commit = (r: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean }) => {
    const raw = text.trim();
    input.current?.blur();
    if (mods.meta && raw) { onAsk(raw); return; }
    if (r?.kind === "tab" && r.tabId && r.tabId !== tab?.id) { onSwitch(r.tabId); return; }
    const target = r?.url ?? (() => { const p = parseInput(raw, settings.value.searchEngine); return p.kind === "empty" ? "" : p.url; })();
    if (!target) return;
    if (mods.alt) onBeside(target); else onGo(target);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moved.current = true; setSel((i) => (rows.length ? (i + 1) % rows.length : 0)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moved.current = true; setSel((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0)); }
    else if (e.key === "Tab" && open && !e.shiftKey) {
      const c = completion(text, rows[sel] ?? rows[0]);
      if (c) { e.preventDefault(); setText(c); setEdited(true); }
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Without moving the highlight, the typed text wins: a URL goes there, words search, unless the top hit starts with them.
      let pick: Suggestion | undefined = rows[sel];
      if (!moved.current) {
        const q = text.trim().toLowerCase();
        const top = rows.find((r) => r.top);
        const strong = !!top && top.kind !== "search" && (top.title.toLowerCase().startsWith(q) || displayUrl(top.url).toLowerCase().startsWith(q));
        pick = parseInput(text, settings.value.searchEngine).kind === "url" ? rows.find((r) => r.kind === "url") : strong ? top : rows.find((r) => r.kind === "search");
      }
      commit(pick, { alt: e.altKey, meta: e.metaKey || e.ctrlKey });
    } else if (e.key === "Escape") {
      if (open) { setEdited(false); } else { input.current?.blur(); }
      e.stopPropagation();
    }
  };

  const lockLabel = sec === "secure" ? "Connection is secure. Site information" : sec === "insecure" ? "Connection is not secure. Site information" : "Site information";
  return (
    <div class="omni">
      <div class={`omni-field ${focused ? "focused" : ""} ${tab?.private ? "private" : ""} ${tab?.agent && tab.control !== "person" ? "agent" : ""} ${sec}`}>
        {focused || sec === "none" || blank
          ? <span class="omni-ind" aria-hidden="true"><Icon name={tab?.private && !focused ? "eyeoff" : "search"} size={13} /></span>
          : <button type="button" class={`omni-ind sec-${sec}`} aria-label={lockLabel} title={lockLabel} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onSite(e.currentTarget as HTMLElement)}>
              <Icon name={sec === "secure" ? "lock" : sec === "insecure" ? "warn" : sec === "internal" ? "globe" : "globe"} size={13} />
              {sec === "insecure" && <span class="omni-warn">Not secure</span>}
            </button>}
        <input ref={input} type="text" role="combobox" aria-label="Address and search" aria-expanded={open} aria-controls="omni-list" aria-autocomplete="list"
          aria-activedescendant={open ? `sug-${sel}` : undefined} spellcheck={false} autocomplete="off" autocapitalize="off" title={url || undefined}
          placeholder={tab?.private ? "Private tab: search or type an address" : "Search or type an address"} value={shown}
          class={focused ? "" : "idle"}
          onFocus={(e) => { setFocused(true); setText(blank ? "" : url); setEdited(false); (e.currentTarget as HTMLInputElement).select(); }}
          onBlur={() => { setTimeout(() => { setFocused(false); setEdited(false); }, 120); }}
          onInput={(e) => { setText((e.target as HTMLInputElement).value); setEdited(true); }}
          onKeyDown={onKey} />
        {tab?.private && !focused && <span class="omni-tag">Private</span>}
        {engineBadge && !focused && <span class="omni-eng" title={`Opened in ${engineBadge}`}>{engineBadge}</span>}
      </div>
      {open && (
        <div class="sug" id="omni-list" role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()}>
          {rows.map((r, i) => (
            <div key={r.kind + r.url + i} id={`sug-${i}`} class="sug-row" role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={(e) => commit(r, { alt: e.altKey })}>
              <span style={{ display: "flex", color: "var(--muted)" }}>
                {r.kind === "search" ? <Icon name="search" size={14} /> : r.kind === "history" ? <Icon name="history" size={14} /> : r.kind === "bookmark" ? <Icon name="bookmark" size={14} /> : r.kind === "tab" ? <SiteTile url={r.url} title={r.title} /> : r.top ? <Icon name="star" size={14} /> : <Icon name="globe" size={14} />}
              </span>
              <span class="t"><span style={{ fontWeight: r.top ? 600 : 450 }}>{r.title}</span>{r.sub && r.kind !== "search" && <span class="muted" style={{ marginLeft: 6 }}>{r.kind === "url" ? "" : r.sub}</span>}</span>
              <span class="l">{r.label}</span>
            </div>
          ))}
          <div class="sug-foot"><span><Kbd>⇥</Kbd> complete</span><span><Kbd>↵</Kbd> go</span><span><Kbd>⌥↵</Kbd> open beside</span><span><Kbd>⌘↵</Kbd> ask the agent</span></div>
        </div>
      )}
    </div>
  );
}
