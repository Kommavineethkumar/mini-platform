// Whether Mini is dark now: a drawing is drawn again for it, since it is not made of the kit's colours.
import { useEffect, useState } from "preact/hooks";

const isDark = (): boolean => document.documentElement.classList.contains("dark");
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const look = () => setDark(isDark());
    look();
    const seen = new MutationObserver(look);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => seen.disconnect();
  }, []);
  return dark;
}
