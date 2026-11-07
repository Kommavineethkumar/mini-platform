import { useEffect, useRef, useState } from "preact/hooks";
import { trickle } from "../core/progress";

/** Thin progress line along the top of the page card: trickles while loading, completes, fades. */
export function LoadBar({ loading, start, progress }: { loading: boolean; start?: number; progress?: number }) {
  const [w, setW] = useState(0);
  const [shown, setShown] = useState(false);
  const was = useRef(false);
  useEffect(() => {
    if (loading) {
      was.current = true; setShown(true);
      const tick = () => setW(Math.round((progress ?? trickle(Date.now() - (start ?? Date.now()))) * 1000) / 10);
      tick();
      const t = setInterval(tick, 150);
      return () => clearInterval(t);
    }
    if (!was.current) return;
    was.current = false; setW(100);
    const t = setTimeout(() => { setShown(false); setW(0); }, 320);
    return () => clearTimeout(t);
  }, [loading, start, progress]);
  return <div class={`loadbar ${shown ? "on" : ""}`} role="progressbar" aria-label="Page loading" aria-hidden={!shown} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown ? Math.round(w) : undefined}><span style={{ width: `${w}%` }} /></div>;
}
