// Approvals from the keyboard: the arrows walk the queue, A allows (after one plain question, since the portal cannot take
// a decision back) and D goes to the reason, where Enter sends it. Bare keys, so they answer only on the open page itself:
// never while someone types, in a dialog, a menu or a control that has arrow keys of its own.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useGrantReady } from "@mini/kit";
import { typingIn } from "./pageSearch";

/** Controls that a bare key belongs to when focus is in them. */
const OWN_KEYS = '[role="dialog"], [role="alertdialog"], dialog, [role="menu"], [role="listbox"], [role="radiogroup"], [role="tablist"]';

/** Runs `keys[key]` for a bare key pressed while the page around `box` is in sight. Letters answer in either case. */
export function usePageKeys(box: RefObject<HTMLElement>, keys: Record<string, (() => void) | undefined>): void {
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || e.isComposing || typingIn(e.target)) return;
      const letter = e.key.length === 1;
      const act = now.current[letter ? e.key.toLowerCase() : e.key];
      // A held letter must not decide the next request as well.
      if (!act || (letter && e.repeat)) return;
      const el = box.current;
      if (!el?.isConnected || el.closest("[hidden], [inert]") || document.querySelector('[aria-modal="true"]')) return;
      if ((e.target as HTMLElement | null)?.closest?.(OWN_KEYS)) return;
      e.preventDefault();
      act();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

/** The id `step` places from `current` in the list, stopping at its ends; the first one when `current` is not in it. */
export function stepTo(ids: readonly string[], current: string | undefined, step: 1 | -1): string | undefined {
  const at = current === undefined ? -1 : ids.indexOf(current);
  return at < 0 ? ids[0] : ids[Math.min(ids.length - 1, Math.max(0, at + step))];
}

/**
 * The same keys for a list that keeps its own choice: the arrows walk the rows (`data-queue-row`), and A and D
 * answer the one that is marked, the first until another is chosen. A waits, as the button does, for the half second after
 * a row came to that place.
 */
export function useRowKeys(ids: readonly string[], keys: { a?: (id: string) => void; d?: (id: string) => void }): { box: RefObject<HTMLDivElement>; current: string | undefined; pick: (id: string) => void } {
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string>();
  const current = picked !== undefined && ids.includes(picked) ? picked : ids[0];
  const ready = useGrantReady(`${current} ${current === undefined ? "" : ids.indexOf(current)}`);
  const stepped = useRef(false);
  const step = (by: 1 | -1) => { stepped.current = true; setPicked(stepTo(ids, current, by)); };
  usePageKeys(box, current === undefined ? {} : {
    ArrowDown: () => step(1), ArrowUp: () => step(-1),
    a: ready && keys.a ? () => keys.a?.(current) : undefined, d: keys.d ? () => keys.d?.(current) : undefined,
  });
  useLayoutEffect(() => {
    if (!stepped.current) return;
    stepped.current = false;
    box.current?.querySelector<HTMLElement>('[data-queue-row] [aria-current="true"]')?.focus();
  });
  return { box, current, pick: setPicked };
}

/**
 * D: the reason field takes the focus, and while it has it Enter sends the refusal. Esc or leaving the field ends that and
 * keeps the words, so the same field still carries a reason for the other answer.
 */
export function useDecline(): { declining: boolean; reason: RefObject<HTMLDivElement>; start: () => void } {
  const reason = useRef<HTMLDivElement>(null);
  const [declining, setDeclining] = useState(false);
  const start = useCallback(() => {
    const field = reason.current?.querySelector("input");
    if (!field || field.disabled) return;
    setDeclining(true);
  }, []);
  useLayoutEffect(() => {
    const el = reason.current;
    if (!declining || !el) return;
    // Focused now that its hint says what Enter does, since the hint is read out as the field takes the focus.
    el.querySelector("input")?.focus();
    const leave = () => setDeclining(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      el.querySelector("input")?.blur();
      leave();
    };
    el.addEventListener("focusout", leave);
    el.addEventListener("keydown", onKey);
    return () => { el.removeEventListener("focusout", leave); el.removeEventListener("keydown", onKey); };
  }, [declining]);
  return { declining, reason, start };
}
