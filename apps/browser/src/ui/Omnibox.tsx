import { TAB_SEARCH_PREFIX } from "@mini/types/toolbar";
import { historyFor } from "../core/identity";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, Icon, Kbd, ListRow, MenuItem, formatShortcut, modPressed } from "@mini/kit";
import { completion, type Suggestion } from "../core/suggest";
import { displayUrl, fieldText, parseInput, securityOf } from "../core/url";
import { addressSuggestions, enterPick, isCurrentTabPick, pasteAndGo, resolveCommit } from "../core/omnibox";
import type { Tab } from "../core/types";
import { bookmarks, history, searchChoice, tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { Popup, SiteTile } from "./common";
import { TaskMarks } from "./AskMarks";
import { CutMark } from "./CutMark";
import { KeptMark } from "./KeptMark";
import { LensRing } from "./EngineLens";
import type { LensView } from "../lens";
import { barChipText, barChipTitle, opensAtChange, rowMayCarry, type BarChange } from "../core/lookAgainBar";
import { barChangeFor, lookUpBarChanges, resetBarChanges, tabChangeFor } from "../lookAgainBar";

export interface OmniApi { focus(): void }

/** Fast typing is searched at most this often (the first key of a burst at once, the last when it settles). */
const SUGGEST_MS = 80;

/** `value`, changing at most once per `ms`: a change after a quiet spell shows at once, a burst after it when it settles. */
function useThrottled<T>(value: T, ms: number): T {
  const s = useRef<{ v: T; at: number; timer?: ReturnType<typeof setTimeout> }>({ v: value, at: 0 }).current;
  const [, wake] = useState(0);
  useEffect(() => () => clearTimeout(s.timer), [s]);
  if (s.v !== value && s.timer === undefined) {
    const wait = s.at + ms - Date.now();
    if (wait <= 0) { s.v = value; s.at = Date.now(); }
    else s.timer = setTimeout(() => { s.timer = undefined; wake((n) => n + 1); }, wait);
  }
  return s.v;
}

interface OmniboxProps {
  tab: Tab | null; /** Name of the engine when it is not Built-in. */ engineBadge?: string; apiRef?: { current: OmniApi | null };
  /** Labs, Engine as a lens: the ring for this tab's engine (only while the switch is on and the tab shows a web page). */ lens?: LensView; onLens?(el: HTMLElement): void;
  /** The parent can recheck its exact live address surface before executing a still-painted choice. */ canCommit?(): boolean;
  /** `atChange`: Labs, Look again: the row wore "2 changes since Tue", so open the page at the change. */
  onGo(url: string, atChange?: boolean): void; onBeside(url: string): void; onAsk(query: string): void; onSwitch(tabId: string, atChange?: boolean): void; onSite(el: HTMLElement): void;
  /** Labs, X-ray: the shield opens its quick view (ui/CutQuick.tsx); without this it opens site information. */ onCuts?(el: HTMLElement): void;
  /** Middle-click on a suggestion: open its page in a new tab behind this one. The popup stays open so several can be opened. */
  onBackground?(url: string): void;
}

export function Omnibox(props: OmniboxProps) {
  return <TabOmnibox {...props} />;
}

function TabOmnibox({ tab, engineBadge, lens, onLens, apiRef, canCommit, onGo, onBeside, onAsk, onSwitch, onSite, onCuts, onBackground }: OmniboxProps) {
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<"initial" | "edited" | "dismissed">("initial");
  const [paintedIndex, renderSelection] = useState(0);
  const selection = useRef(0);
  const setSel = (index: number) => {
    if (selection.current === index) return;
    selection.current = index;
    renderSelection(index);
  };
  const moved = useRef(false);
  const reviewedRow = useRef<Suggestion>();
  const suggestionsDismissed = useRef(false);
  const dismissSuggestions = () => {
    suggestionsDismissed.current = true;
    moved.current = false;
    setDraft("dismissed");
  };
  const committed = useRef(false);
  const touchCaret = useRef(false);
  const composing = useRef(false);
  const [composingText, setComposingText] = useState(false);
  // Paste and go: a one-item menu on the field. While it is up it holds focus, which the field must not read as the person leaving.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState<string>();
  const held = useRef(false); // a menu of this field is up, or focus is about to come back from it
  const menuUp = useRef(false);
  menuUp.current = menu !== null;
  const paste = useRef(0); // the read that counts: a later press, a tab change or unmount makes an earlier answer do nothing
  const tabNow = useRef(tab?.id);
  tabNow.current = tab?.id;
  const resetRef = useRef<() => void>();
  const afterClose = useRef<() => void>(); // what to do once the menu is off the screen and focus has gone back to the field
  const supersedePaste = () => { paste.current++; afterClose.current = undefined; };
  const wasMenu = useRef(false);
  const menuTimer = useRef<ReturnType<typeof setTimeout>>();
  const noteTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => { paste.current++; clearTimeout(menuTimer.current); clearTimeout(noteTimer.current); }, []);
  const say = (words: string) => {
    setNote(words);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(undefined), 6000);
  };
  /** Focus back on the field without it reading as a fresh visit (which would drop the typed draft). */
  const giveBack = () => {
    const el = input.current;
    if (!el || document.activeElement === el) return;
    const was = held.current;
    held.current = true;
    el.focus({ preventScroll: true });
    held.current = was;
  };
  const closeMenu = () => {
    setMenu(null);
    clearTimeout(menuTimer.current);
    // After the menu has gone: a field that lost focus to something else ends as it would have without the menu.
    menuTimer.current = setTimeout(() => {
      if (!held.current) return;
      held.current = false;
      if (!box.current?.contains(document.activeElement)) resetRef.current?.();
    }, 0);
  };
  useLayoutEffect(() => {
    const was = wasMenu.current;
    wasMenu.current = menu !== null;
    if (menu || !was) return;
    const next = afterClose.current;
    afterClose.current = undefined;
    if (next) next(); else if (held.current && (!document.activeElement || document.activeElement === document.body)) giveBack();
  }, [menu]);
  /** Paste and go: the clipboard is read once, on this press, and what it holds goes the way typed text goes on Enter. */
  const run = async () => {
    const id = ++paste.current;
    const from = tabNow.current;
    closeMenu();
    let text: string | undefined;
    try { text = await navigator.clipboard?.readText(); } catch { text = undefined; }
    const current = () => id === paste.current && from === tabNow.current && !!box.current && canCommit?.() !== false;
    if (!current()) return;
    const settle = (f: () => void) => {
      const apply = () => {
        const active = document.activeElement;
        if (current() && (box.current?.contains(active) || (held.current && active === document.body))) f();
      };
      if (menuUp.current) afterClose.current = apply;
      else apply();
    };
    const p = typeof text === "string" ? pasteAndGo(text, searchChoice.value) : undefined;
    if (p?.kind === "go") {
      settle(() => {
        clearTimeout(menuTimer.current);
        held.current = false;
        committed.current = true;
        input.current?.blur();
        resetRef.current?.();
        onGo(p.url);
      });
      return;
    }
    const words = !p ? "Mini could not read the clipboard. Paste into the address field yourself."
      : p.kind === "long" ? "The clipboard has too much text to open or search." : "The clipboard has no text to open.";
    settle(() => { clearTimeout(menuTimer.current); giveBack(); held.current = false; say(words); });
  };
  const url = tab?.url ?? "";
  const blank = !url || url === "mini://newtab";
  const tabId = tab?.id ?? null;
  const prevTabId = useRef(tabId);
  useLayoutEffect(() => {
    if (prevTabId.current === tabId) return;
    prevTabId.current = tabId;
    touchCaret.current = false;
    // Paste and go belongs to the tab it was opened on: a menu, a read in flight and a note about it all end here.
    paste.current++;
    held.current = false;
    afterClose.current = undefined;
    setMenu(null);
    setNote(undefined);
    if (document.activeElement === input.current) input.current?.blur();
    composing.current = false;
    committed.current = false;
    suggestionsDismissed.current = false;
    moved.current = false;
    reviewedRow.current = undefined;
    selection.current = 0;
    renderSelection(0);
    setComposingText(false);
    setFocused(false);
    setText("");
    setDraft("initial");
    setTurned(false);
  }, [tabId]);

  // The lens turned (the engine of the shown tab changed): the ring pulses once, unless motion is reduced (styles.css).
  const lensKey = lens ? `${tab?.id}:${lens.kind}` : "";
  const lastLens = useRef(lensKey);
  const [turned, setTurned] = useState(false);
  useEffect(() => {
    const prev = lastLens.current; lastLens.current = lensKey;
    if (!lens || !prev || prev.split(":")[0] !== lensKey.split(":")[0] || prev === lensKey) return;
    setTurned(true);
    const t = setTimeout(() => setTurned(false), 700);
    return () => clearTimeout(t);
  }, [lensKey]);

  useEffect(() => { if (apiRef) apiRef.current = { focus: () => { input.current?.focus(); input.current?.select(); } }; return () => { if (apiRef) apiRef.current = null; }; }, []);

  // The initial address is selected and editable, but it is not a search for the current page.
  const hist = useMemo(() => focused ? historyFor(history.value, tab) : [], [focused, history.value, !tab, tab?.private, tab?.agent, tab?.profile]);
  const listFor = (q: string): Suggestion[] => {
    if (composingText || !focused || draft === "dismissed") return [];
    return addressSuggestions(q, tab, { tabs: tabs.value.tabs, history: hist, bookmarks: bookmarks.value.items, engine: searchChoice.value });
  };
  const typed = draft === "edited" && !composingText ? text : "";
  const throttled = useThrottled(typed, SUGGEST_MS);
  const query = typed.trim() ? throttled : typed;
  const rows = useMemo(() => listFor(query), [composingText, focused, draft, query, url, tabs.value, hist, bookmarks.value, searchChoice.value]);
  const shownFor = draft === "initial" ? text : query;
  /** The list for what is in the field now: ⇥ and ↵ never act on a list that has not caught up with the last key. */
  const rowsNow = (value: string) => suggestionsDismissed.current ? [] : value === shownFor ? rows : listFor(value);
  const searchingTabs = focused && draft === "edited" && TAB_SEARCH_PREFIX.test(typed);
  const noMatches = searchingTabs && query === typed && !rows.length;
  const open = rows.length > 0;
  const selectedIndex = (list: readonly Suggestion[]) => {
    const picked = reviewedRow.current;
    return moved.current ? list.findIndex(row => picked && row.kind === picked.kind && row.url === picked.url && row.tabId === picked.tabId) : selection.current;
  };
  const sel = moved.current ? selectedIndex(rows) : paintedIndex;
  const reviewRow = (index: number) => {
    if (moved.current && reviewedRow.current === rows[index] && selection.current === index) return;
    reviewedRow.current = rows[index];
    moved.current = true;
    setSel(index);
  };
  // The suggestions drop over the page: the shell shows a snapshot of a native page instead of hiding it.
  useOcclusion(open || noMatches, "omnibox");
  useEffect(() => { setSel(query.trim() ? 0 : -1); moved.current = false; }, [text, query]);
  // Labs, Look again: each page row shown gets one local read of what Mini kept for it (never a request to the site).
  useEffect(() => { if (focused) resetBarChanges(); }, [focused]);
  useEffect(() => { lookUpBarChanges(rows.filter((r) => r.kind !== "tab" && r.kind !== "search" && rowMayCarry(r.kind)).map((r) => r.url), tab); }, [rows, tab?.id, tab?.profile, tab?.private, tab?.agent]);
  const changeOf = (r: Suggestion | undefined): BarChange | undefined => !r || !rowMayCarry(r.kind) ? undefined : r.kind === "tab" ? tabChangeFor(r.tabId, tab) : barChangeFor(r.url, tab);
  // Focus swaps the short display text for the full address. A select() made inside the focus handler runs against the old, shorter
  // value and collapses to the caret once the new one renders, so typing would append to the URL. Select again after that render.
  const selectAfterFocus = useRef(false);
  // A redirect can change the same tab's address after focus, but it has no claim on text the person started typing.
  const initialAddress = blank ? "" : url;
  useLayoutEffect(() => {
    if (!focused || draft !== "initial" || composingText || text === initialAddress) return;
    selectAfterFocus.current = document.activeElement === input.current;
    setText(initialAddress);
  }, [focused, draft, composingText, text, initialAddress]);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const region = box.current;
    if (!region) return;
    const reset = () => {
      touchCaret.current = false;
      supersedePaste();
      clearTimeout(blurTimer.current);
      selectAfterFocus.current = false;
      setFocused(false);
      setNote(undefined);
      dismissSuggestions();
    };
    resetRef.current = reset;
    const dismiss = () => {
      if (held.current) return; // the Paste and go menu has the focus: the field is still in use
      const active = document.activeElement;
      if (active instanceof HTMLElement && region.contains(active)) active.blur();
      reset();
    };
    // Treat the field and its suggestions as one control. Only defer when the next focus target is unknown.
    const leave = (event: FocusEvent) => {
      if (held.current) return;
      const next = event.relatedTarget;
      if (next instanceof Node) {
        if (!region.contains(next)) reset();
      } else {
        clearTimeout(blurTimer.current);
        blurTimer.current = setTimeout(() => {
          if (!held.current && !region.contains(document.activeElement)) reset();
        }, 120);
      }
    };
    const outside = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) dismiss();
    };
    region.addEventListener("focusout", leave);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("blur", dismiss);
      document.removeEventListener("pointerdown", outside, true);
      region.removeEventListener("focusout", leave);
      clearTimeout(blurTimer.current);
    };
  }, []);
  useEffect(() => { if (focused && selectAfterFocus.current) { selectAfterFocus.current = false; input.current?.select(); } }, [focused, text]);

  const sec = securityOf(url);
  const shown = focused ? text : fieldText(url);

  const commit = (value: string, r: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean }) => {
    const el = input.current;
    const active = document.activeElement;
    if (composing.current || !el || committed.current || !(active instanceof HTMLElement) || !box.current?.contains(active) || canCommit?.() === false) return;
    if (!r && TAB_SEARCH_PREFIX.test(value)) return;
    // A tab can close, navigate or change scope before the next paint. Keep the draft for another pick.
    if (r?.kind === "tab" && !isCurrentTabPick(r, tab, tabs.peek().tabs)) return;
    const c = resolveCommit(value, r, mods, searchChoice.value, tab?.id);
    if (!c) return;
    supersedePaste();
    committed.current = true;
    const raw = value.trim();
    active.blur();
    if (canCommit?.() === false) return;
    const at = opensAtChange(changeOf(r), mods);
    if (c.kind === "ask") onAsk(raw);
    else if (c.kind === "switch") { if (at) onSwitch(c.tabId, true); else onSwitch(c.tabId); }
    else if (c.beside) onBeside(c.url); else if (at) onGo(c.url, true); else onGo(c.url);
  };
  // The footer and the rows belong to the same painted query, which may lag behind the last key.
  const commitShown = (row: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean }) => {
    if (!suggestionsDismissed.current && input.current?.value === shownFor) commit(shownFor, row, mods);
  };
  // Middle-click: a page row (address, bookmark, history, search) opens behind the current tab. Ask and tab rows have no page
  // of their own to open, so they do nothing. Never runs commit(): that would close the popup and navigate this tab.
  const openBehind = (e: MouseEvent, r: Suggestion) => {
    if (e.button !== 1 || !onBackground) return;
    e.preventDefault();
    if (r.kind === "ask" || r.kind === "tab" || TAB_SEARCH_PREFIX.test(text.trim())) return;
    const c = resolveCommit(text, r, {}, searchChoice.value, tab?.id);
    if (c?.kind === "open") onBackground(c.url);
  };

  const onKey = (e: KeyboardEvent) => {
    const afterTouch = touchCaret.current;
    if (e.key !== "Control" && e.key !== "Meta") touchCaret.current = false;
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    // With a touch caret, Chromium follows keyboard Select All with a context menu that takes focus from the field.
    // Select directly for that first chord only. Long press, right click and the menu key still open Paste and go.
    if (afterTouch && e.isTrusted && e.key.toLowerCase() === "a" && !e.shiftKey && !e.altKey && e.ctrlKey !== e.metaKey && modPressed(e)
        && input.current?.value && document.activeElement === input.current) {
      e.preventDefault();
      input.current.select();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Only plain arrows navigate visible options; leave text editing and system shortcuts to the field.
      if (!open || suggestionsDismissed.current || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const index = selectedIndex(rows);
      reviewRow(e.key === "ArrowDown" ? (index + 1) % rows.length : (Math.max(0, index) - 1 + rows.length) % rows.length);
    } else if (e.key === "Tab" && open && draft === "edited" && !suggestionsDismissed.current && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = input.current;
      const value = el?.value ?? text;
      const now = rowsNow(value);
      const index = selectedIndex(now);
      if (value === query && moved.current && index < 0) return;
      const c = completion(value, (value === query ? now[index] : undefined) ?? now[0]);
      if (c && el) {
        e.preventDefault();
        supersedePaste();
        el.value = c; // Enter can read this completion before Preact paints again.
        setText(c); setDraft("edited");
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const value = input.current?.value ?? text;
      const liveRows = rowsNow(value);
      const movedThisQuery = moved.current && shownFor === value;
      const index = selectedIndex(liveRows);
      if (movedThisQuery && index < 0) return;
      const pick = enterPick(value, liveRows, index, movedThisQuery, searchChoice.value);
      commit(value, pick, { alt: e.altKey, meta: e.metaKey || e.ctrlKey });
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if ((open || noMatches) && !suggestionsDismissed.current) { dismissSuggestions(); } else { input.current?.blur(); }
    }
  };

  /** What the footer says Enter does: ask Mini on the "Ask Mini" row (BRW-02), open at the change on a row that has one, else go. */
  const enterWord = (r: Suggestion | undefined) => r?.kind === "ask" ? "ask Mini" : changeOf(r) ? "open at the change" : "go";
  const lockLabel = sec === "secure" ? "Connection is secure. Site information" : sec === "insecure" ? "Connection is not secure. Site information" : "Site information";
  return (
    <div ref={box} class="omni" data-mini-region="address-bar" data-mini-region-label="Address bar">
      <div class={`omni-field ${focused ? "focused" : ""} ${tab?.private ? "private" : ""} ${tab?.agent && tab.control !== "person" ? "agent" : ""} ${sec}${lens ? ` lens lens-${lens.kind}` : ""}${turned ? " lens-turn" : ""}`}>
        {focused || sec === "none" || blank
          ? <span class="omni-ind" aria-hidden="true"><Icon name={tab?.private && !focused ? "eyeoff" : "search"} size={13} /></span>
          : <button type="button" class={`omni-ind sec-${sec}`} aria-label={lockLabel} title={lockLabel} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onSite(e.currentTarget as HTMLElement)}>
              <Icon name={sec === "secure" ? "lock" : sec === "insecure" ? "warn" : sec === "internal" ? "globe" : "globe"} size={13} />
              {sec === "insecure" && <span class="omni-warn">Not secure</span>}
            </button>}
        <input ref={input} type="text" role="combobox" aria-label="Address and search" aria-expanded={open} aria-controls="omni-list" aria-autocomplete="list"
          aria-activedescendant={open && sel >= 0 ? `sug-${sel}` : undefined} spellcheck={false} autocomplete="off" autocapitalize="off" title={url || undefined}
          placeholder={tab?.private ? "Private tab: search or type an address" : "Search or type an address"} value={shown}
          class={focused ? "" : "idle"}
          onFocus={(e) => {
            clearTimeout(blurTimer.current);
            if (held.current) return; // focus is coming back from the Paste and go menu
            if (focused && e.relatedTarget instanceof Node && box.current?.contains(e.relatedTarget)) return;
            composing.current = false; setComposingText(false); committed.current = false; suggestionsDismissed.current = false;
            setNote(undefined); selectAfterFocus.current = true; setFocused(true); setText(blank ? "" : url); setDraft("initial");
            e.currentTarget.select();
          }}
          onPointerUp={(e) => {
            touchCaret.current = e.isTrusted && e.isPrimary && e.pointerType === "touch" && e.button === 0
              && !composing.current && e.currentTarget === input.current && document.activeElement === e.currentTarget;
          }}
          onPointerCancel={() => { touchCaret.current = false; }}
          onBlur={() => { touchCaret.current = false; }}
          onInput={(e) => {
            touchCaret.current = false;
            // An edit before the focus effect runs owns the caret. Reselecting it would lose the first character.
            selectAfterFocus.current = false;
            supersedePaste(); suggestionsDismissed.current = false; setText(e.currentTarget.value); setDraft("edited");
          }}
          onCompositionStart={() => { touchCaret.current = false; supersedePaste(); composing.current = true; setComposingText(true); }}
          onCompositionEnd={(e) => {
            touchCaret.current = false;
            supersedePaste();
            composing.current = false;
            setComposingText(false);
            if (document.activeElement !== e.currentTarget) return;
            suggestionsDismissed.current = false;
            setText(e.currentTarget.value);
            setDraft("edited");
          }}
          onKeyDown={onKey}
          onContextMenu={(e) => {
            if (!focused || composing.current) return; // an unfocused field keeps the native menu
            e.preventDefault();
            const at = e.clientX === 0 && e.clientY === 0 ? e.currentTarget.getBoundingClientRect() : undefined;
            held.current = true;
            clearTimeout(menuTimer.current);
            setMenu(at ? { x: at.left, y: at.bottom } : { x: e.clientX, y: e.clientY });
          }} />
        {tab?.private && !focused && <Chip tone="private" size="sm" class="omni-tag">Private</Chip>}
        {/* Labs, Ask from where it asked: what this tab's task allows, as a mark that opens site information. */}
        {tab && !focused && <TaskMarks tabId={tab.id} tab={tab} onOpen={onSite} />}
        {/* Labs, X-ray: how many sites are cut on this page's site, as a mark that opens site information. */}
        {tab && !focused && <CutMark tab={tab} onOpen={onCuts ?? onSite} />}
        {/* Labs, X-ray: the outlines are kept on in this tab, as a mark that opens site information. */}
        {tab && !focused && <KeptMark tab={tab} onOpen={onSite} />}
        {lens && !focused && onLens ? <LensRing view={lens} onOpen={onLens} />
          : engineBadge && !focused && <span class="omni-eng" title={`Opened in ${engineBadge}`}>{engineBadge}</span>}
      </div>
      {noMatches && <div role="status" class="sug muted">No matching tabs</div>}
      {note && !noMatches && <div role="status" class="sug muted">{note}</div>}
      {menu && <Popup x={menu.x} y={menu.y} width={200} label="Address field menu" onClose={closeMenu}><MenuItem onClick={() => void run()}>Paste and go</MenuItem></Popup>}
      {open && (
        <fieldset class="sug" aria-label="Address suggestions and shortcuts" onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => {
          if (e.key !== "Escape" || e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) { input.current?.focus(); dismissSuggestions(); }
        }}>
          <div id="omni-list" role="listbox" aria-label="Suggestions">
            {rows.map((r, i) => { const ch = changeOf(r); const t = Date.now(); return (
              <ListRow key={r.kind + r.url + i} id={`sug-${i}`} role="option" size="sm" selected={i === sel} onAuxClick={(e) => openBehind(e, r)} onMouseMove={() => { if (searchingTabs || moved.current) reviewRow(i); else setSel(i); }} onClick={(e) => commitShown(r, { alt: e.altKey })}
                lead={r.kind === "ask" ? <Icon name="agent" size={14} /> : r.kind === "search" ? <Icon name="search" size={14} /> : r.kind === "history" ? <Icon name="history" size={14} /> : r.kind === "bookmark" ? <Icon name="bookmark" size={14} /> : r.kind === "tab" ? <SiteTile url={r.url} title={r.title} /> : r.top ? <Icon name="star" size={14} /> : <Icon name="globe" size={14} />}
                title={<><span style={{ fontWeight: r.top ? 600 : 450 }}>{r.title}</span>{r.sub && r.kind !== "search" && <span class="muted" style={{ marginLeft: "var(--sp-15)" }}>{r.kind === "url" ? "" : r.sub}</span>}</>}
                meta={r.label}
                trail={ch && <Chip class="omni-changes" size="sm" icon="eye" title={barChipTitle(ch, t)}>{barChipText(ch, t)}</Chip>} />
            ); })}
          </div>
          {searchingTabs ? <div class="sug-foot"><span>↑ ↓ select</span><span>↵ switch tab</span></div> : (() => {
            // Questions already have an Ask Mini option. Keep ordinary searches first and offer the same draft by pointer.
            const word = enterWord(enterPick(text, rows, sel, moved.current && shownFor === text, searchChoice.value));
            const enter = formatShortcut("Enter");
            const ask = formatShortcut("Mod+Enter");
            const all = [query.trim() && `${formatShortcut("Tab")} complete`, `${enter} ${word}`, `${formatShortcut("Alt+Enter")} open beside`, `${ask} ask the agent`].filter(Boolean).join(" · ");
            const offerAsk = rows[0]?.kind !== "ask" && parseInput(query, searchChoice.value).kind === "search";
            return <div class="sug-foot" title={all}>
              <span><Kbd>{enter}</Kbd> {word}</span>
              {offerAsk
                ? <Button size="sm" icon="agent" label="Ask Mini" title="Open as an unsent draft in Agent" onClick={() => commitShown(undefined, { meta: true })}>Ask Mini <Kbd>{ask}</Kbd></Button>
                : <span><Kbd>{ask}</Kbd> ask the agent</span>}
            </div>;
          })()}
        </fieldset>
      )}
    </div>
  );
}
