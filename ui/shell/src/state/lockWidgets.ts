// Widgets on the lock screen (docs/design/app-kinds.md § 7.4, AK9). A locked Mini cannot fetch fresh widget data (the host refuses
// sealed reads while locked, and refresh pauses), so the lock screen shows what the shell was handed *before* the lock, already
// reduced: whatever draws widgets while Mini is unlocked (the widget runtime, the Dashboard) calls `publishLockWidget` with each
// output. Only the reduced forms are kept: a `redacted` form, a `glance` form, and the raw data only when the widget could show in
// full on a locked screen anyway (a `public` widget, or the person chose "Show everything" for private ones). The lock screen then
// draws through the shared redaction function's rules again (`viewLockWidget`), so it can only ever show less than it was given.
import { signal } from "@preact/signals";
import { redactWidgetOutput, widgetLevel, widgetPrivacyOf, type AudienceContext, type RedactedWidget, type WidgetPrivacy, type WidgetsWhenLocked } from "@mini/types";

export interface LockWidgetIn {
  /** `appId/widgetId`. */
  key: string;
  appId: string;
  /** The widget's static title from the manifest (never data). */
  title: string;
  icon?: string;
  privacy?: string;
  /** The widget's output (`WidgetData`), as the action returned it. */
  data: unknown;
}

export interface LockWidget {
  key: string;
  appId: string;
  title: string;
  icon?: string;
  privacy: WidgetPrivacy;
  /** Kept only when this widget may show in full while locked. */
  raw?: unknown;
  redacted: RedactedWidget;
  glance: RedactedWidget;
}

/** At most this many widgets are kept for the lock screen. */
export const LOCK_WIDGETS_MAX = 6;

export const lockFeed = signal<Record<string, LockWidget>>({});

const lockedCtx = (ctx: AudienceContext): AudienceContext => ({ ...ctx, surface: "lock", locked: true });

/** Remember one widget's output for the lock screen. `whenLocked` is the person's `privacy.widgetsWhenLocked` at this moment. */
export function publishLockWidget(i: LockWidgetIn, whenLocked: WidgetsWhenLocked = "redact"): void {
  const privacy = widgetPrivacyOf(i.privacy);
  const mayShowFull = widgetLevel(privacy, { surface: "lock", locked: true, widgetsWhenLocked: whenLocked }).level === "full";
  const entry: LockWidget = {
    key: i.key, appId: i.appId, title: i.title, icon: i.icon, privacy,
    ...(mayShowFull ? { raw: i.data } : {}),
    // The most a locked screen can show of a non-public widget; a public one is held to `redacted` by a ceiling so it has a reduced form too.
    redacted: redactWidgetOutput(i.data, privacy, { presenting: true, policy: { presenting: "redacted" } }),
    glance: redactWidgetOutput(i.data, privacy, { surface: "island" }),
  };
  const cur = lockFeed.value;
  if (!(i.key in cur) && Object.keys(cur).length >= LOCK_WIDGETS_MAX) return;
  lockFeed.value = { ...cur, [i.key]: entry };
}

export function removeLockWidget(key: string): void {
  if (!(key in lockFeed.value)) return;
  const next = { ...lockFeed.value };
  delete next[key];
  lockFeed.value = next;
}

export function clearLockWidgets(): void { lockFeed.value = {}; }

/** Forget the raw data of every widget that may not show in full under `ctx` (called when the lock screen comes up). */
export function scrubLockFeed(ctx: AudienceContext): void {
  const next: Record<string, LockWidget> = {};
  for (const [k, w] of Object.entries(lockFeed.value)) {
    const keep = w.raw !== undefined && widgetLevel(w.privacy, lockedCtx(ctx)).level === "full";
    const { raw: _raw, ...rest } = w;
    next[k] = keep ? w : rest;
  }
  lockFeed.value = next;
}

/** What the lock screen may draw for one kept widget under the current settings: never more than the level allows, never more than was kept. */
export function viewLockWidget(w: LockWidget, ctx: AudienceContext): RedactedWidget {
  const c = lockedCtx(ctx);
  const d = widgetLevel(w.privacy, c);
  if (d.level === "hidden") return { level: "hidden", interactive: false, limitedBy: d.limitedBy };
  if (d.level === "full" && w.raw !== undefined) return redactWidgetOutput(w.raw, w.privacy, c);
  const stored = d.level === "glance" || w.redacted.level !== "redacted" ? w.glance : w.redacted;
  return { ...stored, level: stored.level, interactive: false, limitedBy: d.limitedBy ?? "locked" };
}

type Item = { title?: string; subtitle?: string; icon?: string; redacted?: boolean };

/** The lines of a redacted or full widget: titles where shown, a bar where redacted. At most 4. */
export function lockLines(d: Record<string, unknown>): { text?: string }[] {
  const items = Array.isArray(d.items) ? (d.items as Item[]) : [];
  if (items.length) return items.slice(0, 4).map((it) => ({ text: it && !it.redacted && typeof it.title === "string" ? it.title : undefined }));
  if (d.value !== undefined && d.value !== null) return [{ text: `${d.value}${typeof d.unit === "string" ? ` ${d.unit}` : ""}` }];
  if (typeof d.caption === "string") return [{ text: d.caption }];
  return [];
}

// ---------------------------------------------------------------- a press on a locked widget (flow VOI-16)

/** What the lock screen says when a widget is pressed: nothing on it opens while Mini is locked. */
export const LOCKED_PRESS_TEXT = "Locked: unlock Mini to open anything here.";
/** Presses closer together than this are one burst: the note shows once for it. */
export const PRESS_BURST_MS = 1500;
/** How long the note stays up. */
export const LOCKED_NOTE_MS = 3000;

/** Does a press at `now` start a new burst (the last press was at `last`, or none yet)? */
export const startsBurst = (last: number | null, now: number): boolean => last === null || now - last >= PRESS_BURST_MS;

/** When the note was last raised (0: not up). The lock screen draws it while it is younger than `LOCKED_NOTE_MS`. */
export const lockedPressNote = signal(0);
let lastPress: number | null = null;

/** A widget on the lock screen was pressed. Raises the note once per burst of presses; answers whether it did. */
export function pressLockedWidget(now = Date.now()): boolean {
  const fresh = startsBurst(lastPress, now);
  lastPress = now;
  if (fresh) lockedPressNote.value = now;
  return fresh;
}

/** Put the note away (it timed out, or the lock screen went). The next press starts a new burst. */
export function clearLockedPress(): void { lastPress = null; lockedPressNote.value = 0; }
