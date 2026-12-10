// The look on the page: each choice becomes a `data-ag-*` attribute on the root, which look.css reads. Followed live
// from the app's settings, so a change in Settings shows without a reload.
import { useEffect, useState } from "preact/hooks";
import { DEFAULT_LOOK, readLook, type Look } from "../core/look";

const EVENT = "ag-look";
let current: Look = DEFAULT_LOOK;

export function applyLook(settings: Record<string, unknown> | undefined | null): Look {
  current = readLook(settings);
  const d = document.documentElement.dataset;
  d.agBackdrop = current.backdrop;
  d.agAccent = current.accent;
  d.agWidth = current.width;
  d.agDensity = current.density;
  d.agMessages = current.messages;
  d.agSide = current.side;
  document.dispatchEvent(new Event(EVENT));
  return current;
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
