import { useEffect, useState } from "preact/hooks";

const WIDE = "(min-width: 860px)";
/** Whether the pane has room for one thing beside the list it is picked from. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const m = matchMedia(WIDE), on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
