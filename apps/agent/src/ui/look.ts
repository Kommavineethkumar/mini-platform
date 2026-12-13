// The look on the page: each choice becomes a `data-ag-*` attribute on the root, which look.css reads. Followed live
// from the app's settings, so a change in Settings shows without a reload.
import { useEffect, useState } from "preact/hooks";
import { DEFAULT_LOOK, LOOK_COLUMNS, type Look, type LookColumn, clampColumn, readLook } from "../core/look";

const EVENT = "ag-look";
let current: Look = DEFAULT_LOOK;
let last: Record<string, unknown> = {};
const COLUMN_VAR: Record<LookColumn, string> = { list: "--ag-list-w", inspector: "--ag-insp-w" };

export function applyLook(settings: Record<string, unknown> | undefined | null): Look {
  last = settings ?? {};
  current = readLook(settings);
  const d = document.documentElement.dataset;
  d.agBackdrop = current.backdrop;
  d.agAccent = current.accent;
  d.agWidth = current.width;
  d.agDensity = current.density;
  d.agMessages = current.messages;
  d.agSide = current.side;
  previewColumn("list", current.listWidth);
  previewColumn("inspector", current.inspectorWidth);
  document.dispatchEvent(new Event(EVENT));
  return current;
}

/** Latest applied setting, even within a key repeat before subscribed views repaint. */
export function lookColumnWidth(col: LookColumn): number {
  return col === "list" ? current.listWidth : current.inspectorWidth;
}

/** Draw a column at a width without saving it (while it is being dragged). Returns the width in force. */
export function previewColumn(col: LookColumn, width: number): number {
  const w = clampColumn(col, width);
  document.documentElement.style.setProperty(COLUMN_VAR[col], `${w}px`);
  return w;
}

export interface LookMini { settings?: Record<string, unknown>; updateSettings?: (patch: Record<string, unknown>) => Promise<unknown>; ui?: { openView?: (spec: never) => unknown } }

/** Light or dark, text size and transparency are Mini's, for every app: open them where they are set. False outside the shell. */
export function openThemeSettings(mini: LookMini): boolean {
  try {
    if (typeof mini.ui?.openView !== "function") return false;
    mini.ui.openView({ app: "core", view: "settings", params: { section: "appearance" } } as never);
    return true;
  } catch {
    return false;
  }
}

/** Change part of the look: shown at once, then saved as the app's settings (where the host offers that). */
export function saveLook(mini: LookMini, patch: Record<string, unknown>): void {
  applyLook({ ...last, ...patch });
  if (typeof mini.updateSettings === "function") void mini.updateSettings(patch).catch(() => undefined);
}

/** Every look setting at its default, as one patch. */
export function defaultLookPatch(): Record<string, unknown> {
  return {
    lookBackdrop: DEFAULT_LOOK.backdrop, lookAccent: DEFAULT_LOOK.accent, lookWidth: DEFAULT_LOOK.width, lookDensity: DEFAULT_LOOK.density,
    lookMessages: DEFAULT_LOOK.messages, lookSide: DEFAULT_LOOK.side, lookSteps: DEFAULT_LOOK.steps, lookDictation: DEFAULT_LOOK.dictation,
    [LOOK_COLUMNS.list.key]: LOOK_COLUMNS.list.default, [LOOK_COLUMNS.inspector.key]: LOOK_COLUMNS.inspector.default,
  };
}

interface SettingsSource { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown }

/** Apply the look now and on every settings change. */
export function watchLook(mini: SettingsSource, settings?: Record<string, unknown>): void {
  applyLook(settings ?? mini.settings);
  if (typeof mini.on === "function") mini.on("settings", (v) => applyLook(v as Record<string, unknown>));
}

/** The look in force, for the few parts that render differently rather than restyle (the artwork canvas). */
export function useLook(): Look {
  const [look, setLook] = useState(current);
  useEffect(() => {
    const on = () => setLook(current);
    on();
    document.addEventListener(EVENT, on);
    return () => document.removeEventListener(EVENT, on);
  }, []);
  return look;
}
