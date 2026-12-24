// Which of Mini's other apps are here and on. Trips works without any of them.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** Undefined until Mini has answered. Looked at again when the pane comes back into sight. */
export function useHere(app: string): boolean | undefined {
  const [here, setHere] = useState<boolean>();
  useEffect(() => {
    const look = () => { mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current").then((apps) => setHere(Array.isArray(apps) && apps.some((a) => a?.id === app && a.enabled !== false)), () => setHere(false)); };
    look();
    const offs = [mini.on("visibility", (visible) => { if (visible) look(); }), mini.on("context", look)];
    return () => { for (const off of offs) off(); };
  }, [app]);
  return here;
}
