// How much larger than usual the text is, as a number: the hours keep their height, so what fits in an event is counted from it.
import { useEffect, useState } from "preact/hooks";

const now = (): number => { const n = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")); return n > 0 ? n : 1; };

/** The text size in use (`--text-scale`), also after it is changed in Settings while the page is open. */
export function useTextScale(): number {
  const [scale, setScale] = useState(now);
  useEffect(() => {
    const read = () => setScale(now());
    read();
    const seen = new MutationObserver(read);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => seen.disconnect();
  }, []);
  return scale;
}
