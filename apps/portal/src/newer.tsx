// A form that somebody else saved first (docs/PORTAL_API.md § Two people in one form): what they typed stays, what is there now is shown,
// and saving again is made from that.
import type { ComponentChildren } from "preact";
import { Note } from "./kitx";

export const SAVED_FIRST = "Not saved: a teammate saved a change first. What you typed is still here.";
/**
 * A form that was read again while somebody types in it. `was` and `now` are what it showed before and after: what they typed stays,
 * what they did not touch follows, and `clash` names what both changed, each in its own way.
 */
export function keepTyped<T extends object>(typed: T, was: T, now: T): { next: T; clash: (keyof T)[] } {
  const keys = Object.keys(now) as (keyof T)[], mine = keys.filter((k) => typed[k] !== was[k]);
  return { next: { ...now, ...Object.fromEntries(mine.map((k) => [k, typed[k]])) }, clash: mine.filter((k) => now[k] !== was[k] && now[k] !== typed[k]) };
}

export interface NewerRow { label: string; now: ComponentChildren }

export function NewerNote({ rows }: { rows: readonly NewerRow[] }) {
  if (!rows.length) return null;
  return (
    <Note icon="warn" tone="warn">
      A teammate changed this while you had it open. Nothing was saved, and what you typed is still here. Save again to use it instead of:
      <ul style={{ margin: "var(--sp-1) 0 0", paddingInlineStart: "var(--sp-4)" }}>
        {rows.map((r) => <li key={r.label} style={{ overflowWrap: "anywhere", whiteSpace: "pre-line" }}>{r.label}: {r.now}</li>)}
      </ul>
    </Note>
  );
}
