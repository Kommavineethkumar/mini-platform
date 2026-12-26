// Which screen is open, kept in the page's address (#/item/abc) so that Back works.
import { useSyncExternalStore } from "react";

const listen = (fn: () => void) => { addEventListener("hashchange", fn); return () => removeEventListener("hashchange", fn); };
/** The parts of the address: `["item", "abc"]`, or `[]` for the first screen. */
export function useRoute(): string[] {
  const hash = useSyncExternalStore(listen, () => location.hash);
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
}
export const linkTo = (...parts: string[]) => "#/" + parts.map(encodeURIComponent).join("/");
export const go = (...parts: string[]) => { location.hash = linkTo(...parts); };
