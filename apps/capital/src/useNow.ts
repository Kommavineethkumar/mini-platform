import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** The time, read again every half minute while the page is on screen, and at once when it comes back. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    // No timer while the shell has this frame parked.
    if (typeof mini.activeInterval === "function") return mini.activeInterval(tick, 30000, { immediate: true, resume: "always" });
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);
  return now;
}
