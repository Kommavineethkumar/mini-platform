// Find in all tabs: one word or phrase, every loaded tab that has it. A row holds the tab's title, its site, how many matches, and a
// short passage with the word marked; more passages of the same tab follow under it. Pressing one goes to that tab with the find bar
// open on the word, at that match (Main). The field keeps the keyboard: arrows choose, Enter goes, Escape closes. Opened from the find
// bar, the Browser menus, the command bar and ⌥⌘F (Ctrl+Alt+F). The pages' text lives only while this is open (findInTabs.ts).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Dialog, Icon } from "@mini/kit";
import { cleanQuery, countWords, findInName, findInText, resultLine, skippedLines, worthSearching, type Found, type NameHit, type Passage } from "../core/findInTabs";
import { openTabSearch, type TabAnswer } from "../findInTabs";
import { displayHost, displayUrl } from "../core/url";
import type { Tab } from "../core/types";
import { quietToast } from "../live";
import { tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { SiteTile, titleOf } from "./common";
import "./FindInTabs.css";

/** Where a press goes: the tab, the words as searched, and which match of the page (0 = the page was not read, so its first one once it has loaded). */
export interface TabHit { tabId: string; text: string; nth: number }

interface Row { id: string; tab: Tab; nth: number; first: boolean }

/** Wait for a pause in typing before the list is worked out again. */
const TYPE_MS = 120;

export function FindInTabs({ text, onGo, onClose }: { text: string; onGo: (hit: TabHit) => void; onClose: () => void }) {
  useOcclusion(true, "find in tabs");
  const [search] = useState(openTabSearch);
  const answers = search.answers.value, currentIds = search.current.value;
  const [typed, setTyped] = useState(text);
  const [query, setQuery] = useState(() => cleanQuery(text));
  const [picked, setPicked] = useState<string | null>(null);
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const live = worthSearching(query);

  useEffect(() => { search.observe(); return () => { clearTimeout(timer.current); search.stop(); }; }, [search]);
  // Pages are read only once there is a word to look for.
  useEffect(() => { if (live) search.start(); }, [live, search]);

  const settle = (value: string) => { clearTimeout(timer.current); setQuery(cleanQuery(value)); };
  const type = (value: string) => {
    setTyped(value);
    clearTimeout(timer.current);
    if (!composing.current) timer.current = setTimeout(() => { settle(value); setPicked(null); }, TYPE_MS);
  };

  // One page's matches are worked out once for a word, however many other tabs answer after it.
  const worked = useRef<{ query: string; by: Map<TabAnswer, Found> }>({ query: "", by: new Map() });
  const hits = useMemo(() => {
    if (worked.current.query !== query) worked.current = { query, by: new Map() };
    const by = worked.current.by, out: { tab: Tab; found: Found }[] = [];
    const retained = new Set(answers.values());
    for (const page of by.keys()) if (!retained.has(page)) by.delete(page);
    if (!live) return out;
    for (const tab of search.plan.read) {
      if (!currentIds.has(tab.id)) continue;
      const page = answers.get(tab.id);
      if (!page || typeof page === "string") continue;
      const found = by.get(page) ?? findInText(page, query);
      by.set(page, found);
      if (found.count) out.push({ tab, found });
    }
    return out;
  }, [answers, query, live, search, currentIds]);

  const names = useMemo(() => (live ? search.plan.asleep.flatMap((tab) => {
    if (!currentIds.has(tab.id)) return [];
    const hit = findInName(titleOf(tab), displayUrl(tab.url), query);
    return hit ? [{ tab, hit }] : [];
  }) : []), [query, live, search, currentIds]);

  const idOf = (tab: Tab, nth: number) => `fit-${tab.id}-${nth}`;
  const rows: Row[] = [
    ...hits.flatMap(({ tab, found }) => found.passages.map((p, i) => ({ id: idOf(tab, p.nth), tab, nth: p.nth, first: i === 0 }))),
    ...names.map(({ tab }) => ({ id: idOf(tab, 0), tab, nth: 0, first: true })),
  ];
  const at = Math.max(0, rows.findIndex((r) => r.id === picked));
  const current = rows[at];
  useEffect(() => {
    if (picked) document.getElementById(picked)?.scrollIntoView?.({ block: "nearest" });
  }, [picked]);

  const go = (r: Row | undefined) => {
    if (!r) return;
    if (search.canGo(r.tab.id)) onGo({ tabId: r.tab.id, text: query, nth: r.nth });
    else if (!tabs.peek().tabs.some((t) => t.id === r.tab.id)) quietToast("That tab was closed.");
  };
  const step = (to: number) => { const r = rows[(to + rows.length) % rows.length]; if (r) setPicked(r.id); };
  /** The first row of the next or previous tab. */
  const stepTab = (by: 1 | -1) => {
    const starts = rows.flatMap((r, i) => (r.first ? [i] : []));
    const to = by > 0 ? starts.find((i) => i > at) : starts.reverse().find((i) => i < at);
    if (to !== undefined) step(to);
  };
  const onKeyDown = (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;
      // Enter before the pause is over: search for what is in the field now, and leave the choice to the next Enter.
      if (cleanQuery(e.currentTarget.value) !== query) { settle(e.currentTarget.value); setPicked(null); } else go(current);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      // The first row is already the chosen one, so the first press moves on from it.
      if (rows.length) step(at + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      stepTab(e.key === "PageDown" ? 1 : -1);
    }
  };

  const asked = search.plan.read.length, values = [...answers.values()];
  const none = values.filter((a) => a === "none").length, preview = values.filter((a) => a === "preview").length;
  const done = live && values.length >= asked;
  // Tabs that gave nothing were not searched: the line counts the ones that were.
  const line = resultLine({ query, asked: asked - none - preview, answered: values.length - none - preview, hits: hits.length, names: names.length });
  const skipped = done || !asked ? skippedLines({ ...search.plan, asleep: search.plan.asleep.filter((tab) => currentIds.has(tab.id)) }, none, preview) : [];
  const activeId = tabs.peek().activeId;

  const option = (id: string, label: string, body: ComponentChildren) => (
    <button type="button" key={id} id={id} role="option" tabIndex={-1} class="fit-row" aria-selected={id === current?.id} aria-label={label}
      onPointerDown={(e) => e.preventDefault()} onClick={() => go(rows.find((r) => r.id === id))}>{body}</button>
  );

  return (
    <Dialog title="Find in all tabs" width={640} onClose={onClose} class="fit">
      <div class="fit-field">
        <Icon name="search" size={14} />
        <input type="text" role="combobox" class="fit-inp" aria-label="Find in all tabs" placeholder="A word or phrase" value={typed}
          aria-expanded={rows.length > 0} aria-controls="fit-list" aria-autocomplete="list" aria-activedescendant={current?.id} aria-describedby="fit-about"
          autocomplete="off" autocapitalize="off" spellcheck={false}
          onFocus={(e) => e.currentTarget.select()}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => { composing.current = false; type(e.currentTarget.value); }}
          onInput={(e) => type(e.currentTarget.value)}
          onKeyDown={onKeyDown} />
      </div>
      <p class="fit-line" role="status">{line}</p>
      <div class="fit-list" id="fit-list" role="listbox" aria-label="Matches">
        {hits.map(({ tab, found }) => {
          const title = titleOf(tab), host = displayHost(tab.url);
          const where = [tab.id === activeId ? "This tab" : "", host && host !== title ? host : "", countWords(found)].filter(Boolean).join(" · ");
          return (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset may not hold the options of a list.
            <div key={tab.id} class="fit-tab" role="group" aria-label={title}>
              {found.passages.map((p, i) => option(idOf(tab, p.nth), `${title}, ${where}. ${p.text}`, <>
                  {i === 0 && <span class="fit-head">
                    <SiteTile url={tab.url} title={tab.title} size={16} />
                    <span class="fit-title">{title}</span>
                    <span class="fit-meta num">{where}</span>
                  </span>}
                  <span class="fit-text">{p.cutStart ? "…" : ""}<Marked text={p.text} marks={p.marks} />{p.cutEnd ? "…" : ""}</span>
              </>))}
            </div>
          );
        })}
        {names.map(({ tab, hit }) => <NameRow key={tab.id} tab={tab} hit={hit} option={(label, body) => option(idOf(tab, 0), label, body)} />)}
      </div>
      {skipped.length > 0 && <div class="fit-skipped">{skipped.map((s) => <p key={s}>{s}</p>)}</div>}
      <p class="fit-about" id="fit-about">Searches the pages on this device. Nothing is saved.</p>
    </Dialog>
  );
}

/** A tab that was not read: its title and address, with the words marked where they are. */
function NameRow({ tab, hit, option }: { tab: Tab; hit: NameHit; option: (label: string, body: ComponentChildren) => ComponentChildren }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset may not hold the options of a list.
    <div class="fit-tab" role="group" aria-label={hit.title}>
      {option(`${hit.title}, not loaded. ${hit.address}`, <>
        <span class="fit-head">
          <SiteTile url={tab.url} title={tab.title} size={16} />
          <span class="fit-title"><Marked text={hit.title} marks={hit.titleMarks} /></span>
          <span class="fit-meta">Not loaded</span>
        </span>
        <span class="fit-text"><Marked text={hit.address} marks={hit.addressMarks} /></span>
      </>)}
    </div>
  );
}

function Marked({ text, marks }: { text: string; marks: Passage["marks"] }) {
  const out: ComponentChildren[] = [];
  let from = 0;
  for (const [a, b] of marks) {
    out.push(text.slice(from, a), <mark class="found">{text.slice(a, b)}</mark>);
    from = b;
  }
  return <>{out}{text.slice(from)}</>;
}
