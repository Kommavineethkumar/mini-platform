// What every form here does while it is saved.
import { useRef, useState } from "preact/hooks";

/** `begin` answers false while the form is on its way: Enter pressed twice saves once. */
export function useSaving(): { busy: boolean; begin: () => boolean; end: () => void } {
  const going = useRef(false), [busy, setBusy] = useState(false);
  const put = (on: boolean): void => { going.current = on; setBusy(on); };
  return { busy, begin: () => { if (going.current) return false; put(true); return true; }, end: () => put(false) };
}
