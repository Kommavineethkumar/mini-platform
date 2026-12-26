/// <reference types="vite/client" />
// The way in to Decisions and actions (Library.tsx) from the list of sessions: one row over the list, once there is a session, and D.
// Coming back from a card that was opened there goes back there, where it was left.
import { useCallback, useEffect, useState } from "preact/hooks";
import { Icon, laterPart, partsReady } from "@mini/kit";
import { libraryPlace, spotWaits } from "./librarySpot";
import type { SessionInfo } from "./model";
import type { Room } from "./rooms";
import { KEYS } from "./shortcuts";
import "./libraryDoor.css";

export const LIBRARY_TITLE = "Decisions and actions";
export const LIBRARY_HINT = "What all your sessions came to, in one list";

/** The screen itself is read when it is first opened, or a moment after the list has shown. */
export const Library = laterPart(() => import("./Library").then((m) => m.Library), { soon: true });
// Tests draw it and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(Library);

const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export interface LibraryDoorState { open: boolean; /** The session the person has just come back from, when they went to it from there. */ from?: string; show: () => void; hide: () => void }

/** Whether the screen is open over this list. It goes with the list: another workspace starts at its sessions. */
export function useLibraryDoor(room: Room<SessionInfo> | null, back: string | undefined, any: boolean): LibraryDoorState {
  const place = libraryPlace(room);
  const [at, setAt] = useState<{ place: string; from?: string } | null>(() => (spotWaits(place, back) ? { place, from: back } : null));
  const open = !!room && any && at?.place === place;
  const show = useCallback(() => setAt({ place }), [place]);
  const hide = useCallback(() => {
    setAt(null);
    // The keyboard goes back to the row that opened it, unless something else has it.
    setTimeout(() => { const now = document.activeElement; if (!now || now === document.body) document.querySelector<HTMLElement>(".library-door")?.focus(); }, 0);
  }, []);
  useEffect(() => {
    if (!any || open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.library || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      show();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [any, open, show]);
  return { open, ...(at?.from ? { from: at.from } : {}), show, hide };
}

export function LibraryDoor({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" class="library-door" aria-haspopup="dialog" aria-keyshortcuts={KEYS.library.toUpperCase()} onClick={onOpen}>
      <span class="library-door-art" aria-hidden="true">
        <span class="lib-decision"><Icon name="check" size={13} /></span><span class="lib-action"><Icon name="flag" size={13} /></span><span class="lib-question"><Icon name="chat" size={13} /></span>
      </span>
      <span class="library-door-words"><strong>{LIBRARY_TITLE}</strong><span class="muted">{LIBRARY_HINT}</span></span>
      <Icon name="right" size={14} />
    </button>
  );
}
