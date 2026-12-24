// "/" goes to the open page's own search, and to "Find a page" where a page has none. A page says which field is its
// search (`SearchBox page`, or `usePageSearch` on a field of its own); the hint shows in the one field "/" goes to.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Kbd } from "@mini/kit";

const fields = new Set<HTMLInputElement>();
const watchers = new Set<() => void>();
const changed = () => { for (const look of [...watchers]) look(); };

/** Behind the narrow section list, or in a dialog over the page. */
const AWAY = '[hidden], [inert], [role="dialog"], [role="alertdialog"], dialog';

/** The open page's own search field, or null when it has none in sight. */
export function pageSearch(): HTMLInputElement | null {
  for (const el of fields) if (el.isConnected && !el.disabled && !el.closest(AWAY) && el.checkVisibility?.() !== false) return el;
  return null;
}

/** Registers the page's search field while `on`; true while "/" goes to it. */
export function usePageSearch(field: RefObject<HTMLInputElement>, on = true): boolean {
  const [chosen, setChosen] = useState(false);
  const known = useRef<HTMLInputElement | null>(null);
  const register = useCallback((el: HTMLInputElement | null) => {
    if (known.current === el) return;
    if (known.current) fields.delete(known.current);
    if (el) fields.add(el);
    known.current = el;
    changed();
  }, []);
  // After every render: the field can come and go inside a page that stays (Messages' list, in a narrow pane).
  useLayoutEffect(() => register(on ? field.current : null));
  useLayoutEffect(() => {
    const look = () => setChosen(known.current !== null && pageSearch() === known.current);
    watchers.add(look);
    look();
    return () => { watchers.delete(look); register(null); };
  }, []);
  return chosen;
}

/** True while the open page has a search of its own, so "/" is not for Find a page. */
export function useHasPageSearch(): boolean {
  const [has, setHas] = useState(false);
  useLayoutEffect(() => {
    const look = () => setHas(pageSearch() !== null);
    watchers.add(look);
    look();
    return () => { watchers.delete(look); };
  }, []);
  return has;
}

/** The key shown in the field it goes to. `within` places it at the end of a field whose box is this page's own. */
export const SlashHint = ({ what, within }: { what: string; within?: boolean }) => <span class={`portal-find-key${within ? " within" : ""}`} aria-hidden="true" title={`Press / to ${what}`}><Kbd>/</Kbd></span>;

/** True when a key press lands where typing goes (a field, an editable area), so a bare-key shortcut must leave it alone. */
export function typingIn(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable === true;
}

/** The "/" key, anywhere outside a text field or a dialog: the page's own search, else Find a page. */
export function useSlashKey(): void {
  const once = useRef((e: KeyboardEvent) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typingIn(e.target)) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('[role="dialog"], [role="alertdialog"], dialog')) return;
    const field = pageSearch() ?? document.querySelector<HTMLInputElement>(".portal-find input");
    if (!field || field.closest("[hidden]")) return;
    e.preventDefault();
    field.focus();
    field.select();
  });
  useEffect(() => {
    const onKey = once.current;
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
