import { TAB_SEARCH_PREFIX } from "@mini/types/toolbar";
import { historyFor } from "../core/identity";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chip, Icon, Kbd, ListRow, MenuItem, formatShortcut } from "@mini/kit";
import { siteForTab, siteSuggestions, siteTarget, type SiteScope, type SiteSearch } from "../core/siteSearch";
import { completion, type Suggestion } from "../core/suggest";
import { fieldText, isWebUrl, securityOf } from "../core/url";
import { PRIVATE_JOB } from "../core/jobs";
import { addressSuggestions, enterPick, isCurrentTabPick, pasteAndGo, resolveCommit } from "../core/omnibox";
import type { Tab } from "../core/types";
import { bookmarks, history, searchChoice, tabs } from "../state";
import { pageLinksBeside } from "../pageLinks";
import { useOcclusion } from "../tabActions";
import { teamFound } from "../teamFound";
import { teamLinks } from "../teamPages";
import { PAGE_NOT_OPEN, PAGE_OPENING, usePageNotOpen, usePageOpening } from "../pageNotOpen";
import { Popup, SiteTile } from "./common";
import { TaskMarks } from "./AskMarks";
import { CutMark } from "./CutMark";
import { KeptMark } from "./KeptMark";
import { NoticeMark } from "./NoticeMark";
import { HiddenMark } from "./HiddenMark";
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
  tab: Tab | null; /** Name of the engine when it is not the one new tabs open in: said in the field's tooltip, never drawn. */ engineBadge?: string; apiRef?: { current: OmniApi | null };
  /** The parent can recheck its exact live address surface before executing a still-painted choice. */ canCommit?(): boolean;
  /** `atChange`: Labs, Look again: the row wore "2 changes since Tue", so open the page at the change. */
  onGo(url: string, atChange?: boolean): void; onBeside(url: string): void; onAsk(query: string): void; /** Mini does it in the background (../jobs.ts). Without it the list offers none, and the keys say why where they can. */ onJob?(query: string): void; onSwitch(tabId: string, atChange?: boolean): void; onSite(el: HTMLElement): void;
  /** Labs, X-ray: the shield opens its quick view (ui/CutQuick.tsx); without this it opens site information. */ onCuts?(el: HTMLElement): void;
  /** Labs, Hide parts of a site: its mark opens the list (ui/HiddenParts.tsx). */ onHidden?(el: HTMLElement): void;
  /** Middle-click on a suggestion: open its page in a new tab behind this one. The popup stays open so several can be opened. */
  onBackground?(url: string): void;
  /** Copy the page's address (the same as Copy link in the tab menu). With it, the field's menu offers "Copy link" while the field shows the page's own address. */
  onCopyLink?(): void;
  /** Sites this tab can search from the field (siteSearches.ts): a site's word and Tab, or its row, starts it. Asked only while the field is in use. */
  sitesNow?(): readonly SiteSearch[];
}

export function Omnibox(props: OmniboxProps) {
  return <TabOmnibox {...props} />;
}

function TabOmnibox({ tab, engineBadge, apiRef, canCommit, onGo, onBeside, onAsk, onJob, onSwitch, onSite, onCuts, onHidden, onBackground, onCopyLink, sitesNow }: OmniboxProps) {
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
  const composing = useRef(false);
  const [composingText, setComposingText] = useState(false);
  // Paste and go: a one-item menu on the field. While it is up it holds focus, which the field must not read as the person leaving.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState<string>();
  // The site being searched, and what was typed before it was chosen (Backspace at the start brings that back). The ref is what the next
  // key reads, before Preact paints. A site that was turned off or removed meanwhile is searched no more.
  const [scopeId, paintScope] = useState<string>();
  const scopeNow = useRef<{ id: string; before: string }>();
  const sites = focused ? sitesNow?.() : undefined;
  const siteOf = (id: string | undefined) => id === undefined ? undefined : sites?.find((s) => s.id === id && !s.off);
  const site = siteOf(scopeId);
  const setScope = (next: { id: string; before: string } | undefined) => { scopeNow.current = next; paintScope(next?.id); };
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
    const p = typeof text === "string" ? pasteAndGo(text, searchChoice.value, tab?.agent ? undefined : teamLinks.peek()) : undefined;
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
    setScope(undefined);
    setText("");
    setDraft("initial");
  }, [tabId]);

  useEffect(() => { if (apiRef) apiRef.current = { focus: () => { input.current?.focus(); input.current?.select(); } }; return () => { if (apiRef) apiRef.current = null; }; }, []);

  // The initial address is selected and editable, but it is not a search for the current page.
  const hist = useMemo(() => focused ? historyFor(history.value, tab) : [], [focused, history.value, !tab, tab?.private, tab?.agent, tab?.profile]);
  // Labs, What links to this page: words from a note's title find the page it links to.
  const linked = focused ? pageLinksBeside(tab) : null;
  const listFor = (q: string): Suggestion[] => {
    if (composingText || !focused || draft === "dismissed") return [];
    if (site) return siteSuggestions(q, site, hist);
    return addressSuggestions(q, tab, { tabs: tabs.value.tabs, history: hist, bookmarks: bookmarks.value.items, engine: searchChoice.value, team: teamFound.value, sites, links: teamLinks.value, linked, jobs: !!onJob });
  };
  const typed = draft === "edited" && !composingText ? text : "";
  const throttled = useThrottled(typed, SUGGEST_MS);
  const query = typed.trim() ? throttled : typed;
  const rows = useMemo(() => listFor(query), [composingText, focused, draft, query, url, tabs.value, hist, bookmarks.value, searchChoice.value, teamFound.value, teamLinks.value, sites, site, linked, !onJob]);
  const shownFor = draft === "initial" ? text : query;
  /** The list for what is in the field now: ⇥ and ↵ never act on a list that has not caught up with the last key. */
  const rowsNow = (value: string) => suggestionsDismissed.current ? [] : value === shownFor ? rows : listFor(value);
  const searchingTabs = focused && !site && draft === "edited" && TAB_SEARCH_PREFIX.test(typed);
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
  /** Put other text in the field at once (Enter can read it before Preact paints again), with the caret after it or before it. */
  const putText = (value: string, atStart = false) => {
    const el = input.current;
    supersedePaste();
    suggestionsDismissed.current = false;
    moved.current = false;
    if (el) { el.value = value; const at = atStart ? 0 : value.length; el.setSelectionRange(at, at); }
    setText(value); setDraft("edited");
  };
  const startSite = (s: SiteScope) => {
    if (!siteOf(s.id)) return;
    setScope({ id: s.id, before: input.current?.value ?? text });
    putText(s.text ?? "");
    giveBack();
  };
  /** Back to the whole web: the words stay, or what was typed before the site when there are none. */
  const leaveSite = () => {
    const was = scopeNow.current, words = input.current?.value ?? "";
    setScope(undefined);
    putText(words.trim() ? words : was?.before ?? "", !!words.trim());
    giveBack();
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
      supersedePaste();
      clearTimeout(blurTimer.current);
      selectAfterFocus.current = false;
      setFocused(false);
      setScope(undefined);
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

  // An address whose page never arrived has no connection to call secure or not: neither the lock nor "Not secure" stands beside it.
  const notOpen = usePageNotOpen(tab?.id);
  const opening = usePageOpening(tab?.id) && !notOpen, unknown = notOpen || opening;
  const sec = securityOf(url);
  const shown = focused ? text : fieldText(url);

  const commit = (value: string, r: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean; shift?: boolean }) => {
    const el = input.current;
    const active = document.activeElement;
    if (composing.current || !el || committed.current || !(active instanceof HTMLElement) || !box.current?.contains(active) || canCommit?.() === false) return;
    if (r?.site) { startSite(r.site); return; }
    const site = siteOf(scopeNow.current?.id);
    if (!site && !r && TAB_SEARCH_PREFIX.test(value)) return;
    // A tab can close, navigate or change scope before the next paint. Keep the draft for another pick.
    if (r?.kind === "tab" && !isCurrentTabPick(r, tab, tabs.peek().tabs)) return;
    // While a site is searched, Enter goes there and nowhere else: not to the web, an address or the agent.
    const c = site ? { kind: "open" as const, url: siteTarget(value, site, r), beside: !!mods.alt, forced: true as const } : resolveCommit(value, r, mods, searchChoice.value, tab?.id);
    if (!c) return;
    if (c.kind === "job" && !onJob) { say(tab?.private ? PRIVATE_JOB : "Start a job from a tab of your own."); return; }
    supersedePaste();
    committed.current = true;
    const raw = value.trim();
    active.blur();
    if (canCommit?.() === false) return;
    const at = !(c.kind === "open" && c.forced) && opensAtChange(changeOf(r), mods);
    if (c.kind === "ask") onAsk(raw);
    else if (c.kind === "job") onJob?.(c.query);
    else if (c.kind === "switch") { if (at) onSwitch(c.tabId, true); else onSwitch(c.tabId); }
    else if (c.beside) onBeside(c.url); else if (at) onGo(c.url, true); else onGo(c.url);
  };
  // Middle-click: a page row (address, bookmark, history, search) opens behind the current tab. Ask and tab rows have no page
  // of their own to open, so they do nothing. Never runs commit(): that would close the popup and navigate this tab.
  const openBehind = (e: MouseEvent, r: Suggestion) => {
    if (e.button !== 1 || !onBackground) return;
    e.preventDefault();
    // Like a primary choice, a background choice must still belong to this address surface and its painted draft.
    if (canCommit?.() === false || suggestionsDismissed.current || composing.current || input.current?.value !== shownFor) return;
    if (r.kind === "ask" || r.kind === "job" || r.kind === "tab" || r.site || TAB_SEARCH_PREFIX.test(text.trim())) return;
    const c = resolveCommit(text, r, {}, searchChoice.value, tab?.id);
    if (c?.kind === "open") onBackground(c.url);
  };

  /** The field's own menu, at the pointer or under the field. */
  const openMenu = (at?: { x: number; y: number }) => {
    const r = input.current?.getBoundingClientRect();
    held.current = true;
    clearTimeout(menuTimer.current);
    setMenu(at ?? { x: r?.left ?? 0, y: r?.bottom ?? 0 });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    // A Mac sends no contextmenu for Shift+F10 and has no Menu key, so Paste and go was out of reach there.
    if (e.key === "F10" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openMenu(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Only plain arrows navigate visible options; leave text editing and system shortcuts to the field.
      if (!open || suggestionsDismissed.current || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const index = selectedIndex(rows);
      reviewRow(e.key === "ArrowDown" ? (index + 1) % rows.length : (Math.max(0, index) - 1 + rows.length) % rows.length);
    } else if (e.key === "Backspace" && site && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && input.current?.selectionStart === 0 && input.current.selectionEnd === 0) {
      e.preventDefault();
      if (!e.repeat) leaveSite();
    } else if (e.key === "Tab" && open && draft === "edited" && !suggestionsDismissed.current && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = input.current;
      const value = el?.value ?? text;
      const now = rowsNow(value);
      const index = selectedIndex(now);
      if (value === query && moved.current && index < 0) return;
      const scope = site ? undefined : siteForTab(now, index, value === query && moved.current);
      if (scope) { e.preventDefault(); startSite(scope); return; }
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
      const ask = e.metaKey || e.ctrlKey;
      // Shift+Enter searches the text itself: the highlighted row is not looked at.
      const pick = site ? movedThisQuery ? liveRows[index] : undefined : e.shiftKey && !ask ? undefined : enterPick(value, liveRows, index, movedThisQuery, searchChoice.value);
      commit(value, pick, { alt: e.altKey, meta: ask, shift: e.shiftKey });
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if ((open || noMatches) && !suggestionsDismissed.current) { dismissSuggestions(); } else { input.current?.blur(); }
    }
  };

  /** What the footer says Enter does: ask Mini on the "Ask Mini" row (BRW-02), open at the change on a row that has one, else go. */
  const enterWord = (r: Suggestion | undefined) => r?.site ? `search ${r.site.name}` : r?.kind === "ask" ? "ask Mini" : r?.kind === "job" ? "start it" : changeOf(r) ? "open at the change" : "go";
  const lockLabel = notOpen ? `${PAGE_NOT_OPEN}. Site information` : opening ? `${PAGE_OPENING}. Site information` : sec === "secure" ? "Connection is secure. Site information" : sec === "insecure" ? "Connection is not secure. Site information" : "Site information";
  return (
    <div ref={box} class="omni" data-mini-region="address-bar" data-mini-region-label="Address bar">
      <div class={`omni-field ${focused ? "focused" : ""} ${tab?.private ? "private" : ""} ${tab?.agent && tab.control !== "person" ? "agent" : ""} ${sec}`} title={engineBadge && !focused ? `Opened in ${engineBadge}` : undefined}>
        {focused || sec === "none" || blank
          ? <span class="omni-ind" aria-hidden="true"><Icon name={tab?.private && !focused ? "eyeoff" : "search"} size={13} /></span>
          : <button type="button" class={`omni-ind${unknown ? "" : ` sec-${sec}`}`} aria-label={lockLabel} title={lockLabel} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onSite(e.currentTarget as HTMLElement)}>
              <Icon name={unknown ? "info" : sec === "secure" ? "lock" : sec === "insecure" ? "warn" : "globe"} size={13} />
              {sec === "insecure" && !unknown && <span class="omni-warn">Not secure</span>}
            </button>}
        {site && <button type="button" class="omni-site" title={`Stop searching ${site.name}`} aria-label={`Stop searching ${site.name}`} onMouseDown={(e) => e.preventDefault()} onClick={leaveSite}><span>{site.name}</span><Icon name="x" size={10} /></button>}
        <input ref={input} type="text" role="combobox" aria-label={site ? `Search ${site.name}` : "Address and search"} aria-expanded={open} aria-controls={open ? "omni-list" : undefined} aria-autocomplete="list"
          aria-activedescendant={open && sel >= 0 && sel < rows.length ? `sug-${sel}` : undefined} spellcheck={false} autocomplete="off" autocapitalize="off" title={url || undefined}
          placeholder={site ? `Search ${site.name}` : tab?.private ? "Private tab: search or type an address" : "Search or type an address"} value={shown}
          class={focused ? "" : "idle"}
          onFocus={(e) => {
            clearTimeout(blurTimer.current);
            if (held.current) return; // focus is coming back from the Paste and go menu
            if (focused && e.relatedTarget instanceof Node && box.current?.contains(e.relatedTarget)) return;
            composing.current = false; setComposingText(false); committed.current = false; suggestionsDismissed.current = false;
            setNote(undefined); selectAfterFocus.current = true; setFocused(true); setText(blank ? "" : url); setDraft("initial");
            e.currentTarget.select();
          }}
          onInput={(e) => { supersedePaste(); suggestionsDismissed.current = false; setText((e.target as HTMLInputElement).value); setDraft("edited"); }}
          onCompositionStart={() => { supersedePaste(); composing.current = true; setComposingText(true); }}
          onCompositionEnd={(e) => {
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
            openMenu(e.clientX === 0 && e.clientY === 0 ? undefined : { x: e.clientX, y: e.clientY });
          }} />
        {tab?.private && !focused && <Chip tone="private" size="sm" class="omni-tag">Private</Chip>}
        {/* Labs, Ask from where it asked: what this tab's task allows, as a mark that opens site information. */}
        {tab && !focused && <TaskMarks tabId={tab.id} tab={tab} onOpen={onSite} />}
        {/* Labs, X-ray: how many sites are cut on this page's site, as a mark that opens site information. */}
        {tab && !focused && <CutMark tab={tab} onOpen={onCuts ?? onSite} />}
        {/* Labs, X-ray: the outlines are kept on in this tab, as a mark that opens site information. */}
        {tab && !focused && <KeptMark tab={tab} onOpen={onSite} />}
        {/* Labs, Say no to cookie notices: Mini answered this page's, as a mark that opens site information. */}
        {tab && !focused && <NoticeMark tabId={tab.id} onOpen={onSite} />}
        {/* Labs, Hide parts of a site: parts of this page are hidden, as a mark that opens the list. */}
        {tab && !focused && <HiddenMark tabId={tab.id} onOpen={onHidden ?? onSite} />}
      </div>
      <span class="sr-only" aria-live="polite">{site ? `Searching ${site.name}. Press Backspace to search the web again.` : ""}</span>
      {noMatches && <div role="status" class="sug muted">No matching tabs</div>}
      {note && !noMatches && <div role="status" class="sug muted">{note}</div>}
      {menu && <Popup x={menu.x} y={menu.y} width={200} label="Address field menu" onClose={closeMenu}><MenuItem onClick={() => void run()}>Paste and go</MenuItem>{onCopyLink && draft === "initial" && isWebUrl(url) && <MenuItem onClick={() => { closeMenu(); onCopyLink(); }}>Copy link</MenuItem>}</Popup>}
      {open && (
        <div class="sug" id="omni-list" role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => {
          if (e.key !== "Escape" || e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) { input.current?.focus(); dismissSuggestions(); }
        }}>
          {rows.map((r, i) => { const ch = changeOf(r); const t = Date.now(); return (
            <ListRow key={r.kind + r.url + i} id={`sug-${i}`} role="option" size="sm" selected={i === sel} onAuxClick={(e) => openBehind(e, r)} onMouseMove={() => { if (searchingTabs || moved.current) reviewRow(i); else setSel(i); }} onClick={(e) => { if (!suggestionsDismissed.current && input.current?.value === shownFor) commit(shownFor, r, { alt: e.altKey }); }}
              lead={r.kind === "ask" ? <Icon name="agent" size={14} /> : r.kind === "job" ? <Icon name="clock" size={14} /> : r.kind === "search" || r.site ? <Icon name="search" size={14} /> : r.kind === "history" ? <Icon name="history" size={14} /> : r.kind === "bookmark" ? <Icon name="bookmark" size={14} /> : r.kind === "team" ? <Icon name="users" size={14} /> : r.kind === "tab" ? <SiteTile url={r.url} title={r.title} /> : <Icon name="globe" size={14} />}
              title={<><span style={{ fontWeight: r.top ? "var(--fw-semibold)" : "var(--fw-regular)" }}>{r.title}</span>{r.sub && r.kind !== "search" && <span class="muted" style={{ marginLeft: "var(--sp-15)" }}>{r.sub}</span>}</>}
              meta={r.label}
              trail={ch && <Chip class="omni-changes" size="sm" icon="eye" title={barChipTitle(ch, t)}>{barChipText(ch, t)}</Chip>} />
          ); })}
          {searchingTabs ? <div class="sug-foot"><span><Kbd>↑</Kbd><Kbd>↓</Kbd> select</span><span><Kbd>{formatShortcut("Enter")}</Kbd> switch tab</span></div> : (() => {
            // Two hints at rest; the full list (Tab completes, Alt+Enter opens beside) lives in the footer's title and still works.
            const word = enterWord(enterPick(text, rows, sel, moved.current && shownFor === text, searchChoice.value));
            const enter = formatShortcut("Enter");
            const ask = formatShortcut("Mod+Enter");
            if (site) return <div class="sug-foot"><span><Kbd>{enter}</Kbd> {text.trim() || sel >= 0 ? "search" : "open"} {site.name}</span><span><Kbd>{formatShortcut("Alt+Enter")}</Kbd> open beside</span></div>;
            const byTab = rows.find((r) => r.site?.tab)?.site;
            const all = [query.trim() && `${formatShortcut("Tab")} ${byTab ? `search ${byTab.name}` : "complete"}`, `${enter} ${word}`, `${formatShortcut("Alt+Enter")} open beside`, `${formatShortcut("Shift+Enter")} search`, `${ask} ask the agent`, onJob && `${formatShortcut("Mod+Shift+Enter")} let Mini do it in the background`].filter(Boolean).join(" · ");
            return <div class="sug-foot" title={all}><span><Kbd>{enter}</Kbd> {word}</span>{byTab ? <span><Kbd>{formatShortcut("Tab")}</Kbd> search {byTab.name}</span> : <span><Kbd>{ask}</Kbd> ask the agent</span>}</div>;
          })()}
        </div>
      )}
    </div>
  );
}
