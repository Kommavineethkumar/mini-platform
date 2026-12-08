// LIB-27: with no network the Library says so, and says what still works, instead of looking broken.
import { useEffect, useState } from "preact/hooks";
import { Banner } from "@mini/kit";

/** Is the browser online? Follows the window's online / offline events. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}

/** The note over the Apps list while offline; nothing while online. */
export function OfflineNote() {
  const online = useOnline();
  return online ? null : <Banner tone="warn" title="You’re offline.">Built-in apps still list and install. Other sources show what was saved.</Banner>;
}
